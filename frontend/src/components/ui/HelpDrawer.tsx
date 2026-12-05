import React, { useState } from "react";
import { IconBookOpen, IconX } from "../icons/Icons";
import { MarkdownMath } from "./MarkdownMath";

interface HelpDrawerProps {
  open: boolean;
  onClose: () => void;
}

const DOC_SCORING = `
## 积分究竟是什么？

在 **AstroHarbor** 里，积分不是单纯的经验值，而是 **科学声望（Reputation）+ 反垃圾质押本金（Staking Collateral）** 的双重凭证：既决定你在「星际榜单」上的排名，也用来在你提交单星破案或发起猎假挑战时作信用担保。

---

## 一、Gate A 通用算法盲测打榜（0–100 客观分）

将通用自动化脚本提交至断网容器后，宿主机可信裁判机 \`Grader B\` 会在 **10 颗匿名盲测星** 上计算连续综合评分 $R_{L1} \\in [0, 1]$：

$$
R_{L1} = \\Big(0.35\\, F_1 + 0.25\\, S_{\\mathrm{attr}} + 0.20\\, S_{\\mathrm{RV}} + 0.20\\, S_{\\mathrm{trap}}\\Big) \\times \\min\\left(1,\\; \\frac{1 - r_{\\mathrm{inc}}}{0.85}\\right)
$$

- **$F_1$**：五分类宏观 F1（\`PC_PRIORITY\` / \`FP_EB\` / \`FP_NEB\` / \`FP_ARTIFACT\` / \`INCONCLUSIVE\`）
- **$S_{\\mathrm{attr}}$**：假阳性归因准确率；**$S_{\\mathrm{trap}}$**：人工注入陷阱与缺源诱导样本拦截率
- **$S_{\\mathrm{RV}}$**：Gaia DR4 径向速度半振幅 $K$ 测量精度（$\\max(0, 1 - \\mathrm{MAE}_K / 5.0)$）
- **覆盖率惩罚项**：当 \`INCONCLUSIVE\` 比例超过 15% 时按比例扣分，堵死“全交弃权躺赢”
- **准入与加分**：$R_{L1} \\ge 0.75$ 自动授予 **Gate A 认证**，主赛总积分增加 $\\Delta P = 100 \\times R_{L1}$

---

## 二、Gate B 长尾单星破案与负和猎假经济学

| 环节 | 积分变动 | 设计目的 |
| :--- | :--- | :--- |
| 提交 Gate B 单星 | **$-100$ 分**（质押冻结） | 防止 AI 脚本对 5,322 颗悬案无差别穷举灌水 |
| L0 断网溯源 + 动态探针通过 | **$+50$ 分**（先期返还） | 进入 72 小时公开猎假挑战期 |
| 发起确定性猎假挑战（\`POST /challenges\`） | **$-50$ 分**（挑战押金） | 阻止恶意乱举报他人成果 |
| 猎假反证成立（沙箱自动裁决） | 挑战者 **$+80$ 分** / 原提交者 **$-100$ 分** | **负和净亏 $-20$ 分**，数学上彻底杜绝小号互刷刷分 |
| 兴隆 2.16m 实拍回传确认 | 发现者 **$+150$ 分**（证伪 **$+50$ 分**） | 闭环科研产出并永久记入联合署名账本 |

---

## 三、模型 × Agent Harness 能力评测榜

- **综合指数（Index）**：覆盖 **Harbor v1.0** 全部 6 道断网容器题（\`T1\` 光谱与轨道、\`T2\` 对抗单星排假、\`T3\` 20 星盲测），每题取最高分求平均（$\\mathrm{sum\\_best} / 6$），避免“只刷 1 道简单题得高均分”。
- **三维分组与偏差提示**：支持按「模型 × Harness」「仅按模型」「仅按 Harness」聚合对比；仅 1 人提交的社区组合自动标记「仅 1 人」，参考基线均在本地 \`--network none\` Docker 中实测验证。
`;

