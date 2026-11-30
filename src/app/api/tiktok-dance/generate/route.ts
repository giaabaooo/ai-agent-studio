import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { env } from "@/lib/env";
import { getLocalDanceMediaPath, muxDanceAudio, readDanceVideoDuration, saveDanceVideo } from "@/modules/tiktok-dance/output";
import { GeminiVideoApiError, generateGeminiVideo } from "@/providers/ai/gemini-video";
import fs from "fs/promises";
import { existsSync } from "fs";
import path from "path";
export const maxDuration = 300; // 5 mins

interface DancePreset {
  id: string;
  name: string;
  category: string;
  prompt: string;
  description: string;
}

const DANCE_PRESETS: Record<string, DancePreset> = {
  hip_sway: {
    id: "hip_sway",
    name: "Lắc Hông Quyến Rũ (K-Pop Beat)",
    category: "Dance Trend",
    description: "Nhún nhảy uyển chuyển, lắc hông nhẹ nhàng sang hai bên theo nhịp nhạc, mỉm cười ngọt ngào nhìn camera.",
    prompt:
      "A stunning young Asian woman with long wavy dark hair wearing a black off-shoulder dress performing a smooth, mesmerizing TikTok dance in a luxury modern bedroom. She sways her hips gracefully from side to side to the rhythm, gentle body waves, moving her arms softly, making playful eye contact with a captivating charming smile. Photorealistic human motion, soft cinematic bedroom lighting, 4k 60fps, clean frame.",
  },
  boutique_spin: {
    id: "boutique_spin",
    name: "Xoay Người Tạo Dáng Thời Trang (Shop Boutique)",
    category: "Fashion / Try-on",
    description: "Xoay nhẹ 360 độ khoe trọn vóc dáng và đầm bodycon, vuốt nhẹ lọn tóc, bước lại gần camera tự tin.",
    prompt:
      "A gorgeous Asian fashion influencer posing for a luxury fashion TikTok haul in an elegant suite. She gracefully twirls around 360 degrees to showcase her black off-shoulder mini dress, delicately touches her hair, and steps closer to the camera with a confident radiant smile. Natural dress fabric physics, ultra-realistic body proportions, high definition 4k, vertical 9:16 portrait.",
  },
  cute_bounce: {
    id: "cute_bounce",
    name: "Nhún Nhảy Vũ Đạo Tay Dễ Thương (Cute Choreography)",
    category: "Viral Cute",
    description: "Nhún chân nhịp nhàng, làm động tác tay nhí nhảnh bắt trend (bắn tim, chỉ tay), biểu cảm vui tươi hút view.",
    prompt:
      "A charming beautiful Asian girl doing a viral cute TikTok dance routine in a stylish room. Rhythmic gentle bouncing, playful hand choreography with heart gestures, cheerful radiant facial expressions, sparkling eyes looking at the viewer. Fluid natural movements, sharp focus, cinema quality, 4k.",
  },
  catwalk_strut: {
    id: "catwalk_strut",
    name: "Dáng Đi Catwalk Kiêu Sa & Hất Tóc",
    category: "Glamour",
    description: "Bước đi chậm rãi kiêu kỳ về phía camera, hất nhẹ mái tóc bồng bềnh, dừng lại tạo dáng sang chảnh.",
    prompt:
      "A glamorous Asian model walking slowly towards the camera in a modern penthouse, elegant catwalk strut, subtle hip sway, flipping her wavy dark hair over her shoulder, stopping and posing with a seductive smile. Cinematic luxury atmosphere, pristine human movement, 4k 60fps.",
  },
};

const STRICT_NEGATIVE_PROMPT =
  "text, watermark, logo, subtitles, captions, username, handle, tiktok id, copyright, font, words, letters, brand name, overlays, split screen, low quality, deformed hands, broken fingers, extra limbs, bad anatomy, blur, cartoon, 3d render, doll, static photo";

