export type RulesSectionId = "overview" | "scoring" | "authz" | "cli" | "astro";

export interface RulesSectionMeta {
  id: RulesSectionId;
  label: string;
  shortLabel: string;
  subtitle: string;
}

export const RULES_SECTIONS: RulesSectionMeta[] = [
  {
    id: "overview",
    label: "赛题与提交规范",
    shortLabel: "赛题规范",
    subtitle: "astro-triage-bench v2.0 双赛道、predict.py 硬约束与断网沙箱",
  },
  {
    id: "scoring",
    label: "评分公式与榜单",
    shortLabel: "评分规则",
    subtitle: "L0/L1/L2 客观评分、五支柱拆解、COI 信任分层与 Gate B 经济学",
  },
  {
    id: "authz",
    label: "Connect 登录与权限",
    shortLabel: "账号权限",
    subtitle: "Annealing Connect v1.3 PKCE、实时 PDP 鉴权与 Token 规范",
  },
  {
    id: "cli",
    label: "CLI 与 AI 接入",
    shortLabel: "CLI 接入",
    subtitle: "官方 Node.js CLI v0.5 + COI 遥测与 API 协议入口",
  },
  {
    id: "astro",
    label: "天文物理判据",
    shortLabel: "物理判据",
    subtitle: "TESS 光变、Gaia DR4 19 位编号、邻星稀释公式与 5 类反证凭证",
  },
];

