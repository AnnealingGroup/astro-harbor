import React, { useEffect, useRef, useState } from "react";
import { IconChevronDown } from "../icons/Icons";

export const Tooltip: React.FC<{
  label: string;
  children: React.ReactNode;
}> = ({ label, children }) => {
  const [open, setOpen] = useState(false);
  return (
    <span
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children}
      {open && (
        <span
          role="tooltip"
          className="surface-float pointer-events-none absolute left-1/2 top-full z-50 mt-2 -translate-x-1/2 whitespace-nowrap px-2.5 py-1 text-xs font-medium"
          style={{ color: "var(--ink-primary)", borderRadius: "999px" }}
        >
          {label}
        </span>
      )}
    </span>
  );
};

export interface SelectOption {
  value: string;
  label: string;
}

export const PillSelect: React.FC<{
  value: string;
  options: SelectOption[];
  onChange: (val: string) => void;
  ariaLabel: string;
}> = ({ value, options, onChange, ariaLabel }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const active = options.find((o) => o.value === value) ?? options[0];

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="interactive-btn inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium"
        style={{
          backgroundColor: "var(--bg-surface)",
          color: "var(--ink-primary)",
        }}
      >
        <span>{active?.label}</span>
        <IconChevronDown size={14} className={open ? "rotate-180 transition-transform" : "transition-transform"} />
      </button>
      {open && (
        <div
          className="surface-float absolute right-0 top-full z-50 mt-2 min-w-[168px] p-1.5"
          style={{ borderRadius: "16px" }}
        >
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className="interactive-btn flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-medium"
                style={{
                  backgroundColor: selected ? "var(--accent-soft)" : "transparent",
                  color: selected ? "var(--accent-strong)" : "var(--ink-primary)",
                }}
              >
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const StatusPill: React.FC<{ status: string }> = ({ status }) => {
  const map: Record<string, { label: string; bg: string; fg: string }> = {
    UNCLAIMED: { label: "待认领", bg: "var(--bg-subtle)", fg: "var(--ink-secondary)" },
    CHALLENGE_WINDOW: { label: "72h 挑战期", bg: "var(--warn-soft)", fg: "var(--warn)" },
    CROSS_CONFIRMED: { label: "跨队复核确认", bg: "var(--accent-soft)", fg: "var(--accent-strong)" },
    EXPERT_APPROVED: { label: "待兴隆排期", bg: "var(--info-soft)", fg: "var(--info)" },
    OBS_SCHEDULED: { label: "已排入实拍", bg: "var(--info-soft)", fg: "var(--info)" },
    VERIFIED_PHYSICAL: { label: "实拍已裁决", bg: "var(--accent-soft)", fg: "var(--accent-strong)" },
    REFUTED: { label: "已证伪翻盘", bg: "var(--danger-soft)", fg: "var(--danger)" },
    PC_PRIORITY: { label: "优先行星候选", bg: "var(--accent-soft)", fg: "var(--accent-strong)" },
    FP_EB: { label: "食双星假阳性", bg: "var(--danger-soft)", fg: "var(--danger)" },
    FP_NEB: { label: "邻星串光假阳性", bg: "var(--warn-soft)", fg: "var(--warn)" },
    FP_ARTIFACT: { label: "仪器伪像", bg: "var(--bg-subtle)", fg: "var(--ink-secondary)" },
    INCONCLUSIVE: { label: "证据不足", bg: "var(--bg-subtle)", fg: "var(--ink-muted)" },
    UPHELD: { label: "反证成立", bg: "var(--accent-soft)", fg: "var(--accent-strong)" },
    REJECTED: { label: "反证驳回", bg: "var(--danger-soft)", fg: "var(--danger)" },
    AVAILABLE: { label: "可观测窗口", bg: "var(--bg-subtle)", fg: "var(--ink-secondary)" },
    COMPLETED: { label: "已回传实测", bg: "var(--accent-soft)", fg: "var(--accent-strong)" },
    VERIFIED: { label: "盲测已通过", bg: "var(--info-soft)", fg: "var(--info)" },
    FAILED: { label: "验算未通过", bg: "var(--danger-soft)", fg: "var(--danger)" },
    QUEUED: { label: "排队中", bg: "var(--bg-subtle)", fg: "var(--ink-secondary)" },
    RUNNING: { label: "沙箱验算中", bg: "var(--info-soft)", fg: "var(--info)" },
    REJECTED_L0: { label: "L0 复跑驳回", bg: "var(--danger-soft)", fg: "var(--danger)" },
    REJECTED_CHEAT: { label: "作弊拦截", bg: "var(--danger-soft)", fg: "var(--danger)" },
    REJECTED_GATE_A: { label: "未过 Gate A", bg: "var(--warn-soft)", fg: "var(--warn)" },
  };
  const cfg = map[status] ?? { label: status, bg: "var(--bg-subtle)", fg: "var(--ink-secondary)" };
  return (
    <span
      className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap"
      style={{ backgroundColor: cfg.bg, color: cfg.fg }}
    >
      {cfg.label}
    </span>
  );
};
