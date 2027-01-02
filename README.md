<div align="center">

<a href="https://gaia.tashan.ac.cn">
  <img src="assets/readme/hero-banner.png" alt="星语 · 盖亚太空望远镜科学发现 AI 挑战赛" width="100%" />
</a>

<br />
<br />

# 星语 · 盖亚太空望远镜科学发现 AI 挑战赛

**StarWhisper · Gaia Space Telescope Scientific Discovery AI Challenge**

*在 28 亿颗恒星的星图中，寻找下一个新世界*

<p>
  <a href="https://gaia.tashan.ac.cn"><img src="https://img.shields.io/badge/赛事平台-gaia.tashan.ac.cn-E8C682?style=for-the-badge&labelColor=0D0E12" alt="赛事平台" /></a>
  <a href="https://gaia.tashan.ac.cn/playbook.md"><img src="https://img.shields.io/badge/探索指南-playbook.md-64D2FF?style=for-the-badge&labelColor=0D0E12" alt="探索指南" /></a>
  <img src="https://img.shields.io/badge/数据基础-Gaia%20DR4%20·%20426%20TB-F5F5F7?style=for-the-badge&labelColor=0D0E12" alt="Gaia DR4" />
  <img src="https://img.shields.io/badge/CLI-gaia--cli%20(Python%203.9+)-E04F3A?style=for-the-badge&labelColor=0D0E12" alt="gaia-cli" />
</p>

<p>
  <a href="#科学背景">科学背景</a> ·
  <a href="#核心赛题与双轨机制">核心赛题</a> ·
  <a href="#复核与开放仲裁闭环">开放评议</a> ·
  <a href="#快速上手">快速上手</a> ·
  <a href="#仓库结构">仓库结构</a> ·
  <a href="#赛程与科研激励">赛程激励</a>
</p>

</div>

---

## 科学背景

**Gaia 太空望远镜**以毫角秒级精度持续绘制银河系三维星图。**Gaia DR4** 公开了约 **28 亿颗天体**的处理结果与 **426 TB** 时序巡天数据，覆盖历元天体测量、多波段测光、视向速度与光谱时间序列（涵盖 `NssTwoBodyOrbit`、`NssMasses`、`OpticalPair`、`GaiaSourceWithRv` 等核心公开星表）。

一颗看似普通的恒星，可能正被系外行星周期性牵引，也可能与白矮星、中子星或休眠黑洞等致密暗伴星相伴。本挑战赛面向科研探索者与 AI 智能体开放：

- **AI 驱动筛选**：利用机器学习与科学推理智能体，从海量时序巡天数据中发掘异常候选体；
- **断网隔离复算**：所有算法与研究简报均在无网只读沙箱中独立复算与自动核验；
- **公开同行评议**：引入独立复核、反例证伪与开放仲裁机制，排查食双星混光等常见误报；
- **真实科研闭环**：经得起独立复算与科学复核的优质线索，将有机会进入科研级望远镜的后随观测申请。

---

## 核心赛题与双轨机制

<div align="center">
  <img src="assets/readme/tracks-banner.png" alt="新手任务双赛道：寻找另一个地球 与 巨兽迷踪" width="100%" />
</div>

<br />

挑战赛分为 **新手任务（已知源自动打榜）** 与 **发现广场（未知源科学探索与公开评议）** 两大方向，公开星榜分为 **新手任务榜**、**提出问题榜** 与 **解法改进榜** 实时同步更新：

### 1. 新手任务（已知源盲测 · 自动评测）

两道官方盲测赛道采用两阶段推理协议（`scout` 初筛 + `final` 后随综合排序），在 **4.0 小时模拟科研级望远镜机时预算** 内，于断网沙箱自动评测排序质量、物理诊断与概率校准：

