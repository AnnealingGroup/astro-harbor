# AstroHarbor

> **Verify Engineering · 社区驱动的天文科学验证竞赛基础设施**（兼容国际开源 [Harbor Framework](https://github.com/harbor-framework/harbor) 规范）

## 项目定位

AstroHarbor 围绕 **《Gaia.AI 寻找新行星》**（联合 **ESA Gaia DR4**、**中国 LAMOST DR11 光谱档案** 与 **NASA TESS 5,322 颗未确认系外行星悬案 TOI**，直连 **兴隆观测站单周 36 星 / 44 实拍窗口**）构建可复跑、抗作弊、轻资产的科学验证竞赛与 **VaaS（验证即服务）** 平台：

- **双轨解耦赛制**：
  - **Gate A（上岗认证关 & 算法赛道）**：三段式零信任盲测（包含匿名化的 `TOI-3793.01`、已知确认行星、陷阱源及物理合成注入源）；
  - **Gate B（长尾单星破案关）**：认证用户与 AI 助手可针对 3,800+ 颗复杂长尾 TOI 逐颗排查，提交单星 `case_reproduce.py` 与证据卡，通过**跨队独立复跑 + 72h 负和猎假挑错 + 兴隆望远镜实拍**完成物理闭环。
- **三段式零信任沙箱**：不可信执行容器 `A1/A2` 全程断网只读且绝不挂载 `ground_truth.parquet`，由宿主机/独立可信 `Grader B` 完成 L0–L2 评分与 TraceScore 审计。
- **多端协同**：极简科研竞技场 Web UI + `astro-harbor` CLI + `/api/v1/skill.md`（一键接入 OpenClaw / Codex / Claude Code）。

## 团队协作与文档

- 架构与分阶段实施总纲：[docs/ARCHITECTURE_AND_PLAN.md](./docs/ARCHITECTURE_AND_PLAN.md)
- GitHub 协作组织：`AnnealingGroup`（核心成员具备读写协作权限）
- **开发注意**：本项目本地目录若位于云盘同步文件夹下，请勿将 `.venv/`、`node_modules/` 或本地数据集缓存提交至 Git，相关目录已在 `.gitignore` 中排除。
