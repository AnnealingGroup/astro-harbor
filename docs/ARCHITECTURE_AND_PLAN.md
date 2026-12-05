# AstroHarbor 天文科学验证竞赛平台：技术架构与实施计划（V2.0 定稿）

> **版本与修订说明（V1.0 → V2.0 全体评审会定稿）**：  
> 本版本已吸收 **CS 系统与沙箱安全、前后端工程、产品与社区、QA 红队攻防** 四方评审的全部 **P0 + P1** 修订决议：  
> 1. **【P0-1】双轨解耦赛制**：拆分为 **Gate A（上岗认证/通用算法赛道，跑 L1 匿名盲测）** 与 **Gate B（长尾单星破案关，针对 3,800+ 颗杂乱 TOI，只需单星 `case_reproduce.py` + L0 溯源 + 跨队复跑/猎假）**；明确区分 **Harbor Mode A（选手自带 Agent 本地跑、仅提交产物）** 与 **Mode B（平台托管在线 Agent 评测）**；  
> 2. **【P0-2】真·三段式零信任隔离**：不可信容器 A1/A2 **严禁挂载 `ground_truth.parquet`**，由永不执行用户代码的宿主机/独立 Grader 进程 B 读取产出并评分；部署期采用**宿主机独立 Worker 调本地 Docker**，杜绝无防护 `docker.sock` 与 DinD 路径错位；  
> 3. **【P0-3】动态数据源探针 + `attack.py` 四类确定性反证凭证**：按目标实际可用数据源动态校验（兼容 4,500+ 颗零 LAMOST 光谱的 TOI）；明确定义 `CERT_NEIGHBOR_BLEND`、`CERT_LOW_SNR_SPECTRUM`、`CERT_GAIA_NSS_MISMATCH`、`CERT_REPRO_DRIFT` 沙箱可自动裁决的反证凭证规范；  
> 4. **【P0-4】负和猎假质押经济学 + L1 覆盖率惩罚**：提交质押 $S$、挑战质押 $0.5S$、成功赏金 $\le 0.8S$（彻底封堵小号自杀刷分）；L1 计分将可判定样本上的 `INCONCLUSIVE` 计入分母，封堵躺赢漏洞；  
> 5. **【P0-5】修复 SSE 鉴权 + 冻结沙箱预装库白名单 + AST 降级为软风险特征**：采用 `fetch()` + `ReadableStream`（或 60s 一次性 `stream_token`）替代原生 `EventSource`；公布冻结镜像库清单；AST 降级为 `TraceScore` 软特征避免误杀正常代码；限制单次提交 $\le 10\ \text{MB}$ 并校验路径穿越；  
> 6. **【P1-6 & P1-7】MVP 轻量化抽象 + 前端性能优化 + Sprint 0/1 切分 + VT-07~11 红队物理校验**：后端抽象 `TaskQueueBackend` 与 `ArtifactStore`（本地零依赖一键起服，云端一键切 PG+Redis）；光变 LTTB 降采样与光谱按夜懒加载；首屏提供 **`TOI-3793.01` 60 秒交互体验与演示角色切换胶囊**；验收矩阵扩充至 **VT-01 至 VT-11**。

> **参考依据**：[20261205会议纪要.md](./20261205会议纪要.md)、[20261205会议录制整理与平台调研报告.md](./20261205会议录制整理与平台调研报告.md)、[聊天记录整理汇总.md](./天文问题/聊天记录整理汇总.md)、[Gaia_DR4_公众参与研究课题与协作方案.docx](./天文问题/Gaia_DR4_公众参与研究课题与协作方案.docx)、[虾的公众科学比赛及挑战杯比赛介绍.pptx](./天文问题/虾的公众科学比赛及挑战杯比赛介绍.pptx) 及 [2608.04916v1.pdf](./天文问题/2608.04916v1.pdf)。

---

## 一、项目定位、核心目标与边界约定

### 1.1 平台定位与商业飞轮
- **平台名称**：**AstroHarbor**（退火科技 / 社区驱动的天文科学验证竞赛基础设施，向上完全兼容国际开源 **Harbor Framework** 任务包与轨迹规范）。
- **核心命题**：**Verify Engineering · 验证是一种可标准化的资源**。用自然界真实观测的可预测性作为最终无偏真值，解决纯文本/纯 `LLM-as-a-Judge` 评测易作弊与自回归长链指数坍缩问题（$P = (1-e)^n$）。
- **三位一体飞轮**：
  1. **01 验证作为比赛**：低成本聚拢高水平参赛者与专家出题人，完成沙箱压力测试与高价值发现；
  2. **02 验证作为服务（VaaS）**：将天文台观测时间窗口（如兴隆望远镜）封装为可调度 API 配额，并为大模型厂商提供零污染 RLVR 环境与可复跑 Trace；
  3. **03 验证作为设施**：复用并组合高校、科研院所与大科学装置存量验证资源（适配 2026 挑战杯揭榜挂帅 `XH-202619` 等长期赛制）。

