import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { env } from "@/lib/env";
import { cloudinaryService } from "@/providers/storage/cloudinary.service";
import { getLocalDanceMediaPath, matchDanceVideoDuration, muxDanceAudio, prepareSeedanceReference, readDanceVideoDuration, saveDanceVideo } from "./output";

const apiUrl = "https://apimaster.ai/v1";
const pendingChecks = new Map<string, Promise<NextResponse>>();

type ApiTask = {
  id?: string;
  task_id?: string;
  status?: string;
  message?: string;
  error?: { message?: string } | string;
};

type SeedanceJob = {
  remoteId: string;
  duration: number;
  referenceDuration?: number;
  referencePath?: string;
  temporaryVideoId?: string;
  characterImage: string;
  audioPath?: string;
  mode: string;
  presetId: string;
};

function errorResponse(error: string, status: number) {
  return NextResponse.json({ success: false, error }, { status });
}

function getDancePath(...parts: string[]) {
  return path.join(process.cwd(), "media", "tiktok-dance", ...parts);
}

async function requestApi(suffix: string, body?: object, idempotencyKey?: string) {
  const multipart = body instanceof FormData;
  return fetch(apiUrl + suffix, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${env.APIMASTER_API_KEY.trim()}`,
      ...(body && !multipart ? { "Content-Type": "application/json" } : {}),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: multipart ? body : body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(60000),
  });
}

function taskError(task: ApiTask | null, fallback: string) {
  const message = (typeof task?.error === "string" ? task.error : task?.error?.message) || task?.message;
  return message?.replaceAll(env.APIMASTER_API_KEY.trim(), "[API key đã ẩn]") || fallback;
}

async function uploadCharacter(source: string) {
  if (/^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//.test(source)) return source;
  const filename = await getLocalDanceMediaPath(source);
  const extension = path.extname(filename).toLowerCase();
  const type = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" }[extension];
  const stat = await fs.stat(filename);
  if (!type || !stat.isFile() || stat.size > 20 * 1024 * 1024) {
    throw new Error("Hãy chọn ảnh PNG, JPG hoặc WebP tối đa 20 MB.");
  }
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(await fs.readFile(filename))], { type }), path.basename(filename));
  const upload = await requestApi("/uploads/images", form);
  const data = await upload.json().catch(() => null);
  if (!upload.ok || typeof data?.url !== "string" || !data.url.startsWith("https://")) {
    throw new Error(taskError(data, "Không thể tải ảnh nhân vật lên APIMaster."));
  }
  return data.url as string;
}

export async function submitSeedance(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt || prompt.length > 2500) return errorResponse("Nhập mô tả video từ 1 đến 2.500 ký tự.", 400);
  if (!env.APIMASTER_API_KEY.trim()) return errorResponse("Chưa cấu hình APIMASTER_API_KEY trong .env.local.", 400);
  const image = typeof body.characterImageRelPath === "string" ? body.characterImageRelPath : "";
  if (!image) return errorResponse("Hãy chọn ảnh nhân vật.", 400);
  const mode = body.mode === "reference_video" ? "reference_video" : "preset";
  const presetId = typeof body.presetId === "string" ? body.presetId : "Seedance Mini";
  let duration = Number(body.duration);
  let referenceDuration: number | undefined;
  let referencePath: string | undefined;
  let audioPath: string | undefined;

  try {
    if (mode === "reference_video") {
      if (typeof body.referenceVideoRelPath !== "string" || !body.referenceVideoRelPath) {
        return errorResponse("Hãy tải video mẫu lên trước.", 400);
      }
      referencePath = await getLocalDanceMediaPath(body.referenceVideoRelPath, "tiktok-dance/references");
      referenceDuration = await readDanceVideoDuration(referencePath);
      if (referenceDuration < 4 || referenceDuration > 15) {
        const length = referenceDuration.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
        const action = referenceDuration > 15 && referenceDuration <= 30
          ? "Chọn Kling AI để giữ toàn bộ video hoặc dùng mẫu tối đa 15 giây cho Seedance."
          : "Hãy chọn video mẫu dài từ 4 đến 15 giây.";
        return NextResponse.json({
          success: false,
          error: `Video mẫu dài ${length} giây. ${action}`,
          canUseKling: referenceDuration > 15 && referenceDuration <= 30,
        }, { status: 400 });
      }
      duration = Math.ceil(referenceDuration);
      if (!await cloudinaryService.isConfigured()) {
        return errorResponse("Cần cấu hình Cloudinary để gửi video mẫu cho Seedance Mini.", 400);
      }
    }
    if (body.audioRelPath) {
      if (typeof body.audioRelPath !== "string") return errorResponse("Tệp âm thanh không hợp lệ.", 400);
      audioPath = await getLocalDanceMediaPath(body.audioRelPath, "tiktok-dance/audio");
    }
  } catch {
    return errorResponse("Không đọc được video mẫu hoặc tệp âm thanh đã chọn.", 400);
  }
  if (!Number.isInteger(duration) || duration < 4 || duration > 15) {
    return errorResponse("Seedance Mini hỗ trợ thời lượng từ 4 đến 15 giây.", 400);
  }

  const jobId = `dance_seedance_${randomUUID()}`;
  let temporaryVideoId: string | undefined;
  let submissionStarted = false;
  try {
    const jobsDir = getDancePath("jobs");
    await fs.mkdir(jobsDir, { recursive: true });
    const imageUrl = await uploadCharacter(image);
    let videoUrl: string | undefined;
    if (referencePath && referenceDuration) {
      const source = await prepareSeedanceReference(referencePath, referenceDuration);
      const uploaded = await cloudinaryService.uploadBuffer(source, "video/mp4", "tiktok_dance/seedance_references", `${jobId}.mp4`);
      temporaryVideoId = uploaded.publicId;
      videoUrl = uploaded.secureUrl;
    }
    submissionStarted = true;
    const response = await requestApi("/videos/generations", {
      model: "seedance-2.0-mini",
      prompt: videoUrl
        ? `Apply the choreography and timing from the reference video to the character in the reference image. Preserve this character's appearance. ${prompt}`
        : `Animate the character from the reference image while preserving their appearance. ${prompt}`,
      duration,
      resolution: "720p",
      aspect_ratio: "9:16",
      generate_audio: !audioPath && !videoUrl,
      image_urls: [imageUrl],
      ...(videoUrl ? { video_urls: [videoUrl] } : {}),
    }, jobId);
    const result: (ApiTask & { code?: number | string; data?: ApiTask[] }) | null = await response.json().catch(() => null);
    if (!response.ok || (result?.code != null && Number(result.code) !== 200)) {
      if (temporaryVideoId && response.status < 500) await deleteTemporaryVideo(temporaryVideoId);
      return errorResponse(taskError(result, `APIMaster từ chối tác vụ Seedance (HTTP ${response.status}).`), response.ok ? 502 : response.status);
    }
    const task = result?.data?.[0] || result;
    const remoteId = task?.task_id || task?.id;
    if (typeof remoteId !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(remoteId)) {
      return errorResponse("APIMaster chưa trả về mã tác vụ. Hãy kiểm tra lịch sử APIMaster trước khi gửi lại để tránh tính phí hai lần.", 502);
    }
    const job: SeedanceJob = {
      remoteId, duration, referenceDuration, referencePath, audioPath, temporaryVideoId, mode, presetId,
      characterImage: image.startsWith("https://") || image.startsWith("/api/media/file/")
        ? image : `/api/media/file/${image.replace(/^\/?media\//, "")}`,
    };
    await fs.writeFile(path.join(jobsDir, `${jobId}.json`), JSON.stringify(job));
    return NextResponse.json({ success: true, job: { jobId, duration: referenceDuration ?? duration } });
  } catch (error) {
    if (submissionStarted) {
      return errorResponse("Chưa xác nhận được tác vụ Seedance. Hãy kiểm tra lịch sử APIMaster trước khi gửi lại để tránh tính phí hai lần.", 502);
    }
    if (temporaryVideoId) await deleteTemporaryVideo(temporaryVideoId);
    return errorResponse(error instanceof Error ? error.message : "Không thể chuẩn bị tệp cho Seedance.", 502);
  }
}

