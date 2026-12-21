import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { deleteConversation, getConversationMessages } from "@/lib/conversations";
import { isDbConfigured } from "@/lib/db";

const idSchema = z.string().uuid();

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  if (!isDbConfigured()) {
    return NextResponse.json({ error: "Database is not configured." }, { status: 503 });
  }

  const { id } = await context.params;
  if (!idSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid conversation ID." }, { status: 400 });
  }

  try {
    const result = await getConversationMessages(userId, id);
    if (!result) {
      return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
    }
    return NextResponse.json(result);
  } catch (err) {
    console.error("Failed to load conversation:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to load conversation." }, { status: 500 });
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  if (!isDbConfigured()) {
    return NextResponse.json({ error: "Database is not configured." }, { status: 503 });
  }

  const { id } = await context.params;
  if (!idSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid conversation ID." }, { status: 400 });
  }

  try {
    const deleted = await deleteConversation(userId, id);
    if (!deleted) {
      return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
    }
    return NextResponse.json({ deleted: true });
  } catch (err) {
    console.error("Failed to delete conversation:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to delete conversation." }, { status: 500 });
  }
}
