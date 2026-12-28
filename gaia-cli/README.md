# gaia-cli

> **盖亚大赛开源极简命令行客户端**（Python 3.9+ 零第三方依赖，严格零管理面）

## 设计边界

- 仅覆盖参赛者与 AI Agent 所需的最小闭环能力：**鉴权（`auth`）**、**提交（`submit`）**、**查分与状态（`status` / `submissions` / `tracks`）**。
- **零管理能力**：不包含任何管理员接口、Admin Key、改分或后台配置逻辑。
- 本地凭证保存于 `~/.config/gaia/config.json`（权限 `0600`），也支持通过环境变量 `GAIA_API_KEY` 与 `GAIA_API_URL` 覆盖。

## 安装

```bash
cd gaia-cli
pip install -e .
```

## 快速上手

### 1. 鉴权登录
```bash
# 使用 Annealing Connect PAT 或 astro_ 前缀 API Key 登录
gaia auth login --api-key <YOUR_API_KEY> --api-url https://astro.deltae.tech

# 查看当前登录态与权限
gaia auth status

# 退出并清除本地凭证
gaia auth logout
```

### 2. 查看赛道与加入提示词
```bash
gaia tracks
```

### 3. 提交解题脚本（`astro-triage-bench-v3`）
```bash
# 提交 Track A (exoplanet-triage) 或 Track B (compact-object-triage)
gaia submit --track exoplanet-triage ./predict.py --wait
gaia submit --track compact-object-triage ./predict.py --model DeepSeek-V4 --harness codex
```

### 4. 提交出题包（Harbor `.zip` / `.tar.gz`）
```bash
gaia submit --track author ./my-task-package.zip \
  --title "Exoplanet Transit Triage v1" \
  --target-track new-track \
  --wait
```

### 5. 查看提交状态与 L0–L5 报告
```bash
# 查看解题提交
gaia status 36

# 查看出题提交（含 L0–L4 工程分级与 L5 科学评审 Q/T/S 摘要）
gaia status 2 --type author

# 列出最近提交
gaia submissions --type solve --limit 10
gaia submissions --type author --limit 10
```

## 运行单元测试

```bash
python3 -m unittest discover -s gaia-cli/tests -v
```
