import type { GoogleGenAI } from "@google/genai";
import { applyRerankScores, type RetrievedChunk } from "./ragHelpers";

const RERANK_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash"] as const;

export async function rerankChunks(
  genAI: GoogleGenAI | null,
  question: string,
  candidates: RetrievedChunk[],
  topK = 5
): Promise<RetrievedChunk[]> {
  if (!genAI || candidates.length <= topK) {
    return candidates.slice(0, topK);
  }

  const numbered = candidates
    .map(
      (c, i) =>
        `[${i}] Title: ${c.title} (${c.series})\nExcerpt: ${c.text.slice(0, 320).replace(/\s+/g, " ")}`
    )
    .join("\n\n");

  const prompt = [
    "Score each anime excerpt from 0 to 10 for how directly it helps answer the question.",
    "Return ONLY a JSON array of objects like [{\"index\":0,\"score\":9},...]. No prose.",
    "",
    `Question: ${question}`,
    "",
    "Excerpts:",
    numbered,
  ].join("\n");

  let lastErr: unknown = null;
  for (const modelName of RERANK_MODELS) {
    try {
      const res = await genAI.models.generateContent({
        model: modelName,
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        config: {
          maxOutputTokens: 256,
          temperature: 0,
          ...(modelName.startsWith("gemini-2.5")
            ? { thinkingConfig: { thinkingBudget: 0 } }
            : {}),
        },
      });

      const text = res.text ?? "";
      if (!text.trim()) return candidates.slice(0, topK);
      return applyRerankScores(candidates, text, topK);
    } catch (err) {
      lastErr = err;
      console.warn(
        `Reranker failed with ${modelName}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  console.warn(
    "Reranker failed across all models, falling back to RRF order:",
    lastErr instanceof Error ? lastErr.message : lastErr
  );
  return candidates.slice(0, topK);
}
