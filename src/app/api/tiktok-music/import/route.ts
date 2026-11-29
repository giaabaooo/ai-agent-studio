import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { importVideoAudio, VideoImportError } from "@/modules/tiktok-music/import-video";

export const runtime = "nodejs";
export const maxDuration = 120;

const schema = z.object({ url: z.string().trim().min(1).max(2048) });

export async function POST(req: NextRequest) {
  if (!req.headers.get("content-type")?.startsWith("application/json")) {
    return NextResponse.json({ success: false, error: "Yêu cầu cần ở định dạng JSON." }, { status: 415 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Dán link video TikTok hoặc YouTube để lấy âm thanh." }, { status: 400 });
  }

  try {
    const track = await importVideoAudio(parsed.data.url);
    return NextResponse.json({ success: true, track });
  } catch (error) {
    if (error instanceof VideoImportError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error("[TikTok Music] Import failed", error);
    return NextResponse.json({ success: false, error: "Không thể lưu âm thanh vào studio." }, { status: 500 });
  }
}
