# AstroHarbor 后端迁移待办（迁往大算力服务器时执行）

> 状态：暂缓。当前腾讯云 `annealingtech`（astro.deltae.tech）只承担前端展示；以下后端/服务器侧工作在迁移到正式算力服务器时一次性完成。
> 代码基线：平台 `14663a7`，CLI `astro-harbor-cli` v0.4.0（`4bba0a0`）。代码层面均已实现并通过测试（25/25），这里列的是**服务器侧**要做的事。

## 1. 评测沙箱（最高优先级，对外开放打榜前必须完成）

代码已实现三级回退：`get_sandbox()` = Docker → Bubblewrap → RestrictedSubprocess（`verifier_engine/sandbox.py`）。目前生产环境只有最弱的第三级。

- [ ] 安装 Docker，构建沙箱镜像：`docker build -f docker/base.Dockerfile -t astro-harbor-sandbox:v1 .`（镜像名可用 `ASTRO_HARBOR_SANDBOX_IMAGE` 覆盖）
- [ ] 运行参数核对：`--network none`、数据只读挂载、`nobody` 降权、CPU/内存/时长上限
- [ ] 环境变量 `ASTRO_PREFER_DOCKER_SANDBOX=true`（当前 `/etc/astro-harbor.env` 中为 `false`）
- [ ] 兜底：安装 `bubblewrap`，并验证 `bwrap --unshare-net --ro-bind / / --dev /dev --proc /proc --tmpfs /tmp /bin/true` 能跑通（受 AppArmor 限制时不要改宿主安全策略，让它自动回退）
- [ ] 用 `BubblewrapSandbox.is_available()` / `DockerSandbox.is_available()` 确认实际选中的沙箱等级
- [ ] **防泄题（对外开放打榜前必须完成）**：Bubblewrap 目前用 `--ro-bind / /`，RestrictedSubprocess 是普通子进程，两者都能读到 `blind_oracle/ground_truth.parquet`。修法：bubblewrap 用 `--tmpfs` 遮住平台代码和数据目录，只挂输入目录；没有 Docker 或 bubblewrap 时拒绝跑 Gate A 盲测；访问探测加「读到输入目录以外的数据文件即硬违规」。详见 `../AstroHarbor_评分规则对齐方案.md` §1.3

## 2. 反向代理 / 域名

- [ ] Nginx 增加 Agent 入口（转发到后端）：
  ```nginx
  location = /llms.txt   { proxy_pass http://127.0.0.1:8788; proxy_set_header Host $host; proxy_set_header X-Forwarded-Proto $scheme; }
  location = /robots.txt { proxy_pass http://127.0.0.1:8788; proxy_set_header Host $host; proxy_set_header X-Forwarded-Proto $scheme; }
  ```
- [ ] `/api/v1/board/stream`（SSE）：`/api/` 段保持 `proxy_buffering off` 和 `proxy_read_timeout 300s`
- [ ] 新服务器 TLS 证书，以及域名切换（DNS 指向新机器）

## 3. 数据库与评测队列

- [ ] 迁移前先在旧机上备份：`sqlite3 astro_harbor.db ".backup astro_harbor.db.bak_<时间戳>"`
- [ ] 首次启动会自动执行幂等的 `ALTER TABLE` 加列迁移，并开启 WAL（`backend/app/db/session.py`），启动后核对新列是否存在
- [ ] 重启恢复：启动时会把 `QUEUED/RUNNING` 的提交重新入队（`backend/app/main.py` lifespan），用一次「提交后立刻重启」演练验证
- [ ] 平台故障自动不扣额度：结合 `EVAL_FAILED` 状态验证
- [ ] 规模上来后再评估：SQLite → Postgres，进程内队列 → 独立 worker

## 4. 配置与安全（沿用现有 `/etc/astro-harbor.env`）

- [ ] 迁移 `ASTRO_SESSION_SECRET`、`ASTRO_STREAM_TOKEN_SECRET`（沿用旧值，否则所有会话失效）
- [ ] `ASTRO_COOKIE_SECURE=true`、`ASTRO_CORS_ORIGINS=<正式域名>`、`ASTRO_ENABLE_DEMO_ROLE_SWITCH=false`
- [ ] systemd 服务 `astro-harbor`（uvicorn 监听 127.0.0.1:8788）和 `EnvironmentFile`

## 5. 上线冒烟清单

```bash
for u in /llms.txt /robots.txt /api/v1/health /api/v1/protocol /api/v1/agent/work \
         /api/v1/techniques /api/v1/leaderboard /api/v1/model-benchmark; do
  curl -s -o /dev/null -w "%{http_code} $u\n" https://<域名>$u; done
curl -sI https://<域名>/api/v1/health | grep -i x-request-id
ASTRO_API_URL=https://<域名>/api/v1 astro detect --remote && astro work && astro protocol
```

## 6. 还没做的产品项（不依赖服务器，可随时做）

- [ ] 用 `scripts/eval_model_harness.py` 在 6 题 Harbor Pilot 上实测 3–4 个主流模型，补充模型榜真实基线（目前只有 Oracle 和 Heuristic Baseline 两条参考基线）
- [ ] 题库从 6 题扩到真实 Gaia DR4 / LAMOST DR11 / TESS 冻结切片（60–400 题），并加入天球旋转、零点平移、ID 脱敏等防记忆处理和反事实扰动探针
- [ ] 若新服务器域名变更：同步改 CLI `DEFAULT_API_URL`（`astro_harbor_cli/main.py`）和 README / llms.txt 中的地址
