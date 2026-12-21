import type { PoolClient, QueryResult, QueryResultRow } from "pg";
import type { Series, SourceCitation } from "./validation";

export interface ConversationDbClient {
  query: <T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[]
  ) => Promise<QueryResult<T>>;
  release?: () => void;
}

export interface ConversationDb {
  isDbConfigured?: () => boolean;
  query: <T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[]
  ) => Promise<QueryResult<T>>;
  connect?: () => Promise<ConversationDbClient>;
}

export class ConversationNotFoundError extends Error {
  constructor(conversationId?: string) {
    super(conversationId ? `Conversation ${conversationId} not found.` : "Conversation not found.");
    this.name = "ConversationNotFoundError";
  }
}

export interface ConversationSummary {
  id: string;
  title: string;
  series_filter: Series | null;
  created_at: string;
  updated_at: string;
  message_count: number;
}

export interface StoredMessage {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  sources: SourceCitation[];
  grounded: boolean | null;
  rewritten_query: string | null;
  created_at: string;
}

export interface ConversationTurn {
  role: "user" | "assistant";
  content: string;
}

export interface SaveConversationTurnParams {
  userId: string;
  conversationId: string | null;
  question: string;
  answer: string;
  seriesFilter: Series | null;
  sources: SourceCitation[];
  grounded: boolean;
  rewrittenQuery: string;
}

type DbModule = typeof import("./db");
let defaultDbPromise: Promise<ConversationDb> | undefined;

async function getDefaultDb(): Promise<ConversationDb> {
  if (!defaultDbPromise) {
    defaultDbPromise = import("./db")
      .catch(async () => {
        const nodeSpecifier = "./db.ts";
        return (await import(/* webpackIgnore: true */ nodeSpecifier)) as DbModule;
      })
      .then((mod) => ({
        isDbConfigured: mod.isDbConfigured,
        query: mod.query,
        connect: async (): Promise<PoolClient> => mod.getPool().connect(),
      }));
  }
  return defaultDbPromise;
}

async function resolveDb(db?: ConversationDb): Promise<ConversationDb> {
  if (db) return db;
  return getDefaultDb();
}

async function checkConfigured(db?: ConversationDb): Promise<boolean> {
  if (db?.isDbConfigured) return db.isDbConfigured();
  if (db) return true;
  const resolved = await getDefaultDb();
  return resolved.isDbConfigured ? resolved.isDbConfigured() : true;
}

function buildConversationTitle(question: string): string {
  const cleaned = question.replace(/\s+/g, " ").trim();
  return cleaned.length > 72 ? `${cleaned.slice(0, 69)}...` : cleaned || "New conversation";
}

export async function ensureUser(userId: string, db?: ConversationDb): Promise<void> {
  if (!(await checkConfigured(db))) return;
  const resolved = await resolveDb(db);
  await resolved.query(
    `INSERT INTO users (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`,
    [userId]
  );
}

export async function createConversation(
  userId: string,
  firstQuestion: string,
  seriesFilter: Series | null,
  db?: ConversationDb
): Promise<string> {
  await ensureUser(userId, db);
  const resolved = await resolveDb(db);
  const res = await resolved.query<{ id: string }>(
    `INSERT INTO conversations (user_id, title, series_filter)
     VALUES ($1, $2, $3)
     RETURNING id`,
    [userId, buildConversationTitle(firstQuestion), seriesFilter]
  );
  return res.rows[0].id;
}

export async function assertOwnedConversation(
  userId: string,
  conversationId: string | null,
  db?: ConversationDb
): Promise<{ id: string; series_filter: Series | null } | null> {
  if (!conversationId) return null;
  const resolved = await resolveDb(db);
  const res = await resolved.query<{ id: string; series_filter: Series | null }>(
    `SELECT id, series_filter
     FROM conversations
     WHERE id = $1 AND user_id = $2`,
    [conversationId, userId]
  );
  if (res.rows.length === 0) {
    throw new ConversationNotFoundError(conversationId);
  }
  return res.rows[0];
}

export async function ensureOwnedConversation(
  userId: string,
  conversationId: string | null,
  firstQuestion: string,
  seriesFilter: Series | null,
  db?: ConversationDb
): Promise<string> {
  if (conversationId) {
    const resolved = await resolveDb(db);
    const existing = await resolved.query<{ id: string }>(
      `SELECT id FROM conversations WHERE id = $1 AND user_id = $2`,
      [conversationId, userId]
    );
    if (existing.rows.length > 0) {
      return existing.rows[0].id;
    }
  }
  return createConversation(userId, firstQuestion, seriesFilter, db);
}

export async function appendMessage(
  params: {
    conversationId: string;
    role: "user" | "assistant";
    content: string;
    sources?: SourceCitation[];
    grounded?: boolean | null;
    rewrittenQuery?: string | null;
  },
  db?: ConversationDb
): Promise<void> {
  const resolved = await resolveDb(db);
  await resolved.query(
    `INSERT INTO messages (conversation_id, role, content, sources, grounded, rewritten_query, created_at)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, clock_timestamp())`,
    [
      params.conversationId,
      params.role,
      params.content,
      JSON.stringify(params.sources ?? []),
      params.grounded ?? null,
      params.rewrittenQuery ?? null,
    ]
  );

  await resolved.query(
    `UPDATE conversations SET updated_at = now() WHERE id = $1`,
    [params.conversationId]
  );
}

