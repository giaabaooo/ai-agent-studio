import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { env } from "@/lib/env";
import { isFile, localTools, resolveMusicFfmpeg } from "./local-tools";
import { VIDEO_SOURCES, type ImportedMusicTrack, type VideoSource } from "./presets";
import { audioDir, readMusicHistory, updateMusicHistory, writeFileAtomic } from "./storage";

const run = promisify(execFile);
const maxBytes = 100 * 1024 * 1024;
const tiktokHosts = new Set(["tiktok.com", "www.tiktok.com", "m.tiktok.com"]);
const tiktokShortHosts = new Set(["vm.tiktok.com", "vt.tiktok.com"]);
const youtubeHosts = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"]);
const sourceInfo = z.object({
  id: z.string(),
  title: z.string().nullish(),
  uploader: z.string().nullish(),
  duration: z.number().positive().nullish(),
});

type VideoReference = { source: VideoSource; id: string; url: string };

export class VideoImportError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function validVideoUrl(url: URL) {
  return url.protocol === "https:" && !url.port && !url.username && !url.password;
}

function resolveYouTubeVideo(url: URL): VideoReference | null {
  let id: string | null = null;
  if (url.hostname === "youtu.be") {
    id = /^\/([\w-]{11})\/?$/.exec(url.pathname)?.[1] ?? null;
  } else if (youtubeHosts.has(url.hostname)) {
    id = url.pathname === "/watch"
      ? url.searchParams.get("v")
      : /^\/shorts\/([\w-]{11})\/?$/.exec(url.pathname)?.[1] ?? null;
  }
  return id && /^[\w-]{11}$/.test(id)
    ? { source: "youtube", id, url: "https://www.youtube.com/watch?v=" + id }
    : null;
}

async function resolveVideo(input: string): Promise<VideoReference> {
  let target: URL;
  try {
    target = new URL(input);
  } catch {
    throw new VideoImportError("Dán link của một video TikTok hoặc YouTube công khai.", 400);
  }
  if (validVideoUrl(target)) {
    const youtube = resolveYouTubeVideo(target);
    if (youtube) return youtube;
  }

  for (let hop = 0; hop <= 3; hop++) {
    if (!validVideoUrl(target)) break;

    const video = /^\/(@[a-z0-9_.-]+\/video\/(\d{10,24}))\/?$/i.exec(target.pathname);
    if (video && tiktokHosts.has(target.hostname)) {
      return { source: "tiktok", id: video[2], url: "https://www.tiktok.com/" + video[1] };
    }

    const isShortLink = tiktokShortHosts.has(target.hostname) && /^\/[a-z0-9_-]+\/?$/i.test(target.pathname);
    const isShareLink = tiktokHosts.has(target.hostname) && /^\/t\/[a-z0-9_-]+\/?$/i.test(target.pathname);
    if (hop === 3 || !(isShortLink || isShareLink)) break;

    target.search = "";
    target.hash = "";
    try {
      const response = await fetch(target, { redirect: "manual", signal: AbortSignal.timeout(8_000) });
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (![301, 302, 303, 307, 308].includes(response.status) || !location) {
        throw new Error("Missing TikTok redirect");
      }
      target = new URL(location, target);
    } catch {
      throw new VideoImportError("Không mở được link rút gọn. Hãy thử link đầy đủ của video TikTok.", 422);
    }
  }

  throw new VideoImportError("Link phải trỏ đến một video TikTok, YouTube hoặc YouTube Shorts công khai.", 400);
}

