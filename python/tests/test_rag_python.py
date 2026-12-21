import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from eval import hit_at_k, reciprocal_rank, reciprocal_rank_fusion, summarize_results
from ingest import chunk_text, clean_extract


class TestNovaPython(unittest.TestCase):
    def test_clean_extract_strips_references_and_extra_newlines(self):
        raw = "Luffy is captain.\n\n\n== Gear 5 ==\nAwakening.\n== References ==\n1. Jump."
        cleaned = clean_extract(raw)
        self.assertNotIn("References", cleaned)
        self.assertNotIn("1. Jump.", cleaned)
        self.assertIn("Gear 5", cleaned)
        self.assertNotIn("\n\n\n", cleaned)

    def test_chunk_text_overlaps_and_covers_end(self):
        text = " ".join(f"word{i}" for i in range(120))
        chunks = chunk_text(text, chunk_size=120, overlap=25)
        self.assertGreaterEqual(len(chunks), 5)
        self.assertTrue(chunks[0].startswith("word0"))
        self.assertTrue(chunks[-1].endswith("word119"))

    def test_chunk_text_rejects_bad_params(self):
        with self.assertRaises(ValueError):
            chunk_text("abc", chunk_size=0, overlap=0)
        with self.assertRaises(ValueError):
            chunk_text("abc", chunk_size=50, overlap=50)

    def test_eval_metrics_recall_and_mrr(self):
        self.assertTrue(hit_at_k(["Naruto", "Bleach"], ["bleach"]))
        self.assertFalse(hit_at_k(["Naruto"], ["One Piece"]))
        self.assertAlmostEqual(
            reciprocal_rank(["One Piece", "Naruto", "Bleach"], ["bleach"]),
            1 / 3,
        )
        self.assertEqual(reciprocal_rank(["Naruto"], ["Bleach"]), 0.0)

        summary = summarize_results(
            [
                {"hit": True, "rr": 1.0, "series_match": True},
                {"hit": False, "rr": 0.0, "series_match": True},
            ],
            k=5,
        )
        self.assertEqual(
            summary,
            {"count": 2, "recall@5": 0.5, "mrr@5": 0.5, "series_accuracy": 1.0},
        )

    def test_reciprocal_rank_fusion_boosts_overlap(self):
        dense = [{"id": "a", "title": "A"}, {"id": "b", "title": "B"}]
        lexical = [{"id": "b", "title": "B"}, {"id": "c", "title": "C"}]
        fused = reciprocal_rank_fusion(dense, lexical, k=60, limit=3)
        self.assertEqual(fused[0]["id"], "b")
        self.assertEqual(fused[0]["matched_by"], "both")


if __name__ == "__main__":
    unittest.main()
