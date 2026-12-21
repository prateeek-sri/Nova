import { isDbConfigured, query } from "./db";
import type { RetrievedChunk } from "./ragHelpers";
import type { Series } from "./validation";

const LEXICAL_STOPWORDS = new Set([
  "who",
  "what",
  "where",
  "when",
  "why",
  "how",
  "which",
  "is",
  "are",
  "was",
  "were",
  "do",
  "does",
  "did",
  "the",
  "a",
  "an",
  "in",
  "on",
  "of",
  "to",
  "for",
  "and",
  "or",
  "with",
  "from",
  "about",
  "into",
  "that",
  "this",
  "his",
  "her",
  "their",
  "explain",
  "describe",
  "tell",
  "primary",
  "goal",
  "known",
  "initially",
  "between",
]);

export function buildLexicalQueries(queryText: string): {
  strictQuery: string;
  fallbackQuery: string;
} {
  const strictQuery = queryText.trim().replace(/\s+/g, " ");
  if (!strictQuery) {
    return { strictQuery: "", fallbackQuery: "" };
  }

  const normalized = strictQuery
    .normalize("NFD")
    .replace(/\p{Mn}+/gu, "")
    .toLowerCase();

  const matches = normalized.match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? [];
  const seen = new Set<string>();
  const tokens: string[] = [];

  for (const token of matches) {
    if (token.length < 2 || LEXICAL_STOPWORDS.has(token) || seen.has(token)) {
      continue;
    }
    seen.add(token);
    tokens.push(token);
    if (tokens.length >= 10) break;
  }

  return {
    strictQuery,
    fallbackQuery: tokens.length >= 1 ? tokens.join(" OR ") : "",
  };
}

export async function searchLexical(
  queryText: string,
  series: Series | null = null,
  limit = 15
): Promise<RetrievedChunk[]> {
  const { strictQuery, fallbackQuery } = buildLexicalQueries(queryText);
  if (!isDbConfigured() || !strictQuery) {
    return [];
  }

  try {
    const sql = series
      ? `SELECT
           id, title, source_url, series, text,
           (tsv @@ websearch_to_tsquery('english', $1)) AS strict_matched,
           (
             CASE WHEN tsv @@ websearch_to_tsquery('english', $1)
                  THEN 2.0 * ts_rank_cd(tsv, websearch_to_tsquery('english', $1))
                  ELSE 0 END
             +
             CASE WHEN $2 <> '' AND tsv @@ websearch_to_tsquery('english', $2)
                  THEN ts_rank_cd(tsv, websearch_to_tsquery('english', $2))
                  ELSE 0 END
           )::double precision AS rank
         FROM documents
         WHERE series = $3
           AND (
             tsv @@ websearch_to_tsquery('english', $1)
             OR ($2 <> '' AND tsv @@ websearch_to_tsquery('english', $2))
           )
         ORDER BY rank DESC
         LIMIT $4`
      : `SELECT
           id, title, source_url, series, text,
           (tsv @@ websearch_to_tsquery('english', $1)) AS strict_matched,
           (
             CASE WHEN tsv @@ websearch_to_tsquery('english', $1)
                  THEN 2.0 * ts_rank_cd(tsv, websearch_to_tsquery('english', $1))
                  ELSE 0 END
             +
             CASE WHEN $2 <> '' AND tsv @@ websearch_to_tsquery('english', $2)
                  THEN ts_rank_cd(tsv, websearch_to_tsquery('english', $2))
                  ELSE 0 END
           )::double precision AS rank
         FROM documents
         WHERE (
           tsv @@ websearch_to_tsquery('english', $1)
           OR ($2 <> '' AND tsv @@ websearch_to_tsquery('english', $2))
         )
         ORDER BY rank DESC
         LIMIT $3`;

    const params = series
      ? [strictQuery, fallbackQuery, series, limit]
      : [strictQuery, fallbackQuery, limit];
    const res = await query<{
      id: string;
      title: string;
      source_url: string;
      series: string;
      text: string;
      strict_matched: boolean;
      rank: number | string;
    }>(sql, params);

    return res.rows.map((row) => {
      const numericRank = Number(row.rank);
      return {
        id: row.id,
        title: row.title,
        url: row.source_url,
        series: row.series,
        text: row.text,
        score: null,
        lexicalScore: Number.isFinite(numericRank)
          ? Number(numericRank.toFixed(4))
          : undefined,
        lexicalStrictMatch: Boolean(row.strict_matched),
        matchedBy: "lexical",
      };
    });
  } catch (err) {
    console.error("Lexical search error:", err instanceof Error ? err.message : err);
    return [];
  }
}
