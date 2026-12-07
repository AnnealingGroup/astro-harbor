import React, { useMemo, useState } from "react";
import type { PublicUser } from "../../api/client";
import {
  buildStarterPrompt,
  COMPETITION_TRACKS,
  CompetitionTrackId,
  copyTextToClipboard,
  getTrackSpec,
  getUserSubmitAccess,
} from "../../lib/competitionSpec";
import {
  IconBolt,
  IconBookOpen,
  IconCheck,
  IconCopy,
  IconShieldCheck,
  IconTrophy,
  IconUser,
} from "../icons/Icons";

interface StarterPromptCardProps {
  origin: string;
  user: PublicUser | null;
  promptToken: string;
  tokenLoading?: boolean;
  oidcEnabled?: boolean;
  oidcLoginUrl?: string;
  selectedTrack: CompetitionTrackId;
  onSelectTrack: (track: CompetitionTrackId) => void;
  onRotateToken?: () => void;
  onOpenSubmit: (track: CompetitionTrackId) => void;
  onOpenRules: () => void;
  onOpenAccount: () => void;
  compact?: boolean;
}

export const StarterPromptCard: React.FC<StarterPromptCardProps> = ({
  origin,
  user,
  promptToken,
  tokenLoading = false,
  oidcEnabled = true,
  oidcLoginUrl = "/api/v1/auth/oidc/login",
  selectedTrack,
  onSelectTrack,
  onRotateToken,
  onOpenSubmit,
  onOpenRules,
  onOpenAccount,
  compact = false,
}) => {
  const [copied, setCopied] = useState(false);
  const [showPlainToken, setShowPlainToken] = useState(false);

  const access = useMemo(() => getUserSubmitAccess(user), [user]);
  const trackSpec = useMemo(() => getTrackSpec(selectedTrack), [selectedTrack]);

  const fullPrompt = useMemo(
    () =>
      buildStarterPrompt({
        origin,
        user,
        token: promptToken,
        trackId: selectedTrack,
        maskToken: false,
      }),
    [origin, user, promptToken, selectedTrack]
  );

  const previewPrompt = useMemo(
    () =>
      buildStarterPrompt({
        origin,
        user,
        token: promptToken,
        trackId: selectedTrack,
        maskToken: Boolean(user && promptToken && !showPlainToken),
      }),
    [origin, user, promptToken, selectedTrack, showPlainToken]
  );

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(fullPrompt);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    }
  };

  const statusTone =
    access.state === "readonly"
      ? { bg: "var(--warn-soft)", color: "var(--warn)" }
      : user && promptToken
        ? { bg: "var(--info-soft)", color: "var(--info)" }
        : { bg: "var(--warn-soft)", color: "var(--warn)" };

  return (
    <section className="surface-card p-5 sm:p-6">
      <div className="flex flex-col gap-3.5 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
              style={{ backgroundColor: statusTone.bg, color: statusTone.color }}
            >
              <IconBolt size={12} />
              {user && tokenLoading ? "正在签发个人 Token..." : access.statusLabel}
            </span>
            <span
              className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium"
              style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
            >
              Node.js CLI v0.5 · COI 遥测 · 单脚本 &le; 512 KB
            </span>
          </div>

          <h2 className="text-sm font-semibold sm:text-base" style={{ color: "var(--ink-primary)" }}>
            {!user
              ? "一键复制开赛 Prompt：登录后自动内嵌个人 Token，粘贴给 AI Agent 即可开跑"
              : access.canSubmit
                ? "一键复制开赛 Prompt（已自动内嵌个人 Token，Agent 复制即用）"
                : "当前为 Connect 只读账号：可先复制 Prompt 完成本地开发与自测"}
          </h2>

          {!compact && (
            <p className="text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
              {trackSpec.summary}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {user ? (
            <>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold"
                style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
              >
                {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                <span>
                  {copied
                    ? "已复制完整开赛 Prompt"
                    : access.canSubmit
                      ? "一键复制开赛 Prompt"
                      : "复制本地调试 Prompt"}
                </span>
              </button>
              {onRotateToken && (
                <button
                  type="button"
                  disabled={tokenLoading}
                  onClick={onRotateToken}
                  className="interactive-btn rounded-full px-3 py-2 text-xs font-medium"
                  style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
                >
                  刷新 Token
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenSubmit(selectedTrack)}
                className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium"
                style={{
                  backgroundColor: access.canSubmit ? "var(--bg-surface)" : "var(--warn-soft)",
                  color: access.canSubmit ? "var(--ink-primary)" : "var(--warn)",
                }}
              >
                <IconTrophy size={13} />
                <span>{access.canSubmit ? "提交 predict.py" : "提交（需开通权限）"}</span>
              </button>
            </>
          ) : (
            <>
              {oidcEnabled ? (
                <a
                  href={oidcLoginUrl}
                  className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold"
                  style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  <IconShieldCheck size={14} />
                  <span>使用 Annealing Connect 登录</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={onOpenAccount}
                  className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold"
                  style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  <IconUser size={14} />
                  <span>登录获取个人 Token</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium"
                style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }}
              >
                {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                <span>{copied ? "已复制模板 Prompt" : "一键复制模板 Prompt"}</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onOpenRules}
            className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-medium"
            style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
          >
            <IconBookOpen size={13} />
            <span>赛题规则</span>
          </button>
        </div>
      </div>

      {/* Track selector + token preview toggle */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-full p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
          {COMPETITION_TRACKS.map((t) => {
            const active = t.id === selectedTrack;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectTrack(t.id)}
                className="interactive-btn rounded-full px-3 py-1 text-[11px] font-medium"
                style={{
                  backgroundColor: active ? "var(--bg-elevated)" : "transparent",
                  color: active ? "var(--ink-primary)" : "var(--ink-secondary)",
                  boxShadow: active ? "var(--shadow-soft)" : "none",
                }}
              >
                {t.shortLabel}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: "var(--ink-muted)" }}>
          {user && promptToken && (
            <button
              type="button"
              onClick={() => setShowPlainToken((v) => !v)}
              className="interactive-btn rounded-full px-2.5 py-1 text-[11px] font-medium"
              style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
            >
              {showPlainToken ? "遮罩预览 Token" : "显示完整 Token（复制始终完整）"}
            </button>
          )}
        </div>
      </div>

      {/* Connect Read-Only PDP Warning Banner */}
      {access.state === "readonly" && (
        <div
          className="mt-3 flex flex-col gap-1 rounded-xl px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
          style={{ backgroundColor: "var(--warn-soft)", color: "var(--warn)" }}
        >
          <span>{access.detailHint}</span>
          <button
            type="button"
            onClick={onOpenAccount}
            className="interactive-btn shrink-0 self-start rounded-full px-2.5 py-1 text-[11px] font-semibold sm:self-center"
            style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
          >
            查看账号权限
          </button>
        </div>
      )}

      {/* Prompt Preview Box */}
      <pre
        className="surface-panel font-mono-code mt-3 whitespace-pre-wrap break-words p-4 text-[11.5px] leading-relaxed"
        style={{ color: "var(--ink-secondary)" }}
      >
        {previewPrompt}
      </pre>

      {/* 3-Step Quickstart Alignment Bar */}
      <div className="mt-3 grid gap-2 text-[11px] sm:grid-cols-3">
        <div className="surface-panel px-3 py-2">
          <div className="font-semibold" style={{ color: "var(--ink-primary)" }}>
            1. 鉴权与 COI 探测
          </div>
          <div className="mt-0.5 leading-relaxed" style={{ color: "var(--ink-muted)" }}>
            支持 Connect PKCE 登录自动签发 Token，或直接用 <code className="font-mono-code">at_pat_...</code> / <code className="font-mono-code">at_agent_...</code>。
          </div>
        </div>
        <div className="surface-panel px-3 py-2">
          <div className="font-semibold" style={{ color: "var(--ink-primary)" }}>
            2. 单脚本规范 &amp; 断网沙箱
          </div>
          <div className="mt-0.5 leading-relaxed" style={{ color: "var(--ink-muted)" }}>
            <code className="font-mono-code">predict.py</code> &le; 512 KB，按 <code className="font-mono-code">--input-dir / --output-dir</code> 输出 <code className="font-mono-code">verdict.json</code>。
          </div>
        </div>
        <div className="surface-panel px-3 py-2">
          <div className="font-semibold" style={{ color: "var(--ink-primary)" }}>
            3. 客观评分与实时上榜
          </div>
          <div className="mt-0.5 leading-relaxed" style={{ color: "var(--ink-muted)" }}>
            SHA-256 去重；<code className="font-mono-code">R_L1 &ge; 0.75</code> 过关认证，基础设施故障标记 <code className="font-mono-code">EVAL_FAILED</code> 不计扣分。
          </div>
        </div>
      </div>
    </section>
  );
};
