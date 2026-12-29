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
TERMINAL_SOLVE_STATES = {"VERIFIED", "FAILED", "CHALLENGE_WINDOW", "CROSS_CONFIRMED", "REJECTED", "REFUTED", "ZEROED", "ERROR"}
TERMINAL_AUTHOR_STATES = {"COMPLETED", "FAILED"}


def _fmt_score(val: Any, width: int = 6) -> str:
    if val is None:
        return f"{'-':<{width}}"
    if isinstance(val, float):
        return f"{val:<{width}.2f}"
    return f"{str(val):<{width}}"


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
    is_authed = bool(me.get("authenticated") or me.get("handle") or me.get("id"))
    if not is_authed:
        print("Error: API key was rejected by server.", file=sys.stderr)
        return 1

    saved_path = save_config(GaiaConfig(api_url=api_url, api_key=api_key))
    if getattr(args, "json", False):
        _print_json({"saved": str(saved_path), "api_url": client.base_url, "me": me})
    else:
        user = me.get("user") if isinstance(me.get("user"), dict) else me
        uname = user.get("username") or user.get("handle") or user.get("display_name") or user.get("email") or "user"
        print(f"Authenticated as {uname} ({client.base_url})")
        print(f"Saved credentials to {saved_path} (mode 0600)")
        ag = me.get("agreement")
        if isinstance(ag, dict):
            if ag.get("confirmed"):
                print(f"Agreement     : confirmed (v={ag.get('agreement_version')})")
            else:
                req_v = ag.get("required_version") or ag.get("agreement_version") or "latest"
                print(
                    f"Warning       : Competition agreement NOT confirmed (required v={req_v}). "
                    f"Submissions will be rejected with HTTP 403 until you sign in and confirm at {client.base_url}",
                    file=sys.stderr,
                )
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
        "authoring_spec_version": (spec.get("schema_version") or spec.get("version")) if isinstance(spec, dict) else None,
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
    print(f"Submission #{data.get('id')} [author] ({data.get('version_tag') or 'v1'})")
    print(f"  Title      : {data.get('title')} (slug={data.get('task_slug')})")
    print(f"  Track      : {data.get('target_track')} | In Public Bank: {data.get('in_public_bank')}")
    if data.get("parent_submission_id"):
        print(f"  Parent ID  : #{data.get('parent_submission_id')} (tags={', '.join(data.get('tags') or [])})")
    print(f"  Status     : {data.get('status')} | Score: {data.get('score')} | Grade: {data.get('grade')} | Passed: {data.get('passed')}")
    dedup = data.get("dedup")
    if isinstance(dedup, dict):
        print(
            f"  Dedup      : duplicate={dedup.get('is_duplicate')} max_sim={dedup.get('max_similarity')} "
            f"(paper={dedup.get('paper_path') or '-'})"
        )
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
    checklist = data.get("checklist_feedback")
    if isinstance(checklist, list) and checklist:
        print("  Checklist  :")
        for item in checklist:
            code = item.get("code") or "-"
            label = item.get("label") or ""
            delta = item.get("delta")
            delta_str = f"{delta:g}" if isinstance(delta, (int, float)) else str(delta or "")
            print(f"    - {code} {label} {delta_str}")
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
            parent_submission_id=args.parent_id,
            tags=args.tags or "",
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


def _cmd_bank(args: argparse.Namespace) -> int:
    client, _ = _make_client(args, require_key=False)
    data = client.list_public_bank(limit=args.limit)
    if args.json:
        _print_json(data)
        return 0
    tasks = data.get("tasks") or []
    if not tasks:
        print("Public task bank is currently empty.")
        return 0
    for t in tasks:
        rs = t.get("review_stats") or {}
        print(
            f"#{t.get('id'):<4} {t.get('version_tag', 'v1'):<4} score={t.get('score'):<6} "
            f"grade={t.get('grade'):<2} reviews={rs.get('total', 0)} title={t.get('title')}"
        )
    return 0


def _cmd_review(args: argparse.Namespace) -> int:
    if args.list_only or (not args.summary and not args.submit):
        client, _ = _make_client(args, require_key=False)
        data = client.list_task_reviews(args.id)
        if args.json:
            _print_json(data)
            return 0
        revs = data.get("reviews") or []
        print(f"Task #{args.id} ({data.get('task_title') or ''}) — {len(revs)} community review(s):")
        for r in revs:
            print(
                f"  Review #{r.get('id')} [{r.get('review_type')}] status={r.get('status')} "
                f"by {r.get('reviewer_display_name')}: {r.get('summary')}"
            )
        return 0

    client, _ = _make_client(args, require_key=True)
    code_text = ""
    if args.code:
        cp = Path(args.code).expanduser()
        code_text = cp.read_text(encoding="utf-8") if cp.is_file() else args.code
    bundle_path = Path(args.bundle).expanduser() if args.bundle else None
    fork_path = Path(args.submit).expanduser() if args.submit else None
    summary = (args.summary or (f"Improved version submitted for task #{args.id}" if fork_path else "")).strip()
    resp = client.submit_community_review(
        task_id=args.id,
        summary=summary,
        review_type=args.review_type,
        title=args.title or "",
        details=args.details or "",
        counterexample_code=code_text,
        tags=args.tags or "",
        evidence_bundle_path=bundle_path,
        fork_package_path=fork_path,
        fork_title=args.title or "",
    )
    if args.json:
        _print_json(resp)
    else:
        print(f"Submitted community review #{resp.get('id')} on task #{args.id} (type={resp.get('review_type')}, status={resp.get('status')})")
        if resp.get("forked_submission_id"):
            print(f"  Linked improved submission: #{resp.get('forked_submission_id')}")
    return 0


