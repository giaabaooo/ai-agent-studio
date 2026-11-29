import { NextRequest, NextResponse } from "next/server";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { MUSIC_PRESETS } from "@/modules/tiktok-music/presets";
import { downloadFalMedia, falFailure, sanitizeFalKey } from "@/modules/tiktok-music/fal";
import { coversDir, writeFileAtomic } from "@/modules/tiktok-music/storage";

export const maxDuration = 120;

const inputSchema = z.object({
  title: z.string().trim().max(100).default(""),
  presetId: z.string().default("vpop_ballad"),
  falKey: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const parsed = inputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !Object.hasOwn(MUSIC_PRESETS, parsed.data.presetId)) {
    return NextResponse.json({ success: false, error: "Thông tin ảnh bìa không hợp lệ." }, { status: 400 });
  }

  const { title, presetId, falKey: bodyKey } = parsed.data;
  const falKey = sanitizeFalKey(req.headers.get("x-fal-key") ?? bodyKey);
  if (!falKey) {
    return NextResponse.json({ success: false, error: "Cần khóa Fal.ai để tạo ảnh bìa AI." }, { status: 400 });
  }

  const preset = MUSIC_PRESETS[presetId];
  const prompt = 'Vertical 9:16 music cover art inspired by the theme "' + (title || preset.defaultTitle)
    + '". Music style: ' + preset.stylePrompt
    + ". Expressive cinematography, striking composition, no text, no lettering, no watermark.";
  try {
    const response = await fetch("https://fal.run/fal-ai/flux/schnell", {
      method: "POST",
      headers: { Authorization: "Key " + falKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt,
        image_size: { width: 720, height: 1280 },
        output_format: "jpeg",
        num_images: 1,
        num_inference_steps: 4,
      }),
      signal: AbortSignal.timeout(60_000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const failure = falFailure(data, response.status, "Fal.ai không thể tạo ảnh bìa.");
      return NextResponse.json({ success: false, error: failure.error }, { status: failure.status });
    }

    const { buffer } = await downloadFalMedia(data.images?.[0]?.url, 10 * 1024 * 1024);
    const filename = randomUUID() + ".jpg";
    await writeFileAtomic(path.join(coversDir, filename), buffer);
    return NextResponse.json({ success: true, url: "/api/media/file/tiktok-music/covers/" + filename });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Không thể tạo ảnh bìa AI." },
      { status: 502 }
    );
  }
}
