# Nova

Source-backed Q&A chatbot for **One Piece**, **Naruto**, and **Bleach**. Nova combines **dense vector search** (AstraDB, `768`-dim `cosine`), **lexical full-text search** (PostgreSQL `tsvector` + `GIN` index with dual `AND`/`OR` matching), **Reciprocal Rank Fusion (RRF)**, and an optional **second-stage Gemini reranker**. It streams abortable NDJSON responses rendered through a zero-dependency safe Markdown renderer (`lib/markdown.ts`, `app/components/MarkdownContent.tsx`) with clickable Wikipedia citations, labels grounded vs general-knowledge answers, rewrites follow-up questions, and stores chat history in PostgreSQL.

## Architecture

```mermaid
flowchart LR
  User[Browser / Next.js UI] -->|Clerk session| MW[middleware.ts]
  MW --> API[POST /api/chat]
  API -->|user:id limit| Redis[Upstash Redis]
  API -->|rewrite follow-up| Rewrite[Gemini 2.5 Flash]
  Rewrite --> Dense["Dense Search (AstraDB 768-dim cosine)"]
  Rewrite --> Lex["Lexical Search (Postgres tsvector + GIN)"]
  Dense --> RRF["Reciprocal Rank Fusion (k=60)"]
  Lex --> RRF
  RRF --> Rerank["Optional Reranker (Gemini JSON scores -> top 5)"]
  Rerank --> Stream[NDJSON Stream + Citations]
  Stream --> User
  API -->|conversations & messages| PG[(PostgreSQL)]
  Ingest[python/ingest.py] -->|MediaWiki API extracts| Wiki[Wikipedia API]
  Ingest -->|768-dim vectors + metadata| Dense
  Sync[scripts/syncLexical.mjs] -->|backfill chunks| Lex
  Eval[python/eval.py] -->|20 questions, 3 modes| Dense
  Eval -->|lexicalQuery.mjs| Lex
```

## Key Design Decisions

| Decision | Choice | Why |
| :--- | :--- | :--- |
| Embedding size & metric | `outputDimensionality: 768` + `cosine` | Verified live: `gemini-embedding-001` returns `3072` dims (`l2_norm=1.0000`) by default and `768` dims (`l2_norm=0.5891`) when truncated. Truncated vectors are not unit-normalized, so `dot_product` breaks without manual normalization; `cosine` avoids that bug and cuts vector size 4×. |
| Hybrid retrieval | AstraDB dense + Postgres `tsvector`/`GIN` (dual `AND`/`OR`) + RRF (`k=60`) | Dense captures semantic paraphrases; lexical catches exact names/terms (`Kakashi`, `Akatsuki`, `Bankai`) using strict `websearch_to_tsquery` `AND` plus a stopword-filtered `OR` fallback so natural-language questions do not collapse to zero hits. RRF merges rank lists without mixing score scales. |
| Chunking | `700` chars, `120` overlap | Balances keeping character/ability facts intact while fitting 5 excerpts comfortably into the prompt. |
| Grounding threshold | `0.55` dense cosine, `0.40` hybrid (`both`), or strict lexical rank `>= 0.05` | If retrieval comes up empty or weak, Nova labels the reply `General knowledge` and drops weak citations instead of pretending they support the answer. |
| Auth & rate limiting | Clerk `auth()` + `user:{userId}` key | Returns `401` JSON on unauthenticated `/api/*`, redirects `/chat` to `/sign-in`, prevents IP spoofing, and stops shared networks colliding in one bucket. |
| Streaming wire format | Abortable NDJSON (`meta` → `delta`* → `done`) | Sends citations, retrieval mode, and provenance badges (`dense` / `lexical` / `both`) before tokens finish. Client `AbortController` (`Stop` button / chat switch) cancels `req.signal` on the server so aborted or failed turns do not leave orphan database records. |
| Markdown rendering | Zero-dependency AST + JSX (`lib/markdown.ts`, `app/components/MarkdownContent.tsx`) | Parses headings, lists, blockquotes, fenced/inline code, bold/italic, and balanced-parenthesis Wikipedia links into React JSX without `dangerouslySetInnerHTML`, blocking non-`http(s)` URLs and rendering unclosed streaming fences cleanly. |
| Persistence | Raw SQL (`sql/schema.sql`, `sql/documents.sql`) via `pg` | Uses `users`, `conversations`, `messages`, and `documents` tables with foreign keys (`ON DELETE CASCADE`), `CHECK` constraints, `GIN` FTS index, and composite btree indexes. |

