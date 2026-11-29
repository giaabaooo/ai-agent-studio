import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { env } from "@/lib/env";
import { MUSIC_PRESETS } from "@/modules/tiktok-music/presets";
import { pickLyricTemplate } from "@/modules/tiktok-music/lyric-templates";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) ?? {};
    const presetId = String(body.presetId || "vpop_ballad");
    const language = body.language === "en" ? "en" : "vi";
    const preset = Object.hasOwn(MUSIC_PRESETS, presetId) ? MUSIC_PRESETS[presetId] : MUSIC_PRESETS.vpop_ballad;
    const topic = String(body.topic ?? "").trim().slice(0, 200) || preset.defaultTitle;

    if (env.GEMINI_API_KEY) {
      try {
        const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
        const prompt = `Viết lời một bài hát ngắn chuẩn trend TikTok (khoảng 35-50 giây khi hát) bằng ${
          language === "en" ? "tiếng Anh" : "tiếng Việt"
        }.
Chủ đề: "${topic}"
Phong cách âm nhạc: ${preset.name} (${preset.stylePrompt})

Yêu cầu bắt buộc:
- Chỉ trả về lời bài hát và các thẻ cấu trúc [Intro], [Verse], [Chorus], [Outro] (không giải thích thêm).
- Mỗi đoạn ngắn gọn, vần điệu bắt tai, dễ nhớ, có cao trào ở [Chorus].
- Độ dài 250-900 ký tự.`;

        const resp = await ai.models.generateContent({
          model: env.GEMINI_MODEL || "gemini-2.5-flash",
          contents: prompt,
        });
        const generated = resp.text?.trim();
        if (generated && generated.length >= 20) {
          return NextResponse.json({
            success: true,
            source: "gemini",
            title: topic.slice(0, 48),
            lyrics: generated,
          });
        }
      } catch (geminiErr) {
        console.warn("[TikTok Music] Gemini lyrics fallback:", geminiErr);
      }
    }

    return NextResponse.json({
      success: true,
      source: "template",
      title: topic.slice(0, 48),
      ...pickLyricTemplate(topic, preset.id, language, body.previousTemplateId),
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || "Không thể gợi ý lời bài hát" },
      { status: 500 }
    );
  }
}
