"""End-to-end integration tests for Event Pictures A2A agents and Web Gateway."""

from __future__ import annotations

import base64
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path

import requests

from agents import catalog_agent
from agents.catalog_agent import build_catalog_server
from agents.coordinator_agent import build_coordinator_server
from agents.judge_agent import build_judge_server


class TestEventPicturesA2A(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp_dir = tempfile.TemporaryDirectory()
        tmp_path = Path(cls.tmp_dir.name)
        catalog_agent.DATA_DIR = tmp_path / "data"
        catalog_agent.PHOTOS_DIR = catalog_agent.DATA_DIR / "photos"
        catalog_agent.TILES_DIR = catalog_agent.DATA_DIR / "tiles"
        catalog_agent.DB_PATH = catalog_agent.DATA_DIR / "test_event.db"

        cls.catalog_srv = build_catalog_server("127.0.0.1", 18001)
        cls.judge_srv = build_judge_server("127.0.0.1", 18002, "http://127.0.0.1:18001")
        cls.coord_srv = build_coordinator_server(
            "127.0.0.1", 18080, "http://127.0.0.1:18001", "http://127.0.0.1:18002"
        )
        cls.servers = [cls.catalog_srv, cls.judge_srv, cls.coord_srv]
        for s in cls.servers:
            threading.Thread(target=s.serve_forever, daemon=True).start()
        cls.base = "http://127.0.0.1:18080"

        # Seed isolated test fixtures via Admin API
        sample_png = tmp_path / "fixture.png"
        subprocess.run(
            [
                "ffmpeg", "-y", "-loglevel", "error",
                "-f", "lavfi", "-i", "color=c=#14362B:s=300x300:d=1",
                "-frames:v", "1", str(sample_png),
            ],
            check=True,
        )
        b64 = "data:image/png;base64," + base64.b64encode(sample_png.read_bytes()).decode("ascii")
        for name, dept, is_target in [
            ("Dr. Aarav Mehta", "Computer Science", True),
            ("Prof. Nidhi Rao", "Computer Science", False),
        ]:
            requests.post(
                f"{cls.base}/api/admin/faculty",
                headers={"X-Admin-Pin": "2512"},
                json={
                    "name": name,
                    "department": dept,
                    "designation": "Professor",
                    "grid_size": 4,
                    "set_as_target": is_target,
                    "image_base64": b64,
                },
                timeout=10,
            ).raise_for_status()

    @classmethod
    def tearDownClass(cls) -> None:
        for s in cls.servers:
            s.shutdown()
            s.server_close()
        cls.tmp_dir.cleanup()

    def test_01_a2a_agent_cards(self) -> None:
        r = requests.get(f"{self.base}/api/a2a/agents", timeout=5)
        self.assertEqual(r.status_code, 200)
        agents = r.json()["agents"]
        self.assertEqual(len(agents), 3)
        names = {a["name"] for a in agents}
        self.assertEqual(
            names,
            {"catalog-media-agent", "judge-scoring-agent", "event-pictures-coordinator"},
        )
        for a in agents:
            self.assertEqual(a["protocol"], "a2a/json-rpc-2.0")

    def test_02_public_departments_no_target_leak(self) -> None:
        r = requests.get(f"{self.base}/api/departments", timeout=5)
        self.assertEqual(r.status_code, 200)
        depts = r.json()["departments"]
        self.assertGreaterEqual(len(depts), 1)
        for d in depts:
            self.assertNotIn("target_faculty_id", d)
            self.assertNotIn("target_name", d)
            self.assertTrue(d["has_target"])

    def test_03_round_scoring_and_anti_cheat(self) -> None:
        # Start 4x4 round (allotted mode for deterministic target check)
        r = requests.post(
            f"{self.base}/api/round/start",
            json={"player_name": "Team Holly", "department": "Computer Science", "grid_size": 4, "mode": "allotted"},
            timeout=5,
        )
        self.assertEqual(r.status_code, 200)
        rd = r.json()
        self.assertEqual(rd["score"], 100)
        self.assertEqual(rd["total_tiles"], 16)
        round_id = rd["round_id"]

        # Guessing before revealing must fail
        g0 = requests.post(
            f"{self.base}/api/round/guess",
            json={"round_id": round_id, "guessed_faculty_id": rd["faculty_options"][0]["id"]},
            timeout=5,
        )
        self.assertEqual(g0.status_code, 400)

        # First reveal must be FREE (0 deduction)
        t1 = requests.post(
            f"{self.base}/api/round/reveal",
            json={"round_id": round_id, "tile_index": 5},
            timeout=5,
        ).json()
        self.assertEqual(t1["deduction"], 0)
        self.assertEqual(t1["score"], 100)
        self.assertTrue(t1["data_url"].startswith("data:image/png;base64,"))

        # Find a wrong faculty ID from options
        wrong_opt = next(f for f in rd["faculty_options"] if "Nidhi" in f["name"])
        g1 = requests.post(
            f"{self.base}/api/round/guess",
            json={"round_id": round_id, "guessed_faculty_id": wrong_opt["id"]},
            timeout=5,
        ).json()
        self.assertFalse(g1["correct"])
        self.assertFalse(g1["can_guess"])

        # Second reveal costs 10 pts in 4x4
        t2 = requests.post(
            f"{self.base}/api/round/reveal",
            json={"round_id": round_id, "tile_index": 6},
            timeout=5,
        ).json()
        self.assertEqual(t2["deduction"], 10)
        self.assertEqual(t2["score"], 90)

        # Correct guess (Dr. Aarav Mehta is seeded target for Computer Science)
        right_opt = next(f for f in rd["faculty_options"] if "Aarav" in f["name"])
        g2 = requests.post(
            f"{self.base}/api/round/guess",
            json={"round_id": round_id, "guessed_faculty_id": right_opt["id"]},
            timeout=5,
        ).json()
        self.assertTrue(g2["correct"])
        self.assertEqual(g2["score"], 100)  # 90 + 10 speed bonus (>=30s remaining)
        self.assertTrue(g2["full_photo_data_url"].startswith("data:image/png;base64,"))

        lb = requests.get(f"{self.base}/api/leaderboard", timeout=5).json()["leaderboard"]
        self.assertEqual(lb[0]["player_name"], "Team Holly")
        self.assertEqual(lb[0]["score"], 100)

    def test_04_admin_upload_and_5x5_slicing(self) -> None:
        sample_png = Path(self.tmp_dir.name) / "upload.png"
        subprocess.run(
            [
                "ffmpeg", "-y", "-loglevel", "error",
                "-f", "lavfi", "-i", "color=c=#224433:s=320x240:d=1",
                "-frames:v", "1", str(sample_png),
            ],
            check=True,
        )
        b64 = base64.b64encode(sample_png.read_bytes()).decode("ascii")
        up = requests.post(
            f"{self.base}/api/admin/faculty",
            headers={"X-Admin-Pin": "2512"},
            json={
                "name": "Dr. Test Faculty",
                "department": "Physics",
                "designation": "Professor",
                "grid_size": 5,
                "set_as_target": True,
                "image_base64": f"data:image/png;base64,{b64}",
            },
            timeout=10,
        )
        self.assertEqual(up.status_code, 200)
        fid = up.json()["faculty_id"]

        # Start 5x5 round for Physics
        rd = requests.post(
            f"{self.base}/api/round/start",
            json={"player_name": "Team Cedar", "department": "Physics"},
            timeout=5,
        ).json()
        self.assertEqual(rd["grid_size"], 5)
        self.assertEqual(rd["total_tiles"], 25)
        self.assertEqual(rd["penalty_per_extra_tile"], 8)

        # Reveal 2 tiles: 100 -> 100 -> 92
        requests.post(f"{self.base}/api/round/reveal", json={"round_id": rd["round_id"], "tile_index": 0}, timeout=5)
        t2 = requests.post(f"{self.base}/api/round/reveal", json={"round_id": rd["round_id"], "tile_index": 24}, timeout=5).json()
        self.assertEqual(t2["score"], 92)
        self.assertTrue((catalog_agent.TILES_DIR / fid / "5" / "tile_24.png").is_file())

    def test_05_progress_delete_and_reset_leaderboard(self) -> None:
        prog = requests.post(
            f"{self.base}/api/progress",
            json={"player_name": "Team Holly"},
            timeout=5,
        ).json()
        self.assertIn("Computer Science", prog["completed_departments"])

        no_pin = requests.get(f"{self.base}/api/admin/overview", timeout=5)
        self.assertEqual(no_pin.status_code, 401)

        reset = requests.post(
            f"{self.base}/api/admin/reset-leaderboard",
            headers={"X-Admin-Pin": "2512"},
            json={},
            timeout=5,
        )
        self.assertEqual(reset.status_code, 200)
        lb = requests.get(f"{self.base}/api/leaderboard", timeout=5).json()["leaderboard"]
        self.assertEqual(len(lb), 0)

    def test_06_railway_session_new(self) -> None:
        r1 = requests.post(f"{self.base}/api/session/new", json={}, timeout=5)
        self.assertEqual(r1.status_code, 200)
        code1 = r1.json()["session_id"]
        self.assertEqual(len(code1), 6)
        r2 = requests.post(f"{self.base}/api/session/new", json={}, timeout=5)
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(len(r2.json()["session_id"]), 6)


if __name__ == "__main__":
    unittest.main(verbosity=2)
