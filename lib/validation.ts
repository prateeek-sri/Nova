import { z } from "zod";

export const SERIES_VALUES = ["one_piece", "naruto", "bleach"] as const;
export type Series = (typeof SERIES_VALUES)[number];

export const SERIES_LABELS: Record<Series, string> = {
  one_piece: "One Piece",
  naruto: "Naruto",
  bleach: "Bleach",
};

export const historyMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(4000),
});

export const chatRequestSchema = z.object({
  message: z.string().trim().min(1, "Please enter a question.").max(2000, "Question is too long (max 2,000 characters).").optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]).optional(),
        text: z.string().optional(),
        content: z.string().optional(),
      })
    )
    .max(40)
    .optional(),
  series: z.enum(SERIES_VALUES).nullable().optional(),
  conversationId: z.string().uuid().nullable().optional(),
});

export interface SourceCitation {
  title: string;
  url: string;
  series: string;
  score: number | null;
}

export type ChatStreamEvent =
  | {
      type: "meta";
      sources: SourceCitation[];
      grounded: boolean;
      rewrittenQuery: string;
      conversationId: string | null;
    }
  | { type: "delta"; text: string }
  | { type: "done"; conversationId: string | null }
  | { type: "error"; message: string };

export function extractChatInput(body: unknown): {
  question: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  series: Series | null;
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
    conversationId: parsed.conversationId ?? null,
  };
}
