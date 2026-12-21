import type { ChatStreamEvent } from "./validation";

export interface ParseChunkResult {
  events: ChatStreamEvent[];
  remainder: string;
}

export function parseNdjsonChunk(buffer: string, chunk: string): ParseChunkResult {
  const combined = buffer + chunk;
  const lines = combined.split("\n");
  const remainder = lines.pop() ?? "";
  const events: ChatStreamEvent[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    try {
      const parsed = JSON.parse(line) as ChatStreamEvent;
      if (parsed && typeof parsed === "object" && "type" in parsed) {
        events.push(parsed);
      }
    } catch {
      // Ignore malformed line fragments rather than crashing the stream UI.
    }
  }

  return { events, remainder };
}