export async function listConversations(
  userId: string,
  db?: ConversationDb
): Promise<ConversationSummary[]> {
  const resolved = await resolveDb(db);
  const res = await resolved.query<ConversationSummary>(
    `SELECT
       c.id,
       c.title,
       c.series_filter,
       c.created_at,
       c.updated_at,
       COUNT(m.id)::int AS message_count
     FROM conversations c
     LEFT JOIN messages m ON m.conversation_id = c.id
     WHERE c.user_id = $1
     GROUP BY c.id
     ORDER BY c.updated_at DESC
     LIMIT 50`,
    [userId]
  );
  return res.rows;
}

export async function getConversationMessages(
  userId: string,
  conversationId: string,
  db?: ConversationDb
): Promise<{
  conversation: { id: string; title: string; series_filter: Series | null };
  messages: StoredMessage[];
} | null> {
  const resolved = await resolveDb(db);
  const convRes = await resolved.query<{ id: string; title: string; series_filter: Series | null }>(
    `SELECT id, title, series_filter FROM conversations WHERE id = $1 AND user_id = $2`,
    [conversationId, userId]
  );
  if (convRes.rows.length === 0) return null;

  const msgRes = await resolved.query<StoredMessage>(
    `SELECT id, conversation_id, role, content, sources, grounded, rewritten_query, created_at
     FROM messages
     WHERE conversation_id = $1
     ORDER BY created_at ASC, CASE role WHEN 'user' THEN 0 ELSE 1 END ASC, id ASC`,
    [conversationId]
  );

  return {
    conversation: convRes.rows[0],
    messages: msgRes.rows,
  };
}

export async function getRecentConversationTurns(
  userId: string,
  conversationId: string,
  limit = 10,
  db?: ConversationDb
): Promise<ConversationTurn[]> {
  const safeLimit = Math.max(0, Math.min(50, Math.trunc(limit)));
  if (safeLimit === 0) return [];

  const resolved = await resolveDb(db);
  const owned = await resolved.query<{ id: string }>(
    `SELECT id FROM conversations WHERE id = $1 AND user_id = $2`,
    [conversationId, userId]
  );
  if (owned.rows.length === 0) return [];

  const res = await resolved.query<ConversationTurn>(
    `SELECT role, content
     FROM (
       SELECT role, content, created_at, id
       FROM messages
       WHERE conversation_id = $1
       ORDER BY created_at DESC, CASE role WHEN 'assistant' THEN 0 ELSE 1 END ASC, id DESC
       LIMIT $2
     ) recent
     ORDER BY created_at ASC, CASE role WHEN 'user' THEN 0 ELSE 1 END ASC, id ASC`,
    [conversationId, safeLimit]
  );
  return res.rows.map((row) => ({
    role: row.role,
    content: row.content,
  }));
}

export async function saveConversationTurn(
  params: SaveConversationTurnParams,
  db?: ConversationDb
): Promise<string | null> {
  const resolved = await resolveDb(db);
  const client: ConversationDbClient = resolved.connect ? await resolved.connect() : resolved;

  try {
    await client.query("BEGIN");

    let targetConversationId: string;
    if (params.conversationId === null) {
      await client.query(
        `INSERT INTO users (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`,
        [params.userId]
      );
      const convRes = await client.query<{ id: string }>(
        `INSERT INTO conversations (user_id, title, series_filter)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [params.userId, buildConversationTitle(params.question), params.seriesFilter]
      );
      targetConversationId = convRes.rows[0].id;
    } else {
      const updateRes = await client.query(
        `UPDATE conversations
         SET updated_at = now(), series_filter = $3
         WHERE id = $1 AND user_id = $2`,
        [params.conversationId, params.userId, params.seriesFilter]
      );
      if ((updateRes.rowCount ?? 0) === 0) {
        await client.query("ROLLBACK");
        return null;
      }
      targetConversationId = params.conversationId;
    }

    await client.query(
      `INSERT INTO messages (conversation_id, role, content, sources, grounded, rewritten_query, created_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, clock_timestamp())`,
      [targetConversationId, "user", params.question, "[]", null, null]
    );

    await client.query(
      `INSERT INTO messages (conversation_id, role, content, sources, grounded, rewritten_query, created_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, clock_timestamp())`,
      [
        targetConversationId,
        "assistant",
        params.answer,
        JSON.stringify(params.sources),
        params.grounded,
        params.rewrittenQuery,
      ]
    );

    await client.query("COMMIT");
    return targetConversationId;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release?.();
  }
}

export async function deleteConversation(
  userId: string,
  conversationId: string,
  db?: ConversationDb
): Promise<boolean> {
  const resolved = await resolveDb(db);
  const res = await resolved.query(
    `DELETE FROM conversations WHERE id = $1 AND user_id = $2`,
    [conversationId, userId]
  );
  return (res.rowCount ?? 0) > 0;
}
