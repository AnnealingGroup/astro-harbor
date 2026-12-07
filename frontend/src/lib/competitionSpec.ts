import type { PublicUser } from "../api/client";

export type CompetitionTrackId = "xinglong-exoplanet-triage" | "gaia-bh-triage" | "gate_a";

export interface CompetitionTrackSpec {
  id: CompetitionTrackId;
  shortLabel: string;
  title: string;
  badge: string;
  summary: string;
  focusHint: string;
  benchTargetSpec: string;
}

export const COMPETITION_TRACKS: CompetitionTrackSpec[] = [
  {
    id: "xinglong-exoplanet-triage",
    shortLabel: "Track A · 兴隆行星分诊",
    title: "Track A · 兴隆系外行星巡天分诊（astro-triage-bench v2.0）",
    badge: "默认首发",
    summary: "融合 TESS 凌星光变、Gaia DR4 天测/RV 与 LAMOST DR11 光谱，剔除食双星与亮邻星伪装，筛选高价值真行星候选。",
    focusHint: "五分类 F1、假阳性归因、Gaia RV 半振幅精度（MAE_K）与陷阱样本拦截率",
    benchTargetSpec: "公开开发集本地调试 → 断网盲测评分（R_L1 ≥ 0.75 通过 Gate A 认证）",
  },
  {
    id: "gaia-bh-triage",
    shortLabel: "Track B · Gaia 休眠黑洞",
    title: "Track B · Gaia DR4 休眠黑洞侦察（astro-triage-bench v2.0）",
    badge: "进阶赛道",
    summary: "面向双赛道统一纯脚本提交接口，针对轨道反演、物理质量自洽性与高难度假阳性过滤进行断网盲测。",
    focusHint: "物理自洽性、稳健轨道/振幅估计、陷阱拦截与覆盖率约束",
    benchTargetSpec: "支持单文件 predict.py 直交（≤ 512 KB），与 Track A 共享 SHA-256 去重与 COI 存证链路",
  },
  {
    id: "gate_a",
    shortLabel: "Gate A · 通用盲测认证",
    title: "Gate A · 通用天文算法上岗认证（gaia-toi-vetting-v1）",
    badge: "认证主线",
    summary: "通过 10 颗匿名盲测星三段式断网验证（L0 复现 + L1 指标 + L2 动态探针），达标后解锁 Gate B 长尾单星认领与猎假挑战。",
    focusHint: "L0 Schema/分母一致、R_L1 ≥ 0.75 认证线、覆盖率（INCONCLUSIVE ≤ 15%）",
    benchTargetSpec: "通过后自动授予 Gate A 认证并累计 ΔP = 100 × R_L1 主赛积分",
  },
];

export const SCRIPT_MAX_BYTES = 512 * 1024;
export const PLAN_C_TOTAL_MAX_BYTES = 1024 * 1024;
export const GATE_A_PASS_THRESHOLD = 0.75;

export function getTrackSpec(trackId: string): CompetitionTrackSpec {
  return COMPETITION_TRACKS.find((t) => t.id === trackId) ?? COMPETITION_TRACKS[0];
}

export type SubmitAccessState = "guest" | "readonly" | "ready_connect" | "ready_local";

export interface UserSubmitAccess {
  state: SubmitAccessState;
  canSubmit: boolean;
  connectLinked: boolean;
  roles: string[];
  deniedSubmit: boolean;
  statusLabel: string;
  detailHint: string;
}

export function getUserSubmitAccess(user: PublicUser | null): UserSubmitAccess {
  if (!user) {
    return {
      state: "guest",
      canSubmit: false,
      connectLinked: false,
      roles: [],
      deniedSubmit: false,
      statusLabel: "未登录 · 登录后自动内嵌个人 Token",
      detailHint: "可先复制模板 Prompt 拉取公开开发集本地开发；提交盲测需通过 Annealing Connect 登录并具备 competition:submit 权限。",
    };
  }

  const c = user.connect;
  const connectLinked = Boolean(c?.linked || user.connect_linked);
  const roles = c?.app_roles ?? [];
  const denied = c?.app_denied_permissions ?? [];
  const deniedSubmit = denied.includes("*") || denied.includes("competition:submit") || denied.includes("competition:*");

  if (connectLinked && c && !c.can_submit) {
    const roleSuffix = roles.length > 0 ? `（角色：${roles.join("/")}）` : "";
    return {
      state: "readonly",
      canSubmit: false,
      connectLinked: true,
      roles,
      deniedSubmit,
      statusLabel: `已登录 @${user.handle} · 只读权限（缺 competition:submit）`,
      detailHint: deniedSubmit
        ? `当前 Annealing Connect 账号${roleSuffix}被显式限制了 competition:submit，仍可本地拉取开发集调试，但盲测提交会被实时 PDP 拦截（403）。`
        : `当前 Annealing Connect 账号${roleSuffix}暂未授予 competition:submit（如 viewer 只读角色），请联系管理员在 connect.annealing.cn 调整为 member 或以上角色后再提交盲测。`,
    };
  }

  if (connectLinked) {
    const roleBadge = roles.length > 0 ? `Connect · ${roles.join("/")}` : "Connect 已授权";
    return {
      state: "ready_connect",
      canSubmit: true,
      connectLinked: true,
      roles,
      deniedSubmit: false,
      statusLabel: `已登录 @${user.handle} · ${roleBadge} · 可提交盲测`,
      detailHint: "已通过 Annealing Connect v1.3 PKCE + 实时 PDP 校验（支持内置个人 Token 或 Connect PAT at_pat_... / Agent Key at_agent_...）。",
    };
  }

  return {
    state: "ready_local",
    canSubmit: true,
    connectLinked: false,
    roles: [user.role],
    deniedSubmit: false,
    statusLabel: `已登录 @${user.handle} · 个人 Token 已自动内嵌`,
    detailHint: "可直接复制下方开赛 Prompt 交给 AI Agent，或使用个人 API Key / Connect PAT 通过 CLI 盲测提交。",
  };
}

