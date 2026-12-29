"""Unit tests for gaia-cli (auth, submit, status, zero-admin boundary)."""

from __future__ import annotations

import http.server
import json
import os
import socketserver
import tempfile
import threading
import unittest
from pathlib import Path

from gaia_cli.cli import build_parser, main


class _MockGaiaHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return

    def _send(self, code: int, payload: object) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path == "/api/v1/auth/me":
            if self.headers.get("Authorization") == "Bearer astro_test_key_123456":
                self._send(200, {"authenticated": True, "user": {"id": 1, "username": "tester"}})
            else:
                self._send(200, {"authenticated": False})
        elif self.path == "/api/v1/submissions/36":
            self._send(200, {"id": 36, "track": "exoplanet-triage", "status": "VERIFIED", "public_reward": 83.83})
        elif self.path == "/api/v1/task-authoring/submissions/2":
            self._send(
                200,
                {
                    "id": 2,
                    "title": "Demo Task",
                    "task_slug": "demo-task",
                    "target_track": "new-track",
                    "status": "COMPLETED",
                    "score": 100.0,
                    "grade": "S",
                    "passed": True,
                    "review": {"scientific_review": {"Q": 82.0, "T": 76.0, "S": 72.16, "revision_level": "R1"}},
                },
            )
        elif self.path == "/api/v1/tasks":
            self._send(200, [{"slug": "astro-triage-bench-v3"}])
        elif self.path == "/api/v1/task-authoring/spec":
            self._send(200, {"schema_version": "2.1"})
        else:
            self._send(404, {"detail": "not found"})

    def do_POST(self) -> None:
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length)
        if self.headers.get("Authorization") != "Bearer astro_test_key_123456":
            self._send(401, {"detail": "unauthorized"})
            return
        if self.path == "/api/v1/submissions":
            payload = json.loads(raw.decode("utf-8"))
            assert payload["track"] == "exoplanet-triage"
            assert "def main" in payload["script_content"]
            self._send(202, {"submission_id": 36, "status": "queued"})
        elif self.path == "/api/v1/task-authoring/submissions":
            assert b"package_file" in raw
            self._send(202, {"id": 2, "status": "QUEUED"})
        else:
            self._send(404, {"detail": "not found"})


class GaiaCLITest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.httpd = socketserver.TCPServer(("127.0.0.1", 0), _MockGaiaHandler)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        cls.base_url = f"http://127.0.0.1:{cls.port}"

    @classmethod
    def tearDownClass(cls) -> None:
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.cfg_file = Path(self.tmpdir.name) / "config.json"
        self.old_cfg = os.environ.get("GAIA_CONFIG_PATH")
        self.old_key = os.environ.get("GAIA_API_KEY")
        os.environ["GAIA_CONFIG_PATH"] = str(self.cfg_file)
        os.environ.pop("GAIA_API_KEY", None)

    def tearDown(self) -> None:
        if self.old_cfg is None:
            os.environ.pop("GAIA_CONFIG_PATH", None)
        else:
            os.environ["GAIA_CONFIG_PATH"] = self.old_cfg
        if self.old_key is not None:
            os.environ["GAIA_API_KEY"] = self.old_key
        self.tmpdir.cleanup()

    def test_zero_admin_surface(self) -> None:
        parser = build_parser()
        sub_actions = [a for a in parser._actions if getattr(a, "dest", None) == "command"]
        commands = set(sub_actions[0].choices.keys())
        self.assertEqual(
            commands,
            {
                "auth",
                "tracks",
                "submit",
                "status",
                "submissions",
                "bank",
                "review",
                "appeal",
                "leaderboard",
            },
        )
        self.assertNotIn("admin", commands)

    def test_auth_and_submit_flow(self) -> None:
        rc = main(["--api-url", self.base_url, "auth", "login", "--api-key", "astro_test_key_123456"])
        self.assertEqual(rc, 0)
        self.assertTrue(self.cfg_file.is_file())

        rc = main(["auth", "status"])
        self.assertEqual(rc, 0)

        script = Path(self.tmpdir.name) / "predict.py"
        script.write_text("def main():\n    pass\n", encoding="utf-8")
        rc = main(["submit", "--track", "exoplanet-triage", str(script), "--wait"])
        self.assertEqual(rc, 0)

        pkg = Path(self.tmpdir.name) / "demo.zip"
        pkg.write_bytes(b"PK\x05\x06" + b"\x00" * 18)
        rc = main(["submit", "--track", "author", str(pkg), "--title", "Demo Task", "--wait"])
        self.assertEqual(rc, 0)

        rc = main(["auth", "logout"])
        self.assertEqual(rc, 0)
        self.assertFalse(self.cfg_file.is_file())


if __name__ == "__main__":
    unittest.main()