## Database Schema

Apply once to any Postgres instance (Neon, Supabase, or local):

```bash
psql "$DATABASE_URL" -f sql/schema.sql
psql "$DATABASE_URL" -f sql/documents.sql
```

Tables:
- `users (id PK, created_at)` — Clerk user IDs
- `conversations (id UUID PK, user_id FK, title, series_filter, created_at, updated_at)` — indexed by `(user_id, updated_at DESC)`
- `messages (id UUID PK, conversation_id FK, role, content, sources JSONB, grounded, rewritten_query, created_at)` — indexed by `(conversation_id, created_at ASC)`
- `documents (id PK, title, source_url, series, chunk_index, text, tsv tsvector GENERATED STORED)` — indexed by `GIN (tsv)` and `(series)`

## Setup

1. Install Node dependencies:
   ```bash
   npm install
   ```
2. Copy environment template and fill in values:
   ```bash
   cp .env.example .env
   ```
3. Apply `sql/schema.sql` and `sql/documents.sql` using your `DATABASE_URL`.
4. Install Python dependencies and ingest the Wikipedia knowledge base (613 chunks across 24 articles):
   ```bash
   pip install -r python/requirements.txt
   python3 python/ingest.py --recreate
   node scripts/syncLexical.mjs
   ```
5. Start the app:
   ```bash
   npm run dev
   ```

## Evaluation (Python — 20 Questions)

```bash
python3 python/eval.py --k 5 --mode dense --label dense_unfiltered
python3 python/eval.py --k 5 --mode dense --use-series-filter --label dense_filtered
python3 python/eval.py --k 5 --mode hybrid --label hybrid_unfiltered
python3 python/eval.py --k 5 --mode hybrid_rerank --use-series-filter --label hybrid_rerank_filtered
```

| Mode | Series Filter | Recall@5 | MRR@5 | Series Accuracy | p50 Latency |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Dense | None | `0.90` (`18/20`) | `0.8125` | `0.95` (`19/20`) | — |
| Dense | `series` | **`1.00` (`20/20`)** | **`0.8225`** | **`1.00` (`20/20`)** | — |
| Hybrid (Dense + Postgres FTS via RRF) | None | **`1.00` (`20/20`)** | `0.7867` | **`1.00` (`20/20`)** | `4.8s` |
| Hybrid + Gemini Rerank | `series` | `0.95` (`19/20`) | `0.7833` | **`1.00` (`20/20`)** | `7.3s` |

### What the Numbers Actually Show

1. **Without a series filter**, adding Postgres lexical search + RRF pushed Recall@5 from **`0.90 → 1.00`** and Series Accuracy from **`0.95 → 1.00`**, fixing both dense misses (`nr-3` Akatsuki and `nr-4` Kakashi Hatake, which drifted cross-series to Bleach's `Gotei 13`).
2. **With this 613-chunk wiki corpus**, the zero-shot Gemini reranker slightly *lowered* MRR (`0.8225 → 0.7833`) and added ~2.5s latency — a useful reminder to measure before assuming a reranker helps every corpus. All 3 modes stay toggleable in `/chat` so you can compare them live.

Full per-question JSON outputs: `python/eval_results_unfiltered.json`, `python/eval_results_filtered.json`, `python/eval_results_hybrid.json`, `python/eval_results_hybrid_rerank.json`.

## Tests & Checks

```bash
npm run typecheck                                # TypeScript check (strict mode)
npm test                                         # Node unit tests (24 tests)
npm run build                                    # Production Next.js build
python3 -m unittest discover -s python/tests -v  # Python unit tests (9 tests)
```

## Known Limits

- Knowledge base covers 24 Wikipedia articles across the Big 3; obscure manga-only details fall back to general knowledge (labeled accordingly).
- `DATABASE_URL` is optional during local smoke testing; without it, lexical search and saved history disable cleanly.
- Rate limiting fails open if Upstash Redis is temporarily unreachable.
- The zero-dependency Markdown renderer supports headings, paragraphs, ordered/unordered lists, blockquotes, fenced/inline code, bold/italic, and `http(s)` links; raw HTML and Markdown tables are rendered as plain text.
- Eval latency includes cross-process `node scripts/lexicalQuery.mjs` startup per question; in-app latency is lower thanks to the pooled `pg` connection.
