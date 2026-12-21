"use client";

import MarkdownContent from "@/app/components/MarkdownContent";
import { isSafeHttpUrl } from "@/lib/markdown";
import { parseNdjsonChunk } from "@/lib/ndjson";
import {
  RETRIEVAL_MODE_LABELS,
  RETRIEVAL_MODES,
  SERIES_LABELS,
  SERIES_VALUES,
  type ChatStreamEvent,
  type RetrievalMode,
  type Series,
  type SourceCitation,
} from "@/lib/validation";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  History,
  Loader2,
  MessageSquarePlus,
  Send,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources?: SourceCitation[];
  grounded?: boolean | null;
  rewrittenQuery?: string | null;
  mode?: RetrievalMode;
}

interface ConversationSummary {
  id: string;
  title: string;
  series_filter: Series | null;
  updated_at: string;
  message_count: number;
}

const STARTERS = [
  "How does Luffy's Gear 5 work?",
  "Who formed the Akatsuki and why?",
  "Explain Shikai vs Bankai in Bleach.",
  "What happened during the Marineford arc?",
];

export default function ChatPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [series, setSeries] = useState<Series | null>(null);
  const [mode, setMode] = useState<RetrievalMode>("hybrid_rerank");

  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [dbConfigured, setDbConfigured] = useState<boolean>(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const openRequestIdRef = useRef(0);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadConversations = useCallback(async () => {
    try {
      const res = await fetch("/api/conversations");
      if (!res.ok) return;
      const data = await res.json();
      setDbConfigured(Boolean(data.configured));
      if (Array.isArray(data.conversations)) {
        setConversations(data.conversations);
      }
    } catch {
      // Sidebar stays optional if history API is unreachable.
    }
  }, []);

  useEffect(() => {
    loadConversations();
    inputRef.current?.focus();
    return () => {
      abortControllerRef.current?.abort();
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current);
      }
    };
  }, [loadConversations]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSidebarOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [sidebarOpen]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const stopGenerating = () => {
    abortControllerRef.current?.abort();
  };

  const copyMessage = async (id: string, text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedMessageId(id);
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current);
      }
      copyTimeoutRef.current = setTimeout(() => {
        setCopiedMessageId((curr) => (curr === id ? null : curr));
      }, 2000);
    } catch {
      // Ignore clipboard permission errors silently.
    }
  };

  const startNewChat = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    openRequestIdRef.current += 1;
    setLoading(false);
    setMessages([]);
    setConversationId(null);
    setError(null);
    setSidebarOpen(false);
    inputRef.current?.focus();
  };

  const openConversation = async (id: string) => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setLoading(false);
    setError(null);

    const requestId = ++openRequestIdRef.current;
    try {
      const res = await fetch(`/api/conversations/${id}`);
      if (openRequestIdRef.current !== requestId) return;
      if (!res.ok) {
        setError("Could not load that conversation.");
        return;
      }
      const data = await res.json();
      if (openRequestIdRef.current !== requestId) return;

      setConversationId(data.conversation.id);
      setSeries(data.conversation.series_filter ?? null);
      setMessages(
        (data.messages || []).map(
          (m: {
            id: string;
            role: "user" | "assistant";
            content: string;
            sources?: SourceCitation[];
            grounded?: boolean | null;
            rewritten_query?: string | null;
            mode?: RetrievalMode;
          }) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            sources: m.sources ?? [],
            grounded: m.grounded ?? null,
            rewrittenQuery: m.rewritten_query ?? null,
            mode: m.mode,
          })
        )
      );
      setSidebarOpen(false);
    } catch {
      if (openRequestIdRef.current === requestId) {
        setError("Network error while loading conversation.");
      }
    }
  };

  const removeConversation = async (id: string) => {
    try {
      const res = await fetch(`/api/conversations/${id}`, { method: "DELETE" });
      if (!res.ok) return;
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (conversationId === id) {
        startNewChat();
      }
    } catch {
      setError("Could not delete that conversation.");
    }
  };

  const sendMessage = async (overrideText?: string) => {
    const trimmed = (overrideText ?? input).trim();
    if (!trimmed || loading) return;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setError(null);
    setInput("");
    setLoading(true);

    const userMsgId = crypto.randomUUID();
    const assistantMsgId = crypto.randomUUID();

    const historyPayload = messages
      .filter((m) => m.content.trim().length > 0)
      .slice(-10)
      .map((m) => ({
        role: m.role,
        content: m.content,
      }));

    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: "user", content: trimmed },
      { id: assistantMsgId, role: "assistant", content: "", sources: [], grounded: null },
    ]);

    const handleStreamEvent = (event: ChatStreamEvent) => {
      if (event.type === "meta") {
        if (event.conversationId) setConversationId(event.conversationId);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  sources: event.sources,
                  grounded: event.grounded,
                  rewrittenQuery:
                    event.rewrittenQuery !== trimmed ? event.rewrittenQuery : null,
                  mode: event.mode,
                }
              : m
          )
        );
      } else if (event.type === "delta") {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId ? { ...m, content: m.content + event.text } : m
          )
        );
      } else if (event.type === "error") {
        setError(event.message);
        setMessages((prev) =>
          prev.filter((m) => m.id !== assistantMsgId || m.content.trim().length > 0)
        );
      } else if (event.type === "done" && event.conversationId) {
        setConversationId(event.conversationId);
        loadConversations();
      }
    };

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          message: trimmed,
          messages: historyPayload,
          series,
          mode,
          conversationId,
        }),
      });

      if (controller.signal.aborted || abortControllerRef.current !== controller) {
        return;
      }

      if (!res.ok) {
        let message = `Request failed (${res.status}).`;
        try {
          const errJson = await res.json();
          if (errJson?.error) message = errJson.error;
        } catch {
          // Use fallback HTTP error message.
        }
        setError(message);
        setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
        return;
      }

      if (!res.body) {
        setError("Response stream was empty.");
        setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (controller.signal.aborted || abortControllerRef.current !== controller) {
          await reader.cancel().catch(() => {});
          break;
        }
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        const parsed = parseNdjsonChunk(buffer, chunk);
        buffer = parsed.remainder;

        for (const event of parsed.events) {
          if (controller.signal.aborted || abortControllerRef.current !== controller) {
            break;
          }
          handleStreamEvent(event);
        }
      }

      if (!controller.signal.aborted && abortControllerRef.current === controller) {
        const tail = decoder.decode();
        const flushed = parseNdjsonChunk(buffer + tail, "\n");
        for (const event of flushed.events) {
          handleStreamEvent(event);
        }
        setMessages((prev) =>
          prev.filter((m) => m.id !== assistantMsgId || m.content.trim().length > 0)
        );
      }
    } catch (err) {
      const isAbort =
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === "AbortError");
      if (!isAbort && abortControllerRef.current === controller) {
        setError("Network error. Please check your connection and try again.");
      }
      setMessages((prev) =>
        prev.filter((m) => m.id !== assistantMsgId || m.content.trim().length > 0)
      );
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setLoading(false);
        inputRef.current?.focus();
      }
    }
  };

  return (
    <div className="mx-auto flex h-[calc(100vh-3.5rem)] w-full max-w-6xl overflow-hidden bg-ground">
      {sidebarOpen && (
        <div
          className="fixed inset-0 top-14 z-30 bg-black/60 backdrop-blur-[1px] lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Desktop & mobile history sidebar */}
      <aside
        className={`${
          sidebarOpen ? "fixed inset-y-14 left-0 z-40 flex" : "hidden"
        } w-64 shrink-0 flex-col border-r border-line bg-surface lg:static lg:flex`}
        aria-label="Conversation history"
      >
        <div className="flex items-center justify-between border-b border-line p-3">
          <button
            type="button"
            onClick={startNewChat}
            className="flex flex-1 items-center justify-center gap-2 rounded-md border border-line bg-surface-elevated px-3 py-2 text-xs font-medium text-ink hover:border-ember/60 transition-colors"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
            New chat
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="ml-2 rounded p-1.5 text-ink-muted hover:text-ink lg:hidden"
            aria-label="Close history"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {!dbConfigured ? (
            <p className="px-2 py-4 text-xs leading-relaxed text-ink-muted">
              Saved history activates once <code className="font-mono text-ink/80">DATABASE_URL</code> is configured. Multi-turn memory still works during this session.
            </p>
          ) : conversations.length === 0 ? (
            <p className="px-2 py-4 text-xs text-ink-muted">No saved conversations yet.</p>
          ) : (
            <ul className="space-y-1">
              {conversations.map((conv) => (
                <li
                  key={conv.id}
                  className={`group flex items-center gap-1 rounded-md px-2 py-1.5 transition-colors ${
                    conv.id === conversationId
                      ? "bg-surface-elevated text-ink"
                      : "text-ink-muted hover:bg-surface-elevated/60 hover:text-ink"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => openConversation(conv.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate text-xs font-medium">{conv.title}</p>
                    <p className="font-mono text-[10px] text-ink-muted/70">
                      {conv.message_count} msgs
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => removeConversation(conv.id)}
                    className="rounded p-1 text-ink-muted opacity-0 hover:text-red-400 focus:opacity-100 group-hover:opacity-100 transition-opacity"
                    aria-label={`Delete ${conv.title}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      {/* Main chat pane */}
      <main className="flex min-w-0 flex-1 flex-col">
        {/* Top bar: mobile history toggle + series filter chips */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1 text-xs text-ink-muted hover:text-ink lg:hidden"
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              History
            </button>
            <span className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
              Filter:
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Retrieval mode">
              {RETRIEVAL_MODES.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setMode(value)}
                  className={`rounded-md border px-2 py-1 font-mono text-[10px] font-medium transition-colors ${
                    mode === value
                      ? "border-sky-500/60 bg-sky-500/15 text-sky-300"
                      : "border-line bg-surface text-ink-muted hover:text-ink"
                  }`}
                >
                  {RETRIEVAL_MODE_LABELS[value]}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter retrieval by series">
              <button
                type="button"
                onClick={() => setSeries(null)}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                  series === null
                    ? "border-ember bg-ember/15 text-ember-soft"
                    : "border-line bg-surface text-ink-muted hover:text-ink"
                }`}
              >
                All series
              </button>
              {SERIES_VALUES.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setSeries(value)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    series === value
                      ? "border-ember bg-ember/15 text-ember-soft"
                      : "border-line bg-surface text-ink-muted hover:text-ink"
                  }`}
                >
                  {SERIES_LABELS[value]}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
          <div className="mx-auto flex max-w-3xl flex-col gap-5">
            {messages.length === 0 && (
              <div className="flex flex-col items-start justify-center py-12">
                <p className="font-mono text-xs uppercase tracking-[0.12em] text-ember-soft">
                  Ready
                </p>
                <h1 className="mt-2 font-display text-2xl font-bold text-ink sm:text-3xl">
                  Ask about One Piece, Naruto, or Bleach.
                </h1>
                <p className="mt-2 max-w-lg text-sm text-ink-muted">
                  Answers stream in real time with source links when matching Wikipedia
                  excerpts are found, and clearly note when falling back to general knowledge.
                </p>

                <div className="mt-6 flex flex-wrap gap-2">
                  {STARTERS.map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      onClick={() => sendMessage(starter)}
                      className="rounded-md border border-line bg-surface px-3 py-2 text-left text-xs text-ink-muted hover:border-ember/50 hover:text-ink transition-colors"
                    >
                      {starter}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg) => (
              <article
                key={msg.id}
                className={`flex flex-col ${
                  msg.role === "user" ? "items-end" : "items-start"
                }`}
              >
                {msg.role === "user" ? (
                  <div className="max-w-[85%] rounded-lg bg-surface-elevated px-4 py-2.5 text-sm leading-relaxed text-ink whitespace-pre-wrap sm:max-w-[75%]">
                    {msg.content}
                  </div>
                ) : (
                  <div className="w-full max-w-[92%] space-y-2.5 rounded-lg border border-line bg-surface px-4 py-3.5 sm:max-w-[85%]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[10px] font-medium uppercase tracking-wider text-ink-muted">
                        Nova
                      </span>
                      {msg.mode && (
                        <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                          {RETRIEVAL_MODE_LABELS[msg.mode] ?? msg.mode}
                        </span>
                      )}
                      {msg.grounded === true && (
                        <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                          <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
                          From sources
                        </span>
                      )}
                      {msg.grounded === false && (
                        <span className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                          General knowledge
                        </span>
                      )}
                      {msg.rewrittenQuery && (
                        <span className="truncate font-mono text-[10px] text-ink-muted">
                          searched: &ldquo;{msg.rewrittenQuery}&rdquo;
                        </span>
                      )}
                      {msg.content.trim().length > 0 && (
                        <button
                          type="button"
                          onClick={() => copyMessage(msg.id, msg.content)}
                          aria-label={
                            copiedMessageId === msg.id
                              ? "Copied response"
                              : "Copy response"
                          }
                          className="ml-auto inline-flex items-center gap-1 rounded border border-line bg-ground px-1.5 py-0.5 font-mono text-[10px] text-ink-muted hover:border-ember/50 hover:text-ink transition-colors"
                        >
                          {copiedMessageId === msg.id ? (
                            <>
                              <Check
                                className="h-2.5 w-2.5 text-emerald-300"
                                aria-hidden="true"
                              />
                              <span className="text-emerald-300">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-2.5 w-2.5" aria-hidden="true" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    {msg.content ? (
                      <MarkdownContent content={msg.content} />
                    ) : (
                      <div className="text-sm leading-relaxed text-ink-muted">
                        <span className="inline-flex items-center gap-2">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-ember-soft" />
                          Searching and drafting...
                        </span>
                      </div>
                    )}

                    {msg.sources && msg.sources.length > 0 && (
                      <div className="border-t border-line pt-2.5">
                        <p className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-ink-muted">
                          Sources
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {msg.sources.map((src, idx) => {
                            const safeUrl =
                              src.url && isSafeHttpUrl(src.url) ? src.url : null;
                            const badgeContent = (
                              <>
                                <span>{src.title}</span>
                                {src.matchedBy && (
                                  <span
                                    className={`rounded px-1 py-px text-[9px] uppercase ${
                                      src.matchedBy === "both"
                                        ? "bg-emerald-500/15 text-emerald-300"
                                        : src.matchedBy === "lexical"
                                          ? "bg-amber-500/15 text-amber-300"
                                          : "bg-sky-500/15 text-sky-300"
                                    }`}
                                  >
                                    {src.matchedBy}
                                  </span>
                                )}
                                {safeUrl && (
                                  <ExternalLink
                                    className="h-2.5 w-2.5"
                                    aria-hidden="true"
                                  />
                                )}
                              </>
                            );

                            return safeUrl ? (
                              <a
                                key={`${src.url || src.title}-${idx}`}
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded border border-line bg-ground px-2 py-1 font-mono text-[10px] text-ink-muted hover:border-ember/50 hover:text-ink transition-colors"
                              >
                                {badgeContent}
                              </a>
                            ) : (
                              <span
                                key={`${src.url || src.title}-${idx}`}
                                className="inline-flex items-center gap-1 rounded border border-line bg-ground px-2 py-1 font-mono text-[10px] text-ink-muted"
                              >
                                {badgeContent}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </article>
            ))}

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <div ref={endRef} />
          </div>
        </div>

        {/* Input */}
        <div className="border-t border-line bg-ground px-4 py-3 sm:px-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="mx-auto flex max-w-3xl items-end gap-2 rounded-lg border border-line bg-surface p-1.5 focus-within:border-ember/70 transition-colors"
          >
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  sendMessage();
                }
              }}
              placeholder={
                series
                  ? `Ask about ${SERIES_LABELS[series]}... (Shift+Enter for newline)`
                  : "Ask about One Piece, Naruto, or Bleach... (Shift+Enter for newline)"
              }
              maxLength={2000}
              disabled={loading}
              aria-label="Ask a question"
              className="min-w-0 flex-1 resize-none bg-transparent px-3 py-2 text-sm leading-relaxed text-ink placeholder:text-ink-muted/70 focus:outline-none disabled:opacity-50"
            />
            {loading ? (
              <button
                type="button"
                onClick={stopGenerating}
                aria-label="Stop generating"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-ember/50 bg-ember/15 px-3 text-xs font-medium text-ember-soft hover:bg-ember/25 transition-colors"
              >
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                aria-label="Send message"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-ember text-ground hover:bg-ember-soft disabled:cursor-not-allowed disabled:opacity-35 transition-colors"
              >
                <Send className="h-4 w-4" />
              </button>
            )}
          </form>
        </div>
      </main>
    </div>
  );
}
