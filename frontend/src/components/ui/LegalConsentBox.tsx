import React, { useState } from "react";
import { IconX } from "../icons/Icons";

export const AGREEMENT_VERSION = "2026-12-28-v1";
export const PLATFORM_OPERATOR = "成都退火科技有限公司";

type LegalDocKey = "terms" | "privacy";

const LEGAL_DOCS: Record<
  LegalDocKey,
  {
    title: string;
    subtitle: string;
    href: string;
    clauses: string[];
  }
> = {
  terms: {
    title: "用户服务协议（占位版）",
    subtitle: `平台服务方：${PLATFORM_OPERATOR} · 版本 ${AGREEMENT_VERSION}（占位版）`,
    href: "/terms.html",
    clauses: [
      `本协议由您与星语（StarWhisper / AstroHarbor）平台服务方${PLATFORM_OPERATOR}订立。用户及参赛者应遵守公开巡天数据使用协议及平台评审规则，不得反查、窃取或泄露盲测集未公开真值。`,
      "所有提交的代码、研究简报、评审与管理操作记录需可追溯与可复核；严禁越权访问、抄袭、恶意刷分或破坏平台安全边界。",
      "【重要成果与署名授权】参赛过程中如产出具有重大科学价值或经科学团队复核确认进入科研级望远镜后随观测的重要成果，相关科学署名权依法依规归属实际贡献团队（含发现、独立复核与关键反例贡献）。",
      `【成果展示与评测优化授权】涉及将脱敏后的重要成果、提交代码、研究简报与评审轨迹用于平台对外成果展示、公开复现基准建设与科研评测模型优化的，平台服务方（${PLATFORM_OPERATOR}）仅在去标识化边界内合理使用，不公开个人联络方式与非公开凭据；如您对特定成果展示有额外要求，可随时联系平台服务方协商或申请撤回。`,
      "当前文档为可迭代的占位版本，正式条款更新后将在平台同步公示并升级协议版本号。",
    ],
  },
  privacy: {
    title: "隐私政策（占位版）",
    subtitle: `平台服务方：${PLATFORM_OPERATOR} · 版本 ${AGREEMENT_VERSION}（占位版）`,
    href: "/privacy.html",
    clauses: [
      `信息收集最小化：平台服务方（${PLATFORM_OPERATOR}）仅收集登录认证、角色权限校验、赛事报名、协议确认审计（用户、时间、版本）及必要联络所需信息。`,
      "隔离与脱敏保护：账号凭据、审计记录与非公开联络信息严格隔离存储，不向无关第三方公开展示。",
      "查询、更正与撤回：当前为可迭代的占位版本，如对个人信息处理或数据权限有异议，可联系平台服务方成都退火科技有限公司申请复核、更正或注销。",
    ],
  },
};

interface LegalConsentBoxProps {
  agreed: boolean;
  onAgreedChange: (next: boolean) => void;
  showError?: boolean;
  errorText?: string;
}

export const LegalConsentBox: React.FC<LegalConsentBoxProps> = ({
  agreed,
  onAgreedChange,
  showError = false,
  errorText = "请先勾选同意《用户服务协议》和《隐私政策》",
}) => {
  const [activeDoc, setActiveDoc] = useState<LegalDocKey | null>(null);
  const doc = activeDoc ? LEGAL_DOCS[activeDoc] : null;

  return (
    <>
      <div className="pt-1 text-[11px] leading-snug">
        <label className="inline-flex cursor-pointer items-center gap-1.5 select-none">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => onAgreedChange(e.target.checked)}
            className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-white"
          />
          <span style={{ color: "var(--sw-dim, var(--ink-muted, rgba(255, 255, 255, 0.52)))" }}>
            阅读并同意
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                setActiveDoc("terms");
              }}
              className="mx-0.5 cursor-pointer underline underline-offset-2 transition-opacity hover:opacity-100"
              style={{ color: "var(--sw-muted, var(--ink-secondary, rgba(255, 255, 255, 0.78)))" }}
            >
              《用户服务协议》
            </button>
            和
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                setActiveDoc("privacy");
              }}
              className="mx-0.5 cursor-pointer underline underline-offset-2 transition-opacity hover:opacity-100"
              style={{ color: "var(--sw-muted, var(--ink-secondary, rgba(255, 255, 255, 0.78)))" }}
            >
              《隐私政策》
            </button>
          </span>
        </label>
        {showError && (
          <p className="mt-1 text-[11px]" style={{ color: "var(--sw-danger, #f87171)" }}>
            {errorText}
          </p>
        )}
      </div>

      {doc && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(0, 0, 0, 0.65)", backdropFilter: "blur(6px)" }}
          onClick={() => setActiveDoc(null)}
          role="dialog"
          aria-modal="true"
          aria-label={doc.title}
        >
          <div
            className="w-full max-w-lg rounded-2xl p-6 shadow-2xl"
            style={{
              backgroundColor: "var(--bg-surface, #111626)",
              border: "1px solid var(--border-subtle, rgba(255, 255, 255, 0.14))",
              color: "var(--sw-ink, var(--ink-primary, #f1f5f9))",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">{doc.title}</h3>
                <p className="mt-1 text-[11px]" style={{ color: "var(--sw-muted, var(--ink-secondary, #94a3b8))" }}>
                  {doc.subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveDoc(null)}
                className="rounded-lg p-1 opacity-75 hover:opacity-100"
                aria-label="关闭"
              >
                <IconX size={16} />
              </button>
            </div>
            <ol
              className="max-h-[52vh] list-decimal space-y-2.5 overflow-y-auto pl-5 text-xs leading-relaxed"
              style={{ color: "var(--sw-muted, var(--ink-secondary, #cbd5e1))" }}
            >
              {doc.clauses.map((clause, idx) => (
                <li key={idx}>{clause}</li>
              ))}
            </ol>
            <div className="mt-5 flex items-center justify-between gap-3 border-t border-white/10 pt-3.5 text-xs">
              <a
                href={doc.href}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2"
                style={{ color: "var(--sw-gold, var(--accent, #fbbf24))" }}
              >
                在新页面打开全文 ↗
              </a>
              <button
                type="button"
                onClick={() => setActiveDoc(null)}
                className="rounded-full px-4 py-1.5 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--sw-gold, var(--accent, #fbbf24))",
                  color: "#0b0f19",
                }}
              >
                我已了解
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export const PoweredByCorner: React.FC<{ className?: string }> = ({ className = "" }) => (
  <div
    data-powered-by="annealing-tech"
    className={`flex justify-end pt-3 text-[10px] font-normal tracking-wide opacity-45 ${className}`}
    style={{ color: "var(--sw-dim, var(--ink-muted, #94a3b8))" }}
  >
    <span>{PLATFORM_OPERATOR} · 退火科技提供技术支持 · v{AGREEMENT_VERSION}</span>
  </div>
);
