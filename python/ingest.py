"""Wikipedia MediaWiki API ingestion for Nova's Big 3 anime knowledge base.

Usage:
    python3 python/ingest.py --dry-run
    python3 python/ingest.py --recreate --max-chars 16000
"""

from __future__ import annotations

import argparse
import os
import re
import time
from dataclasses import dataclass
from typing import Iterable

try:
    import requests
except ImportError:  # pragma: no cover
    requests = None  # type: ignore[assignment]

EMBEDDING_MODEL = "gemini-embedding-001"
EMBEDDING_DIMENSION = 768
DEFAULT_CHUNK_SIZE = 700
DEFAULT_CHUNK_OVERLAP = 120
USER_AGENT = "NovaAnimeRAG/1.0 (https://github.com/prateeek-sri/Nova; educational project)"


@dataclass(frozen=True)
class SourceSpec:
    series: str
    title: str

    @property
    def url(self) -> str:
        slug = self.title.replace(" ", "_")
        return f"https://en.wikipedia.org/wiki/{slug}"


SOURCES: list[SourceSpec] = [
    # One Piece
    SourceSpec("one_piece", "One Piece"),
    SourceSpec("one_piece", "Monkey D. Luffy"),
    SourceSpec("one_piece", "Roronoa Zoro"),
    SourceSpec("one_piece", "Nami (One Piece)"),
    SourceSpec("one_piece", "Sanji (One Piece)"),
    SourceSpec("one_piece", "Straw Hat Pirates"),
    SourceSpec("one_piece", "List of One Piece characters"),
    SourceSpec("one_piece", "One Piece (season 21)"),
    # Naruto
    SourceSpec("naruto", "Naruto"),
    SourceSpec("naruto", "Naruto Uzumaki"),
    SourceSpec("naruto", "Sasuke Uchiha"),
    SourceSpec("naruto", "Sakura Haruno"),
    SourceSpec("naruto", "Kakashi Hatake"),
    SourceSpec("naruto", "Itachi Uchiha"),
    SourceSpec("naruto", "Naruto Shippuden"),
    SourceSpec("naruto", "Akatsuki (Naruto)"),
    # Bleach
    SourceSpec("bleach", "Bleach (manga)"),
    SourceSpec("bleach", "Ichigo Kurosaki"),
    SourceSpec("bleach", "Rukia Kuchiki"),
    SourceSpec("bleach", "Sosuke Aizen"),
    SourceSpec("bleach", "List of Bleach characters"),
    SourceSpec("bleach", "Bleach: Thousand-Year Blood War"),
    SourceSpec("bleach", "Gotei 13"),
    SourceSpec("bleach", "Hollow (Bleach)"),
]


def clean_extract(text: str) -> str:
    """Normalize plain-text Wikipedia extracts and drop empty boilerplate sections."""
    cut_markers = (
        "\n== References ==",
        "\n== External links ==",
        "\n== See also ==",
        "\n== Notes ==",
        "\n== Further reading ==",
    )
    cleaned = text
    for marker in cut_markers:
        idx = cleaned.find(marker)
        if idx != -1:
            cleaned = cleaned[:idx]
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    cleaned = re.sub(r"[ \t]+", " ", cleaned)
    return cleaned.strip()