async function deleteTemporaryVideo(publicId: string) {
  await cloudinaryService.deleteResource(publicId, "video").catch(() => false);
}

async function checkJob(jobId: string) {
  const jobPath = getDancePath("jobs", `${jobId}.json`);
  try {
    const rawJob = await fs.readFile(jobPath, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!rawJob) {
      const history = await fs.readFile(getDancePath("history.json"), "utf8").catch(() => "[]");
      const video = (JSON.parse(history) as { id: string }[]).find((item) => item.id === jobId);
      return video
        ? NextResponse.json({ success: true, isCompleted: true, video })
        : errorResponse("Không tìm thấy tác vụ APIMaster.", 404);
    }
    const job: SeedanceJob = JSON.parse(rawJob);
    const isSeedance = jobId.startsWith("dance_seedance_");
    const label = isSeedance ? "Seedance Mini" : "Veo Lite";
    const taskUrl = `/videos/${encodeURIComponent(job.remoteId)}`;
    const response = await requestApi(taskUrl);
    const task: ApiTask | null = await response.json().catch(() => null);
    if (!response.ok || !task) {
      const error = taskError(task, "Không thể đọc trạng thái từ APIMaster.");
      if ([401, 403, 404].includes(response.status)) {
        return NextResponse.json({ success: true, isCompleted: true, error });
      }
      return errorResponse(error, 502);
    }
    if (task.status === "failed" || task.status === "cancelled") {
      if (job.temporaryVideoId) await deleteTemporaryVideo(job.temporaryVideoId);
      return NextResponse.json({
        success: true,
        isCompleted: true,
        error: taskError(task, `APIMaster không tạo được video ${label}.`),
      });
    }
    if (task.status !== "completed" && task.status !== "succeeded") {
      return NextResponse.json({
        success: true,
        isCompleted: false,
        status: ["queued", "submitted", "pending"].includes(task.status || "") ? "IN_QUEUE" : "IN_PROGRESS",
      });
    }

    const content = await requestApi(`${taskUrl}/content`);
    if (!content.ok) return errorResponse("Tải video từ APIMaster thất bại.", 502);
    const mimeType = content.headers.get("content-type")?.split(";")[0];
    if (mimeType !== "video/mp4" && mimeType !== "application/octet-stream") {
      return errorResponse("APIMaster chưa trả về tệp MP4.", 502);
    }
    const outputDir = getDancePath("outputs");
    await fs.mkdir(outputDir, { recursive: true });
    const rawFilename = `${jobId}.mp4`;
    const rawPath = path.join(outputDir, rawFilename);
    await fs.writeFile(rawPath, Buffer.from(await content.arrayBuffer()));
    let filename = rawFilename;
    let duration = job.duration ?? 8;
    let warning: string | undefined;
    const finalFilename = `${jobId}_final.mp4`;
    const finalPath = path.join(outputDir, finalFilename);
    const referenceDuration = job.referenceDuration;
    if (referenceDuration) {
      const audioPath = job.audioPath || job.referencePath;
      try {
        const adjusted = await matchDanceVideoDuration(rawPath, finalPath, referenceDuration, audioPath)
          .catch(() => matchDanceVideoDuration(rawPath, finalPath, referenceDuration));
        if (adjusted) filename = finalFilename;
        duration = referenceDuration;
      } catch {
        warning = "Đã lưu video gốc vì không thể khớp thời lượng mẫu.";
      }
    } else if (job.audioPath) {
      try {
        await muxDanceAudio(rawPath, job.audioPath, finalPath);
        filename = finalFilename;
      } catch {
        warning = "Đã lưu video gốc vì không thể ghép nhạc.";
      }
    }
    if (filename === rawFilename) await fs.unlink(finalPath).catch(() => {});
    const video = await saveDanceVideo({
      id: jobId,
      jobId,
      localPath: `tiktok-dance/outputs/${filename}`,
      characterImage: job.characterImage,
      mode: job.mode || "text_to_video",
      presetId: job.presetId || label,
      provider: isSeedance ? "seedance" : "veo",
      duration,
    });
    if (filename !== rawFilename) await fs.unlink(rawPath).catch(() => {});
    if (job.temporaryVideoId) await deleteTemporaryVideo(job.temporaryVideoId);
    await fs.unlink(jobPath).catch(() => {});
    return NextResponse.json({ success: true, isCompleted: true, video, warning });
  } catch {
    return errorResponse("Không thể kiểm tra hoặc lưu video từ APIMaster.", 502);
  }
}

export async function checkApimasterVideo(req: NextRequest) {
  const jobId = req.nextUrl.searchParams.get("jobId") || "";
  if (!/^dance_(?:seedance|veo)_[a-f0-9-]{36}$/.test(jobId)) return errorResponse("Mã tác vụ APIMaster không hợp lệ.", 400);
  if (!env.APIMASTER_API_KEY.trim()) return errorResponse("Chưa cấu hình APIMASTER_API_KEY trong .env.local.", 400);

  let pending = pendingChecks.get(jobId);
  if (!pending) {
    pending = checkJob(jobId).finally(() => pendingChecks.delete(jobId));
    pendingChecks.set(jobId, pending);
  }
  return (await pending).clone();
}
