"""Synthetic cases. Node runs the actual rubric. No network or live callbacks."""
import contextlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "maintenance/authoring"))
import run_paper_review as review
import run_task_ci as ci

QUOTE = "We picked the best signal from 200 windows."
DIGEST = "a" * 64


def evidence(state="pass"):
    return dict(state=state, item="D2", file="paper.md", quote=QUOTE, basis="对照正文与复算记录",
                impact="多重校正后主结果不再显著", remaining="其余分析均依赖同一信号",
                next="报告完整的搜索校正或独立确认",
                check={"gap": "原文与重新计算结果冲突", "coverage": "conflict"},
                integrity=dict(state="clear", evidence="复核材料指令"),
                selection=dict(state="pass", evidence="搜索已校正"),
                coverage=dict(state="na", evidence="无区间主张"))


class Screening(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)
        self.task = self.path / "task"
        self.task.mkdir()
        (self.task / "paper.md").write_text(QUOTE, encoding="utf8")
        self.meta = dict(package_sha256=DIGEST, task_slug="fixture", package_id=42)
        self.record = dict(self.meta, checked_by="test-editor")
        self.calls = []
        self.enterContext(patch.dict(os.environ, ASTRO_REVIEW_LLM_API_KEY="test", ASTRO_REVIEW_LLM_MODEL="fixture",
                                     ASTRO_REVIEW_LLM_BASE_URL="https://example.invalid", ASTRO_REVIEW_ARXIV="1",
                                     ASTRO_REVIEW_RECORD_DIR=str(self.path)))
        self.enterContext(patch.object(review, "run_arxiv_check", return_value=({"status": "completed"}, [])))
        self.enterContext(patch.object(review, "run_survey_checks", return_value=[]))
        self.enterContext(patch.object(review, "call_llm", side_effect=self.llm))
        self.screen = evidence()
        self.late = False

    def llm(self, messages, *, label, **kwargs):
        self.calls.append(label)
        row = dict(state="ok", rationale="可核验", next_level_condition="增加独立测量",
                   check={"file": "paper.md", "quote": QUOTE})
        if label == "Screen":
            result = self.screen
        elif label.endswith("StageA"):
            result = dict(q_levels=dict.fromkeys(review.Q_IDS, 4), needs_rescreen=self.late,
                          q_evidence=dict.fromkeys(review.Q_IDS, row),
                          claim_record=dict(original="检测", current="检测", retained="检测", change="same",
                                            baseline="均值", gain="估计误差更小"))
        else:
            result = dict(t_scores=dict.fromkeys(review.T_IDS, 10), t_evidence=dict.fromkeys(review.T_IDS, row),
                          scientific_value_one_liner="更强的精度检验",
                          editorial_decision=dict(code="R1", reason="小修", remaining="可保留", next="补说明"),
                          comments=[dict(item="D2", question="删除 2013 个异常源", priority="required")])
        return json.dumps(result), {}

    def run_review(self):
        (self.path / (DIGEST + ".json")).write_text(json.dumps(self.record), encoding="utf8")
        return review.run_scientific_review(self.task, self.meta, repo_root=ROOT)

    def test_confirmed_defect_never_invokes_scoring(self):
        self.record["screening"] = evidence("reject")
        with patch.object(review, "build_and_assess_quality_round", side_effect=AssertionError):
            out = self.run_review()
        self.assertEqual(out["status"], "desk_reject")
        self.assertEqual(self.calls, [])
        self.assertEqual(out["ballots"], [])
        for key in ("Q", "T", "S", "rawS", "revision_level"):
            self.assertIsNone(out[key])
        self.assertIn("paper.md", out["screening"]["source"])

    def test_unconfirmed_or_unlocated(self):
        self.screen = evidence("reject")
        self.assertEqual(self.run_review()["status"], "screen_pending")
        self.record["screening"] = dict(self.screen, quote="invented location")
        self.assertEqual(self.run_review()["status"], "screen_pending")
        self.assertEqual(self.calls, ["Screen"])

    def test_zero_matches_and_answered_requests(self):
        for coverage in ("provided", "inapplicable"):
            raw = evidence("reject")
            raw["check"]["coverage"] = coverage
            self.record["screening"] = raw
            self.assertEqual(self.run_review()["status"], "screen_pending")
        raw = evidence("reject")
        raw["check"]["overlap"] = dict(sample="main", flagged="flags", release="DR3", key="id", flagKey="id",
                                       sampleRows=50, sampleUnique=50, flaggedRows=2013, flaggedUnique=2013,
                                       intersection=0)
        self.record["screening"] = raw
        self.assertEqual(self.run_review()["status"], "screen_pending")

    def test_late_finding_stops_before_t(self):
        self.late = True
        self.assertEqual(self.run_review()["status"], "screen_pending")
        self.assertEqual(self.calls, ["Screen", "J1/StageA"])

    def test_single_source_is_not_a_panel(self):
        self.record["judges"] = [dict(model="demo1", family="same"), dict(model="demo2", family="Same")]
        out = self.run_review()
        self.assertEqual(out["review_status"], "pending_review")
        self.assertEqual(len(out["ballots"]), 1)
        self.assertEqual(out["ballots"][0]["track"], "task")
        self.assertEqual(out["ballots"][0]["taste"][2], "U")
        self.assertIsNone(out["S"])
        self.assertEqual(out["reports"]["J1"]["comments"], [])

    def test_ci_no_diagnostic_fallback(self):
        (self.path / "meta.json").write_text(json.dumps(self.meta), encoding="utf8")
        for state in ("desk_reject", "screen_pending", "pending_review", "provisional"):
            result = dict(status=state if state in ("desk_reject", "screen_pending") else "completed",
                          review_status=state, rawS=95, summary=state)
            with patch.object(ci, "find_submission_dir", return_value=self.path), \
                    patch.object(ci, "run_static_checks", return_value=[]), \
                    patch.object(ci, "run_dynamic_harbor_checks", return_value=([], {})), \
                    patch.object(ci, "run_scientific_review", return_value=result), \
                    patch.object(ci, "post_callback") as callback, contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(ci.main(), 0)
            payload = callback.call_args.args[-1]
            self.assertEqual(payload["review"]["review_status"], state)
            self.assertIsNone(payload["score"])
            self.assertIsNone(payload["grade"])
            self.assertFalse(payload["passed"])
            self.assertFalse(payload["review"]["rankable"])


    def test_recorded_settlement_and_expert_boundary(self):
        from settle import settle
        self.record.update(role="competitor", judges=[
            dict(model=k, family=k, authorRelation="distinct", independent=True, conflict="clear", blind="yes")
            for k in ["familyA", "familyB"]], package={
            "bytes": 300, "offline": True, "deterministic": True, "oracle": [1, 1], "nop": [0, 0],
            "log": "sandbox", "agents": [dict(id=x, solved=i, attempts=3, log=x) for i, x in enumerate(("a", "b"))],
            "contrast": "same resource budget", "shortcut": dict(state="pass", evidence="independent probes")})
        sci = self.run_review()
        skill = ROOT / "portal/skills/astro-paper-review"
        payload = dict(status="COMPLETED", package_id=42, review=dict(
            review_status=sci["review_status"], schema_version="3.0", scientific_review=sci,
            gate_passed=True, format_gate=dict(sandbox_passed=True), stages=[dict(id="L5")]))
        panel = settle(payload, None, "boundary", skill)
        decision = dict(panelId=panel["panelId"], paper=panel["paper"], version=panel["version"],
                        adopt="J2", at="2027-01-02T00:00:00Z", decidedBy="examiner", reason="audit", review="examined")
        with self.assertRaises(ValueError):
            settle(payload, decision, "boundary", skill)
        decision["expert"] = dict(kind="human", independent=True, conflict="clear", id="examiner",
                                  specialty="astronomy", evidence="verified", record="signed fixture")
        out = settle(payload, decision, "boundary", skill)
        self.assertEqual(out["review"]["review_status"], "settled")
        self.assertEqual(out["score"], sci["ballots"][1]["S"])
        self.assertIsNone(out["grade"])
