import React, { useMemo, useState } from "react";
import { IconBookOpen, IconX } from "../icons/Icons";
import { buildRulesMarkdown, RULES_SECTIONS, RulesSectionId } from "../../lib/rulesDocs";
import { MarkdownMath } from "./MarkdownMath";

interface HelpDrawerProps {
  open: boolean;
  initialSection?: RulesSectionId;
  onClose: () => void;
  onOpenFullRules?: () => void;
}

export const HelpDrawer: React.FC<HelpDrawerProps> = ({
  open,
  initialSection = "overview",
  onClose,
  onOpenFullRules,
}) => {
  const [section, setSection] = useState<RulesSectionId>(initialSection);

  const origin = typeof window !== "undefined" ? window.location.origin : "https://astro.deltae.tech";
  const content = useMemo(() => buildRulesMarkdown(section, origin), [section, origin]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end backdrop-blur-sm"
      style={{ backgroundColor: "oklch(0 0 0 / 0.42)" }}
      onClick={onClose}
    >
      <aside
        aria-label="赛题规则与积分指南"
        onClick={(e) => e.stopPropagation()}
        className="surface-float flex h-full w-full max-w-xl flex-col overflow-hidden rounded-none p-6 sm:rounded-l-3xl"
      >
        <div className="flex items-start justify-between gap-3 pb-4">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-xl"
              style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
            >
              <IconBookOpen size={16} />
            </span>
            <div>
              <h2 className="text-base font-semibold" style={{ color: "var(--ink-primary)" }}>
                赛题规则与接入百科
              </h2>
              <p className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                双赛道规范、真实评分公式、Connect v1.3 权限与 Node.js CLI 指南
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {onOpenFullRules && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenFullRules();
                }}
                className="interactive-btn rounded-full px-2.5 py-1 text-[11px] font-medium"
                style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
              >
                打开完整规则页
              </button>
            )}
            <button
              type="button"
              aria-label="关闭规则抽屉"
              onClick={onClose}
              className="interactive-btn flex h-8 w-8 items-center justify-center rounded-full"
              style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
            >
              <IconX size={15} />
            </button>
          </div>
        </div>

        {/* Section switcher */}
        <div className="mb-4 inline-flex flex-wrap gap-1 rounded-2xl p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
          {RULES_SECTIONS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className="interactive-btn rounded-full px-3 py-1.5 text-xs font-medium"
              style={{
                backgroundColor: section === t.id ? "var(--bg-elevated)" : "transparent",
                color: section === t.id ? "var(--ink-primary)" : "var(--ink-secondary)",
                boxShadow: section === t.id ? "var(--shadow-soft)" : "none",
              }}
            >
              {t.shortLabel}
            </button>
          ))}
        </div>

        <div className="surface-panel flex-1 overflow-y-auto p-5">
          <MarkdownMath content={content} />
        </div>
      </aside>
    </div>
  );
};