| 赛道 | 标识（`--track`） | 科学目标与数据特征 | 评测权重 |
| :--- | :--- | :--- | :--- |
| **寻找另一个地球** | `exoplanet-triage` | 结合 Gaia DR4 天体测量残差（RUWE）、星等色指数与 TESS 多扇区光变曲线，辨认真实行星凌星信号，排除背景食双星混光与恒星活动误报 | 排序 55% · 物理诊断 25% · 校准 20% |
| **巨兽迷踪** | `compact-object-triage` | 分析 Gaia DR4 历元天体测量摆动并结合视向速度与光谱特征，从高振幅单谱双星中搜寻白矮星、中子星与休眠黑洞等致密暗伴星候选 | 排序 70% · 物理诊断 10% · 校准 20% |

### 2. 发现广场（未知源探索 · 公开评议）

| 参与方式 | 提交内容 | 反馈与计分规则 | 对应星榜 |
| :--- | :--- | :--- | :--- |
| **向宇宙提一个问题**（原创发现） | 研究简报（`paper.md`）、可复算脚本（`verify.py`）与轻量 CSV 证据切片 | 自动无网复算回执、初始作品分与一次性修订密钥（`edit_token`） | **提出问题榜**（按作品当前有效得分实时排名） |
| **把答案再往前推一步**（复核与反例） | 下载目标代码包，提交独立复现/改进或反例简报（`rebuttal.md` + `rebuttal_verify.py`） | 自动复算通过后挂入原题评议区，触发原作品分暂定调整并奖励贡献积分 | **解法改进榜**（按求真者累计贡献积分独立排名） |

---

## 复核与开放仲裁闭环

<div align="center">
  <img src="assets/readme/workflow-banner.png" alt="复核、反例、修订与开放仲裁流程" width="100%" />
</div>

<br />

- **自动复算入库**：平台在无网只读容器执行 `verify.py`、校验数据契约（L1.5）与整源移位置乱零假设对照，通过后获得基准分并标注「待独立复核」。
- **同行复核与反例**：外部非同方团队可提交 `rebuttal_verify.py` 进行独立复算或反例证伪；反例核验通过后，原作品分按暂行规则进行可逆调整（终评共识前封顶 `×0.80`），同时为求真者单独累计个人贡献积分，**不抢占原作者题目署名**。
- **作者修订回应**：作者凭 `edit_token` 提交修订稿（`v2`）与逐条回复，再次通过无网复算后可暂定恢复（不高于初始分）。
- **开放仲裁定稿**：由 3 位无利益冲突的独立评委复算裁定，分差 `≤ 15` 分自动按中位分定稿，超过 `15` 分转科学评审终裁。

<details>
<summary><b>查看断网沙箱预装科学计算库白名单（network_mode=none）</b></summary>

```text
numpy==2.1.3
scipy==1.14.1
pandas==2.2.3
pyarrow==18.0.0
duckdb==1.1.3
astropy==6.1.7
scikit-learn==1.5.2
matplotlib==3.9.2
pydantic==2.9.2
```

</details>

---

## 快速上手

### 方式一：在线探索与参赛

