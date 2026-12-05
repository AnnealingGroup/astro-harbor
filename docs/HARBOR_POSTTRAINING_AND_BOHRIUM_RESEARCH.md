# AstroHarbor 赛题严谨性、Harbor Format 后训练改造与玻尔平台借鉴联合调研报告

> **调研团队**：3 路并行专项调研子团队（Bohrium/Playground 竞赛实盘分析师、Harbor Format & RLVR 后训练架构师、天体物理 Benchmark & 反作弊专家）  
> **调研范围**：
> - 深势科技玻尔真实参赛档案：[24.bohr-product-2026-12](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/24.bohr-product-2026-12)（`SUBMISSIONS_LOG.md`、`CANDIDATE_ANALYSIS.md`、`challenges/*`、`dev_tests/*`、`github_repo/*`）与 [25.bohr-other-competitions](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/25.bohr-other-competitions)（`OTHER_COMPETITIONS_LOG.md`、`harness-contests/`、`xas-agent-7d91f6f7/`、`matseg-zero-795bb57c/`），以及本机已安装 `playground` CLI（`0.1.59`）与 `paper2arm-forge/SKILL.md`；
> - AstroHarbor 现有赛题包与验证内核：[tasks/gaia-toi-vetting-v1/](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor/tasks/gaia-toi-vetting-v1)、[verifier_engine/](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor/verifier_engine)、[build_demo_dataset.py](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor/data_registry/build_demo_dataset.py)、[20261205会议纪要.md](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/20261205%E4%BC%9A%E8%AE%AE%E7%BA%AA%E8%A6%81.md)、[聊天记录整理汇总.md](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/%E5%A4%A9%E6%96%87%E9%97%AE%E9%A2%98/%E8%81%8A%E5%A4%A9%E8%AE%B0%E5%BD%95%E6%95%B4%E7%90%86%E6%B1%87%E6%80%BB.md)。

---

## 核心执行摘要（Executive Summary）

如果要把《Gaia.AI 寻找新行星》既做成**经得起天文学家审视的公开赛**，又做成可直接喂给 SkyRL / Verl / Prime-RL 做 **RLVR（可验证奖励强化学习）与 SFT 后训练**的工业级 **Harbor Format 题包**，我们目前必须正视并解决三个层面的关键问题：

1. **工程格式层面**：目前 [tasks/gaia-toi-vetting-v1/](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor/tasks/gaia-toi-vetting-v1) 只是**外貌像 Harbor、内核跑宿主机比赛后端适配器**。直接运行 `harbor run -p tasks/gaia-toi-vetting-v1 -a oracle` 会在 5 处断点直接崩溃（空 `/data/public`、`65534` 只读 `/workspace`、`test.sh` 调不存在的 `verifier_engine` 和容器内禁止的 Docker-in-Docker、以及嵌套非标 `reward.json` + 缺 `reward.txt`）；
2. **后训练范式层面**：20 颗星打包成单一整包题会导致 RLVR 零多样性过拟合、All-or-Nothing 零梯度（$\sigma=0$）、信用分配模糊与单次 3–20 分钟吞吐崩盘；必须拆成 **4 级课程（400+ 道原子/单星/微批次 Harbor 任务）**，每道题 15–75 秒完成，独立写出 `ATIF-v1.6` 轨迹与标准标量奖励；
3. **天体物理与反作弊层面**：我们逐行查出了现有 Demo 数据、Oracle 脚本和裁判代码里 **7 个可直接被 RL Agent 白嫖或科学失真的高危漏洞**（例如 `CERT_REPRO_DRIFT` 轻信自报漂移、见亮邻星不分青红皂白直接判 `FP_NEB`、见 `nss_solution_type != NONE` 直接判 `FP_EB` 误杀宽双星真行星、`oracle_reproduce.py` 用目录预设深度算 SNR 而非实测光变、`duckdb` 触发动探针误杀等），同时必须通过**天球 $SO(3)$ 旋转 + 时间零点/视向速度平移 + ID 脱敏 + 真安静星半合成物理注入**彻底防死大模型记忆泄题。

---

## 第一部分：深势科技玻尔（Bohrium / Playground）真实竞赛架构剖析与正反经验

