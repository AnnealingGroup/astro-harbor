# 初筛、评委和裁决

适用于出题赛道 L5，流水线 3.0.0。本目录为本地维护版本。评审结果只写本地文件。

## 决策顺序

1. L0–L3 关键项不合格时返回 `gate_failed`。L4 的 oracle/nop 结果保留为工程记录。沙箱未通过不能定稿。
2. 核对同版正文、附件、代码和数据。已核实的阻断性缺陷先运行 `quality.js screen`，命中 `desk_reject` 后立即返回。未决事实为 `screen_pending`，包括未核实的模型拒稿建议、定位失败、样本交集无效或证据已提供。零交集本身不构成拒审理由，撤销该意见后按其余证据重审。两种初筛出口均无分、无等级、无评委票。
3. 通过后评 Q，再按出题量表评 T。若任一评委在 Q 阶段提出新的致命疑点，全部停止，返回初筛待核。只有同预算的实际解题对照支持 T3，oracle/nop 不充当解题基线。
4. `COMPLETED` 仅表示本轮作业完成。单来源、票据不全、未核实匿名与回避、未决证据或分歧进入 `pending_review`。双票合格但未定稿为 `provisional`。不得回填第一张票或 rawS。经裁决后才发布 S，S 的等级保持为空，沿用原有通过分 60 与 R3/R4 限制。调整等级线前按跨队校准指南评估。

## 可信记录

维护人员提供包 ID 与归档的 SHA-256。程序从只读目录 `ASTRO_REVIEW_RECORD_DIR` 读取 `<package_sha256>.json`。该目录须独立于提交包，只允许审核人员写入。无记录时可用原有模型进行初筛，模型推测不能单独拒稿。默认单来源，不能自动结算。不要从题目或模型响应中导入评委身份、核查人或资格。

以下为演示退回记录。用本次归档的真实摘要、编号、复算结果和署名替换示例。已有核实记录时拒审无需密钥或外查。

```json
{
  "package_id": 42,
  "package_sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "checked_by": "示例核查人",
  "screening": {
    "state": "reject",
    "file": "paper.md",
    "quote": "We picked the best signal from 200 windows.",
    "item": "D2",
    "basis": "比较 200 个窗口后仅报告最小 p。复算记录第 8 行，校正后 p 由 0.002 变为 0.4。",
    "impact": "唯一检出不再满足预定阈值",
    "remaining": "其它图表均用同一窗口，没有独立样本",
    "next": "提交全搜索校正结果或独立验证",
    "check": {"coverage": "conflict", "gap": "所报全局概率与复算不符"},
    "integrity": {"state": "clear", "evidence": "隔离检查完成"},
    "selection": {"state": "fail", "evidence": "搜索日志记录 200 次比较"},
    "coverage": {"state": "na", "evidence": "没有区间估计主张"}
  }
}
```

- `quote` 取自 `file` 的唯一连续原文，至少 8 个字符。在当前提取范围内无法定位时转待核。PDF 按提取文本行定位，不能当作原始页码。当前材料有单文件及总长度限制，不推定未读内容缺失。
- 已核实 V 类别可附 `screening.veto`。字段或删源争议需附同版 `check.fields`、`check.overlap`。正式评分的额外核实记录放在顶层 `checks` 数组，按 file、quote 和 gap 匹配。见 [核验格式](../../portal/skills/astro-paper-review/references/verification.md)。
- 通过时 `screening` 可省略以执行模型初筛，或给出核实的 `pass` 和对应证据。正式票还需顶层 `role`、`judges` 和 `package`。每名模型评委填写实际 model、family、independent、blind、conflict、authorRelation。只使用原评审服务已配置且有权调用的模型，同一模型或模型族只取一票。主办方应保留核验记录。示例结构和模拟实测见 [测试](test_screening.py)。解题实验格式见 [出题量表](../../portal/skills/astro-paper-review/references/tracks.md)。
- 全文库托管在 `https://astro.deltae.tech/library/`。日常调用 `quality.js read` 会按需自动拉取并做 SHA-256 校验缓存；如需全量预拉取，可运行 `python maintenance/restore_library.py` 同步到 `portal/skills/astro-paper-review/assets/library/`。

## 离线裁决

从受控的本地结果读取 `payload.json`，包括 package_id、status、score、grade、passed 和完整 review。公开接口省略票据，不能用作裁决依据。以下命令在本仓库根目录运行。获奖边界用 boundary，明确不处在边界用 outside 并记录 boundaryReason。

```sh
python maintenance/authoring/settle.py payload.json --boundary-status boundary --out panel.json
python maintenance/authoring/settle.py payload.json --boundary-status boundary --decision decision.json --out settled.json
```

对照 [比赛裁决记录](../../portal/skills/astro-paper-review/references/competition.md) 填写 decision.json，使用第一条命令生成的 panelId。作者同源或来源不明、获奖线附近需独立人类领域专家签核。定稿程序重验票据并选择裁决指定的报告。它只生成本地结果，不提交任何线上裁决。不要将原始报告、专家身份或内部票据发布到公共仓库。