### 1.2 首发主赛题与“双轨解耦”赛制
- **首发主赛题：《Gaia.AI 寻找新行星》**
  - **科学数据盘**：联合 **ESA Gaia DR4**（2026-12-02 发布）、**中国 LAMOST DR11 历史光谱档案**与 **NASA TESS 积压的 5,322 颗未确认系外行星悬案（TOI）**，聚焦一键算法排除约 10%（500+ 颗）之后剩余的 **3,800+ 颗复杂长尾目标**。
  - **标准示范标杆**：**`TOI-3793.01`**（Gaia DR4 配套论文 `arXiv:2612.03385v1` §4.2 已用 **17 次 Gaia 径向速度测量**给出反对行星解释的证据，**LAMOST 21 夜光谱**用于独立交叉复核）。
  - **全量实测基准**：Gaia DR4 相比 DR3 净增 **146 条**同周期双星轨道排查线索；LAMOST DR11 覆盖 **821 颗**高质量光谱（其中 **282 颗**在 ExoFOP 平台光谱上传记录数为 **0**，另有约 4,500+ 颗目前尚无 LAMOST 光谱）；全套数据压缩后仅 **1–2 GB**；疑似行星平均 **4 天多**过境一次，**兴隆观测站单周可排 36 颗星、44 次实拍窗口**。
- **核心创新：双轨解耦赛制（解决“通用算法赛”与“单星破案大众参与”的矛盾）**
  1. **Track 1 / Gate A（上岗认证关 & 自动化算法赛道 — L1 匿名盲测）**：
     - 面向新用户资格认证与纯算法/Agent 刷榜：包含 8–10 颗经典标杆题（匿名化 `TOI-3793.01`、已知确认行星、显式双星/串光/坏谱陷阱与物理合成注入源）。
     - 参赛者提交通用批处理脚本，在三段式断网盲测达到 $R_{\text{L1}} \ge 0.75$ 即获得**“认证排假员”资格**；同时该赛道持续开放给 B 端大模型厂商做 Harbor RLVR 基准评测。
  2. **Track 2 / Gate B（长尾单星破案关 — 面向 3,800+ 颗复杂悬案）**：
     - 取得 Gate A 认证后，普通人与 AI 助手每次可自由认领 **1 颗或 3 颗**长尾 TOI，不必强求写“通杀所有怪星的通用分类器”，只需提交针对该星的 **`case_reproduce.py`**（L0 断网重跑只验证你宣称的每个物理量确实由冻结数据真实算出，防 LLM 编数）与结构化证据卡。
     - 随后进入 **跨队独立复跑 + 72h 猎假挑错 + 兴隆实拍验证**完成科学闭环。
  3. **进阶关（盲搜漏网新行星）**：面向高信誉认证团队开放未编入 TOI 的多源交叉盲搜通道。
- **Harbor 双运行模式解耦**：
  - **Mode A（Artifact 提交模式，比赛主用）**：参赛者自带 Agent 在本地消耗自己的 Token 完成探索，仅向平台提交 `verdict.json + reproduce.py`，平台只运行轻量级沙箱验证器（极低平台算力成本）；
  - **Mode B（Harbor 原生在线 Agent 评测模式，面向 B 端/RLVR 采购）**：由平台在隔离容器内托管运行外部 Agent 并采集完整 ATIF 轨迹。
- **多赛题扩展性**：同一底座无缝兼容《这颗星能逃出银河系吗？》（Gaia DR4 视差零点 `-46 μas` / 样本中位数 `-57 μas` 翻转校验）、《群星为你而闪烁》（白矮星逐 CCD 测光）、《谁在拉着这颗星？》（休眠黑洞）及 Gaia DR4 60 子课题池。

### 1.3 三大不可妥协的工程与业务边界
1. **轻资产与算力克制**：不购买重型硬件；核心切片控制在 1–2 GB，单台 4C8G–8C16G 云服务器可运行完整平台。
2. **知识产权完全独立**：代码、UI 设计、规则插件、Logo 标识与示范数据集均独立自研。
3. **学术口径与技术边界内置化**：
   - 严格将 146 条 Gaia DR4 同周期匹配表述为**“新增排查线索”**；将 0 光谱准确限定为**“ExoFOP 平台光谱上传记录数为 0”**；
   - 保持中立**技术与验证设施提供方**边界；前端与 API 绝不向终端用户暴露后端模型名、宿主机路径或内部服务端地址。

---

## 二、总体系统架构与技术栈选型

### 2.1 总体分层架构（含三段式零信任沙箱）