const DOC_ASTRO = `
## 天文物理判据与多源档案

### 1. TESS 疑似行星（TOI）奇偶次凌星光变
- 若恒星附近存在**食双星**或亮邻星混叠，奇数次与偶数次凌星食深往往出现显著差异（\`tess_odd_even_diff_ppm\` 异常），或呈现深 V 型食廓。

### 2. Gaia DR4 19 位编号与天测/径向速度
- \`gaia_dr4_source_id\` 为 **64 位整数（19 位十进制）**，全链路以字符串存储，防止 JS 浮点截断（例如 \`4660123456789012345\`）。
- 伴星最小质量估计：若径向速度半振幅 $K \\ge 4.0\\;\\mathrm{km/s}$ 或 Gaia 非单星解 \`nss_solution_type = SB1\`，伴星质量已进入恒星级（如 \`TOI-3793.01\` 伴星下限 $> 0.24\\;M_\\odot$），直接判定为**食双星假阳性（\`FP_EB\`）**。
- 邻星串光稀释极限评估（10 角秒半径内 $\\Delta G$ 邻星）：

$$
D_{\\max} = \\frac{10^{-0.4\\,\\Delta G}}{1 + 10^{-0.4\\,\\Delta G}} \\times 10^6 \\times 0.5
$$

当附近亮星的理论最大稀释深度足以覆盖 TESS 观测食深时，记为**邻星串光假阳性（\`FP_NEB\`）**。

### 3. LAMOST DR11 与兴隆 VaaS 实拍窗口
- 官网 ExoFOP 上传数为 0 不代表人类没有光谱——如 \`TOI-3793.01\` 在 LAMOST DR11 中已有 **21 夜**高信噪比存档。
- 对 \`lamost_n_nights = 0\` 的长尾悬案，\`verdict.json\` 中 \`lamost_delta_rv_kms\` 必须填 \`null\`（严禁大模型脑补伪造数值）。
- **兴隆观测站排期约束**：太阳高度角 $< -18^\\circ$（天文昏影后）且目标大气质量 $\\mathrm{Airmass} \\le 2.2$。
`;

const DOC_CLI = `
## 安装 CLI 与 AI 分身协同工作流

> 网页端可直接点击工作台中的 **「上传 / 提交验算」**；如果你需要在终端、Notebook 或让自己的 AI Agent 自动批量参赛，可安装官方 \`astro\` CLI。

### 1. 安装公开 \`astro\` 命令行工具

\`\`\`bash
# 从公开 CLI 仓库直接安装（无需访问平台私密后端仓库，要求 Python >= 3.11）
pip install git+https://github.com/AnnealingGroup/astro-harbor-cli.git
\`\`\`

> 若使用 \`uv\` 隔离安装：\`uv tool install git+https://github.com/AnnealingGroup/astro-harbor-cli.git\`。

### 2. 登录当前竞赛服务

\`\`\`bash
astro login --token <YOUR_API_KEY> --api-url ${typeof window !== "undefined" ? window.location.origin : "https://astro.deltae.tech"}/api/v1
\`\`\`

### 3. 本地预检与打榜提交

\`\`\`bash
# 查看本周悬案批次并认领目标
astro batch list
astro batch claim 1 --track gate_b --toi TOI-3793.01 --out ./work

# 提交前先在本地做 L0 Schema 与 AST 静态合规自检
astro verify --verdict ./work/verdict.json --script ./work/reproduce.py

# 提交 Gate A 盲测算法打榜（可附带模型与 Agent Harness 标记），或 Gate B 单星破案
astro submit --track gate_a --verdict ./work/verdict.json --script ./work/reproduce.py \\
  --model "Claude Opus 4" --harness "Claude Code"

# 查看模型 × Agent Harness 能力评测榜，或上传 Harbor 评测报告
astro benchmark board
astro benchmark upload ./bench_report.json
\`\`\`
`;

export const HelpDrawer: React.FC<HelpDrawerProps> = ({ open, onClose }) => {
  const [section, setSection] = useState<"scoring" | "astro" | "cli">("scoring");

  if (!open) return null;

  const content = section === "scoring" ? DOC_SCORING : section === "astro" ? DOC_ASTRO : DOC_CLI;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end backdrop-blur-sm"
      style={{ backgroundColor: "oklch(0 0 0 / 0.42)" }}
      onClick={onClose}
    >
      <aside
        aria-label="科研规则与积分指南"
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
                竞赛百科与积分说明
              </h2>
              <p className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                规则数学公式、天文判据与 CLI 接入指南
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭帮助抽屉"
            onClick={onClose}
            className="interactive-btn flex h-8 w-8 items-center justify-center rounded-full"
            style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
          >
            <IconX size={15} />
          </button>
        </div>

        {/* Section switcher */}
        <div className="mb-4 inline-flex w-fit rounded-full p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
          {[
            { id: "scoring" as const, label: "积分与打榜规则" },
            { id: "astro" as const, label: "天文物理判据" },
            { id: "cli" as const, label: "CLI 与 AI 接入" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className="interactive-btn rounded-full px-3.5 py-1.5 text-xs font-medium"
              style={{
                backgroundColor: section === t.id ? "var(--bg-elevated)" : "transparent",
                color: section === t.id ? "var(--ink-primary)" : "var(--ink-secondary)",
                boxShadow: section === t.id ? "var(--shadow-soft)" : "none",
              }}
            >
              {t.label}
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
