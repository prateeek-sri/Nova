import { isDbConfigured, query } from "./db";
import type { RetrievedChunk } from "./ragHelpers";
import type { Series } from "./validation";

export async function searchLexical(
  queryText: string,
  series: Series | null = null,
  limit = 15
): Promise<RetrievedChunk[]> {
  if (!isDbConfigured() || !queryText.trim()) {
    return [];
  }

  try {
    const sql = series
      ? `SELECT
           id, title, source_url, series, text,
           ts_rank_cd(tsv, websearch_to_tsquery('english', $1)) AS rank
         FROM documents
         WHERE series = $2
           AND tsv @@ websearch_to_tsquery('english', $1)
         ORDER BY rank DESC
         LIMIT $3`
      : `SELECT
           id, title, source_url, series, text,
           ts_rank_cd(tsv, websearch_to_tsquery('english', $1)) AS rank
         FROM documents
         WHERE tsv @@ websearch_to_tsquery('english', $1)
         ORDER BY rank DESC
         LIMIT $2`;

    const params = series ? [queryText, series, limit] : [queryText, limit];
    const res = await query<{
      id: string;
      title: string;
      source_url: string;
      series: string;
      text: string;
      rank: number;
    }>(sql, params);

    return res.rows.map((row) => ({
      id: row.id,
      title: row.title,
      url: row.source_url,
      series: row.series,
      text: row.text,
      score: typeof row.rank === "number" ? Number(row.rank.toFixed(4)) : null,
      matchedBy: "lexical",
    }));
  } catch (err) {
    console.error("Lexical search error:", err instanceof Error ? err.message : err);
    return [];
  }
}
