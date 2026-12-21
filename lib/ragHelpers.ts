import type { MatchOrigin, SourceCitation } from "./validation";

export const GROUNDING_SIMILARITY_THRESHOLD = 0.55;
export const HYBRID_GROUNDING_THRESHOLD = 0.40;
export const LEXICAL_GROUNDING_MIN_RANK = 0.05;
export const RRF_K = 60;

export interface RetrievedChunk {
  id?: string;
  text: string;
  title: string;
  url: string;
  series: string;
  score: number | null;
  lexicalScore?: number;
  lexicalStrictMatch?: boolean;
  matchedBy?: MatchOrigin;
  rrfScore?: number;
}

export interface Turn {
  role: "user" | "assistant";
  content: string;
}

export function chunkKey(chunk: RetrievedChunk): string {
  if (chunk.id) return chunk.id;
  return `${chunk.series}:${chunk.title}:${chunk.text.slice(0, 80)}`;
}

export function reciprocalRankFusion(
  denseList: RetrievedChunk[],
  lexicalList: RetrievedChunk[],
  k = RRF_K,
  limit = 12
): RetrievedChunk[] {
  const fused = new Map<
    string,
    { chunk: RetrievedChunk; rrfScore: number; hasDense: boolean; hasLexical: boolean }
  >();

  denseList.forEach((chunk, index) => {
    const key = chunkKey(chunk);
    const contribution = 1 / (k + index + 1);
    const existing = fused.get(key);
    if (existing) {
      existing.rrfScore += contribution;
      existing.hasDense = true;
      if ((chunk.score ?? -1) > (existing.chunk.score ?? -1)) {
        existing.chunk = { ...existing.chunk, score: chunk.score };
      }
    } else {
      fused.set(key, {
        chunk: { ...chunk },
        rrfScore: contribution,
        hasDense: true,
        hasLexical: false,
      });
    }
  });

  lexicalList.forEach((chunk, index) => {
    const key = chunkKey(chunk);
    const contribution = 1 / (k + index + 1);
    const existing = fused.get(key);
    if (existing) {
      existing.rrfScore += contribution;
      existing.hasLexical = true;
      const incomingLexicalScore =
        typeof chunk.lexicalScore === "number" ? chunk.lexicalScore : undefined;
      const existingLexicalScore =
        typeof existing.chunk.lexicalScore === "number"
          ? existing.chunk.lexicalScore
          : undefined;
      const nextLexicalScore =
        incomingLexicalScore !== undefined &&
        (existingLexicalScore === undefined || incomingLexicalScore > existingLexicalScore)
          ? incomingLexicalScore
          : existingLexicalScore;
      const nextStrictMatch =
        existing.chunk.lexicalStrictMatch === true || chunk.lexicalStrictMatch === true
          ? true
          : existing.chunk.lexicalStrictMatch ?? chunk.lexicalStrictMatch;
      existing.chunk = {
        ...existing.chunk,
        ...(nextLexicalScore !== undefined ? { lexicalScore: nextLexicalScore } : {}),
        ...(nextStrictMatch !== undefined ? { lexicalStrictMatch: nextStrictMatch } : {}),
      };
    } else {
      fused.set(key, {
        chunk: { ...chunk },
        rrfScore: contribution,
        hasDense: false,
        hasLexical: true,
      });
    }
  });

  return Array.from(fused.values())
    .map(({ chunk, rrfScore, hasDense, hasLexical }) => {
      const matchedBy: MatchOrigin =
        hasDense && hasLexical ? "both" : hasDense ? "dense" : "lexical";
      return {
        ...chunk,
        matchedBy,
        rrfScore: Number(rrfScore.toFixed(6)),
      };
    })
    .sort((a, b) => (b.rrfScore ?? 0) - (a.rrfScore ?? 0))
    .slice(0, limit);
}

