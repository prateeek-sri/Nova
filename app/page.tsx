"use client";

import { ClerkLoaded, ClerkLoading, SignedIn, SignedOut, SignInButton } from "@clerk/nextjs";
import { ArrowRight, CheckCircle2, ExternalLink, Filter, History, Radio } from "lucide-react";
import Link from "next/link";

const SERIES = [
  {
    name: "One Piece",
    scope: "Characters, Devil Fruits, Haki, Straw Hat crew, major sagas, and Yonko arcs.",
    tag: "one_piece",
  },
  {
    name: "Naruto",
    scope: "Chakra systems, Jutsu, Tailed Beasts, Akatsuki, Shippuden, and Shinobi villages.",
    tag: "naruto",
  },
  {
    name: "Bleach",
    scope: "Zanpakutō, Bankai, Soul Society, Gotei 13, Hollows, and Thousand-Year Blood War.",
    tag: "bleach",
  },
];

const PIPELINE = [
  {
    icon: Filter,
    title: "Series-filtered vector retrieval",
    body: "Questions are embedded at 768 dimensions with cosine similarity against cleaned Wikipedia extracts in AstraDB, optionally filtered to one series.",
  },
  {
    icon: Radio,
    title: "Streaming answers with citations",
    body: "Replies stream over NDJSON as Gemini generates them. Each answer is labeled from sources or general knowledge, with links to matched pages.",
  },
  {
    icon: History,
    title: "Follow-up memory in Postgres",
    body: "Short follow-ups like \"What about his brother?\" are rewritten into standalone queries before search. History is stored in PostgreSQL when configured.",
  },
];

export default function HomePage() {
  return (
    <main className="flex-1 bg-ground">
      {/* Split Editorial Hero */}
      <section className="mx-auto grid max-w-6xl gap-12 px-4 pb-20 pt-14 sm:px-6 lg:grid-cols-12 lg:items-center lg:gap-10 lg:pt-24">
        <div className="lg:col-span-7">
          <p className="font-mono text-xs uppercase tracking-[0.14em] text-ember-soft">
            One Piece · Naruto · Bleach
          </p>
          <h1 className="mt-4 font-display text-4xl font-extrabold tracking-tight text-ink sm:text-5xl lg:text-6xl lg:leading-[1.05]">
            Anime lore answers you can actually verify.
          </h1>
          <p className="mt-5 max-w-xl text-base leading-relaxed text-ink-muted sm:text-lg">
            Nova searches a knowledge base built from Wikipedia articles on the Big 3,
            streams concise answers from Gemini, and shows which pages backed the reply.
            When retrieval comes up empty, it tells you.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <ClerkLoading>
              <Link
                href="/sign-in"
                className="inline-flex items-center gap-2 rounded-md bg-ember px-5 py-2.5 text-sm font-semibold text-ground hover:bg-ember-soft transition-colors"
              >
                Sign in to chat
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                href="/sign-up"
                className="rounded-md border border-line bg-surface px-5 py-2.5 text-sm font-medium text-ink hover:border-ink-muted/50 transition-colors"
              >
                Create account
              </Link>
            </ClerkLoading>
            <ClerkLoaded>
              <SignedIn>
                <Link
                  href="/chat"
                  className="inline-flex items-center gap-2 rounded-md bg-ember px-5 py-2.5 text-sm font-semibold text-ground hover:bg-ember-soft transition-colors"
                >
                  Open chat
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </SignedIn>
              <SignedOut>
                <SignInButton mode="modal" fallbackRedirectUrl="/chat">
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 rounded-md bg-ember px-5 py-2.5 text-sm font-semibold text-ground hover:bg-ember-soft transition-colors"
                  >
                    Sign in to chat
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </SignInButton>
                <Link
                  href="/sign-up"
                  className="rounded-md border border-line bg-surface px-5 py-2.5 text-sm font-medium text-ink hover:border-ink-muted/50 transition-colors"
                >
                  Create account
                </Link>
              </SignedOut>
            </ClerkLoaded>
          </div>
        </div>

        {/* Signature visual anchor: transparent sample output */}
        <div className="lg:col-span-5">
          <div className="rounded-lg border border-line bg-surface p-5">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <span className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
                Sample response
              </span>
              <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                From sources
              </span>
            </div>

            <div className="mt-4 space-y-4">
              <div className="ml-auto max-w-[85%] rounded-md bg-surface-elevated px-3.5 py-2.5 text-sm text-ink">
                How does Bankai differ from Shikai?
              </div>

              <div className="space-y-3 text-sm leading-relaxed text-ink/90">
                <p>
                  Shikai is the initial release of a Zanpakutō, unlocked by learning its
                  name. Bankai is the final release, typically increasing combat output
                  significantly and granting new techniques tied to that spirit.
                </p>
                <div className="border-t border-line pt-3">
                  <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-ink-muted">
                    Retrieved excerpts (filter: bleach)
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <span className="inline-flex items-center gap-1 rounded border border-line bg-ground px-2.5 py-1 font-mono text-[11px] text-ink-muted">
                      Bleach (manga)
                      <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                    </span>
                    <span className="inline-flex items-center gap-1 rounded border border-line bg-ground px-2.5 py-1 font-mono text-[11px] text-ink-muted">
                      Ichigo Kurosaki
                      <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Series Coverage */}
      <section className="border-t border-line bg-surface/40">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="mb-8 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <h2 className="font-display text-2xl font-bold tracking-tight text-ink">
              Indexed knowledge base
            </h2>
            <p className="text-sm text-ink-muted">
              Cleaned Wikipedia extracts, chunked and tagged by series.
            </p>
          </div>

          <div className="grid gap-px overflow-hidden rounded-lg border border-line bg-line md:grid-cols-3">
            {SERIES.map((item) => (
              <div key={item.tag} className="bg-ground p-6">
                <span className="font-mono text-[11px] text-ember-soft">{item.tag}</span>
                <h3 className="mt-2 font-display text-xl font-semibold text-ink">
                  {item.name}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-muted">{item.scope}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How Retrieval Works */}
      <section className="border-t border-line">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <h2 className="mb-8 font-display text-2xl font-bold tracking-tight text-ink">
            How answers are grounded
          </h2>
          <div className="grid gap-8 md:grid-cols-3">
            {PIPELINE.map(({ icon: Icon, title, body }) => (
              <div key={title} className="space-y-3">
                <Icon className="h-5 w-5 text-ember-soft" aria-hidden="true" />
                <h3 className="font-display text-base font-semibold text-ink">{title}</h3>
                <p className="text-sm leading-relaxed text-ink-muted">{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}
