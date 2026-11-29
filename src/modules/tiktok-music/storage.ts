import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { env } from "@/lib/env";
import type { GeneratedMusicTrack, MusicTrackRecord } from "./presets";

const root = path.resolve(env.MEDIA_ROOT, "tiktok-music");
export const audioDir = path.join(root, "audio");
export const coversDir = path.join(root, "covers");
export const jobsDir = path.join(root, "jobs");
export const videosDir = path.join(root, "videos");
const historyFile = path.join(root, "history.json");

export const idPattern = /^[a-zA-Z0-9_-]{1,80}$/;
export const coverUrlPattern = /^\/api\/media\/file\/tiktok-music\/covers\/([a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp))$/;
export const audioPathPattern = /^tiktok-music\/audio\/([a-zA-Z0-9_-]+\.(?:mp3|wav|flac))$/;

export type MusicJob = Omit<GeneratedMusicTrack, "id" | "audioUrl" | "localPath" | "storageProvider" | "createdAt" | "cloudinaryPublicId">;

export async function readJson<T>(filename: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(filename, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function writeFileAtomic(filename: string, data: string | Buffer) {
  await fs.mkdir(path.dirname(filename), { recursive: true });
  const temp = path.join(path.dirname(filename), "." + randomUUID() + ".tmp");
  try {
    await fs.writeFile(temp, data);
    await fs.rename(temp, filename);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

export async function readMusicHistory() {
  return (await readJson<MusicTrackRecord[]>(historyFile)) ?? [];
}

let historyWrite = Promise.resolve();

export function updateMusicHistory(update: (items: MusicTrackRecord[]) => MusicTrackRecord[] | Promise<MusicTrackRecord[]>) {
  const operation = historyWrite.then(async () => {
    const items = (await update(await readMusicHistory())).slice(0, 60);
    await writeFileAtomic(historyFile, JSON.stringify(items, null, 2));
    return items;
  });
  historyWrite = operation.then(() => {}, () => {});
  return operation;
}
