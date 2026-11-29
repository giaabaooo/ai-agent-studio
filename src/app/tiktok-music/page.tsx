"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import { AudioLines, Disc3, Download, Film, ImagePlus, Link2, LoaderCircle, Music2, Sparkles } from "lucide-react";
import { isImportedMusicTrack, MUSIC_PRESETS, VIDEO_SOURCES, type MusicPreset, type MusicTrackRecord } from "@/modules/tiktok-music/presets";

const api = "/api/tiktok-music";
const pendingJobKey = "tiktok_music_pending_job";
const field = "w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2.5 text-sm text-white outline-none focus:border-fuchsia-400/70";
const panel = "rounded-2xl border border-white/10 bg-[#141322] p-5 sm:p-6";
const secondary = "inline-flex items-center justify-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-sm font-medium text-white hover:bg-white/10 disabled:opacity-50";
const primary = "inline-flex items-center justify-center gap-2 rounded-lg bg-fuchsia-300 px-4 py-2.5 text-sm font-bold text-[#24112e] hover:bg-fuchsia-200 disabled:opacity-50";

type Job = { jobId: string; status: string };
type JobResult = { isCompleted: false; status: string } | { isCompleted: true; track: MusicTrackRecord };

class MusicRequestError extends Error {
  constructor(message: string, readonly isCompleted = false, readonly status = 0) {
    super(message);
  }
}

async function request<T>(route: string, init?: RequestInit): Promise<T> {
  const response = await fetch(api + route, init);
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) {
    throw new MusicRequestError(data?.error || "Không thể kết nối với Music Studio.", data?.isCompleted, response.status);
  }
  return data as T;
}

function falHeaders(key: string) {
  const value = key.trim().replace(/^FAL_KEY\s*=\s*/i, "").replace(/^["']+|["']+$/g, "").replace(/^(Key|Bearer)\s+/i, "").replace(/\s+/g, "");
  return value ? { "x-fal-key": value } : undefined;
}

function post(body: object, falKey = ""): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json", ...falHeaders(falKey) },
    body: JSON.stringify(body),
  };
}

async function uploadCover(file: File) {
  const form = new FormData();
  form.append("file", file);
  return request<{ url: string }>("/upload", { method: "POST", body: form });
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Đã xảy ra lỗi, vui lòng thử lại.";
}

function isFalAuthError(error: unknown) {
  return error instanceof MusicRequestError && [401, 403].includes(error.status);
}

