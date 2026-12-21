import assert from "node:assert/strict";
import test from "node:test";
import { parseNdjsonChunk } from "../lib/ndjson.ts";
import {
  applyRerankScores,
  deduplicateSources,
  isGroundedFromChunks,
  needsQueryRewrite,
  reciprocalRankFusion,
} from "../lib/ragHelpers.ts";
import { extractChatInput } from "../lib/validation.ts";

test("extractChatInput handles single message and series filter", () => {
  const out = extractChatInput({
    message: "  Who is Zoro?  ",
    series: "one_piece",
    messages: [],
  });
  assert.equal(out.question, "Who is Zoro?");
  assert.equal(out.series, "one_piece");
  assert.deepEqual(out.history, []);
});

test("extractChatInput extracts latest message and caps history", () => {
  const history = Array.from({ length: 14 }, (_, i) => ({
    role: i % 2 === 0 ? "user" : "assistant",
    content: `turn ${i}`,
  }));
  const out = extractChatInput({ messages: history });
  assert.equal(out.question, "turn 13");
  assert.equal(out.history.length, 10);
});

test("extractChatInput rejects empty or oversized input", () => {
  assert.throws(() => extractChatInput({ message: "   " }));
  assert.throws(() => extractChatInput({ message: "a".repeat(2001) }));
  assert.throws(() => extractChatInput({ message: "hi", series: "dragon_ball" }));
});

test("parseNdjsonChunk handles partial lines and skips bad JSON", () => {
  const first = parseNdjsonChunk(
    "",
    '{"type":"delta","text":"Hel"}\nnot-json\n{"type":"del'
  );
  assert.equal(first.events.length, 1);
  assert.deepEqual(first.events[0], { type: "delta", text: "Hel" });
  assert.equal(first.remainder, '{"type":"del');

  const second = parseNdjsonChunk(first.remainder, 'ta","text":"lo"}\n');
  assert.equal(second.events.length, 1);
  assert.deepEqual(second.events[0], { type: "delta", text: "lo" });
  assert.equal(second.remainder, "");
});

test("deduplicateSources keeps highest similarity score per URL", () => {
  const sources = deduplicateSources([
    { title: "Naruto", url: "https://en.wikipedia.org/wiki/Naruto", series: "naruto", score: 0.61 },
    { title: "Naruto", url: "https://en.wikipedia.org/wiki/Naruto", series: "naruto", score: 0.78 },
    { title: "Sasuke", url: "https://en.wikipedia.org/wiki/Sasuke_Uchiha", series: "naruto", score: 0.66 },
  ]);
  assert.equal(sources.length, 2);
  assert.equal(sources.find((s) => s.title === "Naruto")?.score, 0.78);
});

test("isGroundedFromChunks respects threshold boundary", () => {
  assert.equal(isGroundedFromChunks([], 0.55), false);
  assert.equal(
    isGroundedFromChunks([{ text: "x", title: "t", url: "u", series: "bleach", score: 0.54 }], 0.55),
    false
  );
  assert.equal(
    isGroundedFromChunks([{ text: "x", title: "t", url: "u", series: "bleach", score: 0.55 }], 0.55),
    true
  );
});

test("needsQueryRewrite triggers only for follow-ups", () => {
  assert.equal(needsQueryRewrite("Who is Luffy?", []), false);
  assert.equal(
    needsQueryRewrite("What about his brother?", [
      { role: "user", content: "Who is Luffy?" },
    ]),
    true
  );
  assert.equal(
    needsQueryRewrite("Explain how Soul Society organizes the thirteen court guard squads in Bleach", [
      { role: "user", content: "Hi" },
    ]),
    false
  );
});

test("reciprocalRankFusion boosts chunks found by both dense and lexical search", () => {
  const fused = reciprocalRankFusion(
    [
      { id: "a", text: "alpha", title: "A", url: "u1", series: "naruto", score: 0.9 },
      { id: "b", text: "beta", title: "B", url: "u2", series: "naruto", score: 0.8 },
    ],
    [
      { id: "b", text: "beta", title: "B", url: "u2", series: "naruto", score: 1.5 },
      { id: "c", text: "gamma", title: "C", url: "u3", series: "naruto", score: 1.1 },
    ],
    60,
    5
  );
  assert.equal(fused[0].id, "b");
  assert.equal(fused[0].matchedBy, "both");
  assert.equal(fused.find((x) => x.id === "a")?.matchedBy, "dense");
  assert.equal(fused.find((x) => x.id === "c")?.matchedBy, "lexical");
});

test("applyRerankScores reorders candidates and handles fenced JSON", () => {
  const candidates = [
    { id: "0", text: "first", title: "First", url: "u0", series: "bleach", score: 0.6 },
    { id: "1", text: "second", title: "Second", url: "u1", series: "bleach", score: 0.5 },
    { id: "2", text: "third", title: "Third", url: "u2", series: "bleach", score: 0.4 },
  ];
  const ranked = applyRerankScores(
    candidates,
    '```json\n[{"index":2,"score":9},{"index":0,"score":3},{"index":1,"score":7}]\n```',
    2
  );
  assert.deepEqual(
    ranked.map((r) => r.id),
    ["2", "1"]
  );
});
