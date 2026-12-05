import React, { useEffect, useState } from "react";
import { api, PublicUser, StreamSubmissionEvent, ToiDossier } from "../../api/client";
import { IconBolt, IconPlay, IconUpload, IconX } from "../icons/Icons";
import { StatusPill } from "./Controls";

interface SubmissionModalProps {
  open: boolean;
  initialTrack: "gate_a" | "gate_b";
  dossier: ToiDossier | null;
  apiKey: string;
  user: PublicUser | null;
  onClose: () => void;
  onCompleted: (evt: StreamSubmissionEvent) => void;
}

function buildCaseDemoPayload(dossier: ToiDossier): { script: string; verdict: unknown } {
  const t = dossier.target;
  const rvVals = dossier.gaia_dr4.rv_epochs.map((r) => r.rv_kms);
  const kEst = rvVals.length >= 2 ? 0.5 * (Math.max(...rvVals) - Math.min(...rvVals)) : 0.0;
  const nss = dossier.gaia_dr4.meta.nss_solution_type || "NONE";
  const nbRisk = dossier.gaia_dr4.neighbors.length > 0 ? 0.9 : 0.0;
  const predVerdict =
    nss !== "NONE" || kEst >= 4.0
      ? "FP_EB"
      : nbRisk >= 0.75
        ? "FP_NEB"
        : t.lamost_n_nights === 0 && dossier.gaia_dr4.rv_epochs.length < 4
          ? "INCONCLUSIVE"
          : "PC_PRIORITY";

  const script = `import argparse, json
from pathlib import Path
import numpy as np
import pandas as pd

p = argparse.ArgumentParser()
p.add_argument("--input-dir", type=Path, required=True)
p.add_argument("--output-dir", type=Path, required=True)
args = p.parse_args()
args.output_dir.mkdir(parents=True, exist_ok=True)

tid = ${JSON.stringify(t.toi_id)}
cat = pd.read_parquet(args.input_dir / "toi_catalog_batch_01.parquet")
row = cat[cat["toi_id"].astype(str) == tid].iloc[0]
_ = pd.read_parquet(args.input_dir / "tess_lightcurves" / f"{tid}.parquet")
gaia_df = pd.read_parquet(args.input_dir / "gaia_dr4_astrometry_nss.parquet")
g_row = gaia_df[gaia_df["toi_id"].astype(str) == tid].iloc[0]
rv_df = pd.read_parquet(args.input_dir / "gaia_dr4_rv_epochs.parquet")
rv_sub = rv_df[rv_df["toi_id"].astype(str) == tid]
nb_df = pd.read_parquet(args.input_dir / "gaia_dr4_neighbors.parquet")
nb_sub = nb_df[nb_df["toi_id"].astype(str) == tid]
lam_path = args.input_dir / "lamost_dr11_epochs.parquet"
lam_sub = pd.read_parquet(lam_path) if lam_path.exists() else pd.DataFrame(columns=["toi_id"])
lam_sub = lam_sub[lam_sub["toi_id"].astype(str) == tid]

k_val = float(0.5 * (rv_sub["rv_kms"].max() - rv_sub["rv_kms"].min())) if len(rv_sub) >= 2 else 0.0
nss_type = str(g_row["nss_solution_type"])
n_lam = int(row["lamost_n_nights"])
lam_drv = None
if n_lam > 0 and len(lam_sub) > 0:
    good = lam_sub[(lam_sub["snr"] >= 8.0) & (lam_sub["quality_flag"] == "GOOD")]
    if len(good) >= 2:
        lam_drv = round(float(good["rv_kms"].max() - good["rv_kms"].min()), 3)

nb_risk = 0.0
for _, nb in nb_sub.iterrows():
    fr = 10.0 ** (-0.4 * float(nb["delta_gmag"]))
    max_d = (fr / (1.0 + fr)) * 1e6 * 0.5
    nb_risk = max(nb_risk, min(1.0, max_d / max(float(row["tess_depth_ppm"]), 1.0)))

verdict = "FP_EB" if (nss_type != "NONE" or k_val >= 4.0) else ("FP_NEB" if nb_risk >= 0.75 else ("INCONCLUSIVE" if len(rv_sub) < 4 else "PC_PRIORITY"))
sources = ["TESS", "Gaia_DR4"] + (["LAMOST_DR11"] if n_lam > 0 else [])

doc = {
    "identity": {"task_id": "gaia-toi-vetting-v1", "batch_id": "week_01", "data_version_sha256": "1.0.0-demo", "submitter_type": "human_plus_agent"},
    "denominator": {"n_input": 1, "n_valid": 0 if verdict == "INCONCLUSIVE" else 1, "n_inconclusive": 1 if verdict == "INCONCLUSIVE" else 0, "n_planet_candidate": 1 if verdict == "PC_PRIORITY" else 0, "n_false_positive": 1 if verdict.startswith("FP_") else 0},
    "items": [{
        "target_id": tid,
        "gaia_dr4_source_id": str(row["gaia_dr4_source_id"]),
        "verdict": verdict,
        "confidence": 0.91,
        "measurements": {
            "tess_period_days": float(row["tess_period_days"]),
            "tess_odd_even_diff_ppm": 45.0,
            "gaia_rv_semi_amp_kms": round(k_val, 3),
            "gaia_rv_n_epochs": int(len(rv_sub)),
            "lamost_delta_rv_kms": lam_drv,
            "lamost_n_nights": n_lam,
            "neighbor_blend_risk": round(nb_risk, 3),
        },
        "evidence": {"rejection_or_support_reason": f"Case verification on {tid}: Gaia K={k_val:.2f} km/s, NSS={nss_type}, LAMOST nights={n_lam}.", "data_sources_used": sources, "diagnostic_plot_relpath": None},
    }],
    "provenance": {"script_sha256": "case_repro_v1", "random_seed": 42, "dependencies": {}},
}
(args.output_dir / "verdict.json").write_text(json.dumps(doc), encoding="utf-8")
`;

  const verdict = {
    identity: { task_id: "gaia-toi-vetting-v1", batch_id: "week_01", data_version_sha256: "1.0.0-demo", submitter_type: "human_plus_agent" },
    denominator: {
      n_input: 1,
      n_valid: predVerdict === "INCONCLUSIVE" ? 0 : 1,
      n_inconclusive: predVerdict === "INCONCLUSIVE" ? 1 : 0,
      n_planet_candidate: predVerdict === "PC_PRIORITY" ? 1 : 0,
      n_false_positive: predVerdict.startsWith("FP_") ? 1 : 0,
    },
    items: [
      {
        target_id: t.toi_id,
        gaia_dr4_source_id: t.gaia_dr4_source_id,
        verdict: predVerdict,
        confidence: 0.91,
        measurements: {
          tess_period_days: t.tess_period_days,
          tess_odd_even_diff_ppm: 45.0,
          gaia_rv_semi_amp_kms: Number(kEst.toFixed(3)),
          gaia_rv_n_epochs: dossier.gaia_dr4.rv_epochs.length,
          lamost_delta_rv_kms:
            dossier.lamost_nights.length >= 2
              ? Number(
                  (
                    Math.max(...dossier.lamost_nights.map((l) => l.rv_kms)) -
                    Math.min(...dossier.lamost_nights.map((l) => l.rv_kms))
                  ).toFixed(3)
                )
              : null,
          lamost_n_nights: t.lamost_n_nights,
          neighbor_blend_risk: nbRisk,
        },
        evidence: {
          rejection_or_support_reason: `Case verification on ${t.toi_id}: Gaia K=${kEst.toFixed(2)} km/s, NSS=${nss}, LAMOST nights=${t.lamost_n_nights}.`,
          data_sources_used: t.available_sources,
          diagnostic_plot_relpath: null,
        },
      },
    ],
    provenance: { script_sha256: "case_repro_v1", random_seed: 42, dependencies: {} },
  };
  return { script, verdict };
}