export default function TikTokMusicPage() {
  const [preset, setPreset] = useState(MUSIC_PRESETS.vpop_ballad);
  const [title, setTitle] = useState("");
  const [topic, setTopic] = useState("");
  const [language, setLanguage] = useState("vi");
  const [style, setStyle] = useState("");
  const [lyrics, setLyrics] = useState("");
  const [instrumental, setInstrumental] = useState(false);
  const [duration, setDuration] = useState(30);
  const [cover, setCover] = useState("");
  const [falKey, setFalKey] = useState("");
  const [checkingKey, setCheckingKey] = useState(false);
  const [keyCheck, setKeyCheck] = useState<{ message: string; success: boolean } | null>(null);
  const [busy, setBusy] = useState<"lyrics" | "transcribe" | "cover" | "upload" | "generate" | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [pollError, setPollError] = useState("");
  const [notice, setNotice] = useState("");
  const [previousTemplateId, setPreviousTemplateId] = useState<string | null>(null);
  const [formError, setFormError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [history, setHistory] = useState<MusicTrackRecord[]>([]);
  const [current, setCurrent] = useState<MusicTrackRecord | null>(null);
  const [start, setStart] = useState(0);
  const [length, setLength] = useState(15);
  const [audioSeconds, setAudioSeconds] = useState<number | null>(null);
  const [video, setVideo] = useState<{ trackId: string; url: string } | null>(null);
  const [videoCover, setVideoCover] = useState<{ trackId: string; url: string } | null>(null);
  const [uploadingVideoCover, setUploadingVideoCover] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [renderError, setRenderError] = useState("");
  const [videoLink, setVideoLink] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const [lastImported, setLastImported] = useState<MusicTrackRecord | null>(null);
  const [transcriptionNotice, setTranscriptionNotice] = useState("");
  const [previousLyrics, setPreviousLyrics] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const videoCoverRef = useRef<HTMLInputElement>(null);
  const falSettingsRef = useRef<HTMLDetailsElement>(null);
  const transcriptionTrack = current && isImportedMusicTrack(current) ? current : history.find(isImportedMusicTrack);

  const selectTrack = useCallback((track: MusicTrackRecord) => {
    setCurrent(track);
    setStart(0);
    setAudioSeconds(null);
    setRenderError("");
  }, []);

  const showSavedTrack = useCallback((track: MusicTrackRecord) => {
    selectTrack(track);
    setHistory((items) => [track, ...items.filter((item) => item.id !== track.id)].slice(0, 60));
  }, [selectTrack]);

  useEffect(() => {
    let mounted = true;
    request<{ history: MusicTrackRecord[] }>("/history").then(({ history: items }) => {
      if (!mounted) return;
      setHistory((previous) => [...previous, ...items.filter((track) => !previous.some((item) => item.id === track.id))]);
      setCurrent((track) => track ?? items[0] ?? null);
    }).catch((error) => {
      if (mounted) setHistoryError(errorMessage(error));
    });
    const pending = sessionStorage.getItem(pendingJobKey);
    if (pending) setJob({ jobId: pending, status: "IN_QUEUE" });
    return () => { mounted = false; };
  }, []);

  const jobId = job?.jobId;
  useEffect(() => {
    if (!jobId || pollError) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const data = await request<JobResult>("/status?jobId=" + encodeURIComponent(jobId), {
          signal: controller.signal,
          cache: "no-store",
          headers: falHeaders(falKey),
        });
        if (controller.signal.aborted) return;
        if (data.isCompleted) {
          sessionStorage.removeItem(pendingJobKey);
          setJob(null);
          showSavedTrack(data.track);
        } else {
          setJob({ jobId, status: data.status });
          timer = setTimeout(poll, 4000);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (isFalAuthError(error) && falSettingsRef.current) falSettingsRef.current.open = true;
        if (error instanceof MusicRequestError && error.isCompleted) {
          sessionStorage.removeItem(pendingJobKey);
          setJob(null);
          setFormError(error.message);
        } else {
          setPollError(errorMessage(error));
        }
      }
    };
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [jobId, falKey, pollError, showSavedTrack]);

  function choosePreset(next: MusicPreset) {
    setPreset(next);
    setInstrumental(next.sampleLyrics === "[inst]");
    setStyle("");
    setNotice("");
  }

  async function suggestLyrics() {
    setBusy("lyrics");
    setNotice("");
    setTranscriptionNotice("");
    setPreviousLyrics(null);
    setFormError("");
    try {
      const data = await request<{ lyrics: string; title: string; source: string; templateId?: string }>("/lyrics", post({
        topic: topic.trim() || title.trim() || preset.defaultTitle,
        presetId: preset.id,
        language,
        previousTemplateId,
      }));
      setLyrics(data.lyrics);
      setPreviousTemplateId(data.templateId ?? null);
      if (!title.trim()) setTitle(data.title);
      setNotice(data.source === "gemini" ? "Đã soạn lời bằng Gemini." : "Đã điền lời mẫu theo chủ đề.");
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  async function transcribeLyrics() {
    if (!transcriptionTrack) return;
    setBusy("transcribe");
    setFormError("");
    setNotice("");
    setTranscriptionNotice("");
    try {
      const result = await request<{ lyrics: string; reachedAudioLimit: boolean; truncated: boolean }>(
        "/transcribe", post({ trackId: transcriptionTrack.id })
      );
      setPreviousLyrics(lyrics.trim() ? lyrics : null);
      setLyrics(result.lyrics);
      setInstrumental(false);
      const durationNote = result.reachedAudioLimit ? " Studio xử lý tối đa 120 giây đầu." : "";
      const lengthNote = result.truncated ? " Bản chép được giới hạn ở 3.000 ký tự." : "";
      setTranscriptionNotice("Đã điền bản chép. Nghe lại và chỉnh những chỗ chưa đúng." + durationNote + lengthNote);
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  async function prepareCover(file?: File) {
    setBusy(file ? "upload" : "cover");
    setFormError("");
    try {
      const data = file ? await uploadCover(file) : await request<{ url: string }>(
        "/cover", post({ title: title.trim() || topic.trim(), presetId: preset.id }, falKey)
      );
      setCover(data.url);
    } catch (error) {
      if (isFalAuthError(error) && falSettingsRef.current) falSettingsRef.current.open = true;
      setFormError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("generate");
    setFormError("");
    setPollError("");
    try {
      const data = await request<{ job: Job }>("/generate", post({
        title, presetId: preset.id, stylePrompt: style, lyrics, instrumental, duration, coverUrl: cover,
      }, falKey));
      sessionStorage.setItem(pendingJobKey, data.job.jobId);
      setJob(data.job);
    } catch (error) {
      if (isFalAuthError(error) && falSettingsRef.current) falSettingsRef.current.open = true;
      setFormError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  async function checkFalKey() {
    setCheckingKey(true);
    setKeyCheck(null);
    try {
      const { source } = await request<{ source: "server" | "session" }>("/credentials", post({}, falKey));
      setKeyCheck({ success: true, message: source === "server" ? "MiniMax đã xác thực khóa máy chủ." : "MiniMax đã xác thực khóa của phiên này." });
    } catch (error) {
      setKeyCheck({ success: false, message: errorMessage(error) });
    } finally {
      setCheckingKey(false);
    }
  }

  const coverOverride = videoCover?.trackId === current?.id ? videoCover?.url || "" : "";
  const videoUrl = video?.trackId === current?.id ? video?.url || "" : "";
  const trackSeconds = audioSeconds ?? current?.duration;
  const lastStart = trackSeconds != null ? Math.max(0, (Math.ceil(trackSeconds * 10) - 1) / 10) : undefined;

  async function prepareVideoCover(file: File) {
    if (!current) return;
    setUploadingVideoCover(true);
    setRenderError("");
    try {
      const { url } = await uploadCover(file);
      setVideoCover({ trackId: current.id, url });
      setVideo(null);
    } catch (error) {
      setRenderError(errorMessage(error));
    } finally {
      setUploadingVideoCover(false);
    }
  }

  async function renderVideo() {
    if (!current) return;
    if (lastStart !== undefined && start > lastStart) {
      setRenderError("Mốc bắt đầu phải nằm trước khi âm thanh kết thúc.");
      return;
    }
    setRendering(true);
    setRenderError("");
    try {
      const data = await request<{ videoUrl: string }>("/render", post({
        trackId: current.id, start, length, coverUrl: coverOverride,
      }));
      setVideo({ trackId: current.id, url: data.videoUrl });
    } catch (error) {
      setRenderError(errorMessage(error));
    } finally {
      setRendering(false);
    }
  }

  async function importAudio(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setImporting(true);
    setImportError("");
    setLastImported(null);
    try {
      const { track } = await request<{ track: MusicTrackRecord }>("/import", post({ url: videoLink.trim() }));
      showSavedTrack(track);
      setVideoLink("");
      setLastImported(track);
    } catch (error) {
      setImportError(errorMessage(error));
    } finally {
      setImporting(false);
    }
  }

  const previewCover = current ? coverOverride || current.coverUrl : cover;

  return (
    <div className="mx-auto max-w-7xl space-y-6 text-white">
      <header className="rounded-2xl border border-fuchsia-400/20 bg-gradient-to-r from-[#281839] via-[#1b142f] to-[#141322] p-6 sm:p-8">
        <div className="flex items-center gap-3">
          <span className="rounded-xl bg-fuchsia-300/15 p-3 text-fuchsia-200"><AudioLines size={25} /></span>
          <h1 className="text-2xl font-bold tracking-tight sm:text-4xl">TikTok Music Studio</h1>
        </div>
        <p className="mt-3 text-sm text-[#d4c6e4] sm:text-base">Tạo nhạc AI, chọn đoạn bắt tai và xuất video dọc cho TikTok.</p>
      </header>

      <form onSubmit={importAudio} className={panel + " space-y-3"}>
        <h2 className="text-lg font-semibold">Lấy âm thanh từ TikTok hoặc YouTube</h2>
        <p className="text-sm text-[#c8bbd6]">Hỗ trợ YouTube Shorts. MP3 giữ cả nhạc nền và lời thoại của video nếu có.</p>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="flex-1 space-y-1.5 text-sm">Link video công khai
            <input type="url" required maxLength={2048} className={field} value={videoLink}
              disabled={importing} onChange={(event) => setVideoLink(event.target.value)}
              placeholder="Dán link TikTok, YouTube hoặc Shorts" />
          </label>
          <button type="submit" className={primary + " min-h-[42px]"} disabled={importing || rendering}>
            {importing ? <LoaderCircle size={17} className="animate-spin" /> : <Link2 size={17} />}
            {importing ? "Đang tách âm thanh…" : "Lấy âm thanh"}
          </button>
        </div>
        {importError && <p role="alert" className="text-sm text-rose-300">{importError}</p>}
        {lastImported && <div className="flex flex-wrap items-center gap-2">
          <p role="status" className="text-sm text-fuchsia-200">Đã lưu âm thanh.</p>
          <a href="#music-video-preview" className={secondary} onClick={() => selectTrack(lastImported)}><Film size={16} /> Xuất video từ âm thanh này</a>
        </div>}
      </form>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <form onSubmit={generate} className="space-y-5">
          <section className={panel}>
            <h2 className="text-lg font-semibold">Phong cách nhạc</h2>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {Object.values(MUSIC_PRESETS).map((option) => (
                <button
                  type="button" key={option.id} aria-pressed={preset.id === option.id}
                  onClick={() => choosePreset(option)}
                  className={"flex items-center gap-3 rounded-xl border px-3 py-3 text-left transition-colors " + (preset.id === option.id
                    ? "border-fuchsia-300/70 bg-fuchsia-300/10"
                    : "border-white/10 bg-black/15 hover:border-white/30")}
                >
                  <span className="shrink-0 rounded-lg p-2 text-white" style={{ background: "linear-gradient(135deg, " + option.accentFrom + ", " + option.accentTo + ")" }}>
                    <Music2 size={17} aria-hidden="true" />
                  </span>
                  <span><span className="block text-sm font-semibold">{option.name}</span><span className="mt-0.5 block text-xs text-[#c8bbd6]">{option.bpm} · {option.category}</span></span>
                </button>
              ))}
            </div>
            <p className="mt-3 text-sm text-[#c8bbd6]">{preset.description}</p>
          </section>

          <section className={panel + " space-y-4"}>
            <h2 className="text-lg font-semibold">Soạn bài nhạc</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-sm">Tên bài hát
                <input className={field} placeholder={preset.defaultTitle} maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <label className="space-y-1.5 text-sm">Kiểu bài nhạc
                <select className={field + " bg-[#171323]"} value={instrumental ? "instrumental" : "vocal"} onChange={(e) => setInstrumental(e.target.value === "instrumental")}>
                  <option value="vocal">Có lời</option><option value="instrumental">Không lời</option>
                </select>
              </label>
            </div>
            <label className="block space-y-1.5 text-sm">Mô tả âm thanh
              <textarea className={field + " resize-y"} rows={2} maxLength={300} value={style} placeholder={instrumental ? preset.aceTags : preset.stylePrompt} onChange={(e) => setStyle(e.target.value)} />
            </label>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={secondary} disabled={!!busy || !transcriptionTrack} onClick={() => void transcribeLyrics()}>
                  {busy === "transcribe" ? <LoaderCircle size={16} className="animate-spin" /> : <AudioLines size={16} />}
                  {busy === "transcribe" ? "Đang chép lời…" : "Chép lời từ video vừa nhập"}
                </button>
                {previousLyrics !== null && <button type="button" className={secondary} disabled={!!busy} onClick={() => {
                  setLyrics(previousLyrics);
                  setPreviousLyrics(null);
                  setTranscriptionNotice("");
                }}>Khôi phục lời trước</button>}
              </div>
              <p className="break-words text-xs text-[#c8bbd6]">{transcriptionTrack ? "Nguồn: " + transcriptionTrack.title : "Nhập một video TikTok hoặc YouTube để chép lời."}</p>
              {transcriptionNotice && <p role="status" className="text-sm text-fuchsia-200">{transcriptionNotice}</p>}
            </div>
            {instrumental ? (
              <label className="block max-w-56 space-y-1.5 text-sm">Thời lượng nhạc nền
                <select className={field + " bg-[#171323]"} value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                  {[15, 30, 45, 60].map((seconds) => <option key={seconds} value={seconds}>{seconds} giây</option>)}
                </select>
              </label>
            ) : (
              <>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="min-w-40 flex-1 space-y-1.5 text-sm">Chủ đề để viết lời
                    <input className={field} placeholder="Ví dụ: chạy xe qua phố đêm" value={topic} maxLength={200} onChange={(e) => setTopic(e.target.value)} />
                  </label>
                  <label className="space-y-1.5 text-sm">Ngôn ngữ
                    <select className={field + " bg-[#171323]"} value={language} onChange={(e) => setLanguage(e.target.value)}>
                      <option value="vi">Tiếng Việt</option><option value="en">English</option>
                    </select>
                  </label>
                  <button type="button" disabled={!!busy} onClick={suggestLyrics} className={secondary + " min-h-[42px]"}>
                    {busy === "lyrics" ? <LoaderCircle size={16} className="animate-spin" /> : <Sparkles size={16} />} Gợi ý lời
                  </button>
                </div>
                <label className="block space-y-1.5 text-sm">Lời bài hát
                  <textarea className={field + " resize-y"} rows={6} maxLength={3000} value={lyrics} disabled={busy === "transcribe"} onChange={(e) => {
                    setLyrics(e.target.value);
                    setPreviousLyrics(null);
                  }} placeholder={preset.sampleLyrics === "[inst]" ? "[Verse] ... [Chorus] ..." : "Nhập lời của bạn hoặc dùng lời mẫu của phong cách đã chọn."} />
                </label>
                {notice && <p role="status" className="text-sm text-fuchsia-200">{notice}</p>}
              </>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 text-sm">Ảnh bìa</span>
              {cover && <Image src={cover} alt="Ảnh bìa đã chọn" width={32} height={42} className="h-10 w-8 rounded object-cover" unoptimized />}
              <input type="file" ref={uploadRef} accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void prepareCover(file);
                e.target.value = "";
              }} />
              <button type="button" className={secondary} disabled={!!busy} onClick={() => uploadRef.current?.click()}>
                {busy === "upload" ? <LoaderCircle size={16} className="animate-spin" /> : <ImagePlus size={16} />} Tải ảnh lên
              </button>
              <button type="button" className={secondary} disabled={!!busy} onClick={() => void prepareCover()}>
                {busy === "cover" ? <LoaderCircle size={16} className="animate-spin" /> : <Sparkles size={16} />} Tạo bìa AI
              </button>
              {cover && <button type="button" className="px-2 py-2 text-sm text-[#c8bbd6] underline" onClick={() => setCover("")}>Bỏ ảnh</button>}
            </div>
            <details ref={falSettingsRef} className="text-sm text-[#c8bbd6]">
              <summary className="w-fit cursor-pointer">Cấu hình Fal.ai</summary>
              <label className="mt-2 block max-w-sm space-y-1.5">Khóa Fal.ai cho phiên này
                <input className={field} type="password" autoComplete="off" value={falKey} disabled={checkingKey} onChange={(e) => {
                  setFalKey(e.target.value);
                  setKeyCheck(null);
                }} placeholder="Để trống để dùng khóa máy chủ" />
              </label>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button type="button" className={secondary} disabled={checkingKey} onClick={() => void checkFalKey()}>
                  {checkingKey && <LoaderCircle size={16} className="animate-spin" />} Kiểm tra khóa
                </button>
                {falKey.trim() && <button type="button" className={secondary} disabled={checkingKey} onClick={() => {
                  setFalKey("");
                  setKeyCheck(null);
                }}>Dùng khóa máy chủ</button>}
                <a href="https://fal.ai/dashboard/keys" target="_blank" rel="noreferrer" className="px-2 py-2 underline">Quản lý khóa Fal.ai</a>
              </div>
              {keyCheck && <p role={keyCheck.success ? "status" : "alert"} className={"mt-2 " + (keyCheck.success ? "text-fuchsia-200" : "text-rose-300")}>{keyCheck.message}</p>}
            </details>
            {formError && <p role="alert" className="text-sm text-rose-300">{formError}</p>}
            <button type="submit" disabled={!!busy || !!job} className={primary}>
              {busy === "generate" || job ? <LoaderCircle size={17} className="animate-spin" /> : <Sparkles size={17} />} Tạo nhạc AI
            </button>
            {job && !pollError && <p role="status" className="text-sm text-fuchsia-200">{job.status === "IN_PROGRESS" ? "Fal.ai đang tạo nhạc…" : "Đang chờ trong hàng đợi…"}</p>}
            {pollError && <div className="flex flex-wrap items-center gap-2">
              <p role="alert" className="text-sm text-rose-300">{pollError}</p>
              <button type="button" className={secondary} onClick={() => setPollError("")}>Kiểm tra lại</button>
            </div>}
          </section>
        </form>

        <div className="min-w-0 space-y-5">
          <section id="music-video-preview" className={panel + " scroll-mt-4 space-y-4"} aria-label="Nghe và xuất video">
            <h2 className="text-lg font-semibold">Nghe & xuất video</h2>
            <div className="relative mx-auto flex aspect-[9/16] w-48 max-w-full items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-gradient-to-br from-[#4b2860] via-[#2d1d44] to-[#19172e]">
              {videoUrl ? <video className="h-full w-full object-contain" src={videoUrl} controls playsInline />
                : previewCover ? <Image src={previewCover} alt="Ảnh bìa bài nhạc" fill sizes="192px" className="object-cover" unoptimized />
                : <Disc3 size={82} strokeWidth={0.75} className="text-fuchsia-200/70" aria-hidden="true" />}
            </div>
            {current ? (
              <>
                <div>
                  <h3 className="break-words font-semibold">{current.title}</h3>
                  {isImportedMusicTrack(current) ? (
                    <a href={current.sourceUrl} target="_blank" rel="noreferrer" className="text-xs text-fuchsia-200 underline">Video gốc trên {VIDEO_SOURCES[current.source]} · {current.artist}</a>
                  ) : (
                    <p className="text-xs text-[#c8bbd6]">{MUSIC_PRESETS[current.presetId]?.name ?? current.artist} · {current.instrumental ? "Không lời" : "Có lời"}</p>
                  )}
                </div>
                <audio key={current.id} ref={audioRef} controls preload="metadata" src={current.audioUrl} className="w-full" aria-label={"Nghe " + current.title} onLoadedMetadata={(event) => {
                  const seconds = event.currentTarget.duration;
                  if (Number.isFinite(seconds)) setAudioSeconds(seconds);
                }} />
                <a href={current.localPath ? "/api/media/file/" + current.localPath : current.audioUrl} download className={secondary}>
                  <Download size={16} /> Tải nhạc
                </a>
                {!isImportedMusicTrack(current) && !current.instrumental && <details className="text-sm text-[#d4c6e4]">
                  <summary className="w-fit cursor-pointer">Xem lời bài hát</summary>
                  <p className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap">{current.lyrics}</p>
                </details>}
                <div className="space-y-3 border-t border-white/10 pt-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <input ref={videoCoverRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void prepareVideoCover(file);
                      event.target.value = "";
                    }} />
                    <button type="button" className={secondary} disabled={rendering || uploadingVideoCover} onClick={() => videoCoverRef.current?.click()}>
                      {uploadingVideoCover ? <LoaderCircle size={16} className="animate-spin" /> : <ImagePlus size={16} />} Chọn ảnh bìa video
                    </button>
                    {coverOverride && <button type="button" className={secondary} disabled={rendering || uploadingVideoCover} onClick={() => {
                      setVideoCover(null);
                      setVideo(null);
                    }}>Bỏ ảnh đã chọn</button>}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="space-y-1.5 text-sm">Bắt đầu (giây)
                      <input type="number" min={0} max={lastStart} step={0.1} className={field} value={start} onChange={(event) => setStart(Math.max(0, Number(event.target.value) || 0))} />
                    </label>
                    <label className="space-y-1.5 text-sm">Độ dài đoạn
                      <select className={field + " bg-[#171323]"} value={length} onChange={(event) => setLength(Number(event.target.value))}>
                        {[5, 10, 15, 30, 45, 60].map((seconds) => <option value={seconds} key={seconds}>{seconds} giây</option>)}
                      </select>
                    </label>
                  </div>
                  <button type="button" className="text-sm text-fuchsia-200 underline" onClick={() => {
                    const seconds = Math.floor((audioRef.current?.currentTime ?? 0) * 10) / 10;
                    setStart(Math.min(seconds, lastStart ?? seconds));
                  }}>
                    Dùng mốc đang nghe
                  </button>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={primary} disabled={rendering || importing || uploadingVideoCover} onClick={() => void renderVideo()}>
                      {rendering ? <LoaderCircle size={16} className="animate-spin" /> : <Film size={16} />} {rendering ? "Đang xuất…" : "Xuất MP4 9:16"}
                    </button>
                    {videoUrl && <a href={videoUrl} download className={secondary}><Download size={16} /> Tải MP4</a>}
                  </div>
                  {renderError && <p role="alert" className="text-sm text-rose-300">{renderError}</p>}
                </div>
              </>
            ) : <p className="text-center text-sm text-[#c8bbd6]">Bài nhạc sẽ hiện ở đây sau khi tạo hoặc nhập từ video.</p>}
          </section>

          <section className={panel}>
            <h2 className="text-lg font-semibold">Lịch sử bài nhạc</h2>
            {historyError && <p role="alert" className="mt-3 text-sm text-rose-300">{historyError}</p>}
            {!history.length && !historyError && <p className="mt-2 text-sm text-[#c8bbd6]">Chưa có bài nhạc.</p>}
            {!!history.length && <ul className="mt-3 max-h-64 space-y-1 overflow-y-auto">
              {history.map((track) => <li key={track.id}>
                <button type="button" aria-pressed={current?.id === track.id} disabled={rendering} className={"flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-white/10 disabled:opacity-50 " + (current?.id === track.id ? "bg-fuchsia-300/15 text-fuchsia-100" : "")} onClick={() => {
                  selectTrack(track);
                }}>
                  <Music2 size={16} className="shrink-0 text-fuchsia-200" /><span className="truncate">{track.title}</span>
                </button>
              </li>)}
            </ul>}
          </section>
        </div>
      </div>
    </div>
  );
}
