import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { listConversations } from "@/lib/conversations";
import { isDbConfigured } from "@/lib/db";

export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  if (!isDbConfigured()) {
    return NextResponse.json({ configured: false, conversations: [] }, { status: 200 });
  }

  try {
    const conversations = await listConversations(userId);
    return NextResponse.json({ configured: true, conversations });
  } catch (err) {
    console.error("Failed to list conversations:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to load conversations." }, { status: 500 });
  }
}
