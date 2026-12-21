-- Nova v2 lexical full-text search index (BM25-style ranking via ts_rank_cd)
-- Apply once to Postgres:
--   psql "$DATABASE_URL" -f sql/documents.sql

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  source_url TEXT NOT NULL,
  series TEXT NOT NULL CHECK (series IN ('one_piece', 'naruto', 'bleach')),
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  text TEXT NOT NULL,
  tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(title, '') || ' ' || text)
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_documents_tsv
  ON documents USING GIN (tsv);

CREATE INDEX IF NOT EXISTS idx_documents_series
  ON documents (series);