基于本机存档中 **53 个玻尔 AI 产品挑战赛赛题** 及 **XAS-Agent / MatSeg-Zero / Harness Arena / SciMaster** 等多类科学赛题的实战日志（`SUBMISSIONS_LOG.md`、`OTHER_COMPETITIONS_LOG.md`、`paper2arm-forge/SKILL.md`），提炼出可直接复用与必须避坑的真实规律：

### 1.1 玻尔 CLI 与提交流程架构对照

| 维度 | 玻尔 `playground` + `bohr/wenyon` + `harbor` 真实形态 | 优缺点实测反馈 | AstroHarbor 应采取的升级做法 |
| :--- | :--- | :--- | :--- |
| **账号鉴权** | 割裂为双账号体系：`playground auth`（`~/.config/playground/credentials.env`）与 `bohr auth` Vouch（`~/.vouch/state.json`） | `OTHER_COMPETITIONS_LOG.md` 多次记录外部分享数据集报错 `404 [dataset_not_found]`，双登录心智负担极重 | **统一单账号 Token 体系**：Web / `astro` CLI / Agent Skill 共用同一套 `User` + `ApiKey`（`astro register / login / whoami / keys`） |
| **本地预检与试跑** | 极佳的“免费 3 级阶梯”：`check_source.py` AST 静态拦截 + `selftest_harbor.py` 本地回环自测 + `submit --dry-run` 校包 | 极大减少试错浪费竞赛次数；`xas-agent` 还区分了 `smoke`（1 样本）与 `coverage`（9 样本全覆盖） | 将 `astro verify` 从单纯 L0 Schema 升级为 **AST 合规 + Smoke 测试 + Coverage 全路径自检** |
| **打包格式** | 标准 `ARM ZIP (v1.1)` + 4 类载荷（Skill 包 / 离线推理代码+权重 / 训练数据集 / Agent 镜像指针） | 已知缺陷：`playground submit` 无条件强求 `--trace`，导致 Harness 赛被迫写 2 行 `placeholder-trace.jsonl`；且会重复复制 `outputs/` 到 `results/` 使包体积膨胀 2–3 倍 | **按赛道解耦轨迹采集**：算法代码赛道在服务端沙箱自动抓取 `ATIF-v1.6` 轨迹，不强迫手写假 trace；上传包只存单份载荷 |
| **题目下发与权限边界** | `paper2arm-forge` 严格划分 3 级可见性：`public_agent_visible`（题面+`environment/`）、`trusted_runtime`（`task.toml`）、`hidden_grading`（`tests/`+`solution/`）；预构建镜像以 `@sha256` 锁死在 `task.toml`，**禁止题目内自写 Dockerfile** | 正例极其清晰；反例是 S04/S06 赛题 `resources: []` 空白骨架、甚至题面写了 `P01_公开开发案例.docx` 却忘放进公开包 | `astro task preflight` **硬强制检查**：公开包必须含可运行 Smoke + Coverage 样例，`challenge.json` 评分元数据由 `task.toml` 自动派生（消除玻尔全站静态写死 `human_review_only` 的平台 Bug） |
| **评分与仲裁鲁棒性** | ① **XAS-Agent**：每条预测绑定 `input/predictions` SHA-256 与物理证据账本，内置独立物理前向重放，LLM 裁判挂掉时自动降级为 `numeric_only_pending_llm_regrade`；<br>② **MatSeg-Zero**：分段线性显示校准把聚集在 `0.15–0.35` 的 AP50 映射到 `0–100`，后端保留原始 `metrics.ap50`；<br>③ **Harness Arena**：运行时注入单次限额动态网关密钥 + 模型白名单 + `X-Request-ID` 幂等计费 | 反例：`SUBMISSIONS_LOG.md` 记录大量任务跑完却死锁在 `needs_review`、`JudgeUnavailable` 报错或排队 `1085` 位 | **物理确定性评分永远作为主权重且独立结算**，即使有辅助 LLM 评审也绝不阻塞榜单；平台自身异常自动设置 `countsTowardQuota=false` 不扣选手额度 |

---

## 第二部分：Harbor Format 合规全量审计与 RLVR 拆分方案