def chunk_text(
    text: str,
    chunk_size: int = DEFAULT_CHUNK_SIZE,
    overlap: int = DEFAULT_CHUNK_OVERLAP,
) -> list[str]:
    """Split text into overlapping character windows aligned to whitespace boundaries."""
    if chunk_size <= 0:
        raise ValueError("chunk_size must be positive")
    if overlap < 0 or overlap >= chunk_size:
        raise ValueError("overlap must be >= 0 and < chunk_size")

    normalized = text.strip()
    if not normalized:
        return []

    chunks: list[str] = []
    start = 0
    total = len(normalized)

    while start < total:
        end = min(start + chunk_size, total)
        if end < total:
            half_start = start + chunk_size // 2
            for pos in range(end - 1, half_start - 1, -1):
                if normalized[pos].isspace():
                    end = pos
                    break
        piece = normalized[start:end].strip()
        if piece:
            chunks.append(piece)
        if end >= total:
            break

        raw_start = max(end - overlap, start + 1)
        if raw_start < total:
            if not normalized[raw_start - 1].isspace() and not normalized[raw_start].isspace():
                search_limit = min(end + 1, total)
                ws_match = re.search(r"\s", normalized[raw_start:search_limit])
                if ws_match:
                    next_start = raw_start + ws_match.start()
                    while next_start < total and normalized[next_start].isspace():
                        next_start += 1
                    start = next_start if next_start < total else raw_start
                else:
                    start = raw_start
            elif normalized[raw_start].isspace():
                next_start = raw_start
                while next_start < total and normalized[next_start].isspace():
                    next_start += 1
                start = next_start if next_start < total else raw_start
            else:
                start = raw_start
        else:
            start = raw_start

    return chunks


def fetch_wikipedia_extract(title: str, max_chars: int = 16000) -> str:
    """Fetch clean plain-text content from the Wikipedia MediaWiki API."""
    resp = requests.get(
        "https://en.wikipedia.org/w/api.php",
        params={
            "action": "query",
            "prop": "extracts",
            "explaintext": "1",
            "exsectionformat": "wiki",
            "redirects": "1",
            "format": "json",
            "titles": title,
        },
        headers={"User-Agent": USER_AGENT},
        timeout=20,
    )
    resp.raise_for_status()
    pages = resp.json().get("query", {}).get("pages", {})
    for page in pages.values():
        extract = page.get("extract")
        if isinstance(extract, str) and extract.strip():
            return clean_extract(extract)[:max_chars]
    return ""


def embed_text(text: str, api_key: str, dimension: int = EMBEDDING_DIMENSION) -> list[float]:
    last_err: Exception | None = None
    for attempt in range(4):
        try:
            resp = requests.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{EMBEDDING_MODEL}:embedContent",
                params={"key": api_key},
                json={
                    "model": f"models/{EMBEDDING_MODEL}",
                    "content": {"parts": [{"text": text}]},
                    "outputDimensionality": dimension,
                },
                timeout=30,
            )
            if resp.status_code == 429 or resp.status_code >= 500:
                time.sleep(2 ** attempt)
                continue
            resp.raise_for_status()
            values = resp.json().get("embedding", {}).get("values", [])
            if len(values) != dimension:
                raise RuntimeError(f"Expected {dimension}-dim embedding, got {len(values)}")
            return values
        except Exception as err:
            last_err = err
            time.sleep(2 ** attempt)
    raise RuntimeError(f"embed_text failed after retries: {last_err}")


def astra_request(
    endpoint: str,
    token: str,
    namespace: str,
    payload: dict,
    collection: str | None = None,
) -> dict:
    base = endpoint.rstrip("/")
    path = f"{base}/api/json/v1/{namespace}"
    if collection:
        path = f"{path}/{collection}"
    last_err: Exception | None = None
    for attempt in range(4):
        try:
            resp = requests.post(
                path,
                headers={"Content-Type": "application/json", "Token": token},
                json=payload,
                timeout=30,
            )
            if resp.status_code >= 500:
                time.sleep(2 ** attempt)
                continue
            resp.raise_for_status()
            return resp.json()
        except Exception as err:
            last_err = err
            time.sleep(2 ** attempt)
    raise RuntimeError(f"astra_request failed after retries: {last_err}")


