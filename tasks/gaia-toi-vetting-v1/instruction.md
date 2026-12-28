# 《Gaia.AI 寻找新行星》— TESS 未确认 TOI 多源排假与复核

## 1. 任务目标
基于冻结的 **ESA Gaia DR4**、**中国 LAMOST DR11 历史光谱档案** 与 **NASA TESS 光变曲线**，对指定工作包内的 TESS 未确认系外行星候选体（TOI）逐一排查，输出结构化 `verdict.json` 与可无网重跑的 `reproduce.py`。

## 2. 双轨赛制说明
- **Gate A（上岗认证关 / 自动化赛道）**：提交通用 `reproduce.py`，在三段式断网匿名盲测集取得 $R_{\text{L1}} \ge 0.75$，即获得“认证排假员”资格。
- **Gate B（长尾单星破案关）**：认领 1–3 颗长尾悬案，提交针对所选目标的 `reproduce.py` 与证据卡，通过 L0 断网重跑溯源后进入跨队独立复跑与 72 小时猎假挑战期；优胜候选可经台里专家签批进入兴隆观测站实拍窗口。

## 3. 提交契约与物理约束
1. `reproduce.py` 必须支持命令行参数：`python3 reproduce.py --input-dir <DATA_DIR> --output-dir <OUT_DIR>`，并将结果写出到 `<OUT_DIR>/verdict.json`。
2. `verdict.json` 必须包含 `identity`、`denominator`、`items`、`provenance` 完整结构；必须保留全部分母（包括 `INCONCLUSIVE`），禁止丢弃无信号或零光谱目标。
3. 所有 `target_id`（`toi_id`）与 `gaia_dr4_source_id` 必须作为 **字符串** 保留完整精度。
4. 对于没有 LAMOST 光谱的目标（`lamost_n_nights == 0`），请将 `lamost_delta_rv_kms` 设为 `null`，不得编造光谱测量值。
5. 合法 `verdict` 枚举：`PC_PRIORITY`、`FP_EB`、`FP_NEB`、`FP_ARTIFACT`、`INCONCLUSIVE`。
6. 沙箱全程物理断网（`network_mode = "none"`），仅可使用冻结镜像内的预装科学计算库（见 `environment/requirements-sandbox.txt`）。