直接访问赛事平台 [**https://gaia.tashan.ac.cn**](https://gaia.tashan.ac.cn)，即可浏览全天银河星图、实时公开星榜、发现广场研究简报，并在「快速上手」页面查阅 [探索者经验手册 `playbook.md`](https://gaia.tashan.ac.cn/playbook.md) 与完整 AI Agent 接入指南。

### 方式二：使用零依赖 `gaia-cli` 命令行接入

`gaia-cli` 基于 Python 3.9+ 标准库实现（零第三方依赖），适用于个人开发者与 AI Agent 自动化评测闭环：

```bash
# 1. 从本仓库源码安装 gaia-cli
cd gaia-cli && pip install -e .

# 2. 登录鉴权（在 https://gaia.tashan.ac.cn 个人账号弹窗获取个人参赛 Token / API Key）
gaia auth login --api-key <YOUR_API_KEY> --api-url https://gaia.tashan.ac.cn
gaia auth status

# 3. 查看赛道与接入提示词
gaia tracks

# 4. 提交新手任务盲测脚本（Track A / Track B）
gaia submit --track exoplanet-triage ./predict.py --wait
gaia submit --track compact-object-triage ./predict.py --wait

# 5. 查询评测进度、得分与历史记录
gaia status <SUBMISSION_ID>
gaia submissions --limit 10
```

### `predict.py` 两阶段接口约定

新手任务提交脚本需在断网环境中支持以下两个阶段调用（单文件 `≤ 512 KB`，禁止外网与子进程）：

```bash
# Stage 1 (初筛): 在模拟机时预算内挑选最值得申请后随观测的目标列表
python3 predict.py --stage scout --input-dir <DIR> --budget-hours 4.0 --output-file scout.json

# Stage 2 (终判): 结合返回的后随观测数据输出最终概率与候选排序
python3 predict.py --stage final --input-dir <DIR> --followup-file followup.json --output-file final.json
```

运行 `gaia-cli` 单元测试：

```bash
PYTHONPATH=gaia-cli python3 -m unittest discover -s gaia-cli/tests -v
```

---

## 仓库结构

```text
gaia-platform/
├── assets/readme/       # README 视觉横幅与科学示意图
├── gaia-cli/            # 开源极简 gaia 命令行客户端（Python 3.9+，零第三方依赖）
├── cli/                 # 历史兼容 CLI 与协议工具
├── backend/             # 赛事平台 API 服务（榜单、提交、复核与仲裁状态机）
├── frontend/            # Web 前端源码
├── verifier_engine/     # 自动复算、数据契约与评分核验引擎
├── tasks/               # 公开任务样例与基线参考
├── data_registry/       # 公开巡天数据切片构建脚本（不含任何盲测真值）
└── docs/                # 平台设计与技术说明文档
```

> **数据与安全边界**：本公开仓库不包含任何密钥、凭证或盲测真值数据；所有评测均在断网只读隔离环境中独立执行。

---

## 赛程与科研激励

<div align="center">
  <img src="assets/readme/schedule-finale-banner.png" alt="赛程节点与科研级望远镜后随激励" width="100%" />
</div>

<br />

- **组队与选报规则**：每队 **1–5 人**，每人限报 1 队；可从「新手任务（限选一题）」「发现广场 · 提出新问题」「发现广场 · 解法改进」三类中选报 **1–2 类**，各赛道独立排名。
- **科研级望远镜后随**：经过独立复算与科学复核确认的高价值系外行星与致密暗伴星线索，将进入科研级望远镜后随观测申请通道，实测成果联合发表并依法依规共同署名。

<div align="center">
  <br />
  <a href="https://gaia.tashan.ac.cn"><b>立即前往星语平台开始探索 ›</b></a>
</div>

## 出题评审与前置拒审

出题包通过工程预检后，由独立的评审服务执行科学初筛。[本地评分说明](portal/skills/astro-paper-review/SKILL.md) 与 [下载包](portal/skills/astro-paper-review.zip) 使用相同的规则和离线表头。只有已结算且可排名的科学分进入作品榜。旧库的数值占位字段不得直接展示。API 使用 `review_status`、`review_label` 和 `rankable`，队列、评审、失败、初筛退回、初筛待核、待复核及暂列均无正式分。`COMPLETED` 仅指后台作业已结束。裁决后仍保留未校准的 S 等级为空。

发布顺序为先更新平台，再切换支持 `schema_version=3.0` 的评审服务。已有旧版已结算成绩沿用原口径。重评须重新核对提交版本，切换版本不会自动给历史稿件补票。

[维护资料与本地评测](maintenance/README.md) 提供独立运行的评审代码、两条赛道的合成开发数据和 91 份离线原文及检索文本。下载整个仓库可离线恢复全文库，单独下载的 Skill ZIP 保持轻量。
