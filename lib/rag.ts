import { DataAPIClient } from "@datastax/astra-db-ts";
import { GoogleGenAI } from "@google/genai";
import { searchLexical } from "./lexical";
import {
  deduplicateSources,
  GROUNDING_SIMILARITY_THRESHOLD,
  HYBRID_GROUNDING_THRESHOLD,
  isGroundedFromChunks,
  LEXICAL_GROUNDING_MIN_RANK,
  reciprocalRankFusion,
  type RetrievedChunk,
} from "./ragHelpers";
import { rerankChunks } from "./rerank";
import type { RetrievalMode, Series, SourceCitation } from "./validation";

export {
  deduplicateSources,
  GROUNDING_SIMILARITY_THRESHOLD,
  HYBRID_GROUNDING_THRESHOLD,
  isGroundedFromChunks,
  LEXICAL_GROUNDING_MIN_RANK,
  type RetrievedChunk,
};

export const EMBEDDING_MODEL = "gemini-embedding-001";
export const EMBEDDING_DIMENSION = 768;
export const TOP_K = 5;
export const CANDIDATE_LIMIT = 15;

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
  mode: RetrievalMode;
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

async function searchDense(
  queryText: string,
  series: Series | null,
  limit: number
): Promise<RetrievedChunk[]> {
  const db = getAstraDb();
  const collectionName = process.env.ASTRA_DB_COLLECTION?.trim();
  if (!db || !collectionName || !getGenAI()) return [];

  const vector = await embedText(queryText);
  const collection = db.collection(collectionName);
  const filter = series ? { series } : {};

  const cursor = collection.find(filter, {
    sort: { $vector: vector },
    limit,
    includeSimilarity: true,
  });

  const docs = await cursor.toArray();
  return docs
    .filter((doc) => typeof doc.text === "string" && doc.text.trim().length > 0)
    .map((doc) => ({
      id:
        doc.series && doc.title && Number.isInteger(doc.chunk_index)
          ? `${doc.series}:${doc.title}:${doc.chunk_index}`
          : undefined,
      text: doc.text as string,
      title: (doc.title as string) || "Wikipedia",
      url: (doc.source_url as string) || "",
      series: (doc.series as string) || "unknown",
      score: typeof doc.$similarity === "number" ? doc.$similarity : null,
      matchedBy: "dense" as const,
    }));
}

export async function retrieveContext(
  queryText: string,
  series: Series | null = null,
  mode: RetrievalMode = "hybrid_rerank"
): Promise<RetrievalResult> {
  try {
    let candidates: RetrievedChunk[] = [];

    if (mode === "dense") {
      candidates = await searchDense(queryText, series, TOP_K);
    } else {
      const [dense, lexical] = await Promise.all([
        searchDense(queryText, series, CANDIDATE_LIMIT),
        searchLexical(queryText, series, CANDIDATE_LIMIT),
      ]);
      const fused = reciprocalRankFusion(dense, lexical, 60, mode === "hybrid_rerank" ? 12 : TOP_K);
      candidates =
        mode === "hybrid_rerank"
          ? await rerankChunks(getGenAI(), queryText, fused, TOP_K)
          : fused.slice(0, TOP_K);
    }

    const grounded = isGroundedFromChunks(candidates);
    const sources = grounded ? deduplicateSources(candidates) : [];

    return { chunks: grounded ? candidates : [], sources, grounded, mode };
  } catch (err) {
    console.error("Retrieval error:", err instanceof Error ? err.message : err);
    return { chunks: [], sources: [], grounded: false, mode };
  }
}
