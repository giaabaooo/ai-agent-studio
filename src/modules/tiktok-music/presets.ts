export type MusicEngine = "minimax-v2" | "ace-step";

export interface MusicPreset {
  id: string;
  name: string;
  category: string;
  description: string;
  defaultTitle: string;
  stylePrompt: string;
  aceTags: string;
  bpm: string;
  accentFrom: string;
  accentTo: string;
  sampleLyrics: string;
}

interface StoredMusicTrack {
  id: string;
  title: string;
  artist: string;
  duration: number | null;
  audioUrl: string;
  localPath: string;
  coverUrl: string;
  storageProvider: "CLOUDINARY" | "LOCAL";
  cloudinaryPublicId?: string;
  createdAt: string;
}

export interface GeneratedMusicTrack extends StoredMusicTrack {
  source?: "ai";
  jobId: string;
  engine: MusicEngine;
  presetId: string;
  stylePrompt: string;
  lyrics: string;
  instrumental: boolean;
}

export interface ImportedMusicTrack extends StoredMusicTrack {
  source: VideoSource;
  sourceUrl: string;
}

export type MusicTrackRecord = GeneratedMusicTrack | ImportedMusicTrack;
export type VideoSource = "tiktok" | "youtube";

export const VIDEO_SOURCES: Record<VideoSource, string> = { tiktok: "TikTok", youtube: "YouTube" };

export function isImportedMusicTrack(track: MusicTrackRecord): track is ImportedMusicTrack {
  return track.source === "tiktok" || track.source === "youtube";
}

