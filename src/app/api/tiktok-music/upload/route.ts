import { NextRequest, NextResponse } from "next/server";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { coversDir, writeFileAtomic } from "@/modules/tiktok-music/storage";

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!file || typeof file === "string" || file.size > 10 * 1024 * 1024) {
      return NextResponse.json({ success: false, error: "Chọn ảnh bìa tối đa 10 MB." }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const isJpeg = buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    const isPng = buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isWebp = buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
    const extension = isJpeg ? "jpg" : isPng ? "png" : isWebp ? "webp" : "";
    if (!extension) {
      return NextResponse.json({ success: false, error: "Ảnh bìa cần ở định dạng JPG, PNG hoặc WebP." }, { status: 400 });
    }

    const filename = randomUUID() + "." + extension;
    await writeFileAtomic(path.join(coversDir, filename), buffer);
    const localPath = "tiktok-music/covers/" + filename;
    return NextResponse.json({ success: true, localPath, url: "/api/media/file/" + localPath });
  } catch {
    return NextResponse.json({ success: false, error: "Không thể tải ảnh bìa lên." }, { status: 500 });
  }
}
