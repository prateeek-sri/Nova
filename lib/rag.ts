import { DataAPIClient } from "@datastax/astra-db-ts";
import { GoogleGenAI } from "@google/genai";
import {
  deduplicateSources,
  GROUNDING_SIMILARITY_THRESHOLD,
  isGroundedFromChunks,
  type RetrievedChunk,
} from "./ragHelpers";
import type { Series, SourceCitation } from "./validation";

export { deduplicateSources, GROUNDING_SIMILARITY_THRESHOLD, isGroundedFromChunks, type RetrievedChunk };

export const EMBEDDING_MODEL = "gemini-embedding-001";
export const EMBEDDING_DIMENSION = 768;
export const TOP_K = 5;

let cachedGenAI: GoogleGenAI | null | undefined;
let cachedDb: ReturnType<DataAPIClient["db"]> | null | undefined;

export function getGenAI(): GoogleGenAI | null {
  if (cachedGenAI !== undefined) return cachedGenAI;
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  cachedGenAI = apiKey ? new GoogleGenAI({ apiKey }) : null;
  return cachedGenAI;
}

function getAstraDb() {
  if (cachedDb !== undefined) return cachedDb;
  const token = process.env.ASTRA_DB_APPLICATION_TOKEN?.trim();
  const endpoint = process.env.ASTRA_DB_API_ENDPOINT?.trim();
  const namespace = process.env.ASTRA_DB_NAMESPACE?.trim();
  if (!token || !endpoint) {
    cachedDb = null;
    return null;
  }
  const client = new DataAPIClient(token);
  cachedDb = client.db(endpoint, namespace ? { keyspace: namespace } : undefined);
  return cachedDb;
}

export interface RetrievalResult {
  chunks: RetrievedChunk[];
  sources: SourceCitation[];
  grounded: boolean;
}

export async function embedText(text: string): Promise<number[]> {
  const genAI = getGenAI();
  if (!genAI) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }

  const embeddingResponse = await genAI.models.embedContent({
    model: EMBEDDING_MODEL,
    contents: text,
    config: {
      outputDimensionality: EMBEDDING_DIMENSION,
    },
  });

  const values = embeddingResponse.embeddings?.[0]?.values;
  if (!values || values.length !== EMBEDDING_DIMENSION) {
    throw new Error(
      `Unexpected embedding dimension: expected ${EMBEDDING_DIMENSION}, got ${values?.length ?? 0}.`
    );
  }
  return values;
}

export async function retrieveContext(
  queryText: string,
  series: Series | null = null
): Promise<RetrievalResult> {
  const db = getAstraDb();
  const collectionName = process.env.ASTRA_DB_COLLECTION?.trim();

  if (!db || !collectionName || !getGenAI()) {
    return { chunks: [], sources: [], grounded: false };
  }

  try {
    const vector = await embedText(queryText);
    const collection = db.collection(collectionName);
    const filter = series ? { series } : {};

    const cursor = collection.find(filter, {
      sort: { $vector: vector },
      limit: TOP_K,
      includeSimilarity: true,
    });

    const docs = await cursor.toArray();
    const chunks: RetrievedChunk[] = docs
      .filter((doc) => typeof doc.text === "string" && doc.text.trim().length > 0)
      .map((doc) => ({
        text: doc.text as string,
        title: (doc.title as string) || "Wikipedia",
        url: (doc.source_url as string) || "",
        series: (doc.series as string) || "unknown",
        score: typeof doc.$similarity === "number" ? doc.$similarity : null,
      }));

    const grounded = isGroundedFromChunks(chunks);
    const sources = grounded ? deduplicateSources(chunks) : [];

    return { chunks: grounded ? chunks : [], sources, grounded };
  } catch (err) {
    console.error("Retrieval error:", err instanceof Error ? err.message : err);
    return { chunks: [], sources: [], grounded: false };
  }
}
