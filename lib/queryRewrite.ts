import { getGenAI } from "./rag";
import { needsQueryRewrite, type Turn } from "./ragHelpers";

export { needsQueryRewrite, type Turn };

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

  try {
    const res = await genAI.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      config: {
        maxOutputTokens: 100,
        temperature: 0,
        thinkingConfig: { thinkingBudget: 0 },
      },
    });

    const rewritten = res.text?.trim().replace(/^["']|["']$/g, "");
    if (!rewritten || rewritten.length > 300) {
      return question;
    }
    return rewritten;
  } catch (err) {
    console.warn(
      "Query rewrite failed, using original question:",
      err instanceof Error ? err.message : err
    );
    return question;
  }
}