async function uploadToFalCdn(filePathOrRel: string, falKey: string): Promise<string> {
  let fileBuf: Buffer;
  let filename: string;
  let contentType = "image/jpeg";

  if (filePathOrRel.startsWith("http://") || filePathOrRel.startsWith("https://")) {
    const res = await fetch(filePathOrRel);
    if (!res.ok) throw new Error(`Không thể tải tệp từ URL: ${filePathOrRel}`);
    fileBuf = Buffer.from(await res.arrayBuffer());
    filename = path.basename(new URL(filePathOrRel).pathname) || `file_${Date.now()}.png`;
    contentType = res.headers.get("content-type") || "image/png";
  } else {
    const fullPath = path.isAbsolute(filePathOrRel)
      ? filePathOrRel
      : path.join(process.cwd(), "media", filePathOrRel.replace(/^\/?api\/media\/file\//, ""));
    if (!existsSync(fullPath)) {
      throw new Error(`Không tìm thấy file tại ${fullPath}`);
    }

    fileBuf = await fs.readFile(fullPath);
    filename = path.basename(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    contentType = ext === ".png" ? "image/png" : ext === ".mp4" ? "video/mp4" : "image/jpeg";
  }

  const initRes = await fetch("https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3", {
    method: "POST",
    headers: {
      Authorization: `Key ${falKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      file_name: filename,
      content_type: contentType,
    }),
  });

  if (!initRes.ok) {
    const errData = await initRes.json().catch(() => ({}));
    const detail = typeof errData.detail === "string" ? errData.detail : JSON.stringify(errData);
    if (detail.includes("Exhausted balance") || detail.includes("User is locked")) {
      throw new Error(
        "Tài khoản Fal.ai của bạn đã hết số dư (Exhausted balance). Vui lòng nạp thêm tiền tại https://fal.ai/dashboard/billing hoặc đổi FAL_KEY mới."
      );
    }
    throw new Error(`Upload Fal CDN thất bại: ${detail}`);
  }

  const initData = await initRes.json();
  const putRes = await fetch(initData.upload_url, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: new Uint8Array(fileBuf),
  });

  if (!putRes.ok) {
    throw new Error("PUT file lên Fal CDN thất bại.");
  }

  return initData.file_url;
}

const imageMimeTypes: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};
const maxImageBytes = 10 * 1024 * 1024;

async function readGeminiImage(source: string) {
  if (/^https?:\/\//i.test(source)) {
    const url = new URL(source);
    if (url.origin !== "https://res.cloudinary.com" || !url.pathname.includes("/image/upload/")) {
      throw new Error("Hãy tải ảnh nhân vật lên trước khi tạo video bằng Gemini.");
    }
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15000) });
    const mimeType = response.headers.get("content-type")?.split(";")[0] || "";
    if (!response.ok || !response.body || !Object.values(imageMimeTypes).includes(mimeType)) {
      throw new Error("Không tải được ảnh PNG, JPG hoặc WebP từ Cloudinary.");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > maxImageBytes) throw new Error("Ảnh nhân vật vượt quá 10 MB.");
        chunks.push(chunk.value);
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    return { data: Buffer.concat(chunks).toString("base64"), mime_type: mimeType };
  }

  const filename = await getLocalDanceMediaPath(source);
  const mimeType = imageMimeTypes[path.extname(filename).toLowerCase()];
  const stat = await fs.stat(filename);
  if (!mimeType || !stat.isFile()) throw new Error("Gemini hỗ trợ ảnh PNG, JPG và WebP.");
  if (stat.size > maxImageBytes) throw new Error("Ảnh nhân vật vượt quá 10 MB.");
  return { data: (await fs.readFile(filename)).toString("base64"), mime_type: mimeType };
}

async function generateWithGemini({
  imageSource, presetId, customPrompt, duration, audioSource,
}: {
  imageSource: string;
  presetId: string;
  customPrompt: string;
  duration: number;
  audioSource: string;
}) {
  const image = await readGeminiImage(imageSource);
  const audioPath = audioSource ? await getLocalDanceMediaPath(audioSource, "tiktok-dance/audio") : null;
  const prompt = customPrompt.trim() || DANCE_PRESETS[presetId]?.description || DANCE_PRESETS.hip_sway.description;
  const video = await generateGeminiVideo(
    env.GEMINI_API_KEY.trim(),
    [
      { type: "image", ...image },
      { type: "text", text: `Animate this image as the opening frame of a vertical TikTok dance or fashion clip. Preserve the adult subject's appearance, outfit, and setting. Use smooth, natural movement. Keep on-screen text and graphics out of the shot. Choreography: ${prompt}` },
    ],
    duration
  );
  if (!video) {
    throw new Error("Gemini Omni không trả về video. Hãy thử đổi ảnh hoặc mô tả chuyển động.");
  }

  const id = `dance_gemini_${randomUUID()}`;
  const outputDir = path.join(process.cwd(), "media", "tiktok-dance", "outputs");
  await fs.mkdir(outputDir, { recursive: true });
  const rawPath = path.join(outputDir, `${id}.mp4`);
  await fs.writeFile(rawPath, Buffer.from(video, "base64"));

  let filename = `${id}.mp4`;
  let warning: string | undefined;
  if (audioPath) {
    const muxedPath = path.join(outputDir, `${id}_audio.mp4`);
    try {
      await muxDanceAudio(rawPath, audioPath, muxedPath);
      filename = path.basename(muxedPath);
      await fs.unlink(rawPath).catch(() => {});
    } catch {
      await fs.unlink(muxedPath).catch(() => {});
      warning = "Không ghép được nhạc tải lên. Video vẫn giữ âm thanh Gemini.";
    }
  }

  const record = await saveDanceVideo({
    id, jobId: id, presetId, duration, mode: "preset", provider: "gemini",
    localPath: `tiktok-dance/outputs/${filename}`,
    characterImage: imageSource.startsWith("https://") || imageSource.startsWith("/api/media/file/")
      ? imageSource : `/api/media/file/${imageSource.replace(/^\/?media\//, "")}`,
  });
  return NextResponse.json({ success: true, video: record, warning });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const {
      characterImageRelPath = "tiktok-dance/characters/default_model.png",
      mode = "preset", // "preset" | "reference_video"
      presetId = "hip_sway",
      customPrompt = "",
      referenceVideoRelPath = "",
      audioRelPath = "",
      duration = "10",
    } = body;

    if (body.provider === "gemini") {
      if (mode !== "preset") {
        return NextResponse.json({ success: false, error: "Chọn Kling AI để sao chép chuyển động từ video mẫu." }, { status: 400 });
      }
      if (!env.GEMINI_API_KEY.trim()) {
        return NextResponse.json({ success: false, error: "Chưa cấu hình GEMINI_API_KEY trên máy chủ." }, { status: 400 });
      }
      if (typeof characterImageRelPath !== "string" || typeof presetId !== "string" ||
          typeof customPrompt !== "string" || (audioRelPath && typeof audioRelPath !== "string")) {
        return NextResponse.json({ success: false, error: "Thông tin tạo video Gemini không hợp lệ." }, { status: 400 });
      }
      const seconds = Number(duration);
      if (!Number.isInteger(seconds) || seconds < 3 || seconds > 15) {
        return NextResponse.json({ success: false, error: "Gemini hỗ trợ thời lượng từ 3 đến 15 giây." }, { status: 400 });
      }
      return await generateWithGemini({
        imageSource: characterImageRelPath, presetId, customPrompt,
        duration: seconds,
        audioSource: audioRelPath || "",
      });
    }

    let referencePath: string | undefined;
    let referenceDuration: number | undefined;
    if (mode === "reference_video") {
      if (typeof referenceVideoRelPath !== "string" || !referenceVideoRelPath) {
        return NextResponse.json({ success: false, error: "Hãy tải video mẫu lên trước." }, { status: 400 });
      }
      try {
        referencePath = await getLocalDanceMediaPath(referenceVideoRelPath, "tiktok-dance/references");
        referenceDuration = await readDanceVideoDuration(referencePath);
      } catch {
        return NextResponse.json({ success: false, error: "Không đọc được thời lượng video mẫu. Hãy thử lại với tệp MP4 hoặc MOV." }, { status: 400 });
      }
      if (referenceDuration <= 0 || referenceDuration > 30) {
        return NextResponse.json({ success: false, error: `Video mẫu dài ${referenceDuration} giây. Kling nhận tối đa 30 giây mỗi lượt.` }, { status: 400 });
      }
    }

    const falKey = ((body.falKey as string)?.trim() || env.FAL_KEY)?.trim();
    if (!falKey) {
      return NextResponse.json(
        {
          success: false,
          error: "Chưa cấu hình FAL_KEY. Vui lòng cấu hình FAL_KEY trong file .env.local hoặc nhập trực tiếp trên giao diện.",
        },
        { status: 400 }
      );
    }

    console.log(`[TikTok Dance] Bắt đầu tạo video: mode=${mode}, preset=${presetId}, duration=${duration}`);

    // 1. Upload character image to Fal CDN
    const characterCdnUrl = await uploadToFalCdn(characterImageRelPath, falKey);

    let falModel = "fal-ai/kling-video/v1/standard/image-to-video";
    let payload: Record<string, any> = {
      image_url: characterCdnUrl,
      duration: duration === "5" ? "5" : "10",
      aspect_ratio: "9:16",
      negative_prompt: STRICT_NEGATIVE_PROMPT,
    };

    let referenceAudioSourcePath: string | null = null;

    if (referencePath) {
      referenceAudioSourcePath = referencePath;
      const referenceVideoCdnUrl = await uploadToFalCdn(referencePath, falKey);
      // Kling Motion Control supports reference videos up to 30s
      falModel = "fal-ai/kling-video/v3/standard/motion-control";
      payload = {
        image_url: characterCdnUrl,
        video_url: referenceVideoCdnUrl,
        character_orientation: "video",
        keep_original_sound: true,
        negative_prompt: STRICT_NEGATIVE_PROMPT,
      };
    } else {
      // Preset mode or custom prompt
      const selectedPreset = DANCE_PRESETS[presetId];
      const finalPrompt = customPrompt.trim()
        ? customPrompt.trim()
        : selectedPreset?.prompt || DANCE_PRESETS.hip_sway.prompt;

      payload.prompt = finalPrompt;
    }

    // 2. Submit job to Fal.ai Queue
    console.log(`[TikTok Dance] Submitting to ${falModel}...`);
    const submitRes = await fetch(`https://queue.fal.run/${falModel}`, {
      method: "POST",
      headers: {
        Authorization: `Key ${falKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (!submitRes.ok) {
      const errJson = await submitRes.json().catch(() => ({}));
      const detail = typeof errJson.detail === "string" ? errJson.detail : submitRes.statusText;
      if (detail.includes("Exhausted balance") || detail.includes("User is locked")) {
        throw new Error(
          "Tài khoản Fal.ai của bạn đã hết số dư (Exhausted balance). Vui lòng nạp thêm tiền tại https://fal.ai/dashboard/billing hoặc đổi FAL_KEY mới."
        );
      }
      throw new Error(`Fal API lỗi (${falModel}): ${detail}`);
    }

    const submitData = await submitRes.json();
    const requestId = submitData.request_id;
    const statusUrl =
      submitData.status_url || `https://queue.fal.run/${falModel}/requests/${requestId}/status`;
    const responseUrl =
      submitData.response_url || `https://queue.fal.run/${falModel}/requests/${requestId}`;

    console.log(`[TikTok Dance] Job đã gửi lên Fal Queue thành công: RequestId=${requestId}`);

    // Save job configuration to disk for asynchronous polling
    const jobsDir = path.join(process.cwd(), "media", "tiktok-dance", "jobs");
    await fs.mkdir(jobsDir, { recursive: true });

    const jobData = {
      jobId: requestId,
      falModel,
      statusUrl,
      responseUrl,
      characterImageRelPath,
      referenceAudioSourcePath,
      audioRelPath,
      mode,
      presetId,
      duration: referenceDuration ?? (duration === "5" ? 5 : 10),
      referenceDuration,
      falKey,
      status: "IN_QUEUE",
      createdAt: Date.now(),
    };

    await fs.writeFile(
      path.join(jobsDir, `${requestId}.json`),
      JSON.stringify(jobData, null, 2)
    );

    return NextResponse.json({
      success: true,
      message: "Đã gửi tác vụ tạo video thành công! Bắt đầu dựng hình ảnh...",
      job: {
        jobId: requestId,
        status: "IN_QUEUE",
        falModel,
        duration: jobData.duration,
      },
    });
  } catch (err: any) {
    if (err instanceof GeminiVideoApiError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: err.status }
      );
    }
    console.error("Lỗi tạo video TikTok Dance:", err);
    return NextResponse.json(
      { success: false, error: err.message || "Lỗi tạo video vũ đạo" },
      { status: 500 }
    );
  }
}