def ensure_collection(
    endpoint: str,
    token: str,
    namespace: str,
    collection: str,
    recreate: bool = False,
) -> None:
    if recreate:
        try:
            astra_request(endpoint, token, namespace, {"deleteCollection": {"name": collection}})
            print(f"Deleted existing collection: {collection}")
            time.sleep(2)
        except requests.HTTPError:
            pass

    existing = astra_request(endpoint, token, namespace, {"findCollections": {}})
    names = existing.get("status", {}).get("collections", [])
    if collection in names:
        print(f"Using existing collection: {collection}")
        return

    astra_request(
        endpoint,
        token,
        namespace,
        {
            "createCollection": {
                "name": collection,
                "options": {
                    "vector": {
                        "dimension": EMBEDDING_DIMENSION,
                        "metric": "cosine",
                    }
                },
            }
        },
    )
    print(f"Created collection {collection} (dim={EMBEDDING_DIMENSION}, metric=cosine)")


def iter_documents(
    sources: Iterable[SourceSpec],
    max_chars: int,
    chunk_size: int,
    overlap: int,
) -> Iterable[dict]:
    for spec in sources:
        extract = fetch_wikipedia_extract(spec.title, max_chars=max_chars)
        if not extract:
            print(f"SKIP {spec.title} (empty extract)")
            continue
        chunks = chunk_text(extract, chunk_size=chunk_size, overlap=overlap)
        print(f"FETCH {spec.series}/{spec.title}: {len(extract)} chars -> {len(chunks)} chunks")
        for idx, piece in enumerate(chunks):
            yield {
                "text": piece,
                "title": spec.title,
                "source_url": spec.url,
                "series": spec.series,
                "chunk_index": idx,
            }


def _load_env_fallback(env_path: str = ".env") -> None:
    try:
        from dotenv import load_dotenv
        load_dotenv(env_path)
        return
    except ImportError:
        pass
    from pathlib import Path
    p = Path(env_path)
    if not p.is_file():
        return
    for line in p.read_text().splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip("\"'"))


def main() -> None:
    _load_env_fallback()
    parser = argparse.ArgumentParser(description="Ingest Big 3 Wikipedia pages into AstraDB.")
    parser.add_argument("--dry-run", action="store_true", help="Fetch and chunk without writing to DB.")
    parser.add_argument("--recreate", action="store_true", help="Delete and recreate collection first.")
    parser.add_argument("--max-chars", type=int, default=16000)
    parser.add_argument("--chunk-size", type=int, default=DEFAULT_CHUNK_SIZE)
    parser.add_argument("--overlap", type=int, default=DEFAULT_CHUNK_OVERLAP)
    parser.add_argument("--batch-size", type=int, default=10)
    args = parser.parse_args()

    docs = list(iter_documents(SOURCES, args.max_chars, args.chunk_size, args.overlap))
    print(f"Prepared {len(docs)} total chunks across {len(SOURCES)} pages.")

    if args.dry_run:
        return

    endpoint = os.environ["ASTRA_DB_API_ENDPOINT"]
    token = os.environ["ASTRA_DB_APPLICATION_TOKEN"]
    namespace = os.environ.get("ASTRA_DB_NAMESPACE", "default_keyspace")
    collection = os.environ["ASTRA_DB_COLLECTION"]
    gemini_key = os.environ["GEMINI_API_KEY"]

    ensure_collection(endpoint, token, namespace, collection, recreate=args.recreate)

    batch: list[dict] = []
    inserted = 0
    for doc in docs:
        doc["$vector"] = embed_text(doc["text"], gemini_key)
        batch.append(doc)
        if len(batch) >= args.batch_size:
            astra_request(endpoint, token, namespace, {"insertMany": {"documents": batch}}, collection=collection)
            inserted += len(batch)
            print(f"Inserted {inserted}/{len(docs)} chunks...")
            batch.clear()

    if batch:
        astra_request(endpoint, token, namespace, {"insertMany": {"documents": batch}}, collection=collection)
        inserted += len(batch)

    print(f"Done. Inserted {inserted} chunks into {collection}.")


if __name__ == "__main__":
    main()
