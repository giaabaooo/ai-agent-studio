import { env } from "@/lib/env";

export function sanitizeFalKey(rawKey?: string | null) {
  return (rawKey?.trim() || env.FAL_KEY)
    .trim()
    .replace(/^FAL_KEY\s*=\s*/i, "")
    .replace(/^["']+|["']+$/g, "")
    .replace(/^(Key|Bearer)\s+/i, "")
    .replace(/\s+/g, "");
}

export function formatFalError(data: { detail?: unknown; error?: unknown }, fallback: string) {
  const detail = data?.detail ?? data?.error;
  const message = typeof detail === "string" ? detail : detail ? JSON.stringify(detail) : fallback;
  if (message.includes("Exhausted balance") || message.includes("User is locked")) {
    return "Tài khoản Fal.ai đã hết số dư hoặc bị khóa. Kiểm tra tài khoản tại fal.ai/dashboard/billing.";
  }
  return message;
}

export function falFailure(data: { detail?: unknown; error?: unknown }, status: number, fallback: string) {
  const message = formatFalError(data, fallback);
  if (message.includes("fal.ai/dashboard/billing") || status === 402) {
    return { status: 402, error: "Kiểm tra số dư và trạng thái tài khoản trong Fal.ai Billing." };
  }
  if (status === 401 || status === 403 || /authentication is required|invalid api key/i.test(message)) {
    return { status: status === 403 ? 403 : 401, error: "Fal.ai từ chối quyền tạo nhạc với khóa đang dùng. Mở Cấu hình Fal.ai để kiểm tra khóa." };
  }
  return { status: 502, error: message };
}

export function musicQueueUrl(engine: "ace-step" | "minimax-v2", jobId: string) {
  const app = engine === "ace-step" ? "ace-step" : "minimax-music";
  return "https://queue.fal.run/fal-ai/" + app + "/requests/" + jobId;
}

export async function downloadFalMedia(value: unknown, maxBytes: number) {
  if (typeof value !== "string") throw new Error("Fal.ai chưa trả về tệp hợp lệ.");
  const url = new URL(value);
  const host = url.hostname;
  const isFalCdn = host === "fal.media" || host.endsWith(".fal.media") || host.endsWith(".fal-cdn.net");
  const isFalBucket = host === "storage.googleapis.com" && url.pathname.startsWith("/falserverless/");
  if (url.protocol !== "https:" || url.port || url.username || url.password || !(isFalCdn || isFalBucket)) {
    throw new Error("Địa chỉ tải tệp từ Fal.ai không hợp lệ.");
  }
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(45_000) });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > maxBytes) {
    throw new Error("Không thể tải tệp từ Fal.ai hoặc tệp vượt quá giới hạn dung lượng.");
  }
  const chunks: Uint8Array[] = [];
  const reader = response.body.getReader();
  let size = 0;
  for (;;) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    size += chunk.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error("Tệp trả về từ Fal.ai vượt quá giới hạn dung lượng.");
    }
    chunks.push(chunk);
  }
  if (!size) throw new Error("Tệp trả về từ Fal.ai trống.");
  return { buffer: Buffer.concat(chunks), contentType: response.headers.get("content-type") };
}
