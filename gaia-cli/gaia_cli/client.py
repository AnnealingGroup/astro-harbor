"""Zero-dependency HTTP client for Gaia Competition backend APIs."""

from __future__ import annotations

import json
import mimetypes
import secrets
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from . import __version__


class GaiaAPIError(RuntimeError):
    def __init__(self, status: int, message: str, body: Any = None) -> None:
        super().__init__(f"HTTP {status}: {message}")
        self.status = status
        self.message = message
        self.body = body


class GaiaClient:
    def __init__(self, base_url: str, api_key: str = "", timeout: float = 30.0) -> None:
        url = base_url.strip().rstrip("/")
        if url.endswith("/api/v1"):
            url = url[: -len("/api/v1")]
        self.base_url = url
        self.api_key = api_key.strip()
        self.timeout = timeout

    def _headers(self, extra: dict[str, str] | None = None, auth: bool = True) -> dict[str, str]:
        headers = {
            "User-Agent": f"gaia-cli/{__version__}",
            "Accept": "application/json",
        }
        if auth and self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        if extra:
            headers.update(extra)
        return headers

    def _request(
        self,
        method: str,
        path: str,
        *,
        data: bytes | None = None,
        headers: dict[str, str] | None = None,
        auth: bool = True,
    ) -> Any:
        url = f"{self.base_url}{path}"
        req = urllib.request.Request(
            url,
            data=data,
            headers=self._headers(headers, auth=auth),
            method=method.upper(),
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read()
                ctype = (resp.headers.get("Content-Type") or "").lower()
                if "application/json" in ctype:
                    return json.loads(raw.decode("utf-8"))
                return raw.decode("utf-8", errors="replace")
        except urllib.error.HTTPError as exc:
            raw = exc.read()
            text = raw.decode("utf-8", errors="replace")
            parsed: Any = text
            msg = text.strip() or exc.reason
            try:
                parsed = json.loads(text)
                if isinstance(parsed, dict) and "detail" in parsed:
                    msg = str(parsed["detail"])
            except Exception:
                pass
            raise GaiaAPIError(exc.code, msg, parsed) from exc
        except urllib.error.URLError as exc:
            raise GaiaAPIError(0, f"network error: {exc.reason}") from exc

    def health(self) -> dict[str, Any]:
        return self._request("GET", "/api/v1/health", auth=False)

    def auth_me(self) -> dict[str, Any]:
        return self._request("GET", "/api/v1/auth/me", auth=True)

    def list_tasks(self) -> list[dict[str, Any]]:
        return self._request("GET", "/api/v1/tasks", auth=False)

    def authoring_spec(self) -> dict[str, Any]:
        return self._request("GET", "/api/v1/task-authoring/spec", auth=False)

    def submit_solve(
        self,
        *,
        track: str,
        script_path: Path,
        model_name: str | None = None,
        agent_harness: str | None = None,
        model_provider: str | None = None,
    ) -> dict[str, Any]:
        script_text = script_path.read_text(encoding="utf-8")
        payload: dict[str, Any] = {
            "track": track,
            "mode": "inline_script",
            "script_filename": script_path.name,
            "script_content": script_text,
        }
        if track in {"exoplanet-triage", "compact-object-triage"}:
            payload["competition"] = "astro-triage-bench-v3"
        agent_meta: dict[str, str] = {}
        if model_name:
            agent_meta["model"] = model_name
            payload["model_name"] = model_name
        if agent_harness:
            agent_meta["framework"] = agent_harness
            payload["agent_harness"] = agent_harness
        if model_provider:
            agent_meta["provider"] = model_provider
            payload["model_provider"] = model_provider
        if agent_meta:
            payload["agent_metadata"] = agent_meta
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        return self._request(
            "POST",
            "/api/v1/submissions",
            data=body,
            headers={"Content-Type": "application/json"},
            auth=True,
        )

    def submit_author_package(
        self,
        *,
        package_path: Path,
        title: str,
        target_track: str = "new-track",
        description: str = "",
        task_slug: str = "",
        parent_submission_id: int | None = None,
        tags: str = "",
    ) -> dict[str, Any]:
        boundary = f"----GaiaCLIBoundary{secrets.token_hex(12)}"
        parts: list[bytes] = []

        def add_field(name: str, value: str) -> None:
            parts.append(
                (
                    f"--{boundary}\r\n"
                    f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
                    f"{value}\r\n"
                ).encode("utf-8")
            )

        add_field("title", title)
        add_field("target_track", target_track)
        if description:
            add_field("description", description)
        if task_slug:
            add_field("task_slug", task_slug)
        if parent_submission_id is not None:
            add_field("parent_submission_id", str(parent_submission_id))
        if tags:
            add_field("tags", tags)

        filename = package_path.name
        mime = mimetypes.guess_type(filename)[0] or "application/octet-stream"
        file_bytes = package_path.read_bytes()
        parts.append(
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="package_file"; filename="{filename}"\r\n'
                f"Content-Type: {mime}\r\n\r\n"
            ).encode("utf-8")
            + file_bytes
            + b"\r\n"
        )
        parts.append(f"--{boundary}--\r\n".encode("utf-8"))
        body = b"".join(parts)

        return self._request(
            "POST",
            "/api/v1/task-authoring/submissions",
            data=body,
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
            auth=True,
        )

    def get_solve_submission(self, submission_id: int) -> dict[str, Any]:
        return self._request("GET", f"/api/v1/submissions/{submission_id}", auth=True)

    def list_solve_submissions(self) -> list[dict[str, Any]]:
        return self._request("GET", "/api/v1/submissions", auth=True)

    def get_author_submission(self, package_id: int) -> dict[str, Any]:
        return self._request("GET", f"/api/v1/task-authoring/submissions/{package_id}", auth=True)

    def list_author_submissions(self) -> list[dict[str, Any]]:
        return self._request("GET", "/api/v1/task-authoring/submissions", auth=True)

    def list_public_bank(self, limit: int = 50) -> dict[str, Any]:
        return self._request("GET", f"/api/v1/task-authoring/bank?limit={limit}", auth=False)

    def list_task_reviews(self, task_id: int) -> dict[str, Any]:
        return self._request("GET", f"/api/v1/task-authoring/submissions/{task_id}/reviews", auth=False)

    def submit_community_review(
        self,
        *,
        task_id: int,
        summary: str,
        review_type: str = "critique",
        title: str = "",
        details: str = "",
        counterexample_code: str = "",
        tags: str = "",
        evidence_bundle_path: Path | None = None,
        fork_package_path: Path | None = None,
        fork_title: str = "",
    ) -> dict[str, Any]:
        if evidence_bundle_path is None and fork_package_path is None:
            payload: dict[str, Any] = {
                "review_type": review_type,
                "title": title,
                "summary": summary,
                "details": details,
                "tags": [t.strip() for t in tags.split(",") if t.strip()] if tags else [],
            }
            if counterexample_code:
                payload["counterexample_code"] = counterexample_code
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            return self._request(
                "POST",
                f"/api/v1/task-authoring/submissions/{task_id}/reviews",
                data=body,
                headers={"Content-Type": "application/json"},
                auth=True,
            )

        boundary = f"----GaiaReviewBoundary{secrets.token_hex(12)}"
        parts: list[bytes] = []

        def add_field(name: str, value: str) -> None:
            if not value:
                return
            parts.append(
                (
                    f"--{boundary}\r\n"
                    f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
                    f"{value}\r\n"
                ).encode("utf-8")
            )

        def add_file(field_name: str, path: Path) -> None:
            fname = path.name
            mime = mimetypes.guess_type(fname)[0] or "application/octet-stream"
            parts.append(
                (
                    f"--{boundary}\r\n"
                    f'Content-Disposition: form-data; name="{field_name}"; filename="{fname}"\r\n'
                    f"Content-Type: {mime}\r\n\r\n"
                ).encode("utf-8")
                + path.read_bytes()
                + b"\r\n"
            )

        add_field("review_type", "fork_improvement" if fork_package_path else review_type)
        add_field("title", title)
        add_field("summary", summary)
        add_field("details", details)
        add_field("counterexample_code", counterexample_code)
        add_field("tags", tags)
        add_field("fork_title", fork_title)
        if evidence_bundle_path is not None:
            add_file("evidence_bundle", evidence_bundle_path)
        if fork_package_path is not None:
            add_file("fork_package_file", fork_package_path)
        parts.append(f"--{boundary}--\r\n".encode("utf-8"))
        return self._request(
            "POST",
            f"/api/v1/task-authoring/submissions/{task_id}/reviews",
            data=b"".join(parts),
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
            auth=True,
        )

    def submit_appeal(
        self,
        *,
        submission_id: int,
        submission_type: str = "author",
        reason: str,
        checklist_codes: list[str] | None = None,
        evidence: str = "",
    ) -> dict[str, Any]:
        payload = {
            "submission_type": submission_type,
            "submission_id": submission_id,
            "reason": reason,
            "checklist_codes": checklist_codes or [],
            "evidence": evidence,
        }
        return self._request(
            "POST",
            "/api/v1/appeals",
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            auth=True,
        )

    def get_leaderboard(self, kind: str = "solve") -> dict[str, Any]:
        if kind == "reviewer":
            return self._request("GET", "/api/v1/reviews/leaderboard", auth=False)
        if kind == "author":
            return self._request("GET", "/api/v1/task-authoring/leaderboard", auth=False)
        return self._request("GET", "/api/v1/leaderboard", auth=False)
