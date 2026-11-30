import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { resolveMusicFfmpeg } from "@/modules/tiktok-music/local-tools";

const execFileAsync = promisify(execFile);

export async function getLocalDanceMediaPath(source: string, subdirectory = "") {
  const mediaRoot = await fs.realpath(path.join(process.cwd(), "media", subdirectory));
  const relative = source.replace(/^\/?(?:api\/media\/file\/|media\/)/, "");
  const requestedPath = await fs.realpath(path.resolve(process.cwd(), "media", relative));
  const withinRoot = path.relative(mediaRoot, requestedPath);
  if (!withinRoot || withinRoot === ".." || withinRoot.startsWith(`..${path.sep}`) || path.isAbsolute(withinRoot)) {
    throw new Error("Đường dẫn tệp media không hợp lệ.");
  }
  return requestedPath;
}

export async function prepareSeedanceReference(videoPath: string, duration: number) {
  const outputPath = path.join(os.tmpdir(), `dance-seedance-${randomUUID()}.mp4`);
  try {
    await execFileAsync(await resolveMusicFfmpeg(), [
      "-y", "-i", videoPath, "-map", "0:v:0", "-map", "0:a:0?",
      "-vf", "scale=720:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1",
      "-t", String(duration), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "fast",
      "-c:a", "aac", "-movflags", "+faststart", outputPath,
    ], { timeout: 45000, maxBuffer: 10 * 1024 * 1024 });
    return await fs.readFile(outputPath);
  } finally {
    await fs.unlink(outputPath).catch(() => {});
  }
}

export async function readDanceVideoDuration(videoPath: string) {
  const { stderr } = await execFileAsync(await resolveMusicFfmpeg(), [
    "-hide_banner", "-i", videoPath, "-map", "0:v:0", "-c", "copy", "-t", "0", "-f", "null", "-",
  ], { timeout: 10000 });
  const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) throw new Error("Không đọc được thời lượng video.");
  const [, hours, minutes, seconds] = match;
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

export async function matchDanceVideoDuration(
  videoPath: string,
  outputPath: string,
  duration: number,
  audioPath?: string
) {
  const currentDuration = await readDanceVideoDuration(videoPath);
  if (!audioPath && Math.abs(currentDuration - duration) <= 1 / 30) return false;

  const audioInput = audioPath ? ["-i", audioPath] : [];
  await execFileAsync(await resolveMusicFfmpeg(), [
    "-y", "-i", videoPath, ...audioInput,
    "-map", "0:v:0", "-map", audioPath ? "1:a:0" : "0:a:0?",
    "-vf", `tpad=stop_mode=clone:stop_duration=${duration}`,
    "-af", "apad", "-t", String(duration),
    "-c:v", "libx264", "-preset", "fast", "-c:a", "aac", "-movflags", "+faststart", outputPath,
  ], { timeout: 90000, maxBuffer: 10 * 1024 * 1024 });
  return true;
}

export async function muxDanceAudio(videoPath: string, audioPath: string, outputPath: string) {
  await execFileAsync(
    await resolveMusicFfmpeg(),
    ["-y", "-i", videoPath, "-i", audioPath, "-map", "0:v:0", "-map", "1:a:0?",
      "-c:v", "copy", "-c:a", "aac", "-shortest", outputPath],
    { maxBuffer: 10 * 1024 * 1024 }
  );
}

export async function saveDanceVideo({
  id, jobId, localPath, characterImage, mode, presetId, duration, provider,
}: {
  id: string;
  jobId: string;
  localPath: string;
  characterImage?: string;
  mode: string;
  presetId: string;
  duration: number | "auto";
  provider?: "gemini" | "veo" | "seedance";
}) {
  const fullPath = path.join(process.cwd(), "media", localPath);
  let videoUrl = `/api/media/file/${localPath}`;
  let storageProvider: "CLOUDINARY" | "LOCAL" = "LOCAL";
  let cloudinaryPublicId: string | undefined;

  try {
    const { cloudinaryService } = await import("@/providers/storage/cloudinary.service");
    if (await cloudinaryService.isConfigured()) {
      const upload = await cloudinaryService.uploadBuffer(
        await fs.readFile(fullPath), "video/mp4", "tiktok_dance", `${id}.mp4`
      );
      videoUrl = upload.secureUrl;
      cloudinaryPublicId = upload.publicId;
      storageProvider = "CLOUDINARY";
    }
  } catch (error) {
    console.warn("Lỗi lưu video TikTok Dance lên Cloudinary:", error);
  }

  const record = {
    id, jobId, videoUrl, localPath, storageProvider, characterImage, mode, presetId, duration,
    ...(provider ? { provider } : {}),
    createdAt: new Date().toISOString(),
  };

  await appendHistory(record);
  if (storageProvider === "CLOUDINARY") await fs.unlink(fullPath).catch(() => {});

  try {
    const { galleryService } = await import("@/modules/media/gallery.service");
    await galleryService.addItem({
      title: `TikTok Dance Video (${presetId || mode || "Hot Trend"})`,
      type: "video",
      category: "tiktok_dance",
      url: videoUrl,
      thumbnailUrl: characterImage,
      storageProvider,
      cloudinaryPublicId,
      localPath: storageProvider === "LOCAL" ? localPath : undefined,
      duration: typeof duration === "number" ? duration : 10,
      metadata: { jobId, mode, presetId, ...(provider ? { provider } : {}) },
    });
  } catch (error) {
    console.warn("Lỗi lưu video TikTok Dance vào thư viện:", error);
  }

  return record;
}

let historyWrites = Promise.resolve();

function appendHistory(record: { id: string }) {
  const write = historyWrites.then(async () => {
    const historyFile = path.join(process.cwd(), "media", "tiktok-dance", "history.json");
    let history: { id: string }[] = [];
    try {
      history = JSON.parse(await fs.readFile(historyFile, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const tempFile = `${historyFile}.${record.id}.tmp`;
    try {
      const records = [record, ...history.filter((item) => item.id !== record.id)];
      await fs.writeFile(tempFile, JSON.stringify(records.slice(0, 50), null, 2));
      await fs.rename(tempFile, historyFile);
    } finally {
      await fs.unlink(tempFile).catch(() => {});
    }
  });
  historyWrites = write.catch(() => {});
  return write;
}
