import { NextRequest, NextResponse } from "next/server";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { isFile, resolveMusicFfmpeg } from "@/modules/tiktok-music/local-tools";
import { isImportedMusicTrack } from "@/modules/tiktok-music/presets";
import { audioDir, audioPathPattern, coversDir, coverUrlPattern, idPattern, readMusicHistory, videosDir } from "@/modules/tiktok-music/storage";

const run = promisify(execFile);
export const maxDuration = 120;

const inputSchema = z.object({
  trackId: z.string().regex(idPattern),
  start: z.number().finite().min(0).default(0),
  length: z.number().int().min(5).max(60).default(15),
  coverUrl: z.union([z.literal(""), z.string().regex(coverUrlPattern)]).default(""),
});

export async function POST(req: NextRequest) {
  const parsed = inputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Thông tin đoạn video không hợp lệ." }, { status: 400 });
  }

  const { trackId, start, length, coverUrl } = parsed.data;
  let output: string | undefined;
  try {
    const track = (await readMusicHistory()).find((item) => item.id === trackId);
    const audio = track && audioPathPattern.exec(track.localPath)?.[1];
    if (!audio) {
      return NextResponse.json({ success: false, error: "Không tìm thấy tệp nhạc của bài này." }, { status: 404 });
    }

    const audioFile = path.join(audioDir, audio);
    const cover = coverUrlPattern.exec(coverUrl || track.coverUrl)?.[1];
    if (!(await isFile(audioFile))) {
      return NextResponse.json({ success: false, error: "Tệp nhạc không còn trên máy. Hãy nhập lại âm thanh hoặc chọn bài khác." }, { status: 404 });
    }
    const coverFile = cover ? path.join(coversDir, cover) : null;
    if (coverFile && !(await isFile(coverFile))) {
      return NextResponse.json({ success: false, error: "Không tìm thấy ảnh bìa. Chọn ảnh bìa khác để xuất video." }, { status: 404 });
    }
    if (isImportedMusicTrack(track) && track.duration != null && start >= track.duration) {
      return NextResponse.json({ success: false, error: "Mốc bắt đầu phải nằm trước khi âm thanh kết thúc." }, { status: 422 });
    }

    await fs.mkdir(videosDir, { recursive: true });
    const filename = randomUUID() + ".mp4";
    output = path.join(videosDir, filename);

    const backgroundInput = coverFile
      ? ["-loop", "1", "-framerate", "30", "-i", coverFile]
      : ["-f", "lavfi", "-i", "color=c=0x211537:s=1080x1920:r=30"];
    const filters = [
      "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1[bg]",
      "[1:a]aformat=channel_layouts=mono,showwaves=s=880x180:mode=line:rate=30:colors=0xe9d5ff[wave]",
      "[bg][wave]overlay=(W-w)/2:H-h-190:shortest=1[v]",
    ].join(";");

    await run(await resolveMusicFfmpeg(), [
      "-nostdin", "-hide_banner", "-loglevel", "error",
      ...backgroundInput, "-ss", String(start), "-i", audioFile,
      "-filter_complex_threads", "2", "-filter_complex", filters, "-map", "[v]", "-map", "1:a:0",
      "-t", String(length), "-shortest",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "-threads", "4",
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", output,
    ], { timeout: 105_000, windowsHide: true });

    // A seek past the end can yield a container with no frames.
    if ((await fs.stat(output)).size < 1024) {
      await fs.rm(output, { force: true });
      return NextResponse.json({ success: false, error: "Đoạn cắt không có âm thanh. Hãy chọn mốc bắt đầu sớm hơn." }, { status: 422 });
    }

    return NextResponse.json({ success: true, videoUrl: "/api/media/file/tiktok-music/videos/" + filename });
  } catch (error) {
    if (output) await fs.rm(output, { force: true }).catch(() => {});
    const code = (error as NodeJS.ErrnoException).code;
    const message = code === "ENOENT"
      ? "Chưa tìm thấy FFmpeg. Kiểm tra FFMPEG_PATH trong .env.local."
      : "Không thể xuất video. Kiểm tra ảnh bìa, mốc bắt đầu và FFmpeg.";
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
