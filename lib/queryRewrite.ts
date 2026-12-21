import { getGenAI } from "./rag";
import { needsQueryRewrite, type Turn } from "./ragHelpers";

export { needsQueryRewrite, type Turn };

const REWRITE_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash"] as const;

export async function rewriteFollowUpQuery(
  question: string,
  history: Turn[]
): Promise<string> {
  if (!needsQueryRewrite(question, history)) {
    return question;
  }

  const genAI = getGenAI();
  if (!genAI) {
    return question;
  }

  const recentTurns = history
    .slice(-6)
    .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content.slice(0, 400)}`)
    .join("\n");

  const prompt = [
    "Rewrite the final user question into one standalone search query for an anime knowledge base (One Piece, Naruto, Bleach).",
    "Resolve pronouns and references using the conversation history.",
    "Return only the rewritten query with no quotes or explanation.",
    "",
    "Conversation:",
    recentTurns,
    "",
    `Latest question: ${question}`,
    "Standalone query:",
  ].join("\n");

  let lastErr: unknown = null;
  for (const modelName of REWRITE_MODELS) {
    try {
      const res = await genAI.models.generateContent({
        model: modelName,
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        config: {
          maxOutputTokens: 100,
          temperature: 0,
          ...(modelName.startsWith("gemini-2.5")
            ? { thinkingConfig: { thinkingBudget: 0 } }
            : {}),
        },
      });

      const rewritten = res.text?.trim().replace(/^["']|["']$/g, "");
      if (!rewritten || rewritten.length > 300) {
        return question;
      }
      return rewritten;
    } catch (err) {
      lastErr = err;
      console.warn(
        `Query rewrite failed with ${modelName}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  console.warn(
    "Query rewrite failed across all models, using original question:",
    lastErr instanceof Error ? lastErr.message : lastErr
  );
  return question;
}
