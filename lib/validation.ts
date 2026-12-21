import { z } from "zod";

export const SERIES_VALUES = ["one_piece", "naruto", "bleach"] as const;
export type Series = (typeof SERIES_VALUES)[number];

export const SERIES_LABELS: Record<Series, string> = {
  one_piece: "One Piece",
  naruto: "Naruto",
  bleach: "Bleach",
};

export const RETRIEVAL_MODES = ["dense", "hybrid", "hybrid_rerank"] as const;
export type RetrievalMode = (typeof RETRIEVAL_MODES)[number];

export const RETRIEVAL_MODE_LABELS: Record<RetrievalMode, string> = {
  dense: "Dense",
  hybrid: "Hybrid",
  hybrid_rerank: "Hybrid + Rerank",
};

export const historyMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(4000),
});

export const chatRequestSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, "Please enter a question.")
    .max(2000, "Question is too long (max 2,000 characters).")
    .optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]).optional(),
        text: z.string().max(4000).optional(),
        content: z.string().max(4000).optional(),
      })
    )
    .max(40)
    .optional(),
  series: z.enum(SERIES_VALUES).nullable().optional(),
  mode: z.enum(RETRIEVAL_MODES).optional(),
  conversationId: z.string().uuid().nullable().optional(),
});

export type MatchOrigin = "dense" | "lexical" | "both";

export interface SourceCitation {
  title: string;
  url: string;
  series: string;
  score: number | null;
  matchedBy?: MatchOrigin;
}

export type ChatStreamEvent =
  | {
      type: "meta";
      sources: SourceCitation[];
      grounded: boolean;
      rewrittenQuery: string;
      conversationId: string | null;
      mode: RetrievalMode;
    }
  | { type: "delta"; text: string }
  | { type: "done"; conversationId: string | null }
  | { type: "error"; message: string };

export function extractChatInput(body: unknown): {
  question: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  series: Series | null;
  mode: RetrievalMode;
  conversationId: string | null;
} {
  const parsed = chatRequestSchema.parse(body);

  let question = parsed.message?.trim() ?? "";
  let history: Array<{ role: "user" | "assistant"; content: string }> = [];

  if (parsed.messages && parsed.messages.length > 0) {
    const normalized = parsed.messages
      .map((m) => ({
        role: (m.role ?? "user") as "user" | "assistant",
        content: (m.content ?? m.text ?? "").trim(),
      }))
      .filter((m) => m.content.length > 0);

    if (!question && normalized.length > 0) {
      question = normalized[normalized.length - 1].content;
      history = normalized.slice(0, -1).slice(-10);
    } else {
      history = normalized.slice(-10);
    }
  }

  if (!question) {
    throw new Error("Please provide a valid question.");
  }
  if (question.length > 2000) {
    throw new Error("Question is too long (max 2,000 characters).");
  }

  return {
    question,
    history,
    series: parsed.series ?? null,
    mode: parsed.mode ?? "hybrid_rerank",
    conversationId: parsed.conversationId ?? null,
  };
}
