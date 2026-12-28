"""Command-line interface for gaia-cli (auth, submit, status, submissions, tracks)."""

from __future__ import annotations

import argparse
import getpass
import json
import sys
import time
from pathlib import Path
from typing import Any

from . import __version__
from .client import GaiaAPIError, GaiaClient
from .config import DEFAULT_API_URL, GaiaConfig, clear_config, load_config, mask_key, save_config

AUTHOR_TRACK_ALIASES = {"author", "task-authoring", "authoring"}
TERMINAL_SOLVE_STATES = {"VERIFIED", "FAILED", "CHALLENGE_WINDOW", "CROSS_CONFIRMED", "REJECTED"}
TERMINAL_AUTHOR_STATES = {"COMPLETED", "FAILED"}


def _print_json(obj: Any) -> None:
    print(json.dumps(obj, indent=2, ensure_ascii=False))


def _make_client(args: argparse.Namespace, *, require_key: bool = False) -> tuple[GaiaClient, GaiaConfig]:
    cfg = load_config()
    api_url = getattr(args, "api_url", None) or cfg.api_url or DEFAULT_API_URL
    api_key = getattr(args, "api_key", None) or cfg.api_key
    effective = GaiaConfig(api_url=api_url, api_key=api_key)
    if require_key and not effective.api_key:
        raise SystemExit("Error: not authenticated. Run `gaia auth login --api-key <KEY>` or set GAIA_API_KEY.")
    return GaiaClient(effective.normalized_base_url(), effective.api_key), effective


def _cmd_auth_login(args: argparse.Namespace) -> int:
    cfg = load_config()
    api_url = (args.api_url or cfg.api_url or DEFAULT_API_URL).strip()
    api_key = (args.api_key or "").strip()
    if not api_key:
        if sys.stdin.isatty():
            api_key = getpass.getpass("API Key (Connect PAT or astro_ key): ").strip()
        else:
            api_key = sys.stdin.read().strip()
    if not api_key:
        print("Error: API key is required.", file=sys.stderr)
        return 2

    client = GaiaClient(api_url, api_key)
    me = client.auth_me()
    if not me.get("authenticated"):
        print("Error: API key was rejected by server.", file=sys.stderr)
        return 1

    saved_path = save_config(GaiaConfig(api_url=api_url, api_key=api_key))
    if args.json:
        _print_json({"saved": str(saved_path), "api_url": client.base_url, "me": me})
    else:
        user = me.get("user") or {}
        print(f"Authenticated as {user.get('username') or user.get('email') or 'user'} ({client.base_url})")
        print(f"Saved credentials to {saved_path} (mode 0600)")
    return 0


def _cmd_auth_status(args: argparse.Namespace) -> int:
    client, cfg = _make_client(args, require_key=False)
    result: dict[str, Any] = {
        "api_url": client.base_url,
        "api_key": mask_key(cfg.api_key),
        "authenticated": False,
    }
    if cfg.api_key:
        try:
            me = client.auth_me()
            result["authenticated"] = bool(me.get("authenticated") or me.get("handle"))
            result["user"] = me.get("user") or ({"id": me.get("id"), "username": me.get("handle"), "email": me.get("email")} if me.get("handle") else None)
            result["auth_method"] = me.get("auth_method")
            if isinstance(me.get("agreement"), dict):
                result["agreement"] = me["agreement"]
        except GaiaAPIError as exc:
            result["error"] = str(exc)
    if args.json:
        _print_json(result)
    else:
        print(f"API URL       : {result['api_url']}")
        print(f"API Key       : {result['api_key']}")
        print(f"Authenticated : {result['authenticated']}")
        if result.get("user"):
            u = result["user"]
            print(f"User          : {u.get('username') or u.get('email')} (id={u.get('id')})")
        if isinstance(result.get("agreement"), dict):
            ag = result["agreement"]
            status_str = (
                f"confirmed (v={ag.get('agreement_version')}, major_outcome_opt_in={ag.get('major_outcome_auth_opt_in')})"
                if ag.get("confirmed")
                else f"UNCONFIRMED (required v={ag.get('required_version')}; please confirm at {client.base_url})"
            )
            print(f"Agreement     : {status_str}")
        if result.get("error"):
            print(f"Error         : {result['error']}")
    return 0 if result["authenticated"] else 1


def _cmd_auth_logout(args: argparse.Namespace) -> int:
    removed = clear_config()
    if args.json:
        _print_json({"logged_out": True, "removed_file": removed})
    else:
        print("Logged out (local credentials cleared)." if removed else "No local credentials found.")
    return 0


