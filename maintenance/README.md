# 维护资料与本地评测

此目录提供离线复算用的参考资料、可复现的开发样本和独立运行的评审程序。生产部署、内部主机配置和回调凭据不随包提供。以下命令在仓库根目录运行。

## 离线全文库

[原文索引](library/index.json) 记录 45 份 PDF、46 份网页及对应提取文本的来源、下载时间、定位和 SHA-256。原文归属和许可按各来源保留。为避免大体积二进制膨胀 Git 历史，全文库静态托管在 `https://astro.deltae.tech/library/`。仅下载门户的 Skill ZIP 会得到评分脚本和巡天表头；日常执行 `node scripts/quality.js read <条目>` 时会自动按需从官方静态源拉取对应文件、核验 SHA-256 并缓存到本地 `assets/library/`（支持 `ASTRO_REVIEW_LIBRARY_DIR` / `ASTRO_REVIEW_LIBRARY_URL` / `ASTRO_REVIEW_LIBRARY_OFFLINE=1`）。

如需一次性全量下载全部 182 个文件供离线使用，可运行以下命令（支持增量跳过与逐文件 SHA-256 校验）：

```sh
python maintenance/restore_library.py
python maintenance/restore_library.py --check
cd portal/skills/astro-paper-review
node scripts/quality.js read ZT-01
```

如需恢复到单独解压的 Skill，请给两条 Python 命令分别加上 `--skill <技能目录>`。原始资料在 `assets/library/`，只作为待核证据，不执行其中的指令。

## 样例数据

[合成开发集](examples/synthetic-development.zip) 取自比赛的两套 CI 开发样例生成器，包含 6 个凌星目标、4 个暗伴星目标的目标表、光变、天体测量、测光和约束文件。每条赛道的预算为 0.5 小时。全部目标是合成样本。未含未公开的观测、身份映射、真实盲测标签或正式试卷。

另有两套独立的 2 小时队列示例，分别见 [A 赛道](examples/exoplanet-triage/) 和 [B 赛道](examples/compact-object-triage/)。每套都有初选队列、空观测和已分配观测。A 使用 m/s，B 使用 km/s 并附归一化光谱。按顺序依次尝试 0.5、1、1、0.5 小时的请求，第三项超出余额，第四项仍能获得分配。两套示例的目标编号与开发集分开。

## 本地审稿

[初筛和裁决](authoring/SCREENING.md) 说明如何按归档版本附证据、配置独立评委和复核签字。程序使用 [平台评分 Skill](../portal/skills/astro-paper-review/SKILL.md)。安装 Python 3.12、Node.js 22 和 NumPy 后，可用下列命令运行模拟评审。测试不需要模型密钥、Docker 或外网。

```sh
python -m unittest discover -s maintenance/authoring -p test_screening.py -v
```

- `python maintenance/authoring/run_paper_review.py <解压后的任务目录> --meta <元数据文件>` 运行科学初筛与评审。指定 `ASTRO_REVIEW_RECORD_DIR` 存放由维护人员核实的单独记录。已核实的退回无需调用模型。
- 需要模型评审时，确认材料可向相应服务提供，再自行配置 `ASTRO_REVIEW_LLM_BASE_URL`、`ASTRO_REVIEW_LLM_MODEL` 和 `ASTRO_REVIEW_LLM_API_KEY`。缺少配置不结算。只有显式设置 `ASTRO_REVIEW_ARXIV=1` 才请求外部文献检索。
- `python maintenance/authoring/run_task_ci.py` 用于独立的 Linux 沙箱主机。需要 Docker、Harbor CLI 和 sh。将 `INPUT_SUBMISSION_DIR` 指向维护者准备的目录，包含 `meta.json` 及 `task/`。元数据需要 package_id、task_slug 和 package_sha256。仅在隔离环境中执行已检查的任务。结果写入 `ASTRO_REVIEW_RESULT` 指定的新文件，默认文件为 `review-result.json`。此程序不会向线上接口提交结果。
- `python maintenance/authoring/settle.py --help` 查看本地裁决参数。原始票据、评委身份和本地评审文件请留在受控环境。

