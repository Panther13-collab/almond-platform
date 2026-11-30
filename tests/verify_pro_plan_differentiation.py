import os
import sys
import unittest
from fastapi.testclient import TestClient

platform_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if platform_root not in sys.path:
    sys.path.insert(0, platform_root)

from core.auth_db import (
    consume_resume_upload_quota,
    get_resume_upload_quota_status,
    FREE_RESUME_UPLOAD_LIMIT,
    init_db
)
from core.curated_feeds import omni_search_all_feeds
from app import app


class TestProPlanDifferentiation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        init_db()

    def test_resume_upload_quota_enforcement(self):
        """Verify that free accounts are strictly restricted to 5 resume uploads, blocking the 6th."""
        test_key = f"test_cand_quota_{os.urandom(6).hex()}"

        # 5 uploads should all succeed
        for i in range(1, 6):
            res = consume_resume_upload_quota(test_key, limit=FREE_RESUME_UPLOAD_LIMIT)
            self.assertTrue(res["allowed"], f"Upload {i} should be allowed")
            self.assertEqual(res["used"], i)
            self.assertEqual(res["remaining"], 5 - i)

        # 6th upload must be blocked
        res6 = consume_resume_upload_quota(test_key, limit=FREE_RESUME_UPLOAD_LIMIT)
        self.assertFalse(res6["allowed"], "6th upload attempt must be blocked for Free tier")
        self.assertEqual(res6["used"], 5)
        self.assertEqual(res6["remaining"], 0)

        # Status check
        status = get_resume_upload_quota_status(test_key, limit=FREE_RESUME_UPLOAD_LIMIT)
        self.assertEqual(status["used"], 5)
        self.assertEqual(status["remaining"], 0)
        print("[PASS] Resume upload quota unit test passed (5 allowed, 6th blocked)!")

    def test_corporate_and_linkedin_10_job_limits(self):
        """Verify that Free tier gets exactly 10 corporate jobs and 10 LinkedIn jobs unblurred, with the rest blurred."""
        # 1. Non-paid visitor
        res_free = omni_search_all_feeds(
            query="Software Engineer",
            category="all",
            location="All",
            limit=30,
            offset=0,
            user_is_paid=False,
            user_is_logged_in=False
        )

        items = res_free.get("items", [])
        ext_jobs = res_free.get("external_jobs", [])

        self.assertGreaterEqual(len(items), 10, "Should return at least 10 corporate jobs")
        # Check first 10 corporate jobs are unlocked
        for i in range(min(10, len(items))):
            job = items[i]
            self.assertFalse(job.get("is_locked"), f"Corporate job {i} should be unlocked")
            self.assertFalse(job.get("is_auth_locked"), f"Corporate job {i} should not be auth locked")
            self.assertTrue(job.get("url", "").startswith(("http://", "https://")), f"Corporate job {i} must have valid URL")

        # Check job 11 onwards are locked
        if len(items) > 10:
            for i in range(10, len(items)):
                job = items[i]
                self.assertTrue(job.get("is_locked"), f"Corporate job {i} (11th+) must be locked for Free user")
                self.assertEqual(job.get("url"), "#signup-required")

        # Check LinkedIn jobs for Free visitor
        if len(ext_jobs) > 10:
            for i in range(10):
                self.assertFalse(ext_jobs[i].get("is_locked"), f"LinkedIn job {i} should be unlocked")
            for i in range(10, len(ext_jobs)):
                self.assertTrue(ext_jobs[i].get("is_locked"), f"LinkedIn job {i} (11th+) must be locked for Free user")

        print("[PASS] Free tier 10-job display limit test passed (first 10 unlocked, 11+ locked)!")

        # 2. Pro / Paid user
        res_pro = omni_search_all_feeds(
            query="Software Engineer",
            category="all",
            location="All",
            limit=30,
            offset=0,
            user_is_paid=True,
            user_is_logged_in=True
        )

        items_pro = res_pro.get("items", [])
        ext_pro = res_pro.get("external_jobs", [])

        self.assertGreaterEqual(len(items_pro), 10)
        for i, job in enumerate(items_pro):
            self.assertFalse(job.get("is_locked"), f"Pro corporate job {i} should never be locked")
            self.assertFalse(job.get("is_auth_locked"), f"Pro corporate job {i} should never be auth locked")

        for i, lj in enumerate(ext_pro):
            self.assertFalse(lj.get("is_locked"), f"Pro LinkedIn job {i} should never be locked")

        print("[PASS] Pro tier unlimited unblurred jobs test passed (100% unlocked)!")

    def test_upload_resume_api_endpoint_403(self):
        """Verify /api/upload-resume endpoint enforces 403 when quota is reached."""
        client = TestClient(app)
        valid_txt = b"John Doe\nSenior Backend Engineer\nSkills: Python, FastAPI, Docker, Kubernetes, AWS, SQL\nExperience: 5 years at TechCorp building scalable distributed services."

        # Unique guest IP via header
        test_ip = f"198.51.100.{os.urandom(1)[0]}"

        # Run 5 uploads
        for i in range(1, 6):
            files = {"file": (f"resume_{i}.txt", valid_txt, "text/plain")}
            resp = client.post("/api/upload-resume", files=files, headers={"x-forwarded-for": test_ip})
            self.assertEqual(resp.status_code, 200, f"Upload {i} should succeed, got {resp.status_code}: {resp.text}")

        # 6th upload must return 403 Forbidden
        files = {"file": ("resume_6.txt", valid_txt, "text/plain")}
        resp6 = client.post("/api/upload-resume", files=files, headers={"x-forwarded-for": test_ip})
        self.assertEqual(resp6.status_code, 403, "6th resume upload must return 403 Forbidden")
        data6 = resp6.json()
        self.assertIn("Free plan limit of 5 resume uploads", data6.get("detail", ""))
        print("[PASS] Upload resume API 403 enforcement test passed (blocks 6th upload)!")


if __name__ == "__main__":
    unittest.main()
