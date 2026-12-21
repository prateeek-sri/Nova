// Tiny CLI wrapper for Postgres tsvector/GIN lexical search (used by python/eval.py).
// Usage: node scripts/lexicalQuery.mjs --query "Bankai" [--series bleach] [--limit 15]

import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const { Pool } = pg;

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
const limit = Number(getArg("--limit") || "15");

if (!process.env.DATABASE_URL || !q.trim()) {
  console.log("[]");
  process.exit(0);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
try {
  const sql = series
    ? `SELECT id, title, source_url, series, text,
         ts_rank_cd(tsv, websearch_to_tsquery('english', $1)) AS rank
       FROM documents
       WHERE series = $2 AND tsv @@ websearch_to_tsquery('english', $1)
       ORDER BY rank DESC LIMIT $3`
    : `SELECT id, title, source_url, series, text,
         ts_rank_cd(tsv, websearch_to_tsquery('english', $1)) AS rank
       FROM documents
       WHERE tsv @@ websearch_to_tsquery('english', $1)
       ORDER BY rank DESC LIMIT $2`;
  const params = series ? [q, series, limit] : [q, limit];
  const res = await pool.query(sql, params);
  console.log(JSON.stringify(res.rows));
} finally {
  await pool.end();
}
