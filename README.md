# Nova

Source-backed Q&A chatbot for **One Piece**, **Naruto**, and **Bleach**. Nova searches cleaned Wikipedia extracts stored in AstraDB, streams responses from Google Gemini, cites matched pages, labels whether an answer came from sources or general knowledge, rewrites follow-up questions for multi-turn memory, and stores chat history in PostgreSQL.

## Architecture

```mermaid
flowchart LR
  User[Browser / Next.js UI] -->|Clerk session| MW[middleware.ts]
  MW --> API[POST /api/chat]
  API -->|user:id limit| Redis[Upstash Redis]
  API -->|rewrite follow-up| Gemini[Gemini 2.5 Flash]
  API -->|embed 768-dim| Embed[gemini-embedding-001]
  Embed -->|cosine + series filter| Astra[AstraDB Vector Store]
  API -->|NDJSON stream| User
  API -->|conversations & messages| PG[(PostgreSQL)]
  Ingest[python/ingest.py] -->|MediaWiki API extracts| Wiki[Wikipedia API]
  Ingest -->|768-dim vectors + metadata| Astra
  Eval[python/eval.py] -->|20 test questions| Astra
```

## Key Design Decisions

| Decision | Choice | Why |
| :--- | :--- | :--- |
| Embedding size & metric | `outputDimensionality: 768` + `cosine` | Verified live: `gemini-embedding-001` returns `3072` dims (`l2_norm=1.0000`) by default and `768` dims (`l2_norm=0.5891`) when truncated. Truncated vectors are not unit-normalized, so `dot_product` breaks without manual normalization; `cosine` avoids that bug and cuts vector size 4×. |
| Chunking | `700` chars, `120` overlap | Balances keeping character/ability facts intact while fitting 5 excerpts comfortably into the prompt. |
| Retrieval count & grounding | Top `5`, threshold `0.55` cosine | If no chunk clears `0.55`, Nova marks the answer `General knowledge` and drops weak citations instead of pretending they support the reply. |
| Auth & rate limiting | Clerk `auth.protect()` + `user:{userId}` key | Blocks unauthenticated `/chat` and `/api/chat` (`401`), prevents IP spoofing, and stops shared networks from colliding in one rate-limit bucket. |
| Streaming wire format | NDJSON (`meta` → `delta`* → `done`) | Sends citations and grounding status before tokens finish and handles mid-stream errors cleanly. |
| Persistence | Raw SQL (`sql/schema.sql`) via `pg` | Uses `users`, `conversations`, and `messages` tables with foreign keys (`ON DELETE CASCADE`), `CHECK` constraints, and composite indexes. App still boots without `DATABASE_URL` (history sidebar disables cleanly). |
| Ingestion source | Wikipedia MediaWiki API (`explaintext=1`) | Returns article text directly without `<script>`, `<style>`, or nav menu noise. |

## Database Schema

Apply once to any Postgres instance (Neon, Supabase, or local):

```bash
psql "$DATABASE_URL" -f sql/schema.sql
```

Tables defined in [sql/schema.sql](sql/schema.sql):
- `users (id PK, created_at)` — Clerk user IDs
- `conversations (id UUID PK, user_id FK, title, series_filter, created_at, updated_at)` — indexed by `(user_id, updated_at DESC)`
- `messages (id UUID PK, conversation_id FK, role, content, sources JSONB, grounded, rewritten_query, created_at)` — indexed by `(conversation_id, created_at ASC)`

## Setup

1. Install Node dependencies:
   ```bash
   npm install
   ```
2. Copy environment template and fill in values:
   ```bash
   cp .env.example .env
   ```
3. (Optional, for saved chat history) Apply `sql/schema.sql` using your `DATABASE_URL`.
4. Install Python dependencies and ingest the Wikipedia knowledge base:
   ```bash
   pip install -r python/requirements.txt
   python3 python/ingest.py --recreate
   ```
5. Start the app:
   ```bash
   npm run dev
   ```

## Evaluation (Python)

`python/eval.py` runs 20 Big 3 questions from `python/eval_questions.json` against AstraDB and measures **Recall@5**, **MRR@5**, and **series accuracy**:

```bash
python3 python/eval.py --k 5 --label baseline_unfiltered
python3 python/eval.py --k 5 --use-series-filter --label filtered
```

| Run | Filter | Recall@5 | MRR@5 | Series Accuracy |
| :--- | :--- | :---: | :---: | :---: |
| Unfiltered (`613` chunks, `768`-dim `cosine`) | None | `0.90` (`18/20`) | `0.8125` | `0.95` (`19/20`) |
| Series-filtered (`613` chunks, `768`-dim `cosine`) | `series` | `1.00` (`20/20`) | `0.8225` | `1.00` (`20/20`) |

Adding the `series` metadata filter fixed both unfiltered misses (`nr-3` Akatsuki and `nr-4` Kakashi Hatake, which previously drifted cross-series to `Gotei 13`). Full per-question outputs are saved in `python/eval_results_unfiltered.json` and `python/eval_results_filtered.json`.

## Tests & Checks

```bash
npm run typecheck                  # TypeScript check
npm test                           # Node unit tests (validation, NDJSON, RAG helpers, rewrite check)
npm run build                      # Production Next.js build
python3 -m unittest discover -s python/tests -v  # Python chunker, cleaner, and eval metric tests
```

## Known Limits

- Knowledge base covers 24 Wikipedia articles across the Big 3; obscure manga-only details fall back to general knowledge (labeled accordingly).
- `DATABASE_URL` is optional during local smoke testing; without it, conversations stay in browser memory for the current session only.
- Rate limiting fails open if Upstash Redis is temporarily unreachable.
- Assistant answers render plain text / line breaks rather than a full Markdown AST renderer.