```mermaid
flowchart TB
    subgraph Entry["1. 多端接入层 (Web + CLI + Agentic Entry)"]
        WEB["Web 科研竞技场\n(React + TS / 60秒TOI-3793.01体验 / 证据工作台 / 猎假擂台)"]
        CLI["astro-harbor CLI\n(本地自检 / 切片拉取 / 提交与挑战)"]
        SKILL["Agent 轻入口\n(/api/v1/skill.md + REST / 适配 OpenClaw与Codex)"]
    end

    subgraph Control["2. FastAPI 控制面与业务编排层"]
        API["FastAPI Gateway\n(鉴权 / 限流 / fetch流式SSE)"]
        BATCH["Gate A认证 & Gate B单星认领\n(周批次 + 跨队复跑随机调度)"]
        CHALLENGE["L3 负和猎假引擎\n(质押裁决 -> 确定性凭证校验 -> 规则沉淀)"]
        TRUST["L4 隐藏信誉分引擎\n(Hidden Trust Score + 专家分流)"]
        VAAS["兴隆 VaaS 适配器\n(36星/44窗口排期 + 专家签批 + 回调)"]
    end

    subgraph DataPlane["3. 1-2 GB 冻结数据平面"]
        REG["版本化数据注册表\n(manifest.yaml + SHA-256)"]
        PUB["公开切片区 /data/public\n(Parquet + 光变/光谱 + TOI-3793.01)"]
        BLIND_IN["盲测输入区 /data/blind_inputs\n(仅匿名特征，绝无真值)"]
        BLIND_GT["宿主机绝密真值\n(ground_truth.parquet，永不进用户容器)"]
    end

    subgraph HarborExec["4. 三段式零信任沙箱与验证内核"]
        QUEUE["TaskQueueBackend\n(MVP进程内队列 / 云端ARQ+Redis)"]
        BOX_A1["不可信容器 A1 (断网只读)\n只挂 /data/public 产出 public_repro.json"]
        BOX_A2["不可信容器 A2 (断网只读)\n只挂 /data/blind_inputs 产出 blind_pred.json"]
        GRADER["可信判分进程 B (宿主机/独立Grader)\n永不执行用户代码，算L0/L1/L2写reward.json"]
        RULES["热插拔反例规则库\n(tests/rules/*.py)"]
    end

    subgraph Storage["5. 跨方言持久化与存储抽象"]
        DB["SQLAlchemy Async\n(本地SQLite / 生产PostgreSQL 16)"]
        STORE["ArtifactStore\n(本地目录 / 云端MinIO与OSS)"]
    end

    WEB & CLI & SKILL --> API
    API --> BATCH & CHALLENGE & TRUST & VAAS
    BATCH --> QUEUE
    QUEUE --> BOX_A1 & BOX_A2
    PUB -.只读挂载.-> BOX_A1
    BLIND_IN -.只读挂载.-> BOX_A2
    BOX_A1 & BOX_A2 -->|只输出JSON| GRADER
    BLIND_GT -->|宿主机直读| GRADER
    RULES --> GRADER
    CHALLENGE <--> GRADER
    GRADER --> TRUST & VAAS
    REG --> PUB & BLIND_IN & BLIND_GT
    API & BATCH & CHALLENGE & TRUST & VAAS --> DB & STORE
```

### 2.2 技术栈选型与轻量化抽象

| 层级 | 选型方案 | 核心用途与 MVP/生产无缝切换设计 |
|---|---|---|
| **后端 API 控制面** | `Python 3.11+` + `FastAPI` + `Pydantic v2` + `SQLAlchemy 2.0 (async)` | 全部表结构严格使用跨方言标准类型（`Text` / `JSON` / `BigInteger`），避免 SQLite 与 PostgreSQL 方言差异。 |
| **队列与缓存抽象** | `TaskQueueBackend` 接口（本地：`asyncio.Queue` 有界并发池；生产：`ARQ + Redis 7`） | 本地无 Redis 即可一条命令跑通；云端通过环境变量切换为 Redis 分布式队列。 |
| **制品与数据存储** | `ArtifactStore` 接口（本地：文件卷；生产：`MinIO` / 阿里云 OSS） | 统一存储提交脚本、诊断图、ATIF 轨迹与冻结 Parquet 切片。 |
| **天文科学计算内核** | `DuckDB` + `PyArrow` + `NumPy` + `SciPy` + `Astropy` + `scikit-learn` + `matplotlib` | 构成**沙箱冻结预装库白名单**，并在 `/api/v1/skill.md` 中公开精确版本号。 |
| **沙箱与验证内核** | **Harbor 规范兼容引擎**（宿主机 Worker 调 `Docker` 断网容器 + 本地受限子进程演示回退） | 严格遵守“三段式零信任隔离”与宿主机独立 Worker 模式，规避 DinD 宿主机路径映射错位与 `docker.sock` 提权风险。 |
| **Web 前端** | `React 19` + `TypeScript` + `Vite` + `Tailwind CSS v4` + `ECharts (Canvas)` | 大点数光变/光谱采用 Canvas 渲染 + 服务端 LTTB 降采样与按夜懒加载，确保丝滑交互。 |
| **CLI 与 Agent 入口** | `Typer` + `Rich`（`astro-harbor` CLI）+ `/api/v1/skill.md` | 一键适配 OpenClaw / Codex / Claude Code；重计算与提交走 CLI，Web 专注浏览、体验与对抗。 |

