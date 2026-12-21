// Backfill Nova chunks from AstraDB into Neon Postgres `documents` (tsvector + GIN).
// Usage: node scripts/syncLexical.mjs

import fs from "node:fs";
import path from "node:path";
import { DataAPIClient } from "@datastax/astra-db-ts";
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

const endpoint = process.env.ASTRA_DB_API_ENDPOINT?.trim();
const token = process.env.ASTRA_DB_APPLICATION_TOKEN?.trim();
const namespace = process.env.ASTRA_DB_NAMESPACE?.trim() || "default_keyspace";
const collectionName = process.env.ASTRA_DB_COLLECTION?.trim();
const databaseUrl = process.env.DATABASE_URL?.trim();

if (!endpoint || !token || !collectionName || !databaseUrl) {
  console.error("Missing required env vars: ASTRA_DB_API_ENDPOINT, ASTRA_DB_APPLICATION_TOKEN, ASTRA_DB_COLLECTION, DATABASE_URL");
  process.exit(1);
}

const schemaSql = fs.readFileSync(path.resolve(process.cwd(), "sql/documents.sql"), "utf8");
const pool = new Pool({ connectionString: databaseUrl });
const client = new DataAPIClient(token);
const db = client.db(endpoint, { keyspace: namespace });

try {
  await pool.query(schemaSql);
  const collection = db.collection(collectionName);
  const cursor = collection.find({}, { projection: { text: 1, title: 1, source_url: 1, series: 1, chunk_index: 1 } });

  let count = 0;
  for await (const doc of cursor) {
    if (!doc.text || !doc.title || !doc.series) continue;
    const chunkIndex = Number.isInteger(doc.chunk_index) ? doc.chunk_index : count;
    const id = `${doc.series}:${doc.title}:${chunkIndex}`;
    await pool.query(
      `INSERT INTO documents (id, title, source_url, series, chunk_index, text)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET
         text = EXCLUDED.text,
         source_url = EXCLUDED.source_url,
         title = EXCLUDED.title,
         series = EXCLUDED.series,
         chunk_index = EXCLUDED.chunk_index`,
      [id, doc.title, doc.source_url ?? "", doc.series, chunkIndex, doc.text]
    );
    count++;
    if (count % 100 === 0) {
      console.log(`Synced ${count} documents...`);
    }
  }

  const res = await pool.query("SELECT COUNT(*)::int AS total FROM documents");
  console.log(`Done. Postgres documents table now has ${res.rows[0].total} rows (processed ${count}).`);
} finally {
  await pool.end();
}
