import { NextRequest, NextResponse } from "next/server";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { env } from "@/lib/env";
import { isFile, localTools, resolveMusicFfmpeg } from "@/modules/tiktok-music/local-tools";
import { isImportedMusicTrack } from "@/modules/tiktok-music/presets";
import { audioDir, audioPathPattern, idPattern, readMusicHistory } from "@/modules/tiktok-music/storage";

export const runtime = "nodejs";
export const maxDuration = 120;

const run = promisify(execFile);
const audioLimitSeconds = 120;
const lyricsLimit = 3000;
const schema = z.object({ trackId: z.string().regex(idPattern) });

export async function POST(req: NextRequest) {
  if (!req.headers.get("content-type")?.startsWith("application/json")) {
    return NextResponse.json({ success: false, error: "Yêu cầu cần ở định dạng JSON." }, { status: 415 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Chọn một bản âm thanh đã nhập từ TikTok hoặc YouTube." }, { status: 400 });
  }

  let temp: string | undefined;
  try {
    const track = (await readMusicHistory()).find((item) => item.id === parsed.data.trackId && isImportedMusicTrack(item));
    const filename = track && audioPathPattern.exec(track.localPath)?.[1];
    if (!track || !filename || !(await isFile(path.join(audioDir, filename)))) {
      return NextResponse.json({ success: false, error: "Không tìm thấy âm thanh đã nhập. Hãy nhập lại video." }, { status: 404 });
    }

    const configuredModel = env.WHISPER_MODEL_PATH.trim();
    const localModel = path.join(localTools, "ggml-base.bin");
    const model = configuredModel && await isFile(configuredModel)
      ? configuredModel : await isFile(localModel) ? localModel : null;
    if (!model) {
      return NextResponse.json({ success: false, error: "Thiếu mô hình Whisper. Kiểm tra WHISPER_MODEL_PATH trong .env.local." }, { status: 503 });
    }

    temp = await fs.mkdtemp(path.join(os.tmpdir(), "studio-lyrics-"));
    const wav = path.join(temp, "audio.wav");
    const output = path.join(temp, "transcript");
    const localWhisper = path.join(localTools, "whisper", "Release", "whisper-cli.exe");
    const whisper = process.platform === "win32" && env.WHISPER_PATH === "whisper-cli" && await isFile(localWhisper)
      ? localWhisper : env.WHISPER_PATH;

    await run(await resolveMusicFfmpeg(), [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file",
      "-i", path.join(audioDir, filename), "-t", String(audioLimitSeconds),
      "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav,
    ], { timeout: 15_000, windowsHide: true });

    await run(whisper, [
      "-m", model, "-f", wav, "-l", "auto", "-ng", "-t", String(Math.min(4, os.availableParallelism())),
      "-otxt", "-of", output,
    ], { timeout: 92_000, windowsHide: true });

    const raw = await fs.readFile(output + ".txt", "utf8");
    const transcript = raw.split(/\r?\n/).map((line) => line.trim())
      .filter((line) => line && !/^(?:\[[^\]]+\]|\([^)]*\)|[♪♫\s]+)$/.test(line)).join("\n");
    if (!transcript) {
      return NextResponse.json({ success: false, error: "Chưa nhận dạng được lời rõ ràng trong âm thanh này." }, { status: 422 });
    }

    return NextResponse.json({
      success: true,
      lyrics: transcript.slice(0, lyricsLimit).trimEnd(),
      reachedAudioLimit: track.duration == null || track.duration > audioLimitSeconds,
      truncated: transcript.length > lyricsLimit,
    });
  } catch (error) {
    const processError = error as NodeJS.ErrnoException & { killed?: boolean };
    if (processError.code === "ENOENT") {
      return NextResponse.json({ success: false, error: "Thiếu tệp hoặc công cụ chép lời. Kiểm tra WHISPER_PATH và FFMPEG_PATH." }, { status: 503 });
    }
    if (processError.killed) {
      return NextResponse.json({ success: false, error: "Chép lời quá thời gian xử lý. Hãy thử video ngắn hơn." }, { status: 504 });
    }
    console.error("[TikTok Music] Transcription failed", error);
    return NextResponse.json({ success: false, error: "Không chép được lời từ âm thanh này." }, { status: 500 });
  } finally {
    if (temp) await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}