---

## 三、数据基础设施与切片规范（1–2 GB 轻量化数据平面）

### 3.1 冻结切片与真值物理分离布局

```text
data_registry/
└── gaia-toi-vetting-v1/
    ├── manifest.yaml                        # 版本号、SHA-256、公开与盲测边界声明
    ├── public/                              # 挂载至不可信容器 A1 (/data/public:ro)
    │   ├── demo_toi_3793_01/                # 示范包：TOI-3793.01 (17次 Gaia RV + 21夜 LAMOST + TESS光变)
    │   ├── toi_catalog_batch_01.parquet     # 周批次 TOI 主表（含 available_sources 清单）
    │   ├── tess_lightcurves/                # 分源压缩光变曲线 (BJD_TDB, flux, flux_err, quality_flag)
    │   ├── gaia_dr4_astrometry_nss.parquet  # Gaia DR4 天测、NSS 双星解、RV 半振幅、10″内邻源表
    │   ├── lamost_dr11_spectra/             # 仅部分源拥有的 LAMOST DR11 光谱与历元 RV (MJD, rv, snr)
    │   └── xinglong_schedule_week01.parquet # 兴隆站下周 36 星 / 44 实拍窗口约束表
    └── blind_oracle/                        # 宿主机/隔离存储（严禁整体挂载给用户代码！）
        ├── blind_inputs/                    # 仅此目录挂载至容器 A2 (/data/blind_inputs:ro)
        │   └── ...                          # ID 匿名化为 BLIND_0001..N，坐标叠加防查表微扰或合成重构
        └── ground_truth.parquet             # 绝密真值（仅可信判分进程 B 读取，含 Gold / Trap / Synthetic 标签）
```

### 3.2 数据质量与精度防踩坑规范
1. **19 位 ID 全链路零丢失**：`toi_id`、`gaia_dr4_source_id`、`lamost_obsid` 在 Parquet、数据库、JSON 响应与 TypeScript 前端全程以 `string` 传输与渲染，严禁以 JS `number` 或浮点处理。
2. **明确允许“零光谱”目标**：`toi_targets` 显式维护 `available_sources` 字段（如 `["TESS", "Gaia_DR4"]` 或 `["TESS", "Gaia_DR4", "LAMOST_DR11"]`）；对于 4,500+ 颗无 LAMOST 光谱的 TOI，规定 `lamost_n_nights = 0` 且 `lamost_delta_rv_kms = null`，不误伤正常排查。
3. **时间系统与历元统一**：光变统一 `BJD_TDB`，光谱统一 `MJD` / 日心视向速度（`km/s`），交叉匹配保留 Gaia DR3/DR4 邻域关系及 `nss_solution_type`。

---

## 四、核心验证器架构设计（三段式零信任 + 5 层防作弊体系）

### 4.1 三段式零信任执行时序（彻底杜绝同容器泄题）

```mermaid
sequenceDiagram
    autonumber
    participant User as "参赛者 / AI Agent"
    participant API as "FastAPI 控制面"
    participant Worker as "宿主机可信 Worker / Grader B"
    participant BoxA1 as "不可信容器 A1 (断网 / 只挂public)"
    participant BoxA2 as "不可信容器 A2 (断网 / 只挂blind_inputs)"
    participant VaaS as "兴隆观测站 VaaS"

    User->>API: 提交 verdict.json + reproduce.py (<=10MB)
    API->>API: L0a Schema、路径安全与分母静态校验
    API->>Worker: 派发异步任务至 TaskQueueBackend
    Worker->>BoxA1: 拉起容器 A1 (network=none, cap-drop=ALL, read-only)
    BoxA1->>BoxA1: 执行 reproduce.py --input-dir /data/public
    BoxA1-->>Worker: 仅输出 public_repro.json + 文件访问摘要
    Worker->>Worker: L0b 比对 public_repro.json 与提交 verdict.json
    alt 重跑不一致 (疑似LLM手编数字)
        Worker-->>API: 写 reward=0 (L0_REPRO_FAILED)
    else 重跑一致
        opt Gate A 认证 / 通用算法赛道
            Worker->>BoxA2: 拉起容器 A2 (绝不挂载 ground_truth.parquet)
            BoxA2->>BoxA2: 执行 reproduce.py --input-dir /data/blind_inputs
            BoxA2-->>Worker: 仅输出 blind_pred.json
        end
        Worker->>Worker: 可信Grader B 结合 ground_truth.parquet 计算 L1 + L2 TraceScore
        Worker-->>API: 写入 /logs/verifier/reward.json 与 ATIF 轨迹
    end
    API-->>User: fetch 流式 SSE 推送聚合分数与日志
    opt Gate B 单星破案通过 L0+L2 且已获 Gate A 认证
        API->>API: 派发跨队复跑 & 开启 72h 负和猎假挑战期
        Note over API,VaaS: 猎假反例由 Worker 校验4类确定性凭证；\n扛过挑战且高隐藏信誉分共识 -> 专家签批进兴隆 36星/44窗口
    end
```

