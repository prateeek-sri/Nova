"use client";

import {
  ClerkLoaded,
  ClerkLoading,
  SignedIn,
  SignedOut,
  SignInButton,
  SignUpButton,
  UserButton,
} from "@clerk/nextjs";
import { MessageSquare } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

export default function Navbar() {
  const pathname = usePathname();
  const isChat = pathname?.startsWith("/chat");

  return (
    <header className="sticky top-0 z-50 w-full border-b border-line bg-ground/90 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link
          href="/"
          className="flex items-center gap-2.5 text-ink hover:text-white transition-colors"
        >
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-ember font-display text-sm font-extrabold text-ground">
            N
          </span>
          <span className="font-display text-lg font-bold tracking-tight">Nova</span>
        </Link>

        <nav className="flex items-center gap-3 sm:gap-5" aria-label="Main navigation">
          <Link
            href="/"
            className={`text-sm transition-colors ${
              pathname === "/" ? "text-ink font-medium" : "text-ink-muted hover:text-ink"
            }`}
          >
            Overview
          </Link>

          <ClerkLoading>
            <Link
              href="/sign-in"
              className="text-sm text-ink-muted hover:text-ink transition-colors"
            >
              Sign in
            </Link>
            <Link
              href="/sign-up"
              className="rounded-md bg-ember px-3.5 py-1.5 text-sm font-semibold text-ground hover:bg-ember-soft transition-colors"
            >
              Start
            </Link>
          </ClerkLoading>

          <ClerkLoaded>
            <SignedIn>
              <Link
                href="/chat"
                className={`inline-flex items-center gap-1.5 text-sm transition-colors ${
                  isChat ? "text-ember-soft font-medium" : "text-ink-muted hover:text-ink"
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                Chat
              </Link>
              <UserButton />
            </SignedIn>

            <SignedOut>
              <SignInButton mode="modal" fallbackRedirectUrl="/chat">
                <button
                  type="button"
                  className="text-sm text-ink-muted hover:text-ink transition-colors"
                >
                  Sign in
                </button>
              </SignInButton>
              <SignUpButton mode="modal" fallbackRedirectUrl="/chat">
                <button
                  type="button"
                  className="rounded-md bg-ember px-3.5 py-1.5 text-sm font-semibold text-ground hover:bg-ember-soft transition-colors"
                >
                  Start
                </button>
              </SignUpButton>
            </SignedOut>
          </ClerkLoaded>
        </nav>
      </div>
    </header>
  );
}
