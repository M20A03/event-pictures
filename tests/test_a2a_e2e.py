"""End-to-end integration tests for Event Pictures A2A agents and Web Gateway."""

from __future__ import annotations

import base64
import os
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

        os.environ["ADMIN_PIN"] = "test-pin-9911"
        os.environ["ADMIN_SESSION_SECRET"] = "test-session-secret-001122334455"

        cls.catalog_srv = build_catalog_server("127.0.0.1", 18001)
        cls.judge_srv = build_judge_server("127.0.0.1", 18002, "http://127.0.0.1:18001")
        cls.coord_srv = build_coordinator_server(
            "127.0.0.1", 18080, "http://127.0.0.1:18001", "http://127.0.0.1:18002"
        )
        cls.servers = [cls.catalog_srv, cls.judge_srv, cls.coord_srv]
        for s in cls.servers:
            threading.Thread(target=s.serve_forever, daemon=True).start()
        cls.base = "http://127.0.0.1:18080"

        cls.admin_session = requests.Session()
        login_res = cls.admin_session.post(
            f"{cls.base}/api/admin/login",
            json={"pin": "test-pin-9911"},
            timeout=5,
        )
        login_res.raise_for_status()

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
            cls.admin_session.post(
                f"{cls.base}/api/admin/faculty",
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

        # Find a wrong faculty ID from options (costs -10 points)
        wrong_opt = next(f for f in rd["faculty_options"] if "Nidhi" in f["name"])
        g1 = requests.post(
            f"{self.base}/api/round/guess",
            json={"round_id": round_id, "guessed_faculty_id": wrong_opt["id"]},
            timeout=5,
        ).json()
        self.assertFalse(g1["correct"])
        self.assertFalse(g1["can_guess"])
        self.assertEqual(g1["wrong_guess_deduction"], 10)
        self.assertEqual(g1["score"], 90)

        # Second reveal: tile_index 6 is a center tile in 4x4 -> costs 20 pts (90 -> 70)
        t2 = requests.post(
            f"{self.base}/api/round/reveal",
            json={"round_id": round_id, "tile_index": 6},
            timeout=5,
        ).json()
        self.assertEqual(t2["deduction"], 20)
        self.assertEqual(t2["score"], 70)

        # Correct guess (Dr. Aarav Mehta is seeded target for Computer Science)
        right_opt = next(f for f in rd["faculty_options"] if "Aarav" in f["name"])
        g2 = requests.post(
            f"{self.base}/api/round/guess",
            json={"round_id": round_id, "guessed_faculty_id": right_opt["id"]},
            timeout=5,
        ).json()
        self.assertTrue(g2["correct"])
        self.assertEqual(g2["score"], 80)  # 70 + 10 speed bonus (>=30s remaining)
        self.assertTrue(g2["full_photo_data_url"].startswith("data:image/png;base64,"))

        lb = requests.get(f"{self.base}/api/leaderboard", timeout=5).json()["leaderboard"]
        self.assertEqual(lb[0]["player_name"], "Team Holly")
        self.assertEqual(lb[0]["score"], 80)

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
        up = self.admin_session.post(
            f"{self.base}/api/admin/faculty",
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

        # Reveal 2 tiles: tile 0 free (100), tile 24 is a side/corner tile -> -10 (90)
        requests.post(f"{self.base}/api/round/reveal", json={"round_id": rd["round_id"], "tile_index": 0}, timeout=5)
        t2 = requests.post(f"{self.base}/api/round/reveal", json={"round_id": rd["round_id"], "tile_index": 24}, timeout=5).json()
        self.assertEqual(t2["deduction"], 10)
        self.assertEqual(t2["score"], 90)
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

        reset = self.admin_session.post(
            f"{self.base}/api/admin/reset-leaderboard",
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

    def test_07_security_auth_uploads_and_round_protection(self) -> None:
        # 1. Public calls to delete round or reset session must be rejected (401)
        self.assertEqual(
            requests.post(f"{self.base}/api/round/delete", json={"round_id": "abc"}, timeout=5).status_code,
            401,
        )
        self.assertEqual(
            requests.post(f"{self.base}/api/session/reset", json={"session_id": "default"}, timeout=5).status_code,
            401,
        )

        # 2. Invalid image upload (non-image payload) & SSRF URL must be rejected (400)
        bad_up = self.admin_session.post(
            f"{self.base}/api/admin/faculty",
            json={
                "name": "Bad File",
                "department": "Physics",
                "image_base64": "data:image/png;base64," + base64.b64encode(b"not-an-image").decode("ascii"),
            },
            timeout=5,
        )
        self.assertEqual(bad_up.status_code, 400)

        ssrf_up = self.admin_session.post(
            f"{self.base}/api/admin/faculty",
            json={
                "name": "SSRF Test",
                "department": "Physics",
                "image_url": "http://127.0.0.1:18001/.well-known/agent.json",
            },
            timeout=5,
        )
        self.assertEqual(ssrf_up.status_code, 400)

        # 3. Path traversal on faculty_id must be rejected
        trav = self.admin_session.post(
            f"{self.base}/api/admin/faculty/delete",
            json={"faculty_id": "../../etc/passwd"},
            timeout=5,
        )
        self.assertEqual(trav.status_code, 400)

        # 4. Completed winning round cannot be forfeited
        sess = requests.post(f"{self.base}/api/session/new", json={}, timeout=5).json()["session_id"]
        rd = requests.post(
            f"{self.base}/api/round/start",
            json={"player_name": "Team 1", "department": "Computer Science", "mode": "allotted", "session_id": sess},
            timeout=5,
        ).json()
        requests.post(f"{self.base}/api/round/reveal", json={"round_id": rd["round_id"], "tile_index": 0}, timeout=5)
        right_opt = next(f for f in rd["faculty_options"] if "Aarav" in f["name"])
        win = requests.post(
            f"{self.base}/api/round/guess",
            json={"round_id": rd["round_id"], "guessed_faculty_id": right_opt["id"]},
            timeout=5,
        )
        self.assertEqual(win.status_code, 200)
        self.assertTrue(win.json()["correct"])

        forfeit_won = requests.post(
            f"{self.base}/api/round/forfeit",
            json={"round_id": rd["round_id"], "session_id": sess},
            timeout=5,
        )
        self.assertEqual(forfeit_won.status_code, 400)

        # 5. Logout invalidates cookie
        anon = requests.Session()
        self.assertEqual(anon.post(f"{self.base}/api/admin/login", json={"pin": "wrong"}, timeout=5).status_code, 401)
        ok_login = anon.post(f"{self.base}/api/admin/login", json={"pin": "test-pin-9911"}, timeout=5)
        self.assertEqual(ok_login.status_code, 200)
        self.assertTrue(anon.get(f"{self.base}/api/admin/session", timeout=5).json()["authenticated"])
        anon.post(f"{self.base}/api/admin/logout", json={}, timeout=5)
        self.assertFalse(anon.get(f"{self.base}/api/admin/session", timeout=5).json()["authenticated"])
        self.assertEqual(anon.get(f"{self.base}/api/admin/overview", timeout=5).status_code, 401)

    def test_08_sessions_teams_and_round_recovery(self) -> None:
        # Invalid session join must fail cleanly
        bad_join = requests.post(f"{self.base}/api/session/join", json={"session_id": "NOPE99"}, timeout=5)
        self.assertEqual(bad_join.status_code, 400)

        # Create session, add/remove backend teams, recover active round
        created = requests.post(f"{self.base}/api/session/new", json={}, timeout=5).json()
        sid = created["session_id"]
        self.assertEqual(created["teams"], [])

        # Starting round without player_name must fail (compulsory name)
        no_name = requests.post(
            f"{self.base}/api/round/start",
            json={"player_name": "", "department": "Computer Science", "session_id": sid},
            timeout=5,
        )
        self.assertEqual(no_name.status_code, 400)

        add_res = requests.post(
            f"{self.base}/api/session/teams",
            json={"session_id": sid, "action": "add", "team_name": "Team Pine"},
            timeout=5,
        ).json()
        self.assertIn("Team Pine", add_res["teams"])

        rd = requests.post(
            f"{self.base}/api/round/start",
            json={"player_name": "Team Pine", "department": "Computer Science", "session_id": sid},
            timeout=5,
        ).json()
        requests.post(f"{self.base}/api/round/reveal", json={"round_id": rd["round_id"], "tile_index": 3}, timeout=5)

        rec = requests.get(
            f"{self.base}/api/round/state?round_id={rd['round_id']}&session_id={sid}",
            timeout=5,
        ).json()
        self.assertEqual(rec["status"], "active")
        self.assertEqual(rec["player_name"], "Team Pine")
        self.assertEqual(len(rec["revealed_tiles"]), 1)
        self.assertEqual(rec["revealed_tiles"][0]["tile_index"], 3)
        self.assertNotIn("full_photo_data_url", rec)

        # Host projector live state check (no faculty_id leaked)
        hs = requests.get(f"{self.base}/api/host/state?session_id={sid}", timeout=5)
        self.assertEqual(hs.status_code, 200)
        hs_data = hs.json()
        self.assertEqual(hs_data["active_round"]["player_name"], "Team Pine")
        self.assertEqual(hs_data["active_round"]["tiles_revealed"], 1)
        self.assertNotIn("faculty_id", hs_data["active_round"])

    def test_09_admin_config_departments_and_faculty_edit(self) -> None:
        # Update config and verify
        cfg_res = self.admin_session.post(
            f"{self.base}/api/admin/config",
            json={
                "event_title": "CHRIST Christmas Challenge",
                "duration_seconds": 75,
                "penalty_4x4": 12,
                "penalty_5x5": 8,
                "speed_bonus_points": 15,
                "speed_bonus_threshold": 25,
            },
            timeout=5,
        )
        self.assertEqual(cfg_res.status_code, 200)
        pub_cfg = requests.get(f"{self.base}/api/config", timeout=5).json()
        self.assertEqual(pub_cfg["duration_seconds"], 75)
        self.assertEqual(pub_cfg["penalty_4x4"], 12)

        # Create and delete empty department
        self.assertEqual(
            self.admin_session.post(
                f"{self.base}/api/admin/department",
                json={"name": "Data Science", "grid_size": 5},
                timeout=5,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.admin_session.post(
                f"{self.base}/api/admin/department/delete",
                json={"name": "Data Science"},
                timeout=5,
            ).status_code,
            200,
        )

        # Admin overview stats & sessions
        ov = self.admin_session.get(f"{self.base}/api/admin/overview", timeout=5).json()
        self.assertIn("stats", ov)
        self.assertIn("sessions", ov)
        self.assertGreaterEqual(ov["stats"]["total_faculty"], 2)

    def test_10_department_championship_and_faculty_capacity(self) -> None:
        sid = requests.post(f"{self.base}/api/session/new", json={}, timeout=5).json()["session_id"]
        # Register >10 participants (e.g. 12) to verify 10-team cap was lifted for 300+ faculty
        for i in range(12):
            res = requests.post(
                f"{self.base}/api/session/teams",
                json={
                    "session_id": sid,
                    "action": "add",
                    "team_name": f"Prof. Faculty {i+1}",
                    "player_department": "Physics" if i % 2 == 0 else "Computer Science",
                    "participant_type": "faculty",
                },
                timeout=5,
            )
            self.assertEqual(res.status_code, 200)

        # Play and win a round as Physics faculty guessing Computer Science photo
        rd = requests.post(
            f"{self.base}/api/round/start",
            json={
                "session_id": sid,
                "player_name": "Prof. Faculty 1",
                "department": "Computer Science",
                "player_department": "Physics",
                "participant_type": "faculty",
                "mode": "allotted",
            },
            timeout=5,
        ).json()
        requests.post(f"{self.base}/api/round/reveal", json={"round_id": rd["round_id"], "tile_index": 0}, timeout=5)
        right_opt = next(f for f in rd["faculty_options"] if "Aarav" in f["name"])
        win = requests.post(
            f"{self.base}/api/round/guess",
            json={"round_id": rd["round_id"], "guessed_faculty_id": right_opt["id"]},
            timeout=5,
        ).json()
        self.assertTrue(win["correct"])

        # Department championship standings should rank Physics #1
        st = requests.get(f"{self.base}/api/leaderboard/departments?session_id={sid}", timeout=5)
        self.assertEqual(st.status_code, 200)
        standings = st.json()["standings"]
        self.assertEqual(standings[0]["department"], "Physics")
        self.assertGreater(standings[0]["total_score"], 0)

    def test_11_drawback_fixes_allotted_dup_and_host_key(self):
        # 1. Create session -> returns host_key
        sess = requests.post(f"{self.base}/api/session/new", json={}, timeout=5).json()
        sid = sess["session_id"]
        host_key = sess.get("host_key", "")
        self.assertTrue(len(host_key) >= 16)

        # 2. Same team_name allowed across two different departments, rejected in same dept
        t1 = requests.post(
            f"{self.base}/api/session/teams",
            json={"session_id": sid, "action": "add", "team_name": "Dr. Priya", "player_department": "Physics", "participant_type": "faculty"},
            timeout=5,
        )
        self.assertEqual(t1.status_code, 200)
        t2 = requests.post(
            f"{self.base}/api/session/teams",
            json={"session_id": sid, "action": "add", "team_name": "Dr. Priya", "player_department": "Mathematics", "participant_type": "faculty"},
            timeout=5,
        )
        self.assertEqual(t2.status_code, 200)
        t3 = requests.post(
            f"{self.base}/api/session/teams",
            json={"session_id": sid, "action": "add", "team_name": "Dr. Priya", "player_department": "Physics", "participant_type": "faculty"},
            timeout=5,
        )
        self.assertEqual(t3.status_code, 400)

        # 3. Complete an allotted round for Computer Science, then confirm second allotted round is blocked
        rd = requests.post(
            f"{self.base}/api/round/start",
            json={"session_id": sid, "department": "Computer Science", "player_name": "Dr. Priya", "player_department": "Physics", "mode": "allotted"},
            timeout=5,
        ).json()
        requests.post(f"{self.base}/api/round/reveal", json={"round_id": rd["round_id"], "tile_index": 0}, timeout=5)
        right_opt = next(f for f in rd["faculty_options"] if "Aarav" in f["name"])
        win = requests.post(
            f"{self.base}/api/round/guess",
            json={"round_id": rd["round_id"], "guessed_faculty_id": right_opt["id"]},
            timeout=5,
        ).json()
        self.assertTrue(win["correct"])

        dup_allotted = requests.post(
            f"{self.base}/api/round/start",
            json={"session_id": sid, "department": "Computer Science", "player_name": "Dr. Priya", "player_department": "Physics", "mode": "allotted"},
            timeout=5,
        )
        self.assertEqual(dup_allotted.status_code, 400)

        # 4. Host state returns active_count and active_rounds list
        hs = requests.get(f"{self.base}/api/host/state?session_id={sid}", timeout=5)
        self.assertEqual(hs.status_code, 200)
        self.assertIn("active_count", hs.json())
        self.assertIsInstance(hs.json()["active_rounds"], list)

        # 5. Host reset rejects wrong host_key and succeeds with valid host_key
        bad_reset = requests.post(
            f"{self.base}/api/host/reset",
            json={"session_id": sid, "host_key": "wrong-key"},
            timeout=5,
        )
        self.assertEqual(bad_reset.status_code, 400)

        ok_reset = requests.post(
            f"{self.base}/api/host/reset",
            json={"session_id": sid, "host_key": host_key},
            timeout=5,
        )
        self.assertEqual(ok_reset.status_code, 200)
        hs_after = requests.get(f"{self.base}/api/host/state?session_id={sid}", timeout=5).json()
        self.assertEqual(len(hs_after["leaderboard"]), 0)

    def test_12_admin_session_records_and_delete(self):
        sess = requests.post(f"{self.base}/api/session/new", json={}, timeout=5).json()
        sid = sess["session_id"]
        requests.post(
            f"{self.base}/api/session/teams",
            json={"session_id": sid, "action": "add", "team_name": "Prof. Meera", "player_department": "Computer Science"},
            timeout=5,
        )
        rd = requests.post(
            f"{self.base}/api/round/start",
            json={"session_id": sid, "department": "Computer Science", "player_name": "Prof. Meera", "player_department": "Computer Science"},
            timeout=5,
        ).json()

        # Anonymous access must be rejected
        self.assertEqual(requests.get(f"{self.base}/api/admin/session/records?session_id={sid}", timeout=5).status_code, 401)
        self.assertEqual(requests.post(f"{self.base}/api/admin/session/delete", json={"session_id": sid}, timeout=5).status_code, 401)

        # Admin can inspect full session records (players + rounds)
        rec = self.admin_session.get(f"{self.base}/api/admin/session/records?session_id={sid}", timeout=5)
        self.assertEqual(rec.status_code, 200)
        data = rec.json()
        self.assertEqual(data["session"]["code"], sid)
        self.assertEqual(len(data["players"]), 1)
        self.assertEqual(data["players"][0]["player_name"], "Prof. Meera")
        self.assertEqual(len(data["rounds"]), 1)
        self.assertEqual(data["rounds"][0]["round_id"], rd["round_id"])

        # Admin can delete entire session and all its records
        del_res = self.admin_session.post(f"{self.base}/api/admin/session/delete", json={"session_id": sid}, timeout=5)
        self.assertEqual(del_res.status_code, 200)
        self.assertTrue(del_res.json()["deleted"])
        self.assertEqual(del_res.json()["deleted_players"], 1)
        self.assertEqual(del_res.json()["deleted_rounds"], 1)

        # Session is gone after deletion
        join_after = requests.post(f"{self.base}/api/session/join", json={"session_id": sid}, timeout=5)
        self.assertEqual(join_after.status_code, 400)


if __name__ == "__main__":
    unittest.main(verbosity=2)