### 2.1 `tasks/gaia-toi-vetting-v1/` 与官方 Harbor Standard 逐项合规审计表

| 模块 / 契约 | 官方 `harbor-framework/harbor` 与 RLVR 标准要求 | 当前实现与精确位置 | 结论 | 直接运行 `harbor run` / SkyRL 的报错后果 |
| :--- | :--- | :--- | :---: | :--- |
| **`task.toml` 顶层结构** | 仅允许 `version`, `[metadata]`, `[verifier]`, `[agent]`, `[environment]`, `[solution]`；领域字段需放入 `[metadata]` | `task.toml:26-32` 定义非标顶层 `[astro]` 表；`[verifier]` 含非标 `environment_mode`/`cpus`；`agent.timeout_sec=1800` | **FAIL** | Pydantic `TaskConfig` 严格校验失败；30 分钟超时在 GRPO 同步批次中造成严重长尾拖慢 |
| **`environment/Dockerfile` 与数据自包含** | 题目输入数据必须 `COPY` 进容器只读目录；`/workspace` 必须可写 | `Dockerfile:12-14` 只建了**空目录** `/data/public` 与 `/data/blind_inputs`，且切到 `USER 65534:65534` 但 `/workspace` 归 `root:root (0755)` | **CRITICAL FAIL** | Oracle 与所有 Agent 启动即报 `FileNotFoundError`（空目录）与 `PermissionError`（不可写 `/workspace`） |
| **`instruction.md` 自包含提示词** | 必须写清精确输入路径、Parquet 表名与列名、输出路径及完整 `verdict.json` Schema | `instruction.md:1-17` 更像人类宣传页，缺失 `/data/public` 路径、文件名与 `gaia_rv_semi_amp_kms` 等关键键名 | **CRITICAL FAIL** | Zero-shot Agent 无法猜中 Pydantic 字段名，L0 全灭 |
| **`tests/test.sh` 容器内独立判分** | 由 Harbor 在 Agent 结束后上传至 `/tests`；必须在容器内自洽执行，**严禁调用宿主机模块与 Docker-in-Docker** | `test.sh:5,9-14` 调用不存在于镜像中的 `python3 -m verifier_engine.cli_verify`，且试图 `docker run`（DinD） | **CRITICAL FAIL** | 缺包 `ModuleNotFoundError` + 缺 `/data_registry` + 容器内无 Docker daemon |
| **`/logs/verifier/reward.txt` & `reward.json`** | `reward.txt` 放纯标量浮点；`reward.json` 必须是**扁平纯数值字典** `dict[str, float \| int]`；写完后退出码 `0` | 无 `reward.txt`；`cli_verify.py:28` 把含字符串/布尔/列表/嵌套 `metrics` 的 `RewardReport` 写入 `reward.json`，且未达标时 `exit 1` | **CRITICAL FAIL** | Harbor `VerifierOutput` 解析报错崩溃，RLVR Trainer 无法读取标量奖励 |
| **`solution/solve.sh` 与容器隔离** | 在容器内直接执行并拿到满分 `1.0`；盲测真值只放 `tests/`（Agent 不可见），重跑用户脚本时须降权 `nobody` | 当前仅宿主机 `sandbox.py` 靠挂载隔离；同进程 `_WRAPPER_CODE` 仅 hook `builtins.open` & `pyarrow`，使用预装 **`duckdb`** 会触发动态探针误扣 `-15%` | **FAIL** | 合规使用 `duckdb` 被误伤；`tests/rules/rule_001_low_snr_spectrum.py` 在 `grader.py:337` 实为死代码未调用 |
| **`ATIF` 轨迹格式** | Agent Harness 写标准 **`ATIF-v1.6`** 至 `/logs/agent/trajectory.json`（含每步 `reasoning_content`、`tool_calls`、`observation`、`metrics`） | `grader.py:408-415` 在验证器里自造 `atif/1.0`，`sub_4.json` 无任何多步交互轨迹 | **CRITICAL FAIL** | 无法直接用于 SFT 蒸馏与 GRPO Replay Buffer |

---

### 2.2 为什么必须从“20 星单体整包”拆分为“400+ 道 4 级 RLVR Harbor 数据集”