export async function importVideoAudio(input: string) {
  const source = await resolveVideo(input);
  const platform = VIDEO_SOURCES[source.source];
  const youtube = source.source === "youtube";
  const id = source.source + "_" + source.id;
  const localPath = "tiktok-music/audio/" + id + ".mp3";
  const destination = path.join(audioDir, id + ".mp3");
  const findImported = (item: { id: string; source?: string }): item is ImportedMusicTrack =>
    item.id === id && item.source === source.source;

  const existing = (await readMusicHistory()).find(findImported);
  if (existing) {
    const available = await fs.stat(destination).catch(() => null);
    if (available?.isFile() && available.size > 0) return existing;
  }

  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "studio-import-"));
  try {
    let metadata: z.infer<typeof sourceInfo>;
    try {
      const portable = path.join(localTools, "yt-dlp.exe");
      const command = process.platform === "win32" && env.YTDLP_PATH === "yt-dlp" && await isFile(portable)
        ? portable : env.YTDLP_PATH;
      const format = youtube
        ? "bestaudio[protocol=https]/best[acodec!=none][protocol=https]"
        : "best[acodec!=none][protocol=https]/bestaudio[protocol=https]";
      const result = await run(command, [
        "--ignore-config", "--no-plugin-dirs", "--no-playlist", "--use-extractors", youtube ? "Youtube" : "TikTok",
        ...(youtube ? ["--js-runtimes", "node:" + process.execPath] : []),
        "--socket-timeout", "12", "--retries", "1", "--extractor-retries", "0",
        "--max-filesize", "100M", "--no-progress", "--dump-single-json", "--no-simulate",
        "--format", format,
        "--output", path.join(temp, "source.%(ext)s"), "--", source.url,
      ], { timeout: 55_000, maxBuffer: 6 * 1024 * 1024, windowsHide: true });
      metadata = sourceInfo.parse(JSON.parse(result.stdout));
      if (metadata.id !== source.id) throw new Error("Unexpected video ID");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new VideoImportError("Thiếu yt-dlp. Đặt YTDLP_PATH trỏ đến yt-dlp trên máy chủ.", 503);
      }
      const stderr = (error as { stderr?: string }).stderr ?? "";
      if (/HTTP Error 429|IP address is blocked|Sign in to confirm|login required|private video/i.test(stderr)) {
        throw new VideoImportError(platform + " đang giới hạn truy cập video này từ máy chủ. Hãy thử video công khai khác.", 422);
      }
      throw new VideoImportError("Không tải được âm thanh từ " + platform + ". Kiểm tra video công khai và thử lại.", 422);
    }

    const downloaded = (await fs.readdir(temp)).find((name) => /^source\.(mp4|m4a|webm|mov|mp3|aac|opus|ogg)$/i.test(name));
    const video = downloaded ? path.join(temp, downloaded) : null;
    if (!video || (await fs.stat(video)).size > maxBytes) {
      throw new VideoImportError("Không có tệp âm thanh trong giới hạn 100 MB.", 422);
    }

    const output = path.join(temp, "audio.mp3");
    try {
      await run(await resolveMusicFfmpeg(), [
        "-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file",
        "-i", video, "-map", "0:a:0", "-vn", "-sn", "-dn",
        "-c:a", "libmp3lame", "-q:a", "2", "-f", "mp3", output,
      ], { timeout: 35_000, windowsHide: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new VideoImportError("Thiếu FFmpeg. Kiểm tra FFMPEG_PATH trên máy chủ.", 503);
      }
      throw new VideoImportError("Không tách được âm thanh từ video này.", 422);
    }

    const buffer = await fs.readFile(output);
    if (buffer.length < 1024) throw new VideoImportError("Video không có âm thanh đủ để nhập.", 422);

    const track: ImportedMusicTrack = {
      id,
      source: source.source,
      sourceUrl: source.url,
      title: metadata.title?.trim().slice(0, 120) || "Âm thanh " + platform,
      artist: metadata.uploader?.trim().slice(0, 80) || platform,
      duration: metadata.duration ?? null,
      audioUrl: "/api/media/file/" + localPath,
      localPath,
      coverUrl: "",
      storageProvider: "LOCAL",
      createdAt: new Date().toISOString(),
    };

    const tracks = await updateMusicHistory(async (items) => {
      const saved = items.find(findImported);
      if (saved && !existing) return items;
      await writeFileAtomic(destination, buffer);
      return [track, ...items.filter((item) => item.id !== id)];
    });
    return tracks.find(findImported) ?? track;
  } finally {
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}
