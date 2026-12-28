import React, { useEffect, useState } from "react";
import { api, PublicUser } from "../api/client";
import { IconCheck, IconShieldCheck } from "../components/icons/Icons";
import { PillSelect, StatusPill, Tooltip } from "../components/ui/Controls";

const VERDICT_LABEL: Record<string, string> = {
  PC_PRIORITY: "优先行星候选",
  FP_EB: "食双星假阳性",
  FP_NEB: "邻星串光假阳性",
  FP_ARTIFACT: "仪器伪像",
  INCONCLUSIVE: "证据不足",
};

const CERT_LABEL: Record<string, string> = {
  CERT_NEIGHBOR_BLEND: "邻星串光稀释反证",
  CERT_LOW_SNR_SPECTRUM: "低信噪比坏谱剔除",
  CERT_GAIA_NSS_MISMATCH: "Gaia 非单星轨道冲突",
  CERT_REPRO_DRIFT: "跨队复跑离群点偏移翻转",
  CERT_FALSE_REJECTION: "误拒候选平反",
};

export const AttackArenaView: React.FC<{
  apiKey: string;
  user: PublicUser | null;
  onRefreshUser: () => void;
}> = ({ apiKey, user, onRefreshUser }) => {
  const [data, setData] = useState<{ candidates: any[]; challenges: any[] }>({ candidates: [], challenges: [] });
  const [selectedCandidate, setSelectedCandidate] = useState<any | null>(null);
  const [certType, setCertType] = useState("CERT_NEIGHBOR_BLEND");
  const [neighborId, setNeighborId] = useState("9567890123456789999");
  const [obsid, setObsid] = useState("");
  const [outlierObsid, setOutlierObsid] = useState("");
  const [outlierEpochIndex, setOutlierEpochIndex] = useState("0");
  const [reason, setReason] = useState("Gaia DR4 星表显示 4.2 角秒内存在亮邻星（ΔG=1.1），流量稀释足以产生 6500 ppm 的伪凌星信号。");
  const [resultMsg, setResultMsg] = useState<any | null>(null);
  const [errMsg, setErrMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => {
    api.getChallenges().then((res) => {
      setData(res);
      if (!selectedCandidate && res.candidates.length > 0) {
        const flawed = res.candidates.find((c: any) => c.target_ids.includes("TOI-4108.01")) ?? res.candidates[0];
        setSelectedCandidate(flawed);
      }
    });
  };

  useEffect(() => {
    load();
  }, []);

  const handleSubmitChallenge = async () => {
    if (!selectedCandidate || !user) {
      setErrMsg("请先登录账号后再发起猎假挑战");
      return;
    }
    setBusy(true);
    setErrMsg("");
    setResultMsg(null);
    try {
      const toiId = selectedCandidate.target_ids[0];
      const params: Record<string, any> =
        certType === "CERT_NEIGHBOR_BLEND"
          ? { neighbor_gaia_id: neighborId }
          : certType === "CERT_LOW_SNR_SPECTRUM"
            ? { obsid }
            : certType === "CERT_REPRO_DRIFT"
              ? outlierObsid.trim()
                ? { outlier_obsid: outlierObsid.trim() }
                : { outlier_epoch_index: Number(outlierEpochIndex || 0) }
              : {};
      const res = await api.submitChallenge(
        {
          target_submission_id: selectedCandidate.submission_id,
          toi_id: toiId,
          cert_type: certType,
          reason,
          params,
        },
        apiKey
      );
      setResultMsg(res);
      load();
      onRefreshUser();
    } catch (e: any) {
      setErrMsg(e.message || "提交挑战失败");
    } finally {
      setBusy(false);
    }
  };

  const handlePromoteRule = async (chId: number) => {
    if (!user) return;
    try {
      await api.promoteRule(chId, apiKey);
      load();
    } catch (e: any) {
      setErrMsg(e.message);
    }
  };

  return (
    <div className="space-y-6">
      {/* Negative-sum staking explanation banner */}
      <section className="surface-card flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <IconShieldCheck size={16} />
            <span>跨队复跑与负和猎假擂台（Peer Attack Arena）</span>
          </div>
          <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
            提交候选需质押 100 积分；挑战需质押 50 积分并提交五类确定性物理反证凭证（含误拒候选平反）。反证成立时挑战者净赚 +80 积分（双账号总和净亏 20，彻底杜绝小号互刷）。
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-xs tabular-nums">
          <span className="rounded-full px-3 py-1 font-medium" style={{ backgroundColor: "var(--bg-surface)" }}>
            挑战中候选：{data.candidates.filter((c) => c.status === "CHALLENGE_WINDOW").length}
          </span>
          <span className="rounded-full px-3 py-1 font-medium" style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}>
            已裁决反例：{data.challenges.length}
          </span>
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Candidate list */}
        <div className="surface-card space-y-2.5 p-4 lg:col-span-5">
          <div className="text-xs font-semibold">72 小时公示候选提交</div>
          {data.candidates.map((cand) => {
            const active = selectedCandidate?.submission_id === cand.submission_id;
            const item = cand.items?.[0];
            return (
              <button
                key={cand.submission_id}
                type="button"
                onClick={() => setSelectedCandidate(cand)}
                className="interactive-btn w-full rounded-2xl p-3.5 text-left"
                style={{ backgroundColor: active ? "var(--accent-soft)" : "var(--bg-surface)" }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-code text-xs font-semibold">
                    #{cand.submission_id} · {cand.target_ids.join(", ")}
                  </span>
                  <StatusPill status={cand.status} />
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                  <span>提交者：{cand.author}</span>
                  {item && <StatusPill status={item.verdict} />}
                </div>
                {item && (
                  <p className="mt-2 line-clamp-2 text-[11px] leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                    {item.evidence?.rejection_or_support_reason}
                  </p>
                )}
              </button>
            );
          })}
        </div>

        {/* Challenge adjudication panel */}
        <div className="surface-card space-y-4 p-5 lg:col-span-7">
          {selectedCandidate ? (
            <>
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-semibold">
                    针对提交 #{selectedCandidate.submission_id}（{selectedCandidate.target_ids[0]}）发起确定性猎假
                  </div>
                  <div className="text-xs" style={{ color: "var(--ink-muted)" }}>
                    当前提交判定：{VERDICT_LABEL[selectedCandidate.items?.[0]?.verdict] || selectedCandidate.items?.[0]?.verdict} · 质押金：{selectedCandidate.stake_amount} 分
                  </div>
                </div>
                <StatusPill status={selectedCandidate.status} />
              </div>

              <div className="surface-panel space-y-3 p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">选择反证凭证类型</span>
                  <PillSelect
                    ariaLabel="反证凭证类型"
                    value={certType}
                    onChange={setCertType}
                    options={[
                      { value: "CERT_NEIGHBOR_BLEND", label: "邻星串光稀释反证" },
                      { value: "CERT_LOW_SNR_SPECTRUM", label: "低信噪比坏谱剔除" },
                      { value: "CERT_GAIA_NSS_MISMATCH", label: "Gaia 非单星轨道冲突" },
                      { value: "CERT_REPRO_DRIFT", label: "跨队复跑离群点偏移翻转" },
                      { value: "CERT_FALSE_REJECTION", label: "误拒候选平反" },
                    ]}
                  />
                </div>

                {certType === "CERT_NEIGHBOR_BLEND" && (
                  <label htmlFor="challenge-neighbor-id" className="block space-y-1">
                    <span style={{ color: "var(--ink-secondary)" }}>邻星 Gaia DR4 19 位编号</span>
                    <input
                      id="challenge-neighbor-id"
                      name="neighbor_gaia_id"
                      value={neighborId}
                      onChange={(e) => setNeighborId(e.target.value)}
                      className="font-mono-code w-full rounded-xl px-3 py-2 text-xs outline-none"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                    />
                  </label>
                )}

                {certType === "CERT_LOW_SNR_SPECTRUM" && (
                  <label htmlFor="challenge-obsid" className="block space-y-1">
                    <span style={{ color: "var(--ink-secondary)" }}>LAMOST 坏谱 OBSID</span>
                    <input
                      id="challenge-obsid"
                      name="obsid"
                      value={obsid}
                      onChange={(e) => setObsid(e.target.value)}
                      placeholder="如 LAMOST_TOI-4112_01_03"
                      className="font-mono-code w-full rounded-xl px-3 py-2 text-xs outline-none"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                    />
                  </label>
                )}

                {certType === "CERT_REPRO_DRIFT" && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label htmlFor="challenge-outlier-obsid" className="block space-y-1">
                      <span style={{ color: "var(--ink-secondary)" }}>LAMOST 离群 OBSID（选填，优先按光谱核验）</span>
                      <input
                        id="challenge-outlier-obsid"
                        name="outlier_obsid"
                        value={outlierObsid}
                        onChange={(e) => setOutlierObsid(e.target.value)}
                        placeholder="留空则按 Gaia 历元下标重算"
                        className="font-mono-code w-full rounded-xl px-3 py-2 text-xs outline-none"
                        style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                      />
                    </label>
                    <label htmlFor="challenge-outlier-epoch" className="block space-y-1">
                      <span style={{ color: "var(--ink-secondary)" }}>Gaia RV 离群历元下标（从 0 起）</span>
                      <input
                        id="challenge-outlier-epoch"
                        name="outlier_epoch_index"
                        type="number"
                        min={0}
                        value={outlierEpochIndex}
                        onChange={(e) => setOutlierEpochIndex(e.target.value)}
                        className="font-mono-code w-full rounded-xl px-3 py-2 text-xs outline-none"
                        style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                      />
                    </label>
                  </div>
                )}

                {certType === "CERT_FALSE_REJECTION" && (
                  <div className="rounded-xl px-3 py-2 text-[11px]" style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-secondary)" }}>
                    沙箱将自动核验目标是否同时满足：Gaia RV 摆幅 K &lt; 1.5 km/s、<code>nss_solution_type = NONE</code> 且 10 角秒内无强稀释亮邻星，无需额外参数。
                  </div>
                )}

                <label htmlFor="challenge-reason" className="block space-y-1">
                  <span style={{ color: "var(--ink-secondary)" }}>物理反证依据说明</span>
                  <textarea
                    id="challenge-reason"
                    name="reason"
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                  />
                </label>

                <div className="flex items-center justify-between pt-1">
                  <span style={{ color: "var(--ink-muted)" }}>
                    {user?.role === "expert" || user?.role === "admin" ? "当前为认证专家账号，支持将成立反例沉淀为全局验证规则" : "提交确定性反证凭证后将由沙箱自动核验裁决"}
                  </span>
                  <button
                    type="button"
                    disabled={busy || selectedCandidate.status === "REFUTED"}
                    onClick={handleSubmitChallenge}
                    className="interactive-btn rounded-full px-4 py-2 font-medium"
                    style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                  >
                    {busy ? "沙箱核验反证中..." : "质押 50 分并沙箱自动裁决"}
                  </button>
                </div>
              </div>

              {errMsg && (
                <div className="rounded-xl p-3 text-xs" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
                  {errMsg}
                </div>
              )}

              {resultMsg && (
                <div
                  className="rounded-2xl p-3.5 text-xs"
                  style={{
                    backgroundColor: resultMsg.upheld ? "var(--accent-soft)" : "var(--danger-soft)",
                    color: resultMsg.upheld ? "var(--accent-strong)" : "var(--danger)",
                  }}
                >
                  <div className="font-semibold">
                    沙箱裁决结果：{resultMsg.upheld ? "反证成立（候选已证伪翻盘）" : "反证未成立（挑战押金已扣除）"}
                  </div>
                  <div className="mt-1">{resultMsg.adjudication_reason}</div>
                  <div className="mt-1 font-mono-code">
                    挑战者积分变动: {resultMsg.challenger_delta > 0 ? `+${resultMsg.challenger_delta}` : resultMsg.challenger_delta} · 原提交者: {resultMsg.submitter_delta}
                  </div>
                </div>
              )}

              {/* Adjudication history */}
              {data.challenges.length > 0 && (
                <div className="space-y-2 pt-2">
                  <div className="text-xs font-semibold">最近沙箱裁决记录</div>
                  {data.challenges.map((ch) => (
                    <div key={ch.id} className="surface-panel flex flex-col gap-1.5 p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-mono-code font-medium">{ch.toi_id} · {CERT_LABEL[ch.cert_type] || ch.cert_type}</span>
                        <div className="flex items-center gap-2">
                          <StatusPill status={ch.verdict_status} />
                          {ch.verdict_status === "UPHELD" && !ch.rule_promoted && user?.role === "expert" && (
                            <Tooltip label="将此反例一键沉淀进平台自动质检规则库">
                              <button
                                type="button"
                                onClick={() => handlePromoteRule(ch.id)}
                                className="interactive-btn inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                                style={{ backgroundColor: "var(--info-soft)", color: "var(--info)" }}
                              >
                                <IconCheck size={12} />
                                <span>沉淀为规则</span>
                              </button>
                            </Tooltip>
                          )}
                          {ch.rule_promoted && (
                            <span className="rounded-full px-2 py-0.5 text-[11px]" style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}>
                              已沉淀至 rules/
                            </span>
                          )}
                        </div>
                      </div>
                      <div style={{ color: "var(--ink-secondary)" }}>{ch.adjudication_reason}</div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