| 痛点 | 20 星单体整包 | `astro-harbor-toi-rlvr-v1`（4 级课程 400–420 题） |
| :--- | :--- | :--- |
| **策略记忆 vs 泛化** | $G=8\text{–}16$ 采样反复刷同一提示词，几步就背下 20 颗公开星 | 按 `gaia_source_id` 与合成种子严格切分 Train / Val / Test，强制学会通用物理规律 |
| **奖励方差与信用分配** | L0 一处出错全盘 `reward=0`（GRPO 优势函数 $\sigma=0$ 零梯度）；5 种物理技能混成 1 个均值 | **Tier 1 原子物理题（120 题）** 解耦训练单峰技能 + 连续物理分量奖励平滑梯度 |
| **集群吞吐与耗时** | 单次 3–20 分钟，60 条光谱撑爆 32k–80k 上下文 | Tier 1–2 单星任务体积 ~35–80 KB，Rollout **12–25 秒**，判分 **<3 秒** |
| **真·反作弊** | Oracle 自己写了 `_ = pd.read_parquet(spec)` 表演式读取（只读不用） | 去掉预计算 `rv_kms` 列，只有真正读取光谱/光变算对物理量才能拿高分 |

#### 四级课程数据集结构（可直接喂给 `harbor run -p datasets/astro-harbor-toi-rlvr-v1`）

1. **Tier 1 · 原子单源物理技能（120 题，`easy`，90s 超时）**：
   - T1a（30 题）：TESS 奇偶食深、次食探测与质量位掩码清理；
   - T1b（30 题）：Gaia DR4 历元 RV 振幅拟合 $K$、开普勒质量函数 $M_2 \sin i$ 与 NSS 周期公度检验；
   - T1c（30 题）：Gaia 邻星流量稀释上限 + TESS 质心偏移交叉判别；
   - T1d（30 题）：**不提供预计算 `rv_kms` 列**，强制读取 LAMOST 原始一维光谱+逆方差算 SNR、剔除坏夜并做 CCF 求 $\Delta\text{RV}$。
2. **Tier 2 · 单星多源综合判案（200 题，`medium`，180s 超时）**：
   - 五分类完整判断 + **反事实孪生对照**（同一恒星基础光变分别注入 3.5″ 亮邻星无质心偏移的真行星 Diluted PC vs 有质心偏移的 FP_NEB；或宽伴星 $P_{\text{Gaia}}=650\text{ d}$ + 短周期行星 $P_{\text{TESS}}=4.2\text{ d}$ 对抗负对照）。
3. **Tier 3 · 微批次通用脚本泛化（60 题，`hard`，300s 超时 — 对齐比赛 Gate A）**：
   - `/data/public/` 放 5 颗可见星，`/tests/blind_inputs/` 放 8 颗盲测星（容器内 `root -> nobody` 降权隔离运行用户 `reproduce.py`，零 DinD）。
4. **Tier 4 · 长尾疑难与兴隆实拍排期（20–40 题，`hard`，300s 超时）**：
   - SB2 双线光谱、极低信噪比、真 `INCONCLUSIVE` 样本与 Astropy 兴隆月距/Airmass/过境相位调度。

---

## 第三部分：天体物理严谨性深化与 7 大高危作弊漏洞修复（P0–P2）

### 3.1 必须立即修复的 7 个实测代码漏洞（审计结果）

