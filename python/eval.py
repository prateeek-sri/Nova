"""Evaluate Nova retrieval quality across Dense, Hybrid (RRF), and Hybrid + Rerank.

Usage:
    python3 python/eval.py --k 5 --mode dense --label dense_unfiltered
    python3 python/eval.py --k 5 --mode hybrid --use-series-filter --label hybrid_filtered
    python3 python/eval.py --k 5 --mode hybrid_rerank --use-series-filter --label hybrid_rerank_filtered
"""

from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import sys
import time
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


def reciprocal_rank_fusion(
    dense_docs: list[dict],
    lexical_docs: list[dict],
    k: int = 60,
    limit: int = 12,
) -> list[dict]:
    fused: dict[str, dict] = {}

    def doc_id(doc: dict) -> str:
        if doc.get("id"):
            return str(doc["id"])
        return f"{doc.get('series')}:{doc.get('title')}:{doc.get('chunk_index', doc.get('text', '')[:60])}"

    for rank, doc in enumerate(dense_docs, start=1):
        key = doc_id(doc)
        entry = fused.setdefault(key, {"doc": doc, "score": 0.0, "dense": False, "lexical": False})
        entry["score"] += 1.0 / (k + rank)
        entry["dense"] = True

    for rank, doc in enumerate(lexical_docs, start=1):
        key = doc_id(doc)
        entry = fused.setdefault(key, {"doc": doc, "score": 0.0, "dense": False, "lexical": False})
        entry["score"] += 1.0 / (k + rank)
        entry["lexical"] = True

    ranked = sorted(fused.values(), key=lambda x: x["score"], reverse=True)[:limit]
    out: list[dict] = []
    for item in ranked:
        doc = dict(item["doc"])
        doc["rrf_score"] = round(item["score"], 6)
        doc["matched_by"] = (
            "both" if item["dense"] and item["lexical"] else "dense" if item["dense"] else "lexical"
        )
        out.append(doc)
    return out


def query_lexical_postgres(query_text: str, series: str | None, limit: int = 15) -> list[dict]:
    cmd = ["node", "scripts/lexicalQuery.mjs", "--query", query_text, "--limit", str(limit)]
    if series:
        cmd.extend(["--series", series])
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, check=True, timeout=20)
        rows = json.loads(proc.stdout.strip() or "[]")
        return rows if isinstance(rows, list) else []
    except subprocess.TimeoutExpired:
        print(
            f"[warn] query_lexical_postgres timed out for query={query_text!r}",
            file=sys.stderr,
        )
        return []
    except subprocess.CalledProcessError as err:
        detail = (err.stderr or err.stdout or "").strip()
        print(
            f"[warn] query_lexical_postgres exited with code {err.returncode}: {detail}",
            file=sys.stderr,
        )
        return []
    except Exception as err:
        print(f"[warn] query_lexical_postgres failed: {err}", file=sys.stderr)
        return []


def rerank_with_gemini(question: str, candidates: list[dict], api_key: str, top_k: int = 5) -> list[dict]:
    import requests

    if len(candidates) <= top_k:
        return candidates[:top_k]

    numbered = "\n\n".join(
        f"[{i}] Title: {d.get('title')} ({d.get('series')})\nExcerpt: {str(d.get('text', ''))[:320].replace(chr(10), ' ')}"
        for i, d in enumerate(candidates)
    )
    prompt = (
        "Score each anime excerpt from 0 to 10 for how directly it helps answer the question.\n"
        'Return ONLY a JSON array like [{"index":0,"score":9},...]. No prose.\n\n'
        f"Question: {question}\n\nExcerpts:\n{numbered}"
    )

    try:
        resp = requests.post(
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
            params={"key": api_key},
            json={
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": {
                    "temperature": 0,
                    "maxOutputTokens": 256,
                    "thinkingConfig": {"thinkingBudget": 0},
                },
            },
            timeout=25,
        )
        resp.raise_for_status()
        raw = resp.json()["candidates"][0]["content"]["parts"][0]["text"].strip()
        cleaned = raw.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
        scores = json.loads(cleaned)
        if not isinstance(scores, list):
            print(
                "[warn] rerank_with_gemini expected JSON list; falling back to RRF order",
                file=sys.stderr,
            )
            return candidates[:top_k]

        score_map: dict[int, float] = {}
        for item in scores:
            if not isinstance(item, dict):
                continue
            idx = item.get("index")
            score = item.get("score")
            if (
                isinstance(idx, int)
                and not isinstance(idx, bool)
                and 0 <= idx < len(candidates)
                and isinstance(score, (int, float))
                and not isinstance(score, bool)
                and math.isfinite(score)
            ):
                score_map[idx] = max(0.0, min(10.0, float(score)))

        if not score_map:
            print(
                "[warn] rerank_with_gemini produced no valid scores; falling back to RRF order",
                file=sys.stderr,
            )
            return candidates[:top_k]

        ranked_pairs = sorted(
            enumerate(candidates),
            key=lambda pair: (score_map.get(pair[0], -1.0), -pair[0]),
            reverse=True,
        )
        return [candidate for _, candidate in ranked_pairs[:top_k]]
    except Exception as err:
        print(
            f"[warn] rerank_with_gemini failed, falling back to RRF order: {err}",
            file=sys.stderr,
        )
        return candidates[:top_k]