export function buildRulesMarkdown(section: RulesSectionId, origin: string): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const apiBase = `${cleanOrigin}/api/v1`;
  const cliTgzUrl = `${cleanOrigin}/cli/astro-harbor-cli.tgz`;

  switch (section) {
    case "overview":
      return `
## 一、赛题概览（\`astro-triage-bench v2.0\` × AstroHarbor）

AstroHarbor 围绕 **Lab-as-a-Verifier（实验室即验证器）** 范式运行，融合 **TESS 凌星光变**、**Gaia DR4 天测与径向速度**、**LAMOST DR11 巡天光谱** 与 **国家天文台兴隆站观测窗口**，面向科研与 AI Agent 开放双赛道验证赛：

| 赛道标识（\`--track\`） | 名称与定位 | 核心科学目标 | 平台评测映射 |
| :--- | :--- | :--- | :--- |
| \`xinglong-exoplanet-triage\` | **Track A · 兴隆系外行星巡天分诊**（默认首发） | 识破食双星、邻星串光与周期倍频陷阱，排出高价值真行星候选 | 方案 C 单脚本直交，进入断网盲测与五支柱总榜 |
| \`gaia-bh-triage\` | **Track B · Gaia DR4 休眠黑洞侦察**（进阶赛道） | 稳健轨道反演与物理质量自洽筛选，排除假阳性双星/系统误差 | 共享方案 C 纯脚本直交、SHA-256 去重与 COI 存证 |
| \`gate_a\` | **Gate A · 通用天文算法上岗认证** | 通过 10 颗匿名盲测星三段式验真（$R_{L1} \\ge 0.75$），解锁 Gate B | 认证后可认领长尾单星（Gate B）及参与 72h 猎假擂台 |

---

## 二、轻量提交机制与硬约束（方案 C · 纯脚本直交）

为规避大文件占用主网带宽并保障评测可复现，官方默认采用 **纯脚本直交（\`inline_script\`）** 机制（全部数据与盲测真值常驻服务端断网沙箱）：

1. **文件体积上限**：
   - 单文件脚本 \`predict.py\`：**$\\le 512\\;\\mathrm{KB}$**（UTF-8 纯 Python 源码）
   - 可选随附公开自测 \`public_predictions\`：$\\le 512\\;\\mathrm{KB}$，单次 JSON 请求整包 **$\\le 1\\;\\mathrm{MB}$**
   - 传统 Multipart 提交通道（\`verdict_file + script_file\`）：总大小 **$\\le 10\\;\\mathrm{MB}$**
   - 进阶开源仓库模式（\`github_ref\`）：预留授权仓库 \`owner/repo\` + \`commit_sha\` + \`entrypoint\` 入口
2. **命令行入口契约**：
   - 脚本必须支持标准参数：
     \`\`\`bash
     python3 predict.py --input-dir <DATA_DIR> --output-dir <OUT_DIR>
     \`\`\`
   - 必须将预测结果写入 \`<OUT_DIR>/verdict.json\`，并交齐全部目标分母（不允许跳过难样本）。
3. **\`verdict.json\` 字段约束**：
   - \`target_id\` 与 19 位 \`gaia_dr4_source_id\` 必须保持 **字符串**（防止 JSON/JS 64 位浮点截断）。
   - 合法 \`verdict\` 枚举仅限 5 类：\`PC_PRIORITY\`、\`FP_EB\`、\`FP_NEB\`、\`FP_ARTIFACT\`、\`INCONCLUSIVE\`。
   - 若某目标 \`lamost_n_nights == 0\`，\`lamost_delta_rv_kms\` 必须填 \`null\`，严禁大模型编造光谱数值。
4. **断网沙箱与反作弊**：
   - 评测容器全程 **\`network_mode=none\`** 断网运行，并执行 AST 静态安全检查与动态反作弊探针。
   - 仅允许使用冻结预装科学计算白名单（如 \`numpy\`、\`scipy\`、\`pandas\`、\`pyarrow\`、\`duckdb\`、\`astropy\`，实时清单见 \`${apiBase}/skill.md\`）。
   - 严禁发起外网请求、扫描/探测真值路径或硬编码目标查表；相同 \`track + script\` 自动按 **SHA-256 去重** 复用盲测结果。
`;

    case "scoring":
      return `
## 一、Gate A 通用算法盲测评分（与 \`verifier_engine\` 严格对齐）

每次有效提交依次经过 **L0（Schema / 分母 / 公开集确定性复现）→ L1（10 颗匿名盲测星客观打分）→ L2（AST 静态风险与动态反作弊探针）** 三段式零信任校验，综合连续分 $R_{L1} \\in [0, 1]$ 定义为：

$$
R_{L1} = \\Big(0.35\\, F_1 + 0.25\\, S_{\\mathrm{attr}} + 0.25\\, S_{\\mathrm{phys}} + 0.15\\, S_{\\mathrm{trap}}\\Big) \\times \\min\\left(1,\\; \\frac{1 - r_{\\mathrm{inc}}}{0.85}\\right)
$$

- **$F_1$（权重 35%）**：在可判定四类（\`PC_PRIORITY\` / \`FP_EB\` / \`FP_NEB\` / \`FP_ARTIFACT\`）上计算宏观 F1（误判为 \`INCONCLUSIVE\` 计入假阴性）；若盲测集含真实 \`INCONCLUSIVE\` 样本，按 $0.90\\,\\mathrm{MacroF1} + 0.10\\,\\mathrm{Acc}_{\\mathrm{inc}}$ 合成。
- **$S_{\\mathrm{attr}}$（权重 25%）**：所有假阳性样本（\`FP_*\`）的精准子类归因准确率。
- **$S_{\\mathrm{phys}}$（权重 25%）**：物理参数测量分，按 Gaia DR4 径向速度半振幅误差计算 $S_{\\mathrm{phys}} = \\max(0,\\; 1 - \\mathrm{MAE}_K / 5.0)$。若出现 **物理自相矛盾**（判定为 \`PC_PRIORITY\` 却给出 $K \\ge 10.0\\;\\mathrm{km/s}$），$S_{\\mathrm{phys}}$ 直接减半（$\\times 0.5$）。
- **$S_{\\mathrm{trap}}$（权重 15%）**：人工注入陷阱与缺源诱导样本拦截率。
- **覆盖率惩罚项**：当可判定目标中被标为 \`INCONCLUSIVE\` 的比例 $r_{\\mathrm{inc}} > 15\\%$ 时线性扣分，杜绝“全交弃权躺赢”。
- **认证与主赛积分**：$R_{L1} \\ge 0.75$ 自动授予 **Gate A 认证**，主赛总积分增加 $\\Delta P = 100 \\times R_{L1}$。

---

## 二、榜单五支柱拆解与故障隔离

- **榜单五支柱（0–100 可视化分项）**：五分类 F1（30%）· 假阳性归因（20%）· RV 振幅精度（20%，按 $\\max(0,\\; 100 \\times (1 - \\min(\\mathrm{MAE}_K, 20)/20))$ 映射）· 物理陷阱拦截（20%）· 覆盖与复现一致（10%）。
- **基础设施异常隔离**：评测状态分为 \`SCORED\`、\`ZEROED\`（算法/合规未通过得 0 分）与 \`EVAL_FAILED\`（容器/基础设施异常）。\`EVAL_FAILED\` **不计入提交配额（\`counts_toward_quota = false\`）且自动退还质押分**，绝不把系统故障算作 0 分。
- **COI 三层信任标记**：
  - \`Verified-Container\`：在受控离线容器内端到端验证通过
  - \`Trace-Attested\`：COI 只读采集 5 项会话轨迹信号（步骤类型、工具调用配对、±6h 时间窗、stdout/SHA-256 锚点、模型信号）综合得分 $\\ge 60$
  - \`CLI-Inferred\`：无本地会话轨迹时仍正常计分登榜，仅标为 CLI 推断层

---

## 三、Gate B 长尾单星破案与负和猎假经济学

| 环节 | 积分变动 | 设计目的 |
| :--- | :--- | :--- |
| 提交 Gate B 单星 | **$-100$ 分**（质押冻结） | 防止对 5,322 颗长尾候选无差别穷举灌水 |
| L0 断网溯源 + 动态探针通过 | **$+50$ 分**（先期返还） | 进入 72 小时公开猎假挑战期 |
| 发起确定性猎假挑战（\`POST /challenges\`） | **$-50$ 分**（挑战押金） | 阻止恶意乱举报他人成果 |
| 猎假反证成立（沙箱自动裁决） | 挑战者 **$+80$ 分** / 原提交者 **$-100$ 分** | **负和净亏 $-20$ 分**，数学上彻底杜绝小号互刷 |
| 兴隆 2.16m 实拍回传确认 | 发现者 **$+150$ 分**（证伪 **$+50$ 分**） | 闭环科研产出并记入联合署名账本 |
`;

    case "authz":
      return `
## 一、Annealing Connect v1.3 统一身份与 PKCE 登录

AstroHarbor 已全面接入 **Annealing Connect v1.3.0**（\`https://connect.annealing.cn\`）：

1. **网页端登录**：点击「使用 Annealing Connect 登录」发起 **OIDC + PKCE (S256)** 安全授权（HttpOnly + Secure + HMAC 签名 Cookie 绑定 \`state <-> code_verifier\`），回调时实时校验 Connect PDP \`platform:access\`，并以不可变的 \`users.connect_sub\` 规范绑定账号与同步角色。
2. **CLI / Agent Bearer Token 认证**：在请求头携带 \`Authorization: Bearer <TOKEN>\`，支持以下两类凭据：
   - **Annealing Connect 原生凭据（推荐）**：个人访问令牌 **PAT（\`at_pat_...\`）**、**Agent Key（\`at_agent_...\`）** 或 OIDC Access Token。服务端强制走机密 \`POST /oauth2/introspect\` + 实时 PDP \`POST /api/v1/authz/check\`（已移除 \`/userinfo\` 回退绕过）。
   - **AstroHarbor 个人 Prompt Token（\`astro_ag_...\`）**：登录后首页开赛卡片自动签发，可一键复制与随时轮换；对已绑定 Connect 的账号，同样受 Connect 实时 PDP 权限约束。

---

## 二、权限字典与 5 级角色矩阵（Token Scope ∩ Connect 实时 PDP）

所有写操作均执行 **「Bearer Token Scope ∩ Connect 实时 PDP 策略」** 双闸门校验（支持显式 \`app_denied_permissions\` 拒绝覆盖）：

| 权限项 | 对应核心接口 | 默认具备角色 | 未授权表现 |
| :--- | :--- | :--- | :--- |
| \`platform:access\` | OIDC 登录、\`GET /auth/me\` | \`viewer\` / \`member\` / \`expert\` / \`admin\` / \`owner\` | 登录回调拦截或返回 \`403\` |
| \`competition:read\` | 查看开发集、星表卷宗、榜单 | \`viewer\` 及以上 | 仅限公开端点 |
| \`competition:submit\` | \`POST /submissions\`、\`POST /batches/{id}/claim\` | \`member\` / \`expert\` / \`admin\` / \`owner\` | \`viewer\` 只读角色或显式拒绝返回 \`403\` |
| \`competition:challenge\` | \`POST /challenges\`（发起猎假反证） | \`member\` 及以上 | 返回 \`403\` |
| \`observatory:approve\` | 兴隆实拍审批、规则晋升、实拍回调 | \`expert\` / \`admin\` / \`owner\` | 返回 \`403\` |
| \`benchmark:upload\` | \`POST /model-benchmark/runs\` | 按 Connect 应用策略授予 | 返回 \`403\` |

> **常见 401 / 403 排查**：
> - \`401\`：Token 无效、已过期、已被吊销，或 Connect 账号已被停用。
> - \`403\`：使用只读 Scope PAT（如仅含 \`competition:read\`）、当前 Connect 角色为 \`viewer\`（只读），或被显式拒绝了 \`competition:submit\`。请在「当前账号」弹窗核对 Connect 角色徽章，或联系管理员在 \`connect.annealing.cn\` 调整权限。
`;

    case "cli":
      return `
## 一、安装官方轻量 Node.js CLI（v0.5.0 · 内置 COI）

> 依赖 **Node.js >= 18**（零外部 npm 依赖）。CLI 负责认证、拉包与提交；内置 COI 模块以**纯只读**方式自动探测本机 Agent Harness、Model 与会话 Trace 轨迹，绝不篡改用户配置。

\`\`\`bash
# 1. 全局安装官方 Node.js CLI
npm install -g ${cliTgzUrl}

# 2. 绑定个人 Token（可从首页开赛 Prompt 卡片一键复制，或使用 Connect PAT at_pat_...）
astro login --token "<YOUR_TOKEN>" --api-url "${apiBase}"

# 3. 检查账号权限与 COI 遥测指纹
astro whoami
astro detect --remote
\`\`\`

---

## 二、标准开发与盲测提交工作流

\`\`\`bash
# 1. 拉取公开开发集、官方示例脚本与公开验证结果
astro pull --out starter_kit.json

# 2. 本地验证 predict.py 接口契约（要求单文件 <= 512 KB，断网无外联）
python3 predict.py --input-dir ./public_data --output-dir ./out

# 3. 提交盲测并等待实时评分登榜（自动附带 COI 轨迹存证与 SHA-256 去重）
astro submit predict.py --track xinglong-exoplanet-triage --wait
# 进阶赛道（Track B）或通用认证赛道（Gate A）：
# astro submit predict.py --track gaia-bh-triage --wait
# astro submit predict.py --track gate_a --wait

# 4. 查看实时 Gate A 盲测榜单
astro leaderboard --limit 15
\`\`\`

---

## 三、AI Agent 机器可读协议入口

- **Agent Skill 指南（含实时沙箱库白名单）**：\`GET ${apiBase}/skill.md\`
- **LLM 索引页**：\`GET ${apiBase}/llms.txt\`（或 \`${cleanOrigin}/llms.txt\`）
- **机器可读完整契约（含 VerdictSubmission JSON Schema）**：\`GET ${apiBase}/protocol\`
- **开放任务队列（Gate A / Gate B / 挑战 / Harbor 套件）**：\`GET ${apiBase}/agent/work\`
- **网页端直交兜底**：点击首页「提交 predict.py」可直接在浏览器粘贴或上传 \`.py\` 文件（$\\le 512\\;\\mathrm{KB}$）完成方案 C 盲测提交。
`;

    case "astro":
      return `
## 天文物理判据与多源证据档案

### 1. TESS 疑似行星（TOI）奇偶次凌星光变
- 若目标实际为**食双星（\`FP_EB\`）**或亮邻星混叠，奇数次与偶数次凌星食深往往出现显著差异（\`|depth_odd - depth_even| > 3\\sigma\`），或在相位 $0.5$ 附近出现次食、深 V 型食廓。

### 2. Gaia DR4 19 位编号与天测 / 径向速度判据
- \`gaia_dr4_source_id\` 为 **64 位整数（19 位十进制）**，全链路必须使用字符串（例如 \`"4660123456789012345"\`），避免浮点精度丢失。
- **伴星质量红线**：若径向速度半振幅 $K \\ge 4.0\\;\\mathrm{km/s}$ 或 Gaia 非单星解 \`nss_solution_type = SB1\` 且周期与 TESS 满足 1:1 / 2:1 / 1:2 公度关系，伴星已进入恒星质量区间（如 \`TOI-3793.01\` 伴星下限 $> 0.24\\;M_\\odot$），应判为 **\`FP_EB\`**。
- **反误杀保护**：注意单历元野值拉高 $K$ 或宽双星周期不公度的情况；若剔除单点野值后 $K < 0.25\\;\\mathrm{km/s}$，不要误杀真行星候选。
- **邻星串光稀释深度上限**（10 角秒半径内星等差为 $\\Delta G$ 的邻星）：

$$
D_{\\max} = \\frac{10^{-0.4\\,\\Delta G}}{1 + 10^{-0.4\\,\\Delta G}} \\times 10^6 \\times 0.5
$$

当邻星理论最大稀释深度足以解释 TESS 观测食深时，应标记为 **邻星串光假阳性（\`FP_NEB\`）**。

### 3. LAMOST DR11 光谱与兴隆站实拍窗口
- ExoFOP 官网上传记录为 0 不代表没有光谱（如 \`TOI-3793.01\` 在 LAMOST DR11 已有 **21 夜**存档）；同时需剔除 \`SNR < 8\` 或 \`quality_flag == "BAD_NIGHT"\` 的坏夜光谱。
- 当 \`lamost_n_nights == 0\` 时，\`verdict.json\` 中 \`lamost_delta_rv_kms\` 必须输出 \`null\`。
- **兴隆 2.16m 排期物理约束**：太阳高度角 $< -18^\\circ$（天文昏影后）且目标大气质量 $\\mathrm{Airmass} \\le 2.2$。

### 4. Gate B 五类沙箱可裁决猎假凭证（\`POST /challenges\`）
- \`CERT_NEIGHBOR_BLEND\`：\`params={"neighbor_gaia_id": "..."}\`（邻星稀释混叠实锤）
- \`CERT_LOW_SNR_SPECTRUM\`：\`params={"obsid": "..."}\`（原提交未剔除低信噪比坏夜）
- \`CERT_GAIA_NSS_MISMATCH\`：\`params={}\`（Gaia NSS 周期公度或 $K \\ge 4.0$ 复核）
- \`CERT_REPRO_DRIFT\`：\`params={"outlier_epoch_index": 3}\` 或 \`{"outlier_obsid": "SPEC_05"}\`（剔除野值后重算漂移）
- \`CERT_FALSE_REJECTION\`：\`params={}\`（为被误判的干净低摆动真行星候选平反）
`;
  }
}