| 编号 | 代码位置 | 漏洞事实 | 如何被白嫖 / 科学失真 | 明确修复指令（P0/P1） |
| :---: | :--- | :--- | :--- | :--- |
| **V1** | [peer_attack.py](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor/verifier_engine/peer_attack.py#L108-L116) | `CERT_REPRO_DRIFT` 直接读取挑战者自己传的 `rv_drift_kms` 与 `flipped_verdict` | 攻击者随便传 `rv_drift_kms: 99`，可 100% 推翻榜上任何真实提交白赚 `+80` 分 | **P0**：禁止信自报参数；要求传入具体 `epoch_id`/`obsid`，由宿主机隔离沙箱实际剔除该点后重跑计算真实漂移 |
| **V2** | [peer_attack.py](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor/verifier_engine/peer_attack.py#L75-L90) | `CERT_LOW_SNR_SPECTRUM` 只查档案里是否存在 `snr < 8` 坏谱，不查原提交是否受其误导 | 即使提交者已正确过滤坏夜，只要档案含坏夜（如 `TOI-4112.01`）就一定被判反证成立 | **P0**：仅当原提交上报的 `lamost_delta_rv_kms` 明显包含了该坏夜且剔除后产生 $\ge 3\text{ km/s}$ 偏移或结论翻转时才裁定成立 |
| **V3** | [oracle_reproduce.py](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor/tasks/gaia-toi-vetting-v1/solution/oracle_reproduce.py#L117) & [peer_attack.py](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor/verifier_engine/peer_attack.py#L67) | 有 `10″` 内亮邻星且理论稀释足就一律判 `FP_NEB`；有 `NSS != NONE` 一律判 `FP_EB` | **科学错误**：现实大量密集天区真行星（Diluted PC）与宽双星主星真行星（$P_{\text{Gaia}} \gg P_{\text{TESS}}$）会被误杀 | **P1**：邻星半径扩至 `63″`（3 个 TESS 像素），联合 **TESS 质心偏移 / 多孔径深度比 / Gaia 历元测光** 才判 `FP_NEB`；NSS 须检验 **周期公度性 + 伴星最小质量 $M_2 \sin i > 13 M_J$** |
| **V4** | [oracle_reproduce.py](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor/tasks/gaia-toi-vetting-v1/solution/oracle_reproduce.py#L58-L94) | ① 用目录 `depth_ppm` 算凌星 SNR，不看真实光变曲线；② 用 `0.5*(max-min)` 估 $K$；③ 读光谱文件直接 `_ = ...` 丢弃 | 喂纯白噪声仍判真行星；单点野值导致 $K$ 爆表；表演式通过 `open` 计数 | **P0/P1**：实测拟合光变深度与奇偶差、使用加权正弦/开普勒拟合求 $K$、删除表演式读取并改为反事实扰动测试 |
| **V5** | [sandbox.py](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor/verifier_engine/sandbox.py#L20-L46) & [grader.py](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor/verifier_engine/grader.py#L323) | 同进程 `builtins.open` hook 可被 `_getframe` 篡改、且 `duckdb` 触发误报；`l2_tracescore_risk` 仅记录不扣分；Box A2 未跑探针 | 合规用 `duckdb` 被误罚 15%，伪造读取完全免罚；生产误回退 subprocess 可拼接路径读取 `blind_oracle` | **P0/P1**：用 **3 重物理反事实扰动探针（抹平凌星 / 注入双星或低 SNR 尖峰 / Gauge 平移不变性）** 取代脆弱文件计数探针 |
| **V6** | [grader.py](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor/verifier_engine/grader.py#L158-L209) | `INCONCLUSIVE` 真实样本直接跳过不计分、可判样本答 `INCONCLUSIVE` 一刀扣分；L1 只检单一 `K` MAE 且目录还预带了 `rv_semi_amp_kms` | RL 最优解永远禁答 `INCONCLUSIVE`、对其余物理列全填 `0.0` 仅抄 `K` 列即可拿高分 | **P1**：删去预派生 `rv_semi_amp_kms` 与 `dr4_dr3_new_clue` 泄密列；引入成本敏感矩阵 + 对数多物理向量 + Brier 校准分 |
| **V7** | [cli_verify.py](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor/verifier_engine/cli_verify.py#L22-L29) | 未传 `expected_batch_ids` 且 Gate B 无物理自洽检查 | 提交 1 颗星即可绕过全分母检查；自洽胡编可过 Gate B | **P0**：默认从 Catalog Parquet 读全量目标集合校验分母；Gate B 校验物理数值与结论自洽 |

---

### 3.2 真实数据冻结切片与防大模型记忆脱敏方案（Gauge-Invariant Anonymization）

由于 GPT/Claude/Gemini/DeepSeek 预训练语料均可能包含 ExoFOP 列表及 `arXiv:2612.03385` 对 `TOI-3793.01` 的讨论，用于 **Gate A 盲测与 Harbor RLVR 后训练** 的数据集入库前必须经过**四重物理规范不变变换**：

1. **ID 加密映射**：`TOI-*` / `gaia_dr4_source_id` / `obsid` 统一替换为当季不可逆哈希 `CAND_<8hex>`，原始映射只留在宿主机；
2. **天球 $SO(3)$ 刚体旋转**：对目标与全部邻星施加同一秘密随机矩阵 $R \in SO(3)$——精确保持所有角距 `sep_arcsec` 与方位角差不变，同时彻底摧毁 `(RA, Dec)` 反查记忆；
3. **时间零点与速度零点平移（Gauge Shift）**：
   $$t' = t + \Delta t_i,\quad v' = v + \Delta \gamma_i,\quad \lambda' = \lambda \left(1 + \frac{\Delta\gamma_i}{c}\right)$$
   保持所有轨道相位、历元差、半振幅 $K$ 与 LAMOST-Gaia 零点差 $\Delta\gamma_{\text{LAMOST-Gaia}}$ **100% 物理不变**，却使任何按日期或系统速度查表的模型彻底失效；
4. **双轨真值构建**：
   - **真星黄金锚点**：高置信地面 RV/TTV 确认行星 + **2026-12 Gaia DR4 相比 DR3 净增的 146 颗同周期线索时间留出集** + TFOPWG SG1 确认 NEB + LAMOST 实锤 EB；
   - **真实安静星物理半合成注入**：用真实无凌星 TESS 红噪声底图 + Gaia 单星 + LAMOST 光谱模板，前向注入 Mandel-Agol 凌星、真实开普勒偏心 RV（覆盖 $2\text{–}10\text{ km/s}$ 难例区）、物理自洽质心偏移的邻星混叠与 SB2 双线光谱，实现**绝对精确真值 + 零预训练污染 + RLVR 可无限重采样**。

---

## 第四部分：可立即落地的改造路线图（衔接当前线上平台）

1. **P0（1–2 天内完成，消除作弊洞与科学硬伤）**：
   - 修复 [cli_verify.py](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor/verifier_engine/cli_verify.py) 漏传全量目标分母；
   - 修复 [peer_attack.py](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor/verifier_engine/peer_attack.py) 中 `CERT_REPRO_DRIFT` 与 `CERT_LOW_SNR_SPECTRUM` 的白嫖裁决漏洞，新增 `CERT_FALSE_REJECTION` 对称反误杀证书；
   - 修复 `oracle_reproduce.py` 光变实测深度与 RV 拟合逻辑，并删除 `gaia_dr4_astrometry_nss.parquet` 中 `rv_semi_amp_kms` 与 `dr4_dr3_new_clue` 泄密代理列；
   - 让 [grader.py](file:///Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor/verifier_engine/grader.py) 真正接入规则库、放行 `duckdb` 并修正 `reward.txt` + 扁平 `reward.json` 输出。
2. **P1（3–5 天，接入真实 Gaia DR4 / LAMOST DR11 / TESS 冻结包与 Harbor 4 级拆分）**：
   - 实现 `data_registry/ingest_real_gaia_lamost.py`（补齐 TESS 质心/多孔径/DV 表、Gaia DR4 历元测光/未分辨双星指标/63″ 邻星/TCB-TDB 对齐、LAMOST LRS/MRS 零点差与真实分辨率光谱、兴隆月距与过境相位排期）；
   - 按 `base.Dockerfile`（预构建镜像） + 400 道微任务（Tier 1–4）+ `root -> nobody` 容器内降权判分重建 `datasets/astro-harbor-toi-rlvr-v1/`，并用官方 `harbor run -a oracle` 与 `harbor run -a nop` 逐级实跑验收（分别稳定给出 `1.0` 与 `0.0`），原生输出 **`ATIF-v1.6`** 轨迹。
3. **P2（1–2 周，上线 RLVR 反事实物理探针与半合成训练引擎）**：
   - 上线三重反事实扰动探针（P1 抹平凌星、P2 注入双星/坏夜尖峰、P3 Gauge 平移不变性），将真实安静星半合成注入管线接入赛季更新与强化学习闭环。
