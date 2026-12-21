import { NextResponse } from "next/server";
import { isDbConfigured } from "@/lib/db";

export async function GET() {
  return NextResponse.json({
    status: "ok",
    services: {
      gemini: Boolean(process.env.GEMINI_API_KEY),
      astra: Boolean(
        process.env.ASTRA_DB_API_ENDPOINT &&
          process.env.ASTRA_DB_APPLICATION_TOKEN &&
          process.env.ASTRA_DB_COLLECTION
      ),
      redis: Boolean(
        process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
      ),
      postgres: isDbConfigured(),
    },
  });
}