def _cmd_tracks(args: argparse.Namespace) -> int:
    client, _ = _make_client(args, require_key=False)
    tasks = client.list_tasks()
    spec = client.authoring_spec()
    payload = {
        "api_url": client.base_url,
        "solve_tracks": ["exoplanet-triage", "compact-object-triage"],
        "author_track": "author",
        "tasks": tasks,
        "authoring_prompt_url": f"{client.base_url}/api/v1/task-authoring/prompt",
        "authoring_spec_version": spec.get("schema_version") if isinstance(spec, dict) else None,
    }
    if args.json:
        _print_json(payload)
        return 0
    print(f"Gaia Competition API: {client.base_url}")
    print("Solve tracks : exoplanet-triage, compact-object-triage")
    print("Author track : author (Harbor .zip / .tar.gz package)")
    print(f"Agent prompt : {payload['authoring_prompt_url']}")
    return 0


def _print_solve_status(data: dict[str, Any]) -> None:
    print(f"Submission #{data.get('id')} [solve]")
    print(f"  Track      : {data.get('track')} ({data.get('competition') or '-'})")
    print(f"  Status     : {data.get('status')} (eval_state={data.get('eval_state') or '-'})")
    print(f"  Reward     : {data.get('public_reward')}")
    if data.get("zero_reason"):
        print(f"  ZeroReason : {data.get('zero_reason')}")
    ver = data.get("verification")
    if isinstance(ver, dict):
        print(f"  Sandbox    : {ver.get('sandbox_mode')} (duration={ver.get('duration_sec')}s)")


def _print_author_status(data: dict[str, Any]) -> None:
    print(f"Submission #{data.get('id')} [author]")
    print(f"  Title      : {data.get('title')} (slug={data.get('task_slug')})")
    print(f"  Track      : {data.get('target_track')}")
    print(f"  Status     : {data.get('status')} | Score: {data.get('score')} | Grade: {data.get('grade')} | Passed: {data.get('passed')}")
    review = data.get("review") or data.get("review_json") or {}
    if isinstance(review, dict):
        sci = review.get("scientific_review")
        if isinstance(sci, dict):
            scores = sci.get("scores") if isinstance(sci.get("scores"), dict) else sci
            q = scores.get("Q")
            t = scores.get("T")
            s = scores.get("S")
            rev = sci.get("revision_level") or scores.get("revision_level")
            print(f"  L5 Review  : Q={q} T={t} S={s} revision={rev}")
    if data.get("error_message"):
        print(f"  Error      : {data.get('error_message')}")


def _poll_until_done(
    client: GaiaClient,
    *,
    submission_id: int,
    kind: str,
    interval: float,
    timeout: float,
) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    while True:
        data = (
            client.get_author_submission(submission_id)
            if kind == "author"
            else client.get_solve_submission(submission_id)
        )
        status = str(data.get("status") or "").upper()
        terminal = TERMINAL_AUTHOR_STATES if kind == "author" else TERMINAL_SOLVE_STATES
        if status in terminal:
            return data
        if time.monotonic() >= deadline:
            return data
        time.sleep(interval)


def _cmd_submit(args: argparse.Namespace) -> int:
    client, _ = _make_client(args, require_key=True)
    file_path = Path(args.file).expanduser()
    if not file_path.is_file():
        print(f"Error: file not found: {file_path}", file=sys.stderr)
        return 2

    track = args.track.strip()
    is_author = track in AUTHOR_TRACK_ALIASES or file_path.name.lower().endswith((".zip", ".tar.gz", ".tgz"))
    if is_author:
        title = (args.title or file_path.stem).strip()
        if len(title) < 2:
            title = f"task-{title}"
        resp = client.submit_author_package(
            package_path=file_path,
            title=title,
            target_track=args.target_track or "new-track",
            description=args.description or "",
            task_slug=args.task_slug or "",
        )
        sub_id = resp.get("id") or resp.get("submission_id")
        kind = "author"
    else:
        resp = client.submit_solve(
            track=track,
            script_path=file_path,
            model_name=args.model,
            agent_harness=args.harness,
            model_provider=args.provider,
        )
        sub_id = resp.get("submission_id") or resp.get("id")
        kind = "solve"

    if args.wait and sub_id is not None:
        final = _poll_until_done(
            client,
            submission_id=int(sub_id),
            kind=kind,
            interval=args.poll_interval,
            timeout=args.wait_timeout,
        )
        if args.json:
            _print_json({"submitted": resp, "result": final})
        else:
            if kind == "author":
                _print_author_status(final)
            else:
                _print_solve_status(final)
        return 0

    if args.json:
        _print_json(resp)
    else:
        print(f"Submitted ({kind}) -> id={sub_id}, status={resp.get('status')}")
        print(f"Check progress: gaia status {sub_id}" + (" --type author" if kind == "author" else ""))
    return 0