export function maskSecretToken(token: string): string {
  const clean = token.trim();
  if (!clean) return "";
  if (clean.length <= 16) {
    return `${clean.slice(0, 4)}••••${clean.slice(-2)}`;
  }
  return `${clean.slice(0, 10)}••••••••${clean.slice(-6)}`;
}

export interface BuildStarterPromptOptions {
  origin: string;
  user: PublicUser | null;
  token: string;
  trackId: CompetitionTrackId;
  maskToken?: boolean;
}

export function buildStarterPrompt({
  origin,
  user,
  token,
  trackId,
  maskToken = false,
}: BuildStarterPromptOptions): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const apiBase = `${cleanOrigin}/api/v1`;
  const cliTgzUrl = `${cleanOrigin}/cli/astro-harbor-cli.tgz`;
  const spec = getTrackSpec(trackId);
  const access = getUserSubmitAccess(user);

  const hasToken = Boolean(user && token);
  const effectiveToken = hasToken
    ? maskToken
      ? maskSecretToken(token)
      : token
    : "<YOUR_TOKEN__登录_astro.deltae.tech_自动填入或使用_Connect_PAT(at_pat_...)>";

  const accountHint = !user
    ? "未登录占位符（请先通过 Annealing Connect 登录获取个人 Token，或填入 Connect PAT at_pat_...）"
    : access.canSubmit
      ? `账号：@${user.handle}${access.connectLinked && access.roles.length > 0 ? `（Connect: ${access.roles.join("/")}）` : ""}`
      : `账号：@${user.handle}（当前为只读权限，可先完成本地开发，盲测提交前需开通 competition:submit）`;

  return `我正在参加退火科技 AstroHarbor 天文科学验证赛（${spec.title}）。
请帮我端到端完成开发、本地自检，并通过官方 Node.js CLI 提交单文件 predict.py 盲测登榜（${accountHint}）：

1. 安装官方轻量 Node.js CLI（Node >= 18，内置 COI 只读采集 Agent Harness / Model / Session Trace）：
   npm install -g ${cliTgzUrl}

2. 绑定认证 Token（支持本站个人 Token astro_ag_... 或 Annealing Connect PAT at_pat_... / Agent Key at_agent_...）并核验 COI 遥测：
   astro login --token "${effectiveToken}" --api-url "${apiBase}"
   astro whoami
   astro detect --remote

3. 阅读实时协议并拉取公开开发集（含官方基线示例脚本与公开验证输出）：
   # 完整协议与冻结沙箱依赖白名单：${apiBase}/skill.md
   astro pull --out starter_kit.json

4. 编写纯 Python 单文件预测脚本 \`predict.py\`，严格满足以下硬约束：
   - 文件体积 <= 512 KB（整包 JSON <= 1 MB），支持 CLI 接口：
     python3 predict.py --input-dir <DATA_DIR> --output-dir <OUT_DIR>
   - 输出 <OUT_DIR>/verdict.json：target_id 与 19 位 gaia_dr4_source_id 保持字符串；lamost_n_nights == 0 时 lamost_delta_rv_kms 必须为 null；交齐全部目标分母（legitimate verdicts: PC_PRIORITY / FP_EB / FP_NEB / FP_ARTIFACT / INCONCLUSIVE）。
   - 断网沙箱运行（network_mode=none），仅使用冻结预装科学计算库，禁止外网请求、越界读文件与硬编码查表。
   - 优化重点：${spec.focusHint}（R_L1 = (0.35*F1 + 0.25*S_attr + 0.25*S_phys + 0.15*S_trap) * cov_factor，达 0.75 通过认证）。

5. 使用官方 CLI 提交盲测并等待自动评分登榜（SHA-256 去重，自动附带 COI Harness & Trace 存证）：
   astro submit predict.py --track ${spec.id} --wait
   astro leaderboard --limit 15`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to execCommand fallback
    }
  }
  if (typeof document !== "undefined") {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "true");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      ta.style.pointerEvents = "none";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}
