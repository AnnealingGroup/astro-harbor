import React, { useEffect, useState } from "react";
import { IconBookOpen, IconShieldCheck, IconFilter, IconLayers } from "../components/icons/Icons";

interface TechniqueItem {
  id: string;
  category: string;
  title: string;
  summary: string;
  trigger_condition: string;
  cert_type: string;
  sample_toi_id: string;
  source: "canonical_rule" | "promoted_challenge" | "upheld_challenge";
  rule_promoted?: boolean;
  author?: string;
  verified_hits: number;
  created_at?: string;
}

interface TechniquesPayload {
  total_count: number;
  promoted_count: number;
  categories: string[];
  items: TechniqueItem[];
}

const SOURCE_LABEL: Record<TechniqueItem["source"], string> = {
  promoted_challenge: "擂台沉淀",
  upheld_challenge: "猜假反证",
  canonical_rule: "核心物理规则",
};

const SOURCE_COLOR: Record<TechniqueItem["source"], string> = {
  promoted_challenge: "var(--accent-strong)",
  upheld_challenge: "var(--warn)",
  canonical_rule: "var(--info)",
};

const SOURCE_BG: Record<TechniqueItem["source"], string> = {
  promoted_challenge: "var(--accent-soft)",
  upheld_challenge: "var(--warn-soft)",
  canonical_rule: "var(--info-soft, color-mix(in srgb, var(--info) 12%, transparent))",
};

export const TechniquesView: React.FC<{ onOpenWorkbench: (toiId: string) => void }> = ({
  onOpenWorkbench,
}) => {
  const [data, setData] = useState<TechniquesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState("全部");

  useEffect(() => {
    setLoading(true);
    fetch("/api/v1/techniques", { credentials: "include" })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<TechniquesPayload>;
      })
      .then((d) => {
        setData(d);
        setLoading(false);
      })
      .catch((e) => {
        setError(String(e));
        setLoading(false);
      });
  }, []);

  const categories = data ? ["全部", ...data.categories] : ["全部"];

  const items =
    data?.items.filter(
      (t) => activeCategory === "全部" || t.category === activeCategory
    ) ?? [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="surface-card p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <IconBookOpen size={16} style={{ color: "var(--accent)" }} />
              <span>排假规则库</span>
            </div>
            <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
              从物理内核规则与擂台裁决反例中沉淀的可复用排假技巧
            </p>
          </div>

          {data && (
            <div className="flex shrink-0 items-center gap-4 text-xs tabular-nums">
              <div className="flex items-center gap-1.5">
                <IconShieldCheck size={13} style={{ color: "var(--ink-muted)" }} />
                <span style={{ color: "var(--ink-muted)" }}>规则总数</span>
                <span
                  className="font-mono-code font-semibold"
                  style={{ color: "var(--ink-primary)" }}
                >
                  {data.total_count}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <IconLayers size={13} style={{ color: "var(--ink-muted)" }} />
                <span style={{ color: "var(--ink-muted)" }}>擂台沉淀</span>
                <span
                  className="font-mono-code font-semibold"
                  style={{ color: "var(--accent-strong)" }}
                >
                  {data.promoted_count}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Category pills */}
        <div className="mt-4 flex flex-wrap gap-2">
          <div className="flex items-center gap-1 text-xs" style={{ color: "var(--ink-muted)" }}>
            <IconFilter size={12} />
          </div>
          {categories.map((cat) => {
            const isActive = cat === activeCategory;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className="interactive-btn rounded-full px-3 py-1 text-xs font-medium transition-all"
                style={
                  isActive
                    ? {
                        backgroundColor: "var(--bg-elevated)",
                        color: "var(--ink-primary)",
                        boxShadow: "var(--shadow-soft, 0 1px 4px rgba(0,0,0,0.12))",
                      }
                    : {
                        backgroundColor: "transparent",
                        color: "var(--ink-secondary)",
                      }
                }
              >
                {cat}
              </button>
            );
          })}
        </div>
      </section>

      {/* States */}
      {loading && (
        <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
          加载中…
        </p>
      )}
      {error && (
        <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
          加载失败：{error}
        </p>
      )}

      {/* Grid */}
      {!loading && !error && (
        <div className="grid gap-4 md:grid-cols-2">
          {items.map((t) => (
            <article key={t.id} className="surface-panel flex flex-col gap-3 p-4">
              {/* Title row */}
              <div className="flex items-start justify-between gap-2">
                <span className="text-sm font-medium leading-snug" style={{ color: "var(--ink-primary)" }}>
                  {t.title}
                </span>
                <span
                  className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{
                    backgroundColor: SOURCE_BG[t.source],
                    color: SOURCE_COLOR[t.source],
                  }}
                >
                  {SOURCE_LABEL[t.source]}
                </span>
              </div>

              {/* Summary */}
              <p className="text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                {t.summary}
              </p>

              {/* Trigger condition */}
              <div className="space-y-1">
                <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                  触发条件
                </span>
                <div
                  className="font-mono-code rounded-lg px-2.5 py-1.5 text-[11px] leading-relaxed"
                  style={{
                    backgroundColor: "var(--bg-elevated)",
                    color: "var(--ink-secondary)",
                  }}
                >
                  {t.trigger_condition}
                </div>
              </div>

              {/* Footer */}
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <span
                  className="font-mono-code rounded px-1.5 py-0.5 text-[11px]"
                  style={{
                    backgroundColor: "var(--bg-elevated)",
                    color: "var(--ink-secondary)",
                  }}
                >
                  {t.cert_type}
                </span>

                <span
                  className="font-mono-code tabular-nums text-[11px]"
                  style={{ color: "var(--ink-muted)" }}
                >
                  命中 {t.verified_hits}
                </span>

                {t.author && (
                  <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                    {t.author}
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => onOpenWorkbench(t.sample_toi_id)}
                  title="在证据工作台打开"
                  className="interactive-btn ml-auto rounded-full px-2.5 py-1 text-[11px] font-medium"
                  style={{
                    backgroundColor: "var(--accent-soft)",
                    color: "var(--accent-strong)",
                  }}
                >
                  {t.sample_toi_id}
                </button>
              </div>
            </article>
          ))}

          {items.length === 0 && !loading && (
            <p
              className="col-span-2 text-xs"
              style={{ color: "var(--ink-muted)" }}
            >
              该分类暂无技巧。
            </p>
          )}
        </div>
      )}
    </div>
  );
};