def summarize_results(rows: list[dict], k: int) -> dict:
    total = len(rows)
    if total == 0:
        return {"count": 0, f"recall@{k}": 0.0, f"mrr@{k}": 0.0, "series_accuracy": 0.0}

    hits = sum(1 for r in rows if r["hit"])
    mrr = sum(r["rr"] for r in rows) / total
    series_hits = sum(1 for r in rows if r["series_match"])
    latencies = sorted(r["latency_ms"] for r in rows if "latency_ms" in r)
    summary = {
        "count": total,
        f"recall@{k}": round(hits / total, 4),
        f"mrr@{k}": round(mrr, 4),
        "series_accuracy": round(series_hits / total, 4),
    }
    if latencies:
        summary["p50_ms"] = latencies[len(latencies) // 2]
    return summary


def main() -> None:
    from ingest import _load_env_fallback
    _load_env_fallback()

    parser = argparse.ArgumentParser(description="Run RAG retrieval evaluation.")
    parser.add_argument("--questions", default="python/eval_questions.json")
    parser.add_argument("--out", default="python/eval_results.json")
    parser.add_argument("--k", type=int, default=5)
    parser.add_argument("--mode", choices=["dense", "hybrid", "hybrid_rerank"], default="dense")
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
        t0 = time.perf_counter()
        vector = embed_text(q["question"], gemini_key, dimension=EMBEDDING_DIMENSION)
        series_filter = q["series"] if args.use_series_filter else None
        query_filter = {"series": series_filter} if series_filter else {}
        limit = args.k if args.mode == "dense" else 15

        resp = astra_request(
            endpoint,
            token,
            namespace,
            {
                "find": {
                    "filter": query_filter,
                    "sort": {"$vector": vector},
                    "options": {"limit": limit, "includeSimilarity": True},
                }
            },
            collection=collection,
        )
        dense_docs = resp.get("data", {}).get("documents", [])
        for d in dense_docs:
            if "id" not in d and d.get("series") and d.get("title") is not None and d.get("chunk_index") is not None:
                d["id"] = f"{d['series']}:{d['title']}:{d['chunk_index']}"

        if args.mode == "dense":
            docs = dense_docs[: args.k]
        else:
            lexical_docs = query_lexical_postgres(q["question"], series_filter, limit=15)
            fused = reciprocal_rank_fusion(
                dense_docs,
                lexical_docs,
                k=60,
                limit=12 if args.mode == "hybrid_rerank" else args.k,
            )
            docs = (
                rerank_with_gemini(q["question"], fused, gemini_key, top_k=args.k)
                if args.mode == "hybrid_rerank"
                else fused[: args.k]
            )

        elapsed_ms = int((time.perf_counter() - t0) * 1000)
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
                "matched_by": [d.get("matched_by", "dense") for d in docs],
                "hit": hit,
                "rr": round(rr, 4),
                "series_match": series_match,
                "latency_ms": elapsed_ms,
            }
        )
        status = "HIT" if hit else "MISS"
        print(f"[{status}] {q['id']} rr={rr:.2f} {elapsed_ms}ms top={titles[0] if titles else 'NONE'}")

    summary = summarize_results(rows, k=args.k)
    output = {
        "label": args.label,
        "mode": args.mode,
        "k": args.k,
        "filtered": args.use_series_filter,
        "summary": summary,
        "rows": rows,
    }
    Path(args.out).write_text(json.dumps(output, indent=2))
    print("\nSummary:", json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
