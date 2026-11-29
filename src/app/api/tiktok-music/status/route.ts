import { NextRequest, NextResponse } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import { downloadFalMedia, falFailure, formatFalError, musicQueueUrl, sanitizeFalKey } from "@/modules/tiktok-music/fal";
import { audioDir, idPattern, jobsDir, readJson, readMusicHistory, updateMusicHistory, writeFileAtomic, type MusicJob } from "@/modules/tiktok-music/storage";
import { isImportedMusicTrack, type GeneratedMusicTrack, type MusicTrackRecord } from "@/modules/tiktok-music/presets";

export const maxDuration = 120;

export async function GET(req: NextRequest) {
  const jobId = req.nextUrl.searchParams.get("jobId") ?? "";
  if (!idPattern.test(jobId)) {
    return NextResponse.json({ success: false, error: "Mã yêu cầu không hợp lệ." }, { status: 400 });
  }

  const jobFile = path.join(jobsDir, jobId + ".json");
  try {
    const trackMatchesJob = (track: MusicTrackRecord) => !isImportedMusicTrack(track) && track.jobId === jobId;
    const saved = (await readMusicHistory()).find(trackMatchesJob);
    if (saved) return NextResponse.json({ success: true, isCompleted: true, track: saved });

    const job = await readJson<MusicJob>(jobFile);
    if (!job) {
      return NextResponse.json({ success: false, isCompleted: true, error: "Không tìm thấy yêu cầu tạo nhạc." }, { status: 404 });
    }

    const falKey = sanitizeFalKey(req.headers.get("x-fal-key"));
    if (!falKey) {
      return NextResponse.json({ success: false, error: "Cần khóa Fal.ai để kiểm tra tiến trình." }, { status: 400 });
    }

    const options = { headers: { Authorization: "Key " + falKey }, redirect: "error" as const, signal: AbortSignal.timeout(30_000) };
    const resultUrl = musicQueueUrl(job.engine, jobId);
    const statusRes = await fetch(resultUrl + "/status", options);
    const status = await statusRes.json().catch(() => ({}));
    if ([404, 410].includes(statusRes.status)) {
      await fs.rm(jobFile, { force: true });
      return NextResponse.json({ success: false, isCompleted: true, error: "Yêu cầu tạo nhạc đã hết hạn trên Fal.ai." }, { status: 404 });
    }
    if (!statusRes.ok) {
      const failure = falFailure(status, statusRes.status, "Không thể kiểm tra tiến trình từ Fal.ai.");
      return NextResponse.json({ success: false, error: failure.error }, { status: failure.status });
    }

    if (status.status === "IN_QUEUE" || status.status === "IN_PROGRESS") {
      return NextResponse.json({ success: true, isCompleted: false, status: status.status });
    }

    if (status.error || status.status === "FAILED") {
      await fs.rm(jobFile, { force: true });
      return NextResponse.json(
        { success: false, isCompleted: true, error: formatFalError(status, "Fal.ai không thể tạo bài nhạc này.") },
        { status: 502 }
      );
    }

    if (status.status !== "COMPLETED") throw new Error("Fal.ai trả về trạng thái không xác định.");
    const resultRes = await fetch(resultUrl, options);
    const result = await resultRes.json().catch(() => ({}));
    if (!resultRes.ok) {
      const isCompleted = [404, 410, 422].includes(resultRes.status);
      if (isCompleted) await fs.rm(jobFile, { force: true });
      const failure = falFailure(result, resultRes.status, "Không thể lấy kết quả từ Fal.ai.");
      return NextResponse.json({ success: false, isCompleted, error: failure.error }, { status: failure.status });
    }

    const remoteAudio = result.audio;
    const { buffer, contentType } = await downloadFalMedia(remoteAudio?.url, 64 * 1024 * 1024);
    const mime = String(remoteAudio?.content_type || contentType || "");
    const ext = mime.includes("flac") ? ".flac" : mime.includes("wav") || job.engine === "ace-step" && !mime.includes("mpeg") ? ".wav" : ".mp3";
    const id = "music_" + jobId;
    const filename = id + ext;
    const localPath = "tiktok-music/audio/" + filename;
    const track: GeneratedMusicTrack = {
      id,
      jobId,
      title: job.title,
      artist: job.artist,
      engine: job.engine,
      presetId: job.presetId,
      stylePrompt: job.stylePrompt,
      lyrics: job.lyrics,
      instrumental: job.instrumental,
      duration: job.engine === "ace-step" ? job.duration : null,
      coverUrl: job.coverUrl,
      audioUrl: "/api/media/file/" + localPath,
      localPath,
      storageProvider: "LOCAL",
      createdAt: new Date().toISOString(),
    };

    const savedTracks = await updateMusicHistory(async (items) => {
      if (items.some(trackMatchesJob)) return items;
      await writeFileAtomic(path.join(audioDir, filename), buffer);
      return [track, ...items];
    });
    await fs.rm(jobFile, { force: true });

    return NextResponse.json({ success: true, isCompleted: true, track: savedTracks.find(trackMatchesJob) ?? track });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Không thể kiểm tra tiến trình tạo nhạc." },
      { status: 502 }
    );
  }
}
