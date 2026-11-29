import { NextRequest, NextResponse } from "next/server";
import path from "node:path";
import fs from "node:fs/promises";
import { z } from "zod";
import { MUSIC_PRESETS } from "@/modules/tiktok-music/presets";
import { falFailure, sanitizeFalKey } from "@/modules/tiktok-music/fal";
import { coverUrlPattern, idPattern, jobsDir, writeFileAtomic, type MusicJob } from "@/modules/tiktok-music/storage";

export const maxDuration = 120;

const inputSchema = z.object({
  title: z.string().trim().max(100).default(""),
  artist: z.string().trim().max(80).default(""),
  presetId: z.string().default("vpop_ballad"),
  stylePrompt: z.string().trim().max(300).default(""),
  lyrics: z.string().trim().max(3000).default(""),
  instrumental: z.boolean().default(false),
  engine: z.enum(["minimax-v2", "ace-step"]).default("minimax-v2"),
  duration: z.coerce.number().int().min(10).max(60).default(30),
  coverUrl: z.union([z.literal(""), z.string().regex(coverUrlPattern)]).default(""),
  falKey: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const parsed = inputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !Object.hasOwn(MUSIC_PRESETS, parsed.data.presetId)) {
    return NextResponse.json({ success: false, error: "Thông tin bài nhạc không hợp lệ." }, { status: 400 });
  }

  const input = parsed.data;
  const falKey = sanitizeFalKey(req.headers.get("x-fal-key") ?? input.falKey);
  if (!falKey) {
    return NextResponse.json({ success: false, error: "Thêm FAL_KEY vào .env hoặc nhập khóa Fal.ai trong studio." }, { status: 400 });
  }

  const preset = MUSIC_PRESETS[input.presetId];
  const engine = input.instrumental ? "ace-step" : input.engine;
  const stylePrompt = input.stylePrompt || (engine === "ace-step" ? preset.aceTags : preset.stylePrompt);
  const lyrics = input.instrumental ? "[inst]" : input.lyrics || preset.sampleLyrics;
  if (!input.instrumental && (lyrics.length < 10 || /^\[(inst|instrumental)\]$/i.test(lyrics))) {
    return NextResponse.json({ success: false, error: "Nhập ít nhất 10 ký tự lời bài hát hoặc chọn nhạc không lời." }, { status: 400 });
  }

  const model = engine === "ace-step" ? "fal-ai/ace-step" : "fal-ai/minimax-music/v2";
  const payload = engine === "ace-step"
    ? { tags: stylePrompt, lyrics, duration: input.duration }
    : {
        prompt: stylePrompt.length < 10 ? stylePrompt + ", modern short-form music" : stylePrompt,
        lyrics_prompt: lyrics,
        audio_setting: { format: "mp3", bitrate: 256000, sample_rate: 44100 },
      };

  try {
    await fs.mkdir(jobsDir, { recursive: true });
    const res = await fetch("https://queue.fal.run/" + model, {
      method: "POST",
      headers: { Authorization: "Key " + falKey, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const failure = falFailure(data, res.status, "Fal.ai từ chối yêu cầu tạo nhạc.");
      return NextResponse.json({ success: false, error: failure.error }, { status: failure.status });
    }

    const jobId = data.request_id;
    if (typeof jobId !== "string" || !idPattern.test(jobId)) throw new Error("Fal.ai không trả về mã yêu cầu hợp lệ.");

    const job: MusicJob = {
      jobId,
      engine,
      presetId: preset.id,
      title: input.title || preset.defaultTitle,
      artist: input.artist || "AI Music Studio",
      stylePrompt,
      lyrics,
      instrumental: input.instrumental,
      duration: engine === "ace-step" ? input.duration : null,
      coverUrl: input.coverUrl,
    };
    await writeFileAtomic(path.join(jobsDir, jobId + ".json"), JSON.stringify(job));
    return NextResponse.json({ success: true, job: { jobId, status: "IN_QUEUE" } }, { status: 202 });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Không thể gửi yêu cầu tạo nhạc." },
      { status: 502 }
    );
  }
}
