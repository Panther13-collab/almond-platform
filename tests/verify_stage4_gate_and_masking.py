import os
import sys
import unittest
from fastapi.testclient import TestClient

platform_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if platform_root not in sys.path:
    sys.path.insert(0, platform_root)

from app import app


class TestStage4MaskingAndGate(unittest.TestCase):
    def test_server_side_masking_on_locked_jobs(self):
        client = TestClient(app)
        resp = client.get("/api/omni-search?q=Software+Engineer&limit=20&offset=0")
        self.assertEqual(resp.status_code, 200)
        res = resp.json().get("result", {})
        items = res.get("items", [])
        self.assertGreater(len(items), 10, "Need > 10 items to test masking")

        # First 10 must be unmasked
        for i in range(10):
            self.assertNotEqual(items[i].get("role"), "Locked Role Opening", f"Item {i} must not be masked")
            self.assertTrue(items[i].get("url", "").startswith(("http://", "https://")))

        # Items 11+ must be masked in JSON response
        for i in range(10, len(items)):
            self.assertEqual(items[i].get("role"), "Locked Role Opening", f"Item {i} role must be masked on server")
            self.assertEqual(items[i].get("title"), "Locked Role Opening")
            self.assertEqual(items[i].get("package_display"), "Sign up free to view")
            self.assertEqual(items[i].get("location"), "Sign up free to view")
            self.assertEqual(items[i].get("description"), "")
            self.assertEqual(items[i].get("skills"), [])
            self.assertEqual(items[i].get("url"), "#signup-required")

        # LinkedIn jobs 11+ must also be masked
        ext = res.get("external_jobs", [])
        if len(ext) > 10:
            for i in range(10, len(ext)):
                self.assertEqual(ext[i].get("role"), "Locked Role Opening")
                self.assertEqual(ext[i].get("url"), "#signup-required")

        print("[PASS] Server-side masking verified on corporate and LinkedIn locked jobs!")


if __name__ == "__main__":
    unittest.main()
