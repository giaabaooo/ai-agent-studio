import fs from "node:fs/promises";
import path from "node:path";
import { env } from "@/lib/env";

export const localTools = path.resolve(".local-tools");

export async function isFile(filename: string) {
  return (await fs.stat(filename).catch(() => null))?.isFile() ?? false;
}

export async function resolveMusicFfmpeg() {
  const localFfmpeg = path.join(localTools, "ffmpeg.exe");
  return process.platform === "win32" && env.FFMPEG_PATH === "ffmpeg" && await isFile(localFfmpeg)
    ? localFfmpeg : env.FFMPEG_PATH;
}