export function applyRerankScores(
  candidates: RetrievedChunk[],
  rawJson: string,
  topK = 5
): RetrievedChunk[] {
  const cleaned = rawJson
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");

  const parsed = JSON.parse(cleaned) as Array<{ index: number; score: number }>;
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return candidates.slice(0, topK);
  }

  const scoreMap = new Map<number, number>();
  for (const item of parsed) {
    if (
      item &&
      typeof item.index === "number" &&
      Number.isInteger(item.index) &&
      item.index >= 0 &&
      item.index < candidates.length &&
      typeof item.score === "number" &&
      Number.isFinite(item.score)
    ) {
      scoreMap.set(item.index, Math.max(0, Math.min(10, item.score)));
    }
  }

  if (scoreMap.size === 0) {
    return candidates.slice(0, topK);
  }

  return candidates
    .map((chunk, idx) => ({
      chunk,
      rankScore: scoreMap.get(idx) ?? -1,
      fallbackOrder: idx,
    }))
    .sort((a, b) =>
      b.rankScore !== a.rankScore
        ? b.rankScore - a.rankScore
        : a.fallbackOrder - b.fallbackOrder
    )
    .slice(0, topK)
    .map(({ chunk }) => chunk);
}

export function deduplicateSources(chunks: RetrievedChunk[]): SourceCitation[] {
  const seen = new Map<string, SourceCitation>();
  for (const chunk of chunks) {
    const key = chunk.url || chunk.title;
    if (!key) continue;
    const existing = seen.get(key);
    const mergedOrigin: MatchOrigin | undefined =
      existing?.matchedBy && chunk.matchedBy && existing.matchedBy !== chunk.matchedBy
        ? "both"
        : chunk.matchedBy ?? existing?.matchedBy;

    const effectiveScore =
      chunk.matchedBy === "lexical" || typeof chunk.score !== "number"
        ? null
        : chunk.score;
    const roundedScore =
      effectiveScore !== null ? Number(effectiveScore.toFixed(3)) : null;

    if (
      !existing ||
      (roundedScore !== null &&
        (existing.score === null || roundedScore > existing.score))
    ) {
      seen.set(key, {
        title: chunk.title || "Wikipedia",
        url: chunk.url || "",
        series: chunk.series || "unknown",
        score: roundedScore,
        matchedBy: mergedOrigin,
      });
    } else if (mergedOrigin && existing.matchedBy !== mergedOrigin) {
      seen.set(key, { ...existing, matchedBy: mergedOrigin });
    }
  }
  return Array.from(seen.values());
}

export function isGroundedFromChunks(
  chunks: RetrievedChunk[],
  threshold = GROUNDING_SIMILARITY_THRESHOLD
): boolean {
  if (chunks.length === 0) return false;

  for (const c of chunks) {
    if (c.matchedBy === "both") {
      if (c.score === null || c.score >= HYBRID_GROUNDING_THRESHOLD) {
        return true;
      }
    } else if (c.matchedBy === "lexical") {
      const rank = c.lexicalScore ?? c.score ?? 0;
      if (c.lexicalStrictMatch !== false && rank >= LEXICAL_GROUNDING_MIN_RANK) {
        return true;
      }
    }
  }

  const denseChunks = chunks.filter(
    (c) => c.matchedBy !== "both" && c.matchedBy !== "lexical"
  );
  if (denseChunks.length === 0) {
    return false;
  }

  const scoredDense = denseChunks.filter((c) => typeof c.score === "number");
  if (scoredDense.length === 0) {
    return true;
  }
  return scoredDense.some((c) => (c.score as number) >= threshold);
}

export function needsQueryRewrite(question: string, history: Turn[]): boolean {
  if (history.length === 0) return false;
  const trimmed = question.trim();
  if (trimmed.split(/\s+/).length <= 10) return true;
  return /\b(he|him|his|she|her|they|them|their|it|its|that|this|those|these|there|then|same|other|another)\b/i.test(
    trimmed
  );
}
