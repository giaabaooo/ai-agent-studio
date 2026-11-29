import { NextRequest, NextResponse } from "next/server";
import { falFailure, sanitizeFalKey } from "@/modules/tiktok-music/fal";

export async function POST(req: NextRequest) {
  const customKey = req.headers.get("x-fal-key");
  const key = sanitizeFalKey(customKey);
  if (!key) {
    return NextResponse.json({ success: false, error: "Chưa có khóa Fal.ai. Nhập khóa bên dưới hoặc đặt FAL_KEY trong .env.local." }, { status: 400 });
  }

  try {
    // The private MiniMax endpoint authenticates GET requests before returning
    // 405. GET does not submit an inference request.
    const response = await fetch("https://fal.run/fal-ai/minimax-music/v2", {
      headers: { Authorization: "Key " + key },
      method: "GET",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 405) {
      return NextResponse.json({ success: true, source: customKey?.trim() ? "session" : "server" });
    }
    const data = await response.json().catch(() => ({}));
    const failure = falFailure(data, response.status, "Không thể xác nhận khóa với Fal.ai.");
    return NextResponse.json({ success: false, error: failure.error }, { status: failure.status });
  } catch {
    return NextResponse.json({ success: false, error: "Chưa kết nối được với Fal.ai để kiểm tra khóa." }, { status: 502 });
  }
}
