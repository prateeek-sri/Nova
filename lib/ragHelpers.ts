import type { SourceCitation } from "./validation";

export const GROUNDING_SIMILARITY_THRESHOLD = 0.55;

export interface RetrievedChunk {
  text: string;
  title: string;
  url: string;
  series: string;
  score: number | null;
}

export interface Turn {
  role: "user" | "assistant";
  content: string;
}

export function deduplicateSources(chunks: RetrievedChunk[]): SourceCitation[] {
  const seen = new Map<string, SourceCitation>();
  for (const chunk of chunks) {
    const key = chunk.url || chunk.title;
    if (!key) continue;
    const existing = seen.get(key);
    if (!existing || (chunk.score ?? -1) > (existing.score ?? -1)) {
      seen.set(key, {
        title: chunk.title || "Wikipedia",
        url: chunk.url || "",
        series: chunk.series || "unknown",
        score: chunk.score !== null ? Number(chunk.score.toFixed(3)) : null,
      });
    }
  }
  return Array.from(seen.values());
}

export function isGroundedFromChunks(
  chunks: RetrievedChunk[],
  threshold = GROUNDING_SIMILARITY_THRESHOLD
): boolean {
  if (chunks.length === 0) return false;
  const scored = chunks.filter((c) => typeof c.score === "number");
  if (scored.length === 0) {
    return true;
  }
  return scored.some((c) => (c.score as number) >= threshold);
}

export function needsQueryRewrite(question: string, history: Turn[]): boolean {
  if (history.length === 0) return false;
  const trimmed = question.trim();
  if (trimmed.split(/\s+/).length <= 10) return true;
  return /\b(he|him|his|she|her|they|them|their|it|its|that|this|those|these|there|then|same|other|another)\b/i.test(
    trimmed
  );
}