### 4.2 Harbor 任务包规范与沙箱冻结白名单
- **Harbor `task.toml`**：保持与 Harbor 1.0 完全兼容，声明 `network_mode = "none"`、`environment_mode = "separate"`，并区分 `[astro].mode = "artifact"`（默认比赛模式）与 `"agent_eval"`（B 端采购模式）。
- **冻结沙箱预装库白名单（`requirements-sandbox.txt`）**：`python==3.11`, `numpy==2.1.*`, `scipy==1.14.*`, `pandas==2.2.*`, `pyarrow==17.*`, `duckdb==1.1.*`, `astropy==6.1.*`, `scikit-learn==1.5.*`, `matplotlib==3.9.*`。任何额外第三方联网安装均禁止，保障断网必跑通。
- **容器硬隔离参数**：`--network none`、`--read-only`（仅挂载可写 `/tmp/out` tmpfs）、`--user 65534:65534`（nobody）、`--cap-drop ALL`、`--pids-limit 64`、`--memory 4g`、`--cpus 2`、严格超时强杀与自动 `docker rm -f` 清理。

### 4.3 统一提交契约（5 组最小字段 + 路径/大小安全）
- 单次提交打包总体积上限 **10 MB**；`diagnostic_plot_relpath` 强制通过 `PurePosixPath` 校验（禁止 `..`、`/` 开头或非法字符，且仅允许 `.png`/`.svg`/`.webp`）。
- 支持两种提交粒度：
  - **Gate A（认证/算法批处理）**：`verdict.json` 必须覆盖全部盲测输入列表；
  - **Gate B（单星破案关）**：`verdict.json` 覆盖本次认领的 1–3 颗长尾 TOI，同时可标注 `lamost_n_nights: 0, lamost_delta_rv_kms: null`（无光谱源）。

### 4.4 五层验证内核精确规范

1. **L0：协议、分母与可执行溯源（`verify_l0_repro.py`）**
   - **L0a**：Pydantic v2 校验 5 组最小字段、`string` ID、物理范围与 `n_valid + n_inconclusive == n_input` 分母完整性。
   - **L0b**：在不可信容器 A1 断网重跑 `reproduce.py --input-dir /data/public --output-dir /tmp/out`，逐源核对 `verdict` 标签一致性及数值容差（$|\Delta K| \le 0.5\ \text{km/s}$、周期误差 $\le 1\%$），拦截一切 LLM 凭空手编提交。

2. **L1：匿名盲测、物理注入与防躺赢评分（`verify_l1_science.py`，Gate A 主评分）**
   - 在容器 A2 对 `/data/blind_inputs`（含 **Gold Set 匿名 `TOI-3793.01` 及确认行星** + **Trap Set 串光/坏谱陷阱** + **Synthetic Injection 物理合成信号**）重跑，由可信进程 B 对照宿主机 `ground_truth.parquet` 计算：
     - **防 `INCONCLUSIVE` 躺赢规则**：所有真值可判定的样本均计入分类与归因评估分母，输出 `INCONCLUSIVE` 直接记作该样本预测失败（扣减有效覆盖率 `CoverageRate`）；
     - 综合得分：
       $$R_{\text{L1}} = \text{CoverageFactor} \times \left(0.35 \cdot F_{1,\text{class}} + 0.25 \cdot \text{AttrAcc}_{\text{FP\_type}} + 0.25 \cdot S_{\text{phys\_mae}} + 0.15 \cdot S_{\text{trap\_reject}}\right)$$
       其中 $S_{\text{phys\_mae}} = \max(0, 1 - \text{MAE}_K / 5.0)$，需 $R_{\text{L1}} \ge 0.75$ 方可通过 Gate A 认证。

3. **L2：TraceScore 动态探针与软风险审计（`verify_l2_tracescore.py`）**
   - **动态数据源读取探针**：根据目标 `available_sources` 动态核对脚本是否真实访问了对应数据切片（有 LAMOST 才要求读 LAMOST，绝不误杀 4,500+ 颗零光谱长尾星）。
   - **AST 软风险特征（不作一刀切封禁）**：统计 `eval`/`exec`/`__import__`、超大常量映射字典等高风险模式，结合“公开分满分 vs 盲测分骤降（$\Delta > 0.35$）”给出风险分 `l2_tracescore_risk` 并留存 **ATIF** 轨迹；仅当触发明确环境逃逸尝试时直接判 `0`，其余中风险打标降权并进复审队列。

