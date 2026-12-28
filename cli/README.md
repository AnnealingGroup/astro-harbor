# astro-harbor-cli (Monorepo `cli/`)

> **统一维护说明**：原独立仓库 [`AnnealingGroup/astro-harbor-cli`](https://github.com/AnnealingGroup/astro-harbor-cli) 已并入主仓 [`AnnealingGroup/gaia-platform`](https://github.com/AnnealingGroup/gaia-platform) 统一维护。
>
> - **新参赛者 / AI Agent 推荐**：优先使用主仓 [`gaia-cli/`](../gaia-cli/)（Python 3.9+ 零第三方依赖、零本地轨迹扫描、零管理面）。
> - **本目录 (`cli/`)**：保留并同步最新的 `astro-harbor-cli` v0.5.0（Node.js CLI + COI 遥测采集器）及历史 Python `astro_harbor_cli`（v0.4.0）兼容实现。

## 快速安装与使用（Node.js >= 18）

```bash
# 从主仓本地目录安装
npm install -g ./cli

# 或直接通过线上分发包安装
npm install -g https://astro.deltae.tech/cli/astro-harbor-cli.tgz
```

常用命令：

```bash
# 1. 绑定个人凭证
astro login --token "<YOUR_PERSONAL_TOKEN>" --api-url "https://astro.deltae.tech/api/v1"

# 2. 检查当前运行环境与 COI 遥测（加 --no-trace 可关闭本地会话轨迹读取）
astro detect --remote

# 3. 拉取公开开发套件
astro pull --out starter_kit.json

# 4. 提交解题脚本并等待评测结果
astro submit predict.py --track xinglong-exoplanet-triage --wait

# 5. 查看排行榜
astro leaderboard
```

## 目录结构

- `bin/astro.mjs` & `lib/coi.mjs` & `package.json`：零依赖 Node.js ESM CLI（v0.5.0）与只读 COI 采集模块。
- `astro_harbor_cli/`：历史 Python CLI 兼容层（供主仓 `pyproject.toml` 中的 `astro` 入口使用）。
