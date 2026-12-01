import os
import sys
import re
import unittest
from collections import Counter
from fastapi.testclient import TestClient

platform_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if platform_root not in sys.path:
    sys.path.insert(0, platform_root)

from core.curated_feeds import omni_search_all_feeds
from app import app


class TestStage2RelevanceAndFallback(unittest.TestCase):
    def test_fresher_software_engineer_excludes_senior_and_nontech(self):
        res = omni_search_all_feeds(
            query="Software Engineer",
            category="All",
            location="all",
            experience_years=0,
            limit=20,
            offset=0,
            user_is_paid=False,
            user_is_logged_in=False
        )
        items = res.get("items", [])
        self.assertGreaterEqual(len(items), 10, "Should return at least 10 jobs for fresher Software Engineer")

        for it in items[:10]:
            role_low = (it.get("role") or "").lower()
            self.assertIsNone(
                re.search(r"\b(staff|principal|director|vp|vice president|head of|chief|architect)\b", role_low),
                f"Leadership/Staff role leaked into fresher search: {it.get('role')}"
            )
            self.assertIsNone(
                re.search(r"\b(executive assistant|legal|counsel|treasury|risk|crm operations|consumer operations)\b", role_low),
                f"Irrelevant non-tech role leaked into Software Engineer search: {it.get('role')}"
            )

        # Company diversity check in top 15
        top15_companies = [(it.get("company") or "").strip().lower() for it in items[:15]]
        counts = Counter(top15_companies)
        for comp, cnt in counts.items():
            self.assertLessEqual(cnt, 2, f"Company '{comp}' appeared {cnt} times in top 15 (max 2 allowed)")

        print("[PASS] Fresher Software Engineer relevance + company diversity test passed!")

    def test_zero_results_niche_query_triggers_broadened_fallback(self):
        res = omni_search_all_feeds(
            query="Quantum Underwater Basket Weaving Specialist",
            category="All",
            location="all",
            experience_years=0,
            limit=15,
            offset=0,
            user_is_paid=False,
            user_is_logged_in=False
        )
        items = res.get("items", [])
        self.assertGreaterEqual(len(items), 10, "Fallback must guarantee at least 10 jobs, never 0 results")
        self.assertTrue(res.get("is_broadened"), "is_broadened flag must be True for niche fallback")
        self.assertIn("Showing close matches", res.get("fallback_note", ""))
        print("[PASS] Zero-results broadened fallback test passed!")

    def test_api_omni_search_accepts_experience_years(self):
        client = TestClient(app)
        resp = client.get("/api/omni-search?q=Software+Engineer&experience_years=0&limit=15")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        res_obj = data.get("result", data)
        self.assertIn("items", res_obj)
        self.assertIn("is_broadened", res_obj)
        self.assertGreaterEqual(len(res_obj["items"]), 10)
        print("[PASS] /api/omni-search experience_years endpoint test passed!")


if __name__ == "__main__":
    unittest.main()