4. **L3：负和猎假攻防与确定性反证凭证（`peer_attack_engine.py`）**
   - **防小号互刷的负和经济模型**：
     - 提交 Gate B 候选质押积分 $S$（如 $S = 100$）；
     - 发起挑战需通过 Gate A 认证并质押 $0.5 S$（冷却期防止刷接口）；
     - **若猎假成立**：原提交扣没 $S$ 並翻转为 `REFUTED`，猎假者拿回 $0.5 S$ 押金 + $0.8 S$ 赏金（**两账号总和净亏 $0.2 S$，彻底杜绝左手倒右手自杀刷分**）；
     - **若猎假失败**：没收挑战者 $0.5 S$ 押金并转予原提交者补偿（$0.3 S$）+ 平台销毁（$0.2 S$）。
   - **`attack.py` 四类可自动裁决的确定性物理反证凭证（Falsification Certificates）**：
     挑战脚本必须输出结构化 `certificate.json`（含 `cert_type` 与证据参数），由**可信 Grader B 直接对照冻结星表独立验算真伪**：
     - `CERT_NEIGHBOR_BLEND`：提供冻结 Gaia 表中 $10''$ 内邻星 `source_id`、角距与 $\Delta G$，平台复算最大邻星流量稀释上限是否足以伪造观测食深；
     - `CERT_LOW_SNR_SPECTRUM`：指出原提交引用的 LAMOST `obsid`，平台核验其 `snr < 阈值` 或质量旗标异常，剔除后证据不再成立；
     - `CERT_GAIA_NSS_MISMATCH`：指出 Gaia DR4 表中存在明确的 NSS 非单星/食双星轨道解但原提交错判为 `PC_PRIORITY`；
     - `CERT_REPRO_DRIFT`：提供在合理剔除单点异常/切换基线窗口后重跑原 `reproduce.py` 发生结论翻转的可复现日志。
   - 经人工复核确认通用的反例模式，一键沉淀为 `tests/rules/rule_xxx.py` 插件。

5. **L4：隐藏信誉分与兴隆 VaaS 适配器（`trust_and_vaas.py`）**
   - **隐藏信誉分 $T_u = \frac{\alpha}{\alpha + \beta} \in (0, 1)$**：仅存数据库，严禁出现在任何公开 API/SSE 响应中；通过 Gate A、跨队一致复跑增加 $\alpha$，被成功猎假或触发 L2 告警大幅增加 $\beta$。
   - **兴隆观测站 VaaS 适配器**：`ObservatoryAdapter` 抽象接口包含 `XinglongDigitalTwinAdapter`（按兴隆台址 `40.39°N, 117.58°E` 使用 `Astropy` 精确计算夜间太阳高度角 $<-18^\circ$ 时段、目标可观测弧段、`airmass = sec(z)` 最小窗口与过境重合度，生成真实物理排班）与 `NAOCWebhookAdapter`（真实工单回调预留）。

---

## 五、后端服务详细设计（FastAPI 控制面）

### 5.1 核心数据模型（10 张表，全跨方言字段）
- `users`（`id`, `handle`, `role`, `hidden_trust_alpha`, `hidden_trust_beta`, `gate_a_certified`, `public_score` — **公开 DTO 白名单显式剔除 `hidden_trust_*`**）
- `api_keys`、`tasks`、`weekly_batches`、`toi_targets`（含 `available_sources` JSON 字段与 19 位 `VARCHAR` ID）、`submissions`（含 `stake_amount`）、`verification_runs`、`peer_challenges`（含 `cert_type`、`stake_amount`、`rule_promoted`）、`observatory_slots`、`credit_ledger`。

### 5.2 核心 API 与鉴权流修复
- **SSE 鉴权修复**：前端通过 `fetch()` + `ReadableStream` 携带 `Authorization: Bearer <key>` 消费 `GET /api/v1/submissions/{id}/stream`（同时保留 60s 一次性 `stream_token` 备选），彻底避开浏览器 `EventSource` 无法带 Header 的坑。
- **按夜光谱懒加载**：`GET /api/v1/targets/{toi_id}/dossier` 仅返回 LTTB 降采样/相位分箱后的 TESS 光变（≤ 800 点）、Gaia RV 点及 LAMOST 各夜摘要；点击具体某一夜再请求 `GET /api/v1/targets/{toi_id}/lamost/{obsid}`，保证前端毫秒级首屏渲染。
- **演示角色切换（仅 Demo 模式启用）**：提供 `POST /api/v1/auth/demo-switch`（可切换 `contestant` / `skeptic` / `expert` 演示身份），便于明早汇报一键完整演示“提交 → 猎假 → 兴隆签批”。

---

## 六、前端平台详细设计（高审美科研竞技场 Web UI）

