"""Evaluate Nova retrieval quality (Recall@K, MRR@K, Series Accuracy).

Usage:
    python3 python/eval.py --k 5 --label after_mediawiki_768
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from typing import Iterable

from ingest import EMBEDDING_DIMENSION, astra_request, embed_text


def reciprocal_rank(retrieved_titles: list[str], expected_titles: Iterable[str]) -> float:
    expected = {t.strip().lower() for t in expected_titles}
    for idx, title in enumerate(retrieved_titles, start=1):
        if title.strip().lower() in expected:
            return 1.0 / idx
    return 0.0


def hit_at_k(retrieved_titles: list[str], expected_titles: Iterable[str]) -> bool:
    expected = {t.strip().lower() for t in expected_titles}
    return any(title.strip().lower() in expected for title in retrieved_titles)


def summarize_results(rows: list[dict], k: int) -> dict:
    total = len(rows)
    if total == 0:
        return {"count": 0, f"recall@{k}": 0.0, f"mrr@{k}": 0.0, "series_accuracy": 0.0}

    hits = sum(1 for r in rows if r["hit"])
    mrr = sum(r["rr"] for r in rows) / total
    series_hits = sum(1 for r in rows if r["series_match"])
    return {
        "count": total,
        f"recall@{k}": round(hits / total, 4),
        f"mrr@{k}": round(mrr, 4),
        "series_accuracy": round(series_hits / total, 4),
    }


def main() -> None:
    from ingest import _load_env_fallback
    _load_env_fallback()
    parser = argparse.ArgumentParser(description="Run RAG retrieval evaluation against AstraDB.")
    parser.add_argument("--questions", default="python/eval_questions.json")
    parser.add_argument("--out", default="python/eval_results.json")
    parser.add_argument("--k", type=int, default=5)
    parser.add_argument("--label", default="default")
    parser.add_argument("--use-series-filter", action="store_true")
    args = parser.parse_args()

    endpoint = os.environ["ASTRA_DB_API_ENDPOINT"]
    token = os.environ["ASTRA_DB_APPLICATION_TOKEN"]
    namespace = os.environ.get("ASTRA_DB_NAMESPACE", "default_keyspace")
    collection = os.environ["ASTRA_DB_COLLECTION"]
    gemini_key = os.environ["GEMINI_API_KEY"]

    questions = json.loads(Path(args.questions).read_text())
    rows: list[dict] = []

    for q in questions:
        vector = embed_text(q["question"], gemini_key, dimension=EMBEDDING_DIMENSION)
        query_filter = {"series": q["series"]} if args.use_series_filter else {}
        resp = astra_request(
            endpoint,
            token,
            namespace,
            {
                "find": {
                    "filter": query_filter,
                    "sort": {"$vector": vector},
                    "options": {"limit": args.k, "includeSimilarity": True},
                }
            },
            collection=collection,
        )
        docs = resp.get("data", {}).get("documents", [])
        titles = [str(d.get("title", "")) for d in docs]
        top_series = docs[0].get("series") if docs else None
        rr = reciprocal_rank(titles, q["expected_titles"])
        hit = hit_at_k(titles, q["expected_titles"])
        series_match = top_series == q["series"]
        rows.append(
            {
                "id": q["id"],
                "series": q["series"],
                "expected_titles": q["expected_titles"],
                "retrieved_titles": titles,
                "top_similarity": docs[0].get("$similarity") if docs else None,
                "hit": hit,
                "rr": round(rr, 4),
                "series_match": series_match,
            }
        )
        status = "HIT" if hit else "MISS"
        print(f"[{status}] {q['id']} rr={rr:.2f} top={titles[0] if titles else 'NONE'}")

    summary = summarize_results(rows, k=args.k)
    output = {"label": args.label, "k": args.k, "filtered": args.use_series_filter, "summary": summary, "rows": rows}
    Path(args.out).write_text(json.dumps(output, indent=2))
    print("\nSummary:", json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
