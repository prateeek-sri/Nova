// Tiny CLI wrapper for Postgres tsvector/GIN lexical search (used by python/eval.py).
// Usage: node scripts/lexicalQuery.mjs --query "Bankai" [--series bleach] [--limit 15]

import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const { Pool } = pg;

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

function buildLexicalQueries(queryText) {
  const strictQuery = queryText.trim().replace(/\s+/g, " ");
  if (!strictQuery) {
    return { strictQuery: "", fallbackQuery: "" };
  }

  const normalized = strictQuery
    .normalize("NFD")
    .replace(/\p{Mn}+/gu, "")
    .toLowerCase();

  const matches = normalized.match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? [];
  const seen = new Set();
  const tokens = [];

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

function loadEnv() {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith("#") || !s.includes("=")) continue;
    const eq = s.indexOf("=");
    const key = s.slice(0, eq).trim();
    const val = s.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnv();

const args = process.argv.slice(2);
const getArg = (flag) => {
  const i = args.indexOf(flag);
  return i !== -1 && i + 1 < args.length ? args[i + 1] : null;
};

const q = getArg("--query") || "";
const series = getArg("--series");
const parsedLimit = Number(getArg("--limit") || "15");
const limit = Number.isInteger(parsedLimit) && parsedLimit > 0 ? parsedLimit : 15;
const { strictQuery, fallbackQuery } = buildLexicalQueries(q);

if (!process.env.DATABASE_URL || !strictQuery) {
  console.log("[]");
  process.exit(0);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
try {
  const sql = series
    ? `SELECT id, title, source_url, series, text,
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
       ORDER BY rank DESC LIMIT $4`
    : `SELECT id, title, source_url, series, text,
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
       ORDER BY rank DESC LIMIT $3`;
  const params = series
    ? [strictQuery, fallbackQuery, series, limit]
    : [strictQuery, fallbackQuery, limit];
  const res = await pool.query(sql, params);
  console.log(JSON.stringify(res.rows));
} finally {
  await pool.end();
}