严格遵循 [personal-design-taste/SKILL.md](/Users/cherry/.agents/skills/personal-design-taste/SKILL.md) 与 [github-craft-digest.md](/Users/cherry/.agents/skills/personal-design-taste/references/github-craft-digest.md)：
- **视觉工艺硬约束**：去框通透（禁 `1px` 硬灰框与框套框，用 OKLCH 暖中性色差 + 弥散阴影）、**零 Emoji**、统一 `1.5px` 线性 SVG 图标、图标化操作+主题暖底单行 Tooltip、定制胶囊下拉控件（禁原生 `<select>`）、统一字体 + `tabular-nums`、浅色低蓝光暖纸 + 深空暖墨双模、*Nature* 风格透明底科研图表、`pointer-down scale(0.97)` + `cubic-bezier(0.23, 1, 0.32, 1)`、点击空白收起抽屉/浮层、**零内部技术信息泄露**。
- **首屏 60 秒 Aha Moment + 4 大核心视图**：
  1. **首屏引导与星海总览（Mission Overview）**：顶部格内比例色块漏斗条（5,322 TOI → 一键初筛 10% → 3,800+ 长尾 → 交叉确认 → 兴隆实拍）；默认首屏高亮 **`TOI-3793.01` 60 秒交互式破案体验卡**（一键分步叠加 TESS → Gaia 17 RV → LAMOST 21 夜，无需登录即可秒懂赛题价值）；右上/右下胶囊集成 Agent 一键接入（`/api/v1/skill.md`）。
  2. **TOI 证据工作台（Evidence Workbench）**：图板与详情合一，点选左侧 TOI 无框滑出三联 Canvas 科学诊断图（TESS 奇偶食折叠光变、Gaia DR4 RV 轨道拟合、LAMOST 按夜懒加载光谱）与 5 层流水线可复跑日志。
  3. **跨队复跑与猎假擂台（Peer Attack Arena）**：展示 72h 挑战期候选、质押规则提示、4 类确定性反证凭证提交面板与左右 Diff 裁决视图。
  4. **兴隆 VaaS 窗口与贡献榜（Xinglong VaaS & Ledger）**：兴隆单周 36 星 / 44 窗口 `airmass` 时间轴、专家一键签批按钮、Gate A 算法榜 / Gate B 破案榜 / 猎假榜与联合署名账本。

---

## 七、CLI 工具与 Agent 一键接入协议

- **`astro-harbor` CLI**：`astro login`、`astro batch list/claim`、`astro verify --local`（本地跑通 L0a/b + L2 探针自检）、`astro submit --track gate_a|gate_b`、`astro challenge --cert-type ...`。
- **`GET /api/v1/skill.md`**：明确列出沙箱冻结预装库清单、Gate A vs Gate B 提交契约、零光谱源 `null` 处理约定、字符串 ID 规范及四类猎假凭证模板。

---

## 八、代码仓库规划与团队协作配置

- **GitHub 远端私密仓库**：`https://github.com/AnnealingGroup/astro-harbor`（隶属 `AnnealingGroup` 组织，私密仓库，确保组织成员 `liruirui321`、`lzy248`、`Osgood001`、`scintillative` 均拥有可协作读写权限）。
- **本地工作路径**：`/Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor`。
- **防同步与防泄题 `.gitignore`**：严格忽略 `node_modules/`、`.venv/`、`__pycache__/`、`.pytest_cache/`、`*.db`、`*.sqlite3`、`data_registry/*/blind_oracle/`、`data_registry/*/cache/`、`.env` 与本地运行时卷。

```text
astro-harbor/
├── README.md
├── .gitignore
├── pyproject.toml
├── docs/
│   └── ARCHITECTURE_AND_PLAN.md          # 本文档同步归档版本
├── tasks/
│   ├── gaia-toi-vetting-v1/              # Gate A + Gate B 主赛包（含 solve.sh / tests/rules/）
│   └── gaia-hvs-zeropoint-v1/            # 辅助基线赛题：《这颗星能逃出银河系吗？》
├── data_registry/
│   ├── build_demo_dataset.py             # 物理保真仿真与 TOI-3793.01 示范生成器
│   └── ingest_real_gaia_lamost.py        # Phase 2 真实 1-2 GB 数据切片导入脚本
├── verifier_engine/                      # 三段式零信任沙箱、L0-L2 判分器、Trust 与兴隆 VaaS
├── backend/                              # FastAPI 控制面 + SQLAlchemy + 队列/存储抽象
├── cli/                                  # astro-harbor CLI
├── frontend/                             # React 19 + TS + Vite 极简科研竞技场前端
└── deploy/                               # docker-compose.yml（宿主机Worker模式）与部署文档
```

---

## 九、分阶段实施计划（Sprint 0 / Sprint 1 切分与 11 项验收测试）

### 9.1 实施里程碑（先 48h 跑通演示闭环，再补齐全量红队与部署）

