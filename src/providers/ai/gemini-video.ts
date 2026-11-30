const geminiInteractionsUrl = "https://generativelanguage.googleapis.com/v1beta/interactions";

type VideoInput = string | [
  { type: "image"; data: string; mime_type: string },
  { type: "text"; text: string },
];

type VideoInteraction = {
  error?: { message?: string };
  steps?: {
    type: string;
    content?: { type: string; data?: string; mime_type?: string }[];
  }[];
};

export class GeminiVideoApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function generateGeminiVideo(
  apiKey: string,
  input: VideoInput,
  duration: number
): Promise<string | undefined> {
  // Send a JSON string so the Next.js fetch wrapper never receives a locked Request body.
  const response = await fetch(geminiInteractionsUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(270000),
    body: JSON.stringify({
      model: "gemini-omni-1.2-flash",
      input,
      response_format: { type: "video", aspect_ratio: "9:16", duration: `${duration}s` },
    }),
  });
  const interaction: VideoInteraction | null = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = interaction?.error?.message?.split(apiKey).join("[API key đã ẩn]");
    const message = response.status === 429 && /free tier/i.test(detail || "")
      ? "Dự án Google AI Studio đang ở Free Tier và có hạn mức tạo video bằng Gemini Omni bằng 0. Hãy bật Paid Tier 1 cho dự án của API key."
      : `Gemini API (${response.status})${detail ? `: ${detail}` : ""}`;
    throw new GeminiVideoApiError(response.status, message);
  }
  if (!interaction) throw new Error("Gemini API trả về phản hồi không hợp lệ.");

  for (const step of interaction.steps ?? []) {
    if (step.type !== "model_output") continue;
    const video = step.content?.find((part) => part.type === "video" && part.data);
    if (video?.data) return video.data;
  }
}