def _cmd_appeal(args: argparse.Namespace) -> int:
    client, _ = _make_client(args, require_key=True)
    codes = [c.strip() for c in (args.codes or "").split(",") if c.strip()]
    resp = client.submit_appeal(
        submission_id=args.id,
        submission_type=args.type,
        reason=args.reason,
        checklist_codes=codes,
        evidence=args.evidence or "",
    )
    if args.json:
        _print_json(resp)
    else:
        print(f"Submitted appeal #{resp.get('id')} for {resp.get('submission_type')} #{resp.get('submission_id')} (status={resp.get('status')})")
    return 0


def _cmd_leaderboard(args: argparse.Namespace) -> int:
    client, _ = _make_client(args, require_key=False)
    data = client.get_leaderboard(args.type)
    if args.json:
        _print_json(data)
        return 0
    if args.type == "reviewer":
        rows = data.get("leaderboard") or []
        print(f"Reviewer Contribution Leaderboard ({len(rows)}):")
        for r in rows[: args.limit]:
            rank = r.get("rank") if r.get("rank") is not None else "-"
            name = str(r.get("display_name") or r.get("handle") or "-")
            pts = _fmt_score(r.get("points"), 6)
            print(
                f"  #{str(rank):<3} {name:<20} points={pts} "
                f"accepted={r.get('accepted_reviews', 0)}/{r.get('total_reviews', 0)}"
            )
    elif args.type == "author":
        rows = data.get("leaderboard") or []
        print(f"Task Authoring Quality Leaderboard ({len(rows)}):")
        for idx, r in enumerate(rows[: args.limit], 1):
            sc = _fmt_score(r.get("score"), 6)
            gr = str(r.get("grade") or "-")
            print(f"  #{idx:<3} score={sc} grade={gr:<2} title={r.get('title')}")
    else:
        tracks = data.get("bench_tracks") or {}
        for tslug, tinfo in tracks.items():
            if args.track and tslug != args.track:
                continue
            entries = (tinfo or {}).get("leaderboard") or []
            print(f"Solve Track [{tslug}] ({len(entries)}):")
            for idx, e in enumerate(entries[: args.limit], 1):
                raw_score = e.get("score_100")
                if raw_score is None:
                    raw_score = e.get("score")
                if raw_score is None:
                    raw_score = e.get("reward")
                sc = _fmt_score(raw_score, 6)
                team = e.get("team_name") or e.get("display_name") or e.get("handle") or "-"
                print(f"  #{idx:<3} score={sc} team={team}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--api-url", default=argparse.SUPPRESS, help=f"Override API base URL (default: {DEFAULT_API_URL})")
    common.add_argument("--json", action="store_true", default=argparse.SUPPRESS, help="Output machine-readable JSON")

    parser = argparse.ArgumentParser(
        prog="gaia",
        description="Gaia AI4S Competition minimal CLI (auth / submit / status — zero admin surface)",
    )
    parser.add_argument("--version", action="version", version=f"gaia-cli {__version__}")
    parser.add_argument("--api-url", default=None, help=f"Override API base URL (default: {DEFAULT_API_URL})")
    parser.add_argument("--json", action="store_true", default=False, help="Output machine-readable JSON")

    sub = parser.add_subparsers(dest="command", required=True)

    # auth
    p_auth = sub.add_parser("auth", parents=[common], help="Manage API key authentication")
    auth_sub = p_auth.add_subparsers(dest="auth_command", required=True)

    p_login = auth_sub.add_parser("login", parents=[common], help="Verify and store API key locally")
    p_login.add_argument("--api-key", help="Connect PAT or astro_ API key")
    p_login.set_defaults(func=_cmd_auth_login)

    p_status = auth_sub.add_parser("status", parents=[common], help="Show current authentication status")
    p_status.set_defaults(func=_cmd_auth_status)

    p_logout = auth_sub.add_parser("logout", parents=[common], help="Remove locally stored credentials")
    p_logout.set_defaults(func=_cmd_auth_logout)

    # tracks
    p_tracks = sub.add_parser("tracks", parents=[common], help="List available solve and authoring tracks")
    p_tracks.set_defaults(func=_cmd_tracks)

    # submit
    p_submit = sub.add_parser("submit", parents=[common], help="Submit a solve script (.py) or authoring package (.zip/.tar.gz)")
    p_submit.add_argument("--track", required=True, help="Track slug (e.g. exoplanet-triage, compact-object-triage, author)")
    p_submit.add_argument("file", help="Path to predict.py or Harbor task package (.zip/.tar.gz)")
    p_submit.add_argument("--title", help="Task title (author track)")
    p_submit.add_argument("--target-track", default="new-track", help="Target track (author track)")
    p_submit.add_argument("--description", default="", help="Task description (author track)")
    p_submit.add_argument("--task-slug", default="", help="Optional task slug (author track)")
    p_submit.add_argument("--parent-id", type=int, help="Parent task ID when submitting an improved fork (v2)")
    p_submit.add_argument("--tags", default="", help="Comma-separated tags (author track)")
    p_submit.add_argument("--model", help="Optional model name metadata (solve track)")
    p_submit.add_argument("--harness", help="Optional agent harness metadata (solve track)")
    p_submit.add_argument("--provider", help="Optional model provider metadata (solve track)")
    p_submit.add_argument("--wait", action="store_true", help="Poll until evaluation completes")
    p_submit.add_argument("--poll-interval", type=float, default=3.0, help="Polling interval in seconds")
    p_submit.add_argument("--wait-timeout", type=float, default=300.0, help="Max seconds to wait")
    p_submit.set_defaults(func=_cmd_submit)

    # status
    p_st = sub.add_parser("status", parents=[common], help="Inspect a submission status and evaluation report")
    p_st.add_argument("submission_id", type=int, help="Submission ID")
    p_st.add_argument("--type", choices=("solve", "author"), default="solve", help="Submission type")
    p_st.set_defaults(func=_cmd_status)

    # submissions
    p_list = sub.add_parser("submissions", parents=[common], help="List recent submissions")
    p_list.add_argument("--type", choices=("solve", "author"), default="solve", help="Submission type")
    p_list.add_argument("--limit", type=int, default=20, help="Max rows to display")
    p_list.set_defaults(func=_cmd_submissions)

    # bank (Stage 2 passed public task bank)
    p_bank = sub.add_parser("bank", parents=[common], help="Browse the public task bank (Stage 2 passed tasks open for review)")
    p_bank.add_argument("--limit", type=int, default=20, help="Max tasks to display")
    p_bank.set_defaults(func=_cmd_bank)

    # review (Stage 3 community peer review / fork)
    p_rev = sub.add_parser("review", parents=[common], help="View or initiate a community peer review on a public task")
    p_rev.add_argument("--id", type=int, required=True, help="Target task submission ID")
    p_rev.add_argument("--list", dest="list_only", action="store_true", help="List existing community reviews")
    p_rev.add_argument("--type", dest="review_type", choices=("critique", "counterexample", "fork_improvement"), default="critique")
    p_rev.add_argument("--title", default="", help="Short review title or improved task title")
    p_rev.add_argument("--summary", default="", help="Review summary / issue description")
    p_rev.add_argument("--details", default="", help="Detailed scientific or evaluator analysis")
    p_rev.add_argument("--code", default="", help="Path to counterexample solution file or inline code")
    p_rev.add_argument("--bundle", default="", help="Optional compressed evidence package (.zip/.tar.gz)")
    p_rev.add_argument("--submit", default="", help="Path to improved Harbor task package (.zip/.tar.gz) for Path B fork")
    p_rev.add_argument("--tags", default="", help="Comma-separated tags")
    p_rev.set_defaults(func=_cmd_review)

    # appeal (Stage 4 contestant dispute feedback)
    p_app = sub.add_parser("appeal", parents=[common], help="Submit a contestant appeal / dispute for Editor review")
    p_app.add_argument("--id", type=int, required=True, help="Submission ID")
    p_app.add_argument("--type", choices=("author", "solve"), default="author", help="Submission type")
    p_app.add_argument("--reason", required=True, help="Reason for appeal")
    p_app.add_argument("--codes", default="", help="Comma-separated Checklist codes (e.g. T3,D1)")
    p_app.add_argument("--evidence", default="", help="Supporting evidence or notes")
    p_app.set_defaults(func=_cmd_appeal)

    # leaderboard (solve / author / reviewer)
    p_lb = sub.add_parser("leaderboard", parents=[common], help="View solve, authoring quality, or reviewer contribution leaderboard")
    p_lb.add_argument("--type", choices=("solve", "author", "reviewer"), default="solve", help="Leaderboard type")
    p_lb.add_argument("--track", default="", help="Filter solve track slug")
    p_lb.add_argument("--limit", type=int, default=20, help="Max rows to display")
    p_lb.set_defaults(func=_cmd_leaderboard)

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