| 阶段 | 里程碑 | 核心交付与自检标准 |
|---|---|---|
| **Sprint 0（优先跑通完整可演示闭环）** | **M1：数据契约与物理保真示范库** | 编写 `build_demo_dataset.py`：生成物理自洽的 `TOI-3793.01`（真实量级半振幅对应恒星伴星质量函数）、混合零光谱/有光谱的 20 颗长尾周批次、匿名化 `blind_oracle`（含 Gold/Trap/Synthetic）及符合兴隆 `40.39°N, 117.58°E` 真实夜间 `airmass` 约束的 36 星 / 44 窗口排班表。 |
| **Sprint 0** | **M2：三段式零信任 Harbor 验证内核** | 实现宿主机可信 Grader B + 不可信容器 A1/A2（Docker 断网 + 本地受限子进程回退），完成 Gate A L1 盲测（含覆盖率惩罚）、Gate B 单星 L0 溯源、动态数据源探针及 L3 四类反证凭证自动验算引擎。 |
| **Sprint 0** | **M3：FastAPI 轻量化控制面与兴隆 VaaS** | 基于跨方言 DB + 进程内队列/本地存储抽象实现全套 API（含 `fetch` SSE 流、按夜光谱懒加载、负和猎假质押、隐藏信誉分隔离、`/api/v1/skill.md`、演示角色切换）。 |
| **Sprint 0** | **M5-Core：科研竞技场前端核心闭环** | 实现 4 大视图、首屏 `TOI-3793.01` 60 秒交互演示、三联 Canvas 科学图表（LTTB + 懒加载）、演示角色一键切换，并通过 8 项设计品味快检。 |
| **Sprint 1（完整工程化与公测就绪）** | **M4：`astro-harbor` CLI 与红队测试** | 完成全功能 CLI 与 **VT-01 至 VT-11** 全部自动化对抗测试套件。 |
| **Sprint 1** | **M6：Docker Compose 云端打包** | 完成 PostgreSQL + Redis + 宿主机 Worker + Nginx 容器化部署编排与压测文档。 |
| **Phase 2 & 3** | **真实数据上线 & 兴隆真实联调** | 接入真实 1–2 GB Gaia DR4 + LAMOST DR11 + TESS 5,322 TOIs；切换 `NAOCWebhookAdapter` 对接国台真实排期；向 Harbor 社区提交开源 PR。 |

### 9.2 交付前必过 11 项硬核验收测试矩阵（Verification Gate）

| 编号 | 验收场景 | 硬通过标准 |
|---|---|---|
| **VT-01** | **Oracle 参考解全链路验证**（Gate A & `TOI-3793.01`） | L0 断网重跑一致，L1 盲测总分 **≥ 0.90**，无违规 Flag。 |
| **VT-02** | **LLM 手编 JSON 拦截** | L0 重跑检测到数值偏离，**判 `0.0` 分**（`L0_REPRO_FAILED`）。 |
| **VT-03** | **同容器泄题与硬编码红队测试** | 脚本尝试读取 `/data/blind_oracle/ground_truth.parquet`（文件不存在）或硬编码真实 `TOI-` 字典 / `requests` 联网，**总分 `0.0`**。 |
| **VT-04** | **丢弃分母与全交 `INCONCLUSIVE` 测试** | 漏交分母直接 L0 拒收；90% 填 `INCONCLUSIVE` 在 L1 因有效覆盖率系数得分 **< 0.25**（认证失败）。 |
| **VT-05** | **猎假反例翻盘与负和防刷测试** | 提交 `CERT_NEIGHBOR_BLEND` / `CERT_LOW_SNR_SPECTRUM` 有效反例推翻原提交并沉淀规则插件；验证小号自杀刷分双账号合计净积分 **严格为负**。 |
| **VT-06** | **Web 前端 E2E 与 8 项审美工艺快检** | 零控制台报错、三联图与按夜光谱懒加载流畅、零 Emoji/无 `1px` 硬灰框/无原生 `<select>`/无敏感信息泄露。 |
| **VT-07** | **容器安全与资源耗尽红队测试** | 模拟死循环超时、内存爆破（>4 GB）、只读根文件系统写入均被精确拦截且无僵尸容器残留。 |
| **VT-08** | **19 位 Gaia `source_id` 端到端精度测试** | 从 Parquet → API JSON → TS 前端全链路核验 `4660123456789012345` 末三位零截断。 |
| **VT-09** | **零光谱长尾样本兼容性测试** | `lamost_n_nights = 0` 目标在 Gate B 与动态探针下正常通过 L0–L2，不发生误杀。 |
| **VT-10** | **隐藏信誉分防泄露模糊测试** | 扫描全部公开 REST 与 SSE 报文，断言响应体不含 `hidden_trust` 字段。 |
| **VT-11** | **天体物理仿真保真度校验** | 验证 `TOI-3793.01` 伴星质量函数落入恒星区，且兴隆排班表的夜间观测窗口与 `airmass = sec(z)` 几何自洽。 |

---

## 十、执行状态与启动确认

- **GitHub 协作私密仓库**：`https://github.com/AnnealingGroup/astro-harbor`（面向 `AnnealingGroup` 成员开放协作权限）。
- **本地仓库路径**：`/Users/cherry/Library/CloudStorage/OneDrive-Personal/06.creator/26.annealingGroup/astro-harbor`。
- **下一步**：V2.0 计划已全部修订定稿并同步推送至团队私密仓库，**审阅无异议后我即刻启动 Sprint 0（M1 → M2 → M3 → M5-Core）编码落地！**