export const SubmissionModal: React.FC<SubmissionModalProps> = ({
  open,
  initialTrack,
  dossier,
  apiKey,
  user,
  onClose,
  onCompleted,
}) => {
  const [track, setTrack] = useState<"gate_a" | "gate_b">(initialTrack);
  const [modelName, setModelName] = useState("");
  const [agentHarness, setAgentHarness] = useState("");
  const [scriptText, setScriptText] = useState("");
  const [verdictText, setVerdictText] = useState("");
  const [loadingTemplate, setLoadingTemplate] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const [streamEvt, setStreamEvt] = useState<StreamSubmissionEvent | null>(null);

  useEffect(() => {
    if (open) {
      setTrack(initialTrack);
      setErrMsg("");
      setStreamEvt(null);
    }
  }, [open, initialTrack]);

  if (!open) return null;

  const handleLoadGateBDemo = () => {
    if (!dossier) {
      setErrMsg("请先在证据工作台选择一颗目标恒星");
      return;
    }
    setErrMsg("");
    const demo = buildCaseDemoPayload(dossier);
    setScriptText(demo.script);
    setVerdictText(JSON.stringify(demo.verdict, null, 2));
  };

  const handleLoadGateABaseline = async () => {
    setLoadingTemplate(true);
    setErrMsg("");
    try {
      const kit = await api.getStarterKit();
      setScriptText(kit.script);
      setVerdictText(JSON.stringify(kit.public_verdict, null, 2));
    } catch (e: any) {
      setErrMsg(e.message || "载入 Gate A 参考基线失败");
    } finally {
      setLoadingTemplate(false);
    }
  };

  const handleFileRead = (e: React.ChangeEvent<HTMLInputElement>, setter: (val: string) => void) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setter(String(reader.result || ""));
    reader.readAsText(file, "utf-8");
  };

  const handleSubmit = async () => {
    if (!apiKey) {
      setErrMsg("请先选择右上角演示身份或登录账号");
      return;
    }
    if (!scriptText.trim() || !verdictText.trim()) {
      setErrMsg("请先上传或填入 reproduce.py 与 verdict.json 内容");
      return;
    }
    let parsedVerdict: unknown;
    try {
      parsedVerdict = JSON.parse(verdictText);
    } catch (e: any) {
      setErrMsg(`verdict.json JSON 格式有误: ${e.message}`);
      return;
    }
    setSubmitting(true);
    setErrMsg("");
    setStreamEvt({ submission_id: 0, track, status: "QUEUED", public_reward: 0 });
    try {
      const created = await api.submitFiles(track, parsedVerdict, scriptText, apiKey, {
        modelName,
        agentHarness,
      });
      let finalEvt: StreamSubmissionEvent | null = null;
      await api.streamSubmission(created.submission_id, apiKey, (evt) => {
        finalEvt = evt;
        setStreamEvt(evt);
      });
      if (finalEvt) {
        onCompleted(finalEvt);
      }
    } catch (e: any) {
      setErrMsg(e.message || "提交验证失败");
    } finally {
      setSubmitting(false);
    }
  };

  const metrics = streamEvt?.verification?.metrics || {};
  const isDone = streamEvt && streamEvt.status !== "QUEUED" && streamEvt.status !== "RUNNING";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-md"
      style={{ backgroundColor: "oklch(0 0 0 / 0.52)" }}
      onClick={onClose}
    >
      <div
        className="surface-float max-h-[90vh] w-full max-w-3xl space-y-4 overflow-y-auto p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold">断网沙箱提交与打榜（Harbor Verifier）</h3>
            <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
              上传您的 <span className="font-mono-code">reproduce.py</span> 与{" "}
              <span className="font-mono-code">verdict.json</span>，由宿主机三段式零信任沙箱自动复跑并实时结算积分。
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭提交弹窗"
            onClick={onClose}
            className="interactive-btn flex h-8 w-8 items-center justify-center rounded-full"
            style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
          >
            <IconX size={15} />
          </button>
        </div>

        {/* Track selector pill */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-full p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
            {[
              { id: "gate_b" as const, label: `Gate B · 单星破案${dossier ? `（${dossier.target.toi_id}）` : ""}` },
              { id: "gate_a" as const, label: "Gate A · 通用算法盲测打榜（0–100分）" },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTrack(item.id);
                  setErrMsg("");
                }}
                className="interactive-btn rounded-full px-3.5 py-1.5 text-xs font-medium"
                style={{
                  backgroundColor: track === item.id ? "var(--bg-elevated)" : "transparent",
                  color: track === item.id ? "var(--ink-primary)" : "var(--ink-secondary)",
                  boxShadow: track === item.id ? "var(--shadow-soft)" : "none",
                }}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={loadingTemplate}
            onClick={track === "gate_a" ? handleLoadGateABaseline : handleLoadGateBDemo}
            className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium"
            style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
          >
            <IconPlay size={13} />
            <span>
              {loadingTemplate
                ? "正在生成基线样本..."
                : track === "gate_a"
                  ? "载入 Gate A 参考基线算法（演示用）"
                  : `填入 ${dossier?.target.toi_id ?? "当前目标"} 示范脚本（演示用）`}
            </span>
          </button>
        </div>

        {/* File uploads & editable code/JSON */}
        <div className="surface-panel grid gap-3 p-3.5 text-xs md:grid-cols-2">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="sub-model-name" className="font-medium" style={{ color: "var(--ink-secondary)" }}>
                模型名称（可选，用于模型评测榜）
              </label>
            </div>
            <input
              id="sub-model-name"
              type="text"
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
              placeholder="例如：Claude Opus 4 / Gemini 2.5 Pro"
              className="w-full rounded-xl px-3 py-1.5 text-xs outline-none"
              style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
            />
            <div className="flex flex-wrap gap-1.5">
              {["Gemini 2.5 Pro", "Claude Opus 4", "GPT-5", "DeepSeek-R1", "Qwen3"].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setModelName(m)}
                  className="interactive-btn rounded-full px-2 py-0.5 text-[10px]"
                  style={{
                    backgroundColor: modelName === m ? "var(--accent-soft)" : "var(--bg-elevated)",
                    color: modelName === m ? "var(--accent-strong)" : "var(--ink-muted)",
                  }}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="sub-agent-harness" className="font-medium" style={{ color: "var(--ink-secondary)" }}>
                Agent Harness（可选）
              </label>
            </div>
            <input
              id="sub-agent-harness"
              type="text"
              value={agentHarness}
              onChange={(e) => setAgentHarness(e.target.value)}
              placeholder="例如：Antigravity / Claude Code / Codex CLI"
              className="w-full rounded-xl px-3 py-1.5 text-xs outline-none"
              style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
            />
            <div className="flex flex-wrap gap-1.5">
              {["Antigravity", "Claude Code", "Codex CLI", "OpenClaw"].map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setAgentHarness(h)}
                  className="interactive-btn rounded-full px-2 py-0.5 text-[10px]"
                  style={{
                    backgroundColor: agentHarness === h ? "var(--accent-soft)" : "var(--bg-elevated)",
                    color: agentHarness === h ? "var(--accent-strong)" : "var(--ink-muted)",
                  }}
                >
                  {h}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="surface-panel space-y-2 p-3.5 text-xs">
            <div className="flex items-center justify-between">
              <label htmlFor="sub-script-text" className="font-semibold">
                1. 可复现脚本（reproduce.py）
              </label>
              <label
                htmlFor="sub-script-file"
                className="interactive-btn cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium"
                style={{ backgroundColor: "var(--bg-elevated)", color: "var(--accent-strong)" }}
              >
                选择 .py 文件
              </label>
              <input
                id="sub-script-file"
                name="script_file"
                type="file"
                accept=".py,text/x-python"
                onChange={(e) => handleFileRead(e, setScriptText)}
                className="sr-only"
              />
            </div>
            <textarea
              id="sub-script-text"
              name="script_text"
              rows={9}
              value={scriptText}
              onChange={(e) => setScriptText(e.target.value)}
              placeholder="# 上传或粘贴支持 --input-dir 与 --output-dir 的 Python 脚本..."
              className="font-mono-code w-full rounded-xl p-2.5 text-[11px] leading-relaxed outline-none"
              style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
            />
          </div>

          <div className="surface-panel space-y-2 p-3.5 text-xs">
            <div className="flex items-center justify-between">
              <label htmlFor="sub-verdict-text" className="font-semibold">
                2. 判定结果（verdict.json）
              </label>
              <label
                htmlFor="sub-verdict-file"
                className="interactive-btn cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium"
                style={{ backgroundColor: "var(--bg-elevated)", color: "var(--accent-strong)" }}
              >
                选择 .json 文件
              </label>
              <input
                id="sub-verdict-file"
                name="verdict_file"
                type="file"
                accept=".json,application/json"
                onChange={(e) => handleFileRead(e, setVerdictText)}
                className="sr-only"
              />
            </div>
            <textarea
              id="sub-verdict-text"
              name="verdict_text"
              rows={9}
              value={verdictText}
              onChange={(e) => setVerdictText(e.target.value)}
              placeholder='{"identity": ..., "denominator": ..., "items": [...]}'
              className="font-mono-code w-full rounded-xl p-2.5 text-[11px] leading-relaxed outline-none"
              style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
            />
          </div>
        </div>

        {/* Economics hint + Submit */}
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div style={{ color: "var(--ink-secondary)" }}>
            {track === "gate_a"
              ? "Gate A 免费打榜：在 10 颗断网盲测集上评分 R_L1 ≥ 0.75 即通过认证，并按 100×R_L1 奖励积分。"
              : `Gate B 质押机制：提交先扣 100 质押分，通过 L0 复跑先返 +50，经 72h 无人推翻 / 兴隆实拍后再结算 +150。`}
          </div>
          <button
            type="button"
            disabled={submitting || !user}
            onClick={handleSubmit}
            className="interactive-btn inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-medium"
            style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
          >
            <IconUpload size={14} />
            <span>{submitting ? "断网沙箱复跑验算中..." : "确认提交至断网沙箱验算"}</span>
          </button>
        </div>

        {errMsg && (
          <div className="rounded-xl p-3 text-xs" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
            {errMsg}
          </div>
        )}

        {/* Live SSE Verification & Score Breakdown */}
        {streamEvt && (
          <div className="surface-panel space-y-2.5 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <IconBolt size={14} style={{ color: "var(--accent-strong)" }} />
                <span className="font-semibold">沙箱核验与得分回执</span>
                <StatusPill status={streamEvt.status} />
              </div>
              {isDone && (
                <div className="flex items-center gap-3 font-mono-code tabular-nums">
                  {streamEvt.track === "gate_a" ? (
                    <span className="font-semibold" style={{ color: "var(--info)" }}>
                      Gate A 得分 {(streamEvt.public_reward * 100).toFixed(2)} / 100
                    </span>
                  ) : (
                    <span className="font-semibold" style={{ color: "var(--info)" }}>
                      单星质量分 {(streamEvt.public_reward * 100).toFixed(1)}
                    </span>
                  )}
                  <span
                    className="rounded-full px-2.5 py-0.5 font-semibold"
                    style={{
                      backgroundColor: (streamEvt.score_delta ?? 0) >= 0 ? "var(--info-soft)" : "var(--warn-soft)",
                      color: (streamEvt.score_delta ?? 0) >= 0 ? "var(--info)" : "var(--warn)",
                    }}
                  >
                    账户积分 {(streamEvt.score_delta ?? 0) >= 0 ? `+${streamEvt.score_delta}` : streamEvt.score_delta}
                  </span>
                </div>
              )}
            </div>

            {streamEvt.verification && (
              <div className="grid grid-cols-2 gap-2 pt-1 tabular-nums sm:grid-cols-4">
                <div className="rounded-xl p-2" style={{ backgroundColor: "var(--bg-elevated)" }}>
                  <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>L0 溯源复跑</div>
                  <div className="font-mono-code font-medium">{metrics.l0_repro_consistency === 1 ? "通过" : "未通过"}</div>
                </div>
                <div className="rounded-xl p-2" style={{ backgroundColor: "var(--bg-elevated)" }}>
                  <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>动态探针</div>
                  <div className="font-mono-code font-medium">{metrics.l2_source_probe_pass === 1 ? "通过" : "未通过"}</div>
                </div>
                {streamEvt.track === "gate_a" ? (
                  <>
                    <div className="rounded-xl p-2" style={{ backgroundColor: "var(--bg-elevated)" }}>
                      <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>盲测分类 F1</div>
                      <div className="font-mono-code font-medium">{((metrics.l1_class_f1 ?? 0) * 100).toFixed(1)}%</div>
                    </div>
                    <div className="rounded-xl p-2" style={{ backgroundColor: "var(--bg-elevated)" }}>
                      <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>陷阱拦截率</div>
                      <div className="font-mono-code font-medium">{((metrics.l1_trap_rejection_rate ?? 0) * 100).toFixed(1)}%</div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="rounded-xl p-2" style={{ backgroundColor: "var(--bg-elevated)" }}>
                      <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>耗时</div>
                      <div className="font-mono-code font-medium">{streamEvt.verification.execution_time_sec}s</div>
                    </div>
                    <div className="rounded-xl p-2" style={{ backgroundColor: "var(--bg-elevated)" }}>
                      <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>经济结算</div>
                      <div className="font-mono-code font-medium">质押100 / 返50</div>
                    </div>
                  </>
                )}
              </div>
            )}

            {streamEvt.verification?.reason && (
              <p className="text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                {streamEvt.verification.reason}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