export const MUSIC_PRESETS: Record<string, MusicPreset> = {
  vpop_ballad: {
    id: "vpop_ballad",
    name: "V-Pop Ballad Tâm Trạng",
    category: "Story / Tâm Sự",
    description: "Piano sâu lắng kết hợp giọng hát truyền cảm, cực hợp video quote & đêm khuya TikTok.",
    defaultTitle: "Phố Mưa Đêm Nay",
    stylePrompt:
      "Vietnamese V-Pop emotional ballad, warm expressive female vocal, soft grand piano, gentle cello strings, modern pop drum build-up in chorus, 78 BPM, studio quality",
    aceTags: "vpop, ballad, emotional, piano, strings, soft vocal, melancholic, 78 bpm",
    bpm: "78 BPM",
    accentFrom: "#ec4899",
    accentTo: "#8b5cf6",
    sampleLyrics: `[Intro]
(Soft piano melody)

[Verse]
Ánh đèn phố khuya hắt qua ô cửa nhỏ
Giọt mưa rơi chậm trên con đường quen
Bao câu hứa cũ nay trôi theo làn gió
Chỉ còn lại anh giữa đêm dài lặng im

[Chorus]
Nếu thời gian có thể quay ngược một giây
Anh sẽ giữ chặt đôi tay em đừng buông
Dẫu biết mai này hai ta hai phương trời
Trong tim vẫn nhớ nụ cười ngày hôm qua

[Outro]
(Fade out with gentle piano)`,
  },
  vinahouse_remix: {
    id: "vinahouse_remix",
    name: "Vinahouse / Remix Trend",
    category: "Biến Hình / Dance",
    description: "Bass căng nảy nhịp 136 BPM, drop bùng nổ hợp video nhảy trend & biến hình TikTok.",
    defaultTitle: "Đêm Nay Quẩy Hết Mình",
    stylePrompt:
      "Vietnamese EDM club remix, energetic Vinahouse dance beat, punchy sub-bass drop, bright synth lead, catchy upbeat female vocal hook, 136 BPM, club festival mix",
    aceTags: "vinahouse, edm, remix, dance, punchy bass, synth lead, energetic, 136 bpm",
    bpm: "136 BPM",
    accentFrom: "#f43f5e",
    accentTo: "#f59e0b",
    sampleLyrics: `[Intro]
(Rising synth build up)

[Verse]
Đèn neon sáng rực giữa màn đêm
Nhịp tim đập nhanh theo từng bước chân
Quên hết âu lo sau lưng ngày dài
Hòa mình vào tiếng nhạc đang vang lên

[Chorus]
Đưa tay lên cao theo nhịp bass đêm nay
Xoay vòng thật nhanh giữa ánh sáng rực rỡ
Không cần suy nghĩ cứ cháy hết mình thôi
Cả thế giới này đang xoay cùng chúng ta`,
  },
  lofi_chill: {
    id: "lofi_chill",
    name: "Lofi Chill Đêm Khuya",
    category: "Chill / Học Tập",
    description: "Nhịp nhẹ thư giãn với tiếng mưa và electric piano, hợp làm video chill & aesthetic.",
    defaultTitle: "Góc Quán Nhỏ Ngày Mưa",
    stylePrompt:
      "Chill Lofi hip-hop, warm Rhodes electric piano, subtle vinyl crackle, soft rain ambience, mellow dusty boom-bap drums, soothing intimate vocal, 82 BPM",
    aceTags: "lofi, chill, rhodes piano, vinyl crackle, rain, mellow beat, relaxing, 82 bpm",
    bpm: "82 BPM",
    accentFrom: "#06b6d4",
    accentTo: "#6366f1",
    sampleLyrics: `[Intro]
(Soft rain and warm electric piano)

[Verse]
Ly cà phê ấm bên khung cửa sổ mờ sương
Ngoài kia phố vắng chỉ còn tiếng mưa rơi
Mở trang sách cũ nghe lòng nhẹ tênh trôi
Một buổi tối bình yên riêng mình ta thôi

[Chorus]
Chậm lại một nhịp giữa dòng đời vội vã
Nghe gió khẽ hát qua mái hiên nhà
Mọi chuyện rồi cũng sẽ nhẹ nhàng qua
Khi lòng mình biết tự mỉm cười an yên`,
  },
  rap_melodic: {
    id: "rap_melodic",
    name: "Rap Melodic / Storytelling",
    category: "Vlog / Tự Sự",
    description: "Flow mượt kết hợp 808 ấm và hook bắt tai, hợp video kể chuyện / review / động lực.",
    defaultTitle: "Đi Từ Số Không",
    stylePrompt:
      "Modern Vietnamese melodic rap and R&B trap, smooth auto-tuned male vocal flow, deep 808 bass, atmospheric guitar loop, crisp hi-hats, 96 BPM",
    aceTags: "melodic rap, trap, rnb, 808 bass, guitar loop, smooth flow, 96 bpm",
    bpm: "96 BPM",
    accentFrom: "#a855f7",
    accentTo: "#3b82f6",
    sampleLyrics: `[Verse]
Bắt đầu từ căn phòng nhỏ đèn vàng vẫn sáng lúc hai giờ đêm
Bao lần vấp ngã tự nhủ lòng không được phép quên
Từng bước đi chậm mà chắc qua bao ngày giông bão
Biến những lời nghi ngờ thành động lực vươn cao

[Chorus]
Không cần phải nói quá nhiều cứ để thành quả lên tiếng
Từ con số không hôm nay viết tiếp trang mới riêng mình
Giữ vững niềm tin dù con đường trước mắt còn xa
Ánh sáng cuối đường hầm đang chờ đón chúng ta`,
  },
  acoustic_indie: {
    id: "acoustic_indie",
    name: "Acoustic Indie Quán Cà Phê",
    category: "Lifestyle / Travel",
    description: "Guitar mộc ấm áp, nhẹ nhàng tươi sáng, cực hợp vlog du lịch, Đà Lạt, cà phê.",
    defaultTitle: "Nắng Sớm Đà Lạt",
    stylePrompt:
      "Warm acoustic indie folk pop, fingerstyle acoustic guitar, soft cajon percussion, gentle airy vocal harmonies, sunny morning coffee shop vibe, 98 BPM",
    aceTags: "acoustic, indie folk, guitar, warm, sunny, coffee shop, gentle vocal, 98 bpm",
    bpm: "98 BPM",
    accentFrom: "#10b981",
    accentTo: "#14b8a6",
    sampleLyrics: `[Verse]
Sáng nay thức dậy thấy nắng len qua rèm
Hương thông thoảng nhẹ trong làn sương mai
Khoác chiếc áo mỏng bước xuống phố quen
Nghe bình minh khẽ gọi tên ngày mới

[Chorus]
Đi cùng nhau qua những cung đường đầy hoa
Lưu giữ thanh xuân trong từng khung hình nhỏ
Chỉ cần có gió có nắng và tiếng cười vang
Thế giới rộng lớn hóa dịu dàng biết bao`,
  },
  phonk_gym: {
    id: "phonk_gym",
    name: "Phonk / Edit Giật CapCut",
    category: "Edit / Gym / Xe",
    description: "Cowbell đặc trưng + bass 808 cực gắt, sinh ra cho video edit tốc độ, gym, siêu xe.",
    defaultTitle: "Night Velocity 808",
    stylePrompt:
      "Aggressive drift phonk, distorted 808 cowbell melody, heavy saturated sub-bass, fast trap hi-hats, dark energetic gym and car edit anthem, 145 BPM",
    aceTags: "phonk, drift phonk, cowbell, heavy 808, aggressive, gym, dark bass, 145 bpm",
    bpm: "145 BPM",
    accentFrom: "#ef4444",
    accentTo: "#9333ea",
    sampleLyrics: `[inst]`,
  },
};
