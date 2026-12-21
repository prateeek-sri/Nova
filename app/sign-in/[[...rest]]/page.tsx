"use client";

import { ClerkLoading, SignIn } from "@clerk/nextjs";
import { Loader2 } from "lucide-react";
import Link from "next/link";

export default function SignInPage() {
  return (
    <main className="flex flex-1 items-center justify-center bg-ground px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
            Sign in to Nova
          </h1>
          <p className="mt-1.5 text-sm text-ink-muted">
            Access source-backed chat and saved conversations.
          </p>
        </div>

        <div className="rounded-lg border border-line bg-surface p-4 sm:p-6">
          <ClerkLoading>
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-ink-muted">
              <Loader2 className="h-4 w-4 animate-spin text-ember-soft" aria-hidden="true" />
              <span>Loading sign-in form...</span>
            </div>
          </ClerkLoading>
          <SignIn
            routing="path"
            path="/sign-in"
            fallbackRedirectUrl="/chat"
            appearance={{
              variables: {
                colorPrimary: "#e8632c",
                colorBackground: "#151311",
                colorInputBackground: "#0c0b0a",
                colorInputText: "#f2ece4",
                colorText: "#f2ece4",
                colorTextSecondary: "#9c9489",
                borderRadius: "0.375rem",
              },
              elements: {
                card: "shadow-none bg-transparent p-0 border-0",
                rootBox: "w-full",
                header: "hidden",
                footer: "hidden",
                formButtonPrimary:
                  "bg-ember hover:bg-ember-soft text-ground font-semibold",
              },
            }}
          />
        </div>

        <p className="mt-4 text-center text-sm text-ink-muted">
          No account yet?{" "}
          <Link href="/sign-up" className="text-ember-soft hover:underline">
            Create one
          </Link>
        </p>
      </div>
    </main>
  );
}
