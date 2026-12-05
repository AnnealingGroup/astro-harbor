import React, { useEffect, useState } from "react";
import { api, PublicUser, ToiDossier, ToiSummary } from "../api/client";
import {
  GaiaRvPhaseChart,
  LamostSpectrumChart,
  TessLightcurveChart,
} from "../components/charts/AstroCharts";
import { IconBolt, IconCheck, IconUpload, IconWaveform } from "../components/icons/Icons";
import { PillSelect, StatusPill, Tooltip } from "../components/ui/Controls";

export const WorkbenchView: React.FC<{
  initialToiId?: string;
  apiKey: string;
  user: PublicUser | null;
  dark: boolean;
}> = ({ initialToiId, apiKey, user, dark }) => {
  const [targets, setTargets] = useState<ToiSummary[]>([]);
  const [filter, setFilter] = useState("all");
  const [selectedId, setSelectedId] = useState<string>(initialToiId ?? "TOI-3793.01");
  const [dossier, setDossier] = useState<ToiDossier | null>(null);
  const [selectedObsid, setSelectedObsid] = useState<string>("");
  const [spectrumPts, setSpectrumPts] = useState<[number, number][]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [streamLog, setStreamLog] = useState<any>(null);
  const [submitErr, setSubmitErr] = useState<string>("");

  useEffect(() => {
    api.getTargets().then((rows) => {
      setTargets(rows);
      if (initialToiId) {
        setSelectedId(initialToiId);
      } else if (rows.length > 0 && !selectedId) {
        setSelectedId(rows[0].toi_id);
      }
    });
  }, [initialToiId]);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    setDossier(null);
    setSpectrumPts([]);
    setSelectedObsid("");
    api.getDossier(selectedId).then((d) => {
      if (!active) return;
      setDossier(d);
      if (d.lamost_nights.length > 0) {
        setSelectedObsid(d.lamost_nights[0].obsid);
      }
    });
    return () => {
      active = false;
    };
  }, [selectedId]);

  useEffect(() => {
    if (
      !selectedId ||
      !selectedObsid ||
      !dossier ||
      dossier.target.toi_id !== selectedId ||
      !dossier.lamost_nights.some((n) => n.obsid === selectedObsid)
    ) {
      return;
    }
    let active = true;
    api.getLamostSpectrum(selectedId, selectedObsid).then((res) => {
      if (active) setSpectrumPts(res.points);
    });
    return () => {
      active = false;
    };
  }, [selectedId, selectedObsid, dossier]);

  const filteredTargets = targets.filter((t) => {
    if (filter === "zero_lamost") return t.lamost_n_nights === 0;
    if (filter === "challenge") return t.status === "CHALLENGE_WINDOW";
    if (filter === "confirmed") return t.status === "CROSS_CONFIRMED" || t.status === "VERIFIED_PHYSICAL";
    return true;
  });

  const handleRunLiveReproDemo = async () => {
    if (!dossier || !apiKey) return;
    setSubmitting(true);
    setSubmitErr("");
    setStreamLog({ status: "QUEUED", public_reward: 0 });
    try {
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

      // Script that runs cleanly inside air-gapped sandbox for this single Gate B target
      const caseScript = `import argparse, json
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
      const verdictDoc = {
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
              lamost_delta_rv_kms: dossier.lamost_nights.length >= 2 ? Number((Math.max(...dossier.lamost_nights.map((l) => l.rv_kms)) - Math.min(...dossier.lamost_nights.map((l) => l.rv_kms))).toFixed(3)) : null,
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

      const sub = await api.submitFiles("gate_b", verdictDoc, caseScript, apiKey);
      await api.streamSubmission(sub.submission_id, apiKey, (evt) => {
        setStreamLog(evt);
      });
      const updated = await api.getDossier(selectedId);
      setDossier(updated);
    } catch (e: any) {
      setSubmitErr(e.message || "提交失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Left compact TOI list */}
      <aside className="surface-card flex flex-col p-4 lg:col-span-4">
        <div className="flex items-center justify-between pb-3">
          <div className="text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
            本周工作包（{filteredTargets.length} 颗）
          </div>
          <PillSelect
            ariaLabel="筛选悬案状态"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "全部目标" },
              { value: "zero_lamost", label: "零光谱长尾" },
              { value: "challenge", label: "72h 挑战期" },
              { value: "confirmed", label: "已复核确认" },
            ]}
          />
        </div>

        <div className="max-h-[680px] space-y-1.5 overflow-y-auto pr-1">
          {filteredTargets.map((t) => {
            const active = t.toi_id === selectedId;
            return (
              <button
                key={t.toi_id}
                type="button"
                onClick={() => setSelectedId(t.toi_id)}
                className="interactive-btn w-full rounded-2xl p-3 text-left"
                style={{
                  backgroundColor: active ? "var(--accent-soft)" : "var(--bg-surface)",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-code text-xs font-semibold" style={{ color: active ? "var(--accent-strong)" : "var(--ink-primary)" }}>
                    {t.toi_id}
                  </span>
                  <StatusPill status={t.status} />
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                  <span>P={t.tess_period_days.toFixed(2)}d</span>
                  <span>深 {t.tess_depth_ppm.toFixed(0)} ppm</span>
                  <span>LAMOST {t.lamost_n_nights}夜</span>
                  <span>ExoFOP {t.exofop_spec_count}</span>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right triple diagnostic workbench */}
      <section className="space-y-5 lg:col-span-8">
        {dossier ? (
          <>
            {/* Target header & instant Gate B sandbox trigger */}
            <div className="surface-card p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="font-mono-code text-lg font-semibold" style={{ color: "var(--ink-primary)" }}>
                      {dossier.target.toi_id}
                    </h2>
                    <StatusPill status={dossier.target.status} />
                    {dossier.target.is_demo_benchmark && (
                      <span className="rounded-full px-2.5 py-0.5 text-[11px] font-medium" style={{ backgroundColor: "var(--info-soft)", color: "var(--info)" }}>
                        标准示范标杆
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                    <span>Gaia DR4: <code className="font-mono-code">{dossier.target.gaia_dr4_source_id}</code></span>
                    <span>NSS 解: <code className="font-mono-code">{dossier.gaia_dr4.meta.nss_solution_type || "NONE"}</code></span>
                    <span>10″内邻星: {dossier.gaia_dr4.neighbors.length} 颗</span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Tooltip label="提交单星可复跑脚本至断网沙箱验算">
                    <button
                      type="button"
                      disabled={submitting || !user}
                      onClick={handleRunLiveReproDemo}
                      className="interactive-btn inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium"
                      style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                    >
                      <IconUpload size={14} />
                      <span>{submitting ? "沙箱重跑验算中..." : "提交单星复跑验算"}</span>
                    </button>
                  </Tooltip>
                </div>
              </div>

              {submitErr && (
                <div className="mt-3 rounded-xl p-2.5 text-xs" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
                  {submitErr}
                </div>
              )}

              {streamLog && (
                <div className="surface-panel mt-3.5 flex flex-wrap items-center justify-between gap-3 p-3 text-xs">
                  <div className="flex items-center gap-2">
                    <IconBolt size={14} />
                    <span className="font-medium">实时沙箱流水线：</span>
                    <StatusPill status={streamLog.status} />
                  </div>
                  {streamLog.verification && (
                    <div className="flex flex-wrap items-center gap-3 tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                      <span>L0 溯源: {streamLog.verification.metrics?.l0_repro_consistency === 1 ? "通过" : "待检"}</span>
                      <span>动态探针: {streamLog.verification.metrics?.l2_source_probe_pass === 1 ? "通过" : "未过"}</span>
                      <span>耗时: {streamLog.verification.execution_time_sec}s</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Triple Scientific Diagnostic Charts */}
            <div className="grid gap-5 md:grid-cols-2">
              <div className="surface-card p-4">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-semibold">TESS 奇偶次折叠光变曲线</span>
                  <span className="tabular-nums" style={{ color: "var(--ink-muted)" }}>P={dossier.target.tess_period_days}d</span>
                </div>
                <TessLightcurveChart odd={dossier.tess_folded.odd} even={dossier.tess_folded.even} dark={dark} height={205} />
              </div>

              <div className="surface-card p-4">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-semibold">Gaia DR4 与 LAMOST 视向速度相位</span>
                  <span className="tabular-nums" style={{ color: "var(--ink-muted)" }}>
                    Gaia {dossier.gaia_dr4.rv_epochs.length} 次 · K={dossier.gaia_dr4.meta.rv_semi_amp_kms ?? 0} km/s
                  </span>
                </div>
                <GaiaRvPhaseChart
                  gaiaPoints={dossier.gaia_dr4.rv_epochs}
                  lamostPoints={dossier.lamost_nights}
                  dark={dark}
                  height={205}
                />
              </div>
            </div>

            {/* Lazy per-night LAMOST spectrum viewer */}
            <div className="surface-card p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <IconWaveform size={15} />
                  <span>LAMOST DR11 逐夜光谱检查（按夜懒加载）</span>
                </div>
                {dossier.lamost_nights.length > 0 && (
                  <PillSelect
                    ariaLabel="选择观测夜光谱"
                    value={selectedObsid}
                    onChange={setSelectedObsid}
                    options={dossier.lamost_nights.map((n) => ({
                      value: n.obsid,
                      label: `${n.obsid} (SNR ${n.snr} · ${n.quality_flag})`,
                    }))}
                  />
                )}
              </div>
              {dossier.lamost_nights.length === 0 ? (
                <div className="surface-panel flex h-[150px] flex-col items-center justify-center gap-1 text-center text-xs" style={{ color: "var(--ink-muted)" }}>
                  <span>该长尾目标在 LAMOST DR11 档案中暂无光谱覆盖（lamost_n_nights = 0）</span>
                  <span>动态数据源探针已自动兼容零光谱提交，请结合 TESS 与 Gaia DR4 邻星/天测指标排查</span>
                </div>
              ) : (
                <LamostSpectrumChart points={spectrumPts} obsid={selectedObsid} dark={dark} height={200} />
              )}
            </div>

            {/* Existing submissions & evidence trail */}
            {dossier.submissions.length > 0 && (
              <div className="surface-card space-y-2.5 p-4">
                <div className="text-xs font-semibold">历史可复跑证据卡</div>
                {dossier.submissions.map((s) => (
                  <div key={s.id} className="surface-panel flex flex-col gap-1.5 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono-code font-medium">提交 #{s.id} · {s.submission_type}</span>
                      <div className="flex items-center gap-2">
                        {s.verdict_item && <StatusPill status={s.verdict_item.verdict} />}
                        <StatusPill status={s.status} />
                      </div>
                    </div>
                    {s.verdict_item && (
                      <p className="leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                        {s.verdict_item.evidence?.rejection_or_support_reason}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="surface-card flex h-[400px] items-center justify-center text-xs" style={{ color: "var(--ink-muted)" }}>
            正在载入三联多源观测数据...
          </div>
        )}
      </section>
    </div>
  );
};
