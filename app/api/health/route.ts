import { NextResponse } from "next/server";
import { isDbConfigured, query } from "@/lib/db";
import { checkHealth } from "@/lib/health";

export async function GET() {
  const result = await checkHealth({ isDbConfigured, query });
  return NextResponse.json(result.body, { status: result.httpStatus });
}
