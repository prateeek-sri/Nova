import { isDbConfigured, query } from "./db";
import type { Series, SourceCitation } from "./validation";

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

function buildConversationTitle(question: string): string {
  const cleaned = question.replace(/\s+/g, " ").trim();
  return cleaned.length > 72 ? `${cleaned.slice(0, 69)}...` : cleaned || "New conversation";
}

export async function ensureUser(userId: string): Promise<void> {
  if (!isDbConfigured()) return;
  await query(
    `INSERT INTO users (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`,
    [userId]
  );
}

export async function createConversation(
  userId: string,
  firstQuestion: string,
  seriesFilter: Series | null
): Promise<string> {
  await ensureUser(userId);
  const res = await query<{ id: string }>(
    `INSERT INTO conversations (user_id, title, series_filter)
     VALUES ($1, $2, $3)
     RETURNING id`,
    [userId, buildConversationTitle(firstQuestion), seriesFilter]
  );
  return res.rows[0].id;
}

export async function ensureOwnedConversation(
  userId: string,
  conversationId: string | null,
  firstQuestion: string,
  seriesFilter: Series | null
): Promise<string> {
  if (conversationId) {
    const existing = await query<{ id: string }>(
      `SELECT id FROM conversations WHERE id = $1 AND user_id = $2`,
      [conversationId, userId]
    );
    if (existing.rows.length > 0) {
      return existing.rows[0].id;
    }
  }
  return createConversation(userId, firstQuestion, seriesFilter);
}

export async function appendMessage(params: {
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  sources?: SourceCitation[];
  grounded?: boolean | null;
  rewrittenQuery?: string | null;
}): Promise<void> {
  await query(
    `INSERT INTO messages (conversation_id, role, content, sources, grounded, rewritten_query)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
    [
      params.conversationId,
      params.role,
      params.content,
      JSON.stringify(params.sources ?? []),
      params.grounded ?? null,
      params.rewrittenQuery ?? null,
    ]
  );

  await query(
    `UPDATE conversations SET updated_at = now() WHERE id = $1`,
    [params.conversationId]
  );
}

export async function listConversations(userId: string): Promise<ConversationSummary[]> {
  const res = await query<ConversationSummary>(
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
  conversationId: string
): Promise<{ conversation: { id: string; title: string; series_filter: Series | null }; messages: StoredMessage[] } | null> {
  const convRes = await query<{ id: string; title: string; series_filter: Series | null }>(
    `SELECT id, title, series_filter FROM conversations WHERE id = $1 AND user_id = $2`,
    [conversationId, userId]
  );
  if (convRes.rows.length === 0) return null;

  const msgRes = await query<StoredMessage>(
    `SELECT id, conversation_id, role, content, sources, grounded, rewritten_query, created_at
     FROM messages
     WHERE conversation_id = $1
     ORDER BY created_at ASC`,
    [conversationId]
  );

  return {
    conversation: convRes.rows[0],
    messages: msgRes.rows,
  };
}

export async function deleteConversation(userId: string, conversationId: string): Promise<boolean> {
  const res = await query(
    `DELETE FROM conversations WHERE id = $1 AND user_id = $2`,
    [conversationId, userId]
  );
  return (res.rowCount ?? 0) > 0;
}
