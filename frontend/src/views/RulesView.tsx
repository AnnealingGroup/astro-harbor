import React, { useMemo, useState } from "react";
import type { PublicUser } from "../api/client";
import { IconBolt, IconBookOpen, IconCheck, IconCopy, IconShieldCheck, IconTrophy } from "../components/icons/Icons";
import { MarkdownMath } from "../components/ui/MarkdownMath";
import {
  COMPETITION_TRACKS,
  CompetitionTrackId,
  copyTextToClipboard,
  getUserSubmitAccess,
} from "../lib/competitionSpec";
import { buildRulesMarkdown, RULES_SECTIONS, RulesSectionId } from "../lib/rulesDocs";

interface RulesViewProps {
  origin: string;
  user: PublicUser | null;
  selectedTrack: CompetitionTrackId;
  onSelectTrack: (track: CompetitionTrackId) => void;
  onOpenSubmit: (track: CompetitionTrackId) => void;
  onJumpToPrompt: () => void;
}

export const RulesView: React.FC<RulesViewProps> = ({
  origin,
  user,
  selectedTrack,
  onSelectTrack,
  onOpenSubmit,
  onJumpToPrompt,
}) => {
  const [section, setSection] = useState<RulesSectionId>("overview");
  const [copiedSkillUrl, setCopiedSkillUrl] = useState(false);

  const access = useMemo(() => getUserSubmitAccess(user), [user]);
  const activeMeta = useMemo(
    () => RULES_SECTIONS.find((s) => s.id === section) ?? RULES_SECTIONS[0],
    [section]
  );
  const content = useMemo(() => buildRulesMarkdown(section, origin), [section, origin]);
  const skillUrl = `${origin.replace(/\/+$/, "")}/api/v1/skill.md`;

  const handleCopySkill = async () => {
    const ok = await copyTextToClipboard(skillUrl);
    if (ok) {
      setCopiedSkillUrl(true);
      setTimeout(() => setCopiedSkillUrl(false), 1800);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Quick Spec Alignment Cards */}
      <section className="surface-card p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
              >
                <IconBookOpen size={12} />
                赛题规则与评测规范 · 已对齐线上后端与 Connect v1.3
              </span>
            </div>
            <h2 className="text-base font-semibold sm:text-lg" style={{ color: "var(--ink-primary)" }}>
              AstroHarbor 天文科学验证赛规则页
            </h2>
            <p className="text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
              涵盖双赛道目标、单文件 <code className="font-mono-code">predict.py</code> 提交硬约束、<code className="font-mono-code">verifier_engine</code> 真实评分公式、Annealing Connect v1.3 实时 PDP 权限矩阵与 Node.js CLI v0.5 接入说明。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onJumpToPrompt}
              className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
            >
              <IconBolt size={13} />
              <span>回到开赛 Prompt 卡片</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenSubmit(selectedTrack)}
              className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium"
              style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }}
            >
              <IconTrophy size={13} />
              <span>提交 predict.py</span>
            </button>
          </div>
        </div>

        {/* Key Numeric Spec Strip */}
        <div className="mt-4 grid gap-2.5 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div className="surface-panel p-3">
            <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>单脚本上限 / 去重</div>
            <div className="font-mono-code mt-0.5 font-semibold" style={{ color: "var(--ink-primary)" }}>
              &le; 512 KB · SHA-256
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: "var(--ink-secondary)" }}>
              整包 JSON &le; 1 MB · 断网沙箱
            </div>
          </div>
          <div className="surface-panel p-3">
            <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>Gate A 认证公式与过关线</div>
            <div className="font-mono-code mt-0.5 font-semibold" style={{ color: "var(--ink-primary)" }}>
              R_L1 &ge; 0.75
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: "var(--ink-secondary)" }}>
              0.35 F1 + 0.25 Attr + 0.25 Phys + 0.15 Trap
            </div>
          </div>
          <div className="surface-panel p-3">
            <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>当前账号提交权限</div>
            <div
              className="mt-0.5 inline-flex items-center gap-1 font-semibold"
              style={{ color: access.canSubmit ? "var(--info)" : "var(--warn)" }}
            >
              <IconShieldCheck size={13} />
              <span>{!user ? "未登录" : access.canSubmit ? "具备 competition:submit" : "只读（缺提交权）"}</span>
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: "var(--ink-secondary)" }}>
              {access.connectLinked
                ? `Connect 角色：${access.roles.length > 0 ? access.roles.join("/") : "已绑定"}`
                : "支持 Connect PKCE / PAT / Agent Key"}
            </div>
          </div>
          <div className="surface-panel p-3">
            <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>机器可读 Skill 协议</div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <code className="font-mono-code truncate text-[11px]" style={{ color: "var(--accent-strong)" }}>
                /api/v1/skill.md
              </code>
              <button
                type="button"
                onClick={() => void handleCopySkill()}
                className="interactive-btn inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-secondary)" }}
              >
                {copiedSkillUrl ? <IconCheck size={11} /> : <IconCopy size={11} />}
                <span>{copiedSkillUrl ? "已复制" : "复制 URL"}</span>
              </button>
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: "var(--ink-secondary)" }}>
              含冻结沙箱库白名单与完整 API
            </div>
          </div>
        </div>

        {/* Track alignment strip */}
        <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
          {COMPETITION_TRACKS.map((t) => {
            const active = t.id === selectedTrack;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectTrack(t.id)}
                className="surface-panel interactive-btn p-3 text-left"
                style={{
                  outline: active ? "1.5px solid var(--accent)" : "1px solid transparent",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-code text-[11px] font-semibold" style={{ color: "var(--accent-strong)" }}>
                    {t.id}
                  </span>
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: active ? "var(--accent-soft)" : "var(--bg-elevated)",
                      color: active ? "var(--accent-strong)" : "var(--ink-muted)",
                    }}
                  >
                    {active ? "当前选中" : t.badge}
                  </span>
                </div>
                <div className="mt-1 text-xs font-semibold" style={{ color: "var(--ink-primary)" }}>
                  {t.shortLabel}
                </div>
                <div className="mt-1 text-[11px] leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                  {t.benchTargetSpec}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Section tabs + rendered rules markdown */}
      <section className="surface-card p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="inline-flex flex-wrap gap-1 rounded-full p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
            {RULES_SECTIONS.map((item) => {
              const active = item.id === section;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className="interactive-btn rounded-full px-3 py-1.5 text-xs font-medium"
                  style={{
                    backgroundColor: active ? "var(--bg-elevated)" : "transparent",
                    color: active ? "var(--ink-primary)" : "var(--ink-secondary)",
                    boxShadow: active ? "var(--shadow-soft)" : "none",
                  }}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
            {activeMeta.subtitle}
          </span>
        </div>

        <div className="surface-panel mt-4 p-5 sm:p-6">
          <MarkdownMath content={content} />
        </div>
      </section>
    </div>
  );
};
