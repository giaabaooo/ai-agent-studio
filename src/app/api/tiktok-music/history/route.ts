import { NextRequest, NextResponse } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import { audioDir, audioPathPattern, readMusicHistory, updateMusicHistory } from "@/modules/tiktok-music/storage";

export async function GET() {
  try {
    return NextResponse.json({ success: true, history: await readMusicHistory() });
  } catch {
    return NextResponse.json({ success: false, error: "Không thể đọc lịch sử bài nhạc." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ success: false, error: "Thiếu mã bài nhạc." }, { status: 400 });

  try {
    await updateMusicHistory(async (items) => {
      const track = items.find((item) => item.id === id);
      if (!track) return items;
      if (track.storageProvider === "CLOUDINARY") {
        const { cloudinaryService } = await import("@/providers/storage/cloudinary.service");
        await cloudinaryService.deleteResource(track.cloudinaryPublicId ?? track.audioUrl, "video");
      }
      const audio = audioPathPattern.exec(track.localPath)?.[1];
      if (audio) await fs.rm(path.join(audioDir, audio), { force: true });
      return items.filter((item) => item.id !== id);
    });
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false, error: "Không thể cập nhật lịch sử bài nhạc." }, { status: 500 });
  }
}
