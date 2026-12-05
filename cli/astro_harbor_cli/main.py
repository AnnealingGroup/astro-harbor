"""astro-harbor CLI for login, batch claiming, local verification, submission, and peer attack."""

from __future__ import annotations

import json
import os
from pathlib import Path

import httpx
import typer
from rich.console import Console
from rich.table import Table

from verifier_engine.grader import analyze_ast_risk
from verifier_engine.schemas import VerdictSubmission

app = typer.Typer(name="astro", help="AstroHarbor Scientific Verification Competition CLI")
batch_app = typer.Typer(help="Weekly batch management")
app.add_typer(batch_app, name="batch")
console = Console()

CONFIG_PATH = Path.home() / ".astro_harbor" / "config.json"


def _load_cfg() -> dict[str, str]:
    if CONFIG_PATH.exists():
        return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    return {"api_url": os.environ.get("ASTRO_API_URL", "http://127.0.0.1:8000/api/v1"), "token": ""}


def _save_cfg(cfg: dict[str, str]) -> None:
    CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    CONFIG_PATH.write_text(json.dumps(cfg, indent=2), encoding="utf-8")


def _headers(cfg: dict[str, str]) -> dict[str, str]:
    tok = cfg.get("token", "")
    if not tok:
        raise typer.BadParameter("Not logged in. Run: astro login --token <API_KEY>")
    return {"Authorization": f"Bearer {tok}"}


@app.command()
def login(
    token: str = typer.Option(..., help="AstroHarbor API key"),
    api_url: str = typer.Option("http://127.0.0.1:8000/api/v1", help="API base URL"),
) -> None:
    """Save API credentials locally."""
    _save_cfg({"api_url": api_url.rstrip("/"), "token": token})
    console.print(f"[green]Credentials saved[/green] -> {CONFIG_PATH}")


@batch_app.command("list")
def batch_list() -> None:
    """List available weekly batches."""
    cfg = _load_cfg()
    r = httpx.get(f"{cfg['api_url']}/tasks/gaia-toi-vetting-v1/batches", timeout=15)
    r.raise_for_status()
    table = Table(title="Weekly Batches")
    table.add_column("ID")
    table.add_column("Code")
    table.add_column("Title")
    table.add_column("Targets")
    for b in r.json():
        table.add_row(str(b["id"]), b["batch_code"], b["title"], str(b["target_count"]))
    console.print(table)


@batch_app.command("claim")
def batch_claim(
    batch_id: int = typer.Argument(...),
    track: str = typer.Option("gate_b", help="gate_a or gate_b"),
    toi: list[str] = typer.Option(None, help="Specific TOI IDs for Gate B"),
    out: Path = typer.Option(Path("./work"), help="Output manifest directory"),
) -> None:
    """Claim a batch or Gate B targets."""
    cfg = _load_cfg()
    payload = {"track": track, "toi_ids": toi if toi else None, "limit": 3}
    r = httpx.post(f"{cfg['api_url']}/batches/{batch_id}/claim", json=payload, headers=_headers(cfg), timeout=15)
    r.raise_for_status()
    out.mkdir(parents=True, exist_ok=True)
    manifest_file = out / "claimed_batch.json"
    manifest_file.write_text(json.dumps(r.json(), ensure_ascii=False, indent=2), encoding="utf-8")
    console.print(f"[green]Claimed {len(r.json()['claimed_targets'])} targets[/green] -> {manifest_file}")


@app.command("verify")
def verify_local(
    verdict: Path = typer.Option(..., "--verdict", help="Path to verdict.json"),
    script: Path = typer.Option(..., "--script", help="Path to reproduce.py"),
) -> None:
    """Run local L0 schema/denominator check and L2 AST pre-flight audit."""
    data = json.loads(verdict.read_text(encoding="utf-8"))
    sub = VerdictSubmission.model_validate(data)
    ast_res = analyze_ast_risk(script.read_text(encoding="utf-8"))
    if ast_res["hard_violations"]:
        console.print(f"[red]Pre-flight failed:[/red] {ast_res['hard_violations']}")
        raise typer.Exit(code=1)
    console.print(
        f"[green]Local L0+AST pre-flight OK[/green]: {len(sub.items)} items, "
        f"soft_flags={ast_res['soft_flags']}, risk={ast_res['risk_score']}"
    )


@app.command()
def submit(
    track: str = typer.Option("gate_b", help="gate_a or gate_b"),
    batch_id: int = typer.Option(1),
    verdict: Path = typer.Option(..., "--verdict"),
    script: Path = typer.Option(..., "--script"),
) -> None:
    """Submit verdict.json and reproduce.py and stream verification progress."""
    cfg = _load_cfg()
    with verdict.open("rb") as vf, script.open("rb") as sf:
        r = httpx.post(
            f"{cfg['api_url']}/submissions",
            data={"track": track, "batch_id": str(batch_id), "submission_type": "PRIMARY"},
            files={"verdict_file": ("verdict.json", vf, "application/json"), "script_file": ("reproduce.py", sf, "text/x-python")},
            headers=_headers(cfg),
            timeout=30,
        )
    r.raise_for_status()
    res = r.json()
    sub_id = res["submission_id"]
    console.print(f"Submitted #{sub_id}, streaming verification...")
    with httpx.stream("GET", f"{cfg['api_url']}/submissions/{sub_id}/stream", headers=_headers(cfg), timeout=120) as s:
        for line in s.iter_lines():
            if line.startswith("data: "):
                evt = json.loads(line[6:])
                console.print(f"  status={evt['status']} reward={evt['public_reward']}")
                if evt["status"] not in {"QUEUED", "RUNNING"}:
                    break


@app.command()
def challenge(
    submission_id: int = typer.Argument(...),
    toi_id: str = typer.Option(...),
    cert_type: str = typer.Option(...),
    reason: str = typer.Option(...),
    params_json: str = typer.Option("{}", help="JSON params for deterministic certificate"),
) -> None:
    """Submit a deterministic L3 peer-attack falsification certificate."""
    cfg = _load_cfg()
    body = {
        "target_submission_id": submission_id,
        "toi_id": toi_id,
        "cert_type": cert_type,
        "reason": reason,
        "params": json.loads(params_json),
    }
    r = httpx.post(f"{cfg['api_url']}/challenges", json=body, headers=_headers(cfg), timeout=20)
    r.raise_for_status()
    console.print_json(data=r.json())


if __name__ == "__main__":
    app()