def _cmd_status(args: argparse.Namespace) -> int:
    client, _ = _make_client(args, require_key=False)
    if args.type == "author":
        data = client.get_author_submission(args.submission_id)
    else:
        data = client.get_solve_submission(args.submission_id)
    if args.json:
        _print_json(data)
    elif args.type == "author":
        _print_author_status(data)
    else:
        _print_solve_status(data)
    return 0


def _cmd_submissions(args: argparse.Namespace) -> int:
    client, _ = _make_client(args, require_key=False)
    rows = client.list_author_submissions() if args.type == "author" else client.list_solve_submissions()
    if isinstance(rows, dict):
        rows = rows.get("submissions", rows.get("items", []))
    rows = list(rows)[: args.limit]
    if args.json:
        _print_json(rows)
        return 0
    if not rows:
        print("No submissions found.")
        return 0
    for r in rows:
        if args.type == "author":
            print(
                f"#{r.get('id'):<4} {str(r.get('status')):<10} score={r.get('score')} "
                f"grade={r.get('grade')} title={r.get('title')}"
            )
        else:
            print(
                f"#{r.get('id'):<4} {str(r.get('status')):<12} reward={r.get('public_reward')} "
                f"track={r.get('track')} created={r.get('created_at')}"
            )
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="gaia",
        description="Gaia AI4S Competition minimal CLI (auth / submit / status — zero admin surface)",
    )
    parser.add_argument("--version", action="version", version=f"gaia-cli {__version__}")
    parser.add_argument("--api-url", help=f"Override API base URL (default: {DEFAULT_API_URL})")
    parser.add_argument("--json", action="store_true", help="Output machine-readable JSON")

    sub = parser.add_subparsers(dest="command", required=True)

    # auth
    p_auth = sub.add_parser("auth", help="Manage API key authentication")
    auth_sub = p_auth.add_subparsers(dest="auth_command", required=True)

    p_login = auth_sub.add_parser("login", help="Verify and store API key locally")
    p_login.add_argument("--api-key", help="Connect PAT or astro_ API key")
    p_login.set_defaults(func=_cmd_auth_login)

    p_status = auth_sub.add_parser("status", help="Show current authentication status")
    p_status.set_defaults(func=_cmd_auth_status)

    p_logout = auth_sub.add_parser("logout", help="Remove locally stored credentials")
    p_logout.set_defaults(func=_cmd_auth_logout)

    # tracks
    p_tracks = sub.add_parser("tracks", help="List available solve and authoring tracks")
    p_tracks.set_defaults(func=_cmd_tracks)

    # submit
    p_submit = sub.add_parser("submit", help="Submit a solve script (.py) or authoring package (.zip/.tar.gz)")
    p_submit.add_argument("--track", required=True, help="Track slug (e.g. exoplanet-triage, compact-object-triage, author)")
    p_submit.add_argument("file", help="Path to predict.py or Harbor task package (.zip/.tar.gz)")
    p_submit.add_argument("--title", help="Task title (author track)")
    p_submit.add_argument("--target-track", default="new-track", help="Target track (author track)")
    p_submit.add_argument("--description", default="", help="Task description (author track)")
    p_submit.add_argument("--task-slug", default="", help="Optional task slug (author track)")
    p_submit.add_argument("--model", help="Optional model name metadata (solve track)")
    p_submit.add_argument("--harness", help="Optional agent harness metadata (solve track)")
    p_submit.add_argument("--provider", help="Optional model provider metadata (solve track)")
    p_submit.add_argument("--wait", action="store_true", help="Poll until evaluation completes")
    p_submit.add_argument("--poll-interval", type=float, default=3.0, help="Polling interval in seconds")
    p_submit.add_argument("--wait-timeout", type=float, default=300.0, help="Max seconds to wait")
    p_submit.set_defaults(func=_cmd_submit)

    # status
    p_st = sub.add_parser("status", help="Inspect a submission status and evaluation report")
    p_st.add_argument("submission_id", type=int, help="Submission ID")
    p_st.add_argument("--type", choices=("solve", "author"), default="solve", help="Submission type")
    p_st.set_defaults(func=_cmd_status)

    # submissions
    p_list = sub.add_parser("submissions", help="List recent submissions")
    p_list.add_argument("--type", choices=("solve", "author"), default="solve", help="Submission type")
    p_list.add_argument("--limit", type=int, default=20, help="Max rows to display")
    p_list.set_defaults(func=_cmd_submissions)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.func(args))
    except GaiaAPIError as exc:
        print(f"API Error: {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("Interrupted.", file=sys.stderr)
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
