# Gaia DR3 与 DR4 字段核验

给出字段、查询或数据质量建议前，先确定论文版本、数据发布版和实际使用的产品。在技能目录运行以下命令查同名列。只查本地文件，无须联网。

```text
node scripts/gaia.js DR4 --list --text
node scripts/gaia.js DR4 --find=rv_invalid_reason --text
node scripts/gaia.js DR4 gaia_source phot_g_corr_ipd --text
node scripts/gaia.js DR4 spurious_signal phot_g_corr_ipd --proof
node scripts/gaia.js DR3 vari_spurious_signals spearman_corr_ipd_g_fov --proof
node scripts/gaia.js DR4 rvs_epoch_parameters_single rv_invalid_reason --proof
node scripts/gaia.js DR4 gaia_source phot_g_mean_mag_error
```

把 `--proof` 返回的单个对象放入意见的 `check.fields` 数组，一列一条。保留 [联合核验](verification.md) 的定位、样本和影响依据。检查项与数据版不符时换用正确条目，跨版对照分条写。问题中明确所指表、产品或本地变量，不要把检索结果里的所有同名列都要求作者使用。

| 结果 | 能说明什么 | 对评审的影响 |
|---|---|---|
| query | ESA TAP 指定表的实测查询返回一行，返回表头包含该列 | 可引用记录的查询与时间。不能由此推断所有目标都有值、权限和服务状态未变化 |
| metadata | ESA 两份表结构都列出该列 | 可引字段定义。要明确要求在线直接查询时先实测 |
| datalink | 产品的官方数据模型列出该字段 | 按给出的 retrievalType 核对下载途径、版本、源可用性和序列化结构，禁止拼成 TAP 表名 |
| derived | 工具给出了本地计算方案 | 标为派生估计，明确输入、单位及适用条件。`found=false` 表示没有该原表列 |
| not_listed | 当前版、表和列组合未命中 | 复核其他产品、跨版更名和本地别名。不得断言作者漏用了一个字段，或仅凭此扣分 |
| local | 作者文件中确有该列 | 使用 `check_evidence.py field` 查表头。只证明本地列存在，须另核生成代码和含义 |

例如，DR4 的 `rv_invalid_reason` 在 `gaiadr4.gaia_source`、`gaiadr4.all_source_rvs` 和 `rvs_epoch_parameters_single` 均有记录。前两者按源，最后一项是逐历元的 DataLink 产品。评审不能用源级记录替代对某次曝光的核验。时间、标志位及单位细节查对应字段原文。

质量库检索命令 `node scripts/quality.js search --survey=GA --release=DR4` 会在 gaiaFields 中列出该风险的代表字段和证据。仅选择与论文实际使用产品相符的字段核查，不要把清单自动变成作者任务。对同名字段、多个发布版或不同获取方式分条核查。脚本能比对结构化记录并识别部分明显矛盾，不能保证理解所有自然语言表述。

### 按需在线实测

仅在允许联网、可公开产品名时使用。Python 需安装 requests。一轮只查已收录的一个 ESA 公开表。工具固定发送 `SELECT TOP 1 *`，不接受自定义 SQL、稿件、源号或凭据。服务端限流、等待超时、未返回数据行、表头不一致均停止，不能判为字段不存在。

```text
python scripts/gaia_probe.py gaiadr4.xp_summary --out xp-check.json
node scripts/gaia.js DR4 xp_summary source_id --probe=xp-check.json --proof
```

在线脚本保存入口、查询、UTC 时间、返回列名、行数和响应摘要，不保存实际数据行。新的回执只对本次提供的表生效，不自动覆盖离线库。报告会检查回执与表结构的一致性。回执不是 ESA 签名凭据，须由评审者亲自生成或从可信评审记录取得，禁止使用作者自行提交的核验证明代替复查。第三方镜像如果与 ESA 不同，单独说明差异，不复用 ESA 实测结果。

### 快照范围与来源

2027-01-02 的 [fields.json](../assets/gaia/fields.json) 对照了 [ESA TAP 表结构](https://gea.esac.esa.int/tap-server/tap/tables?detail=max) 和同一服务的 TAP_SCHEMA.columns。记录表名、列名、数据类型、数组长度、单位、物理说明、UCD、出处和实测记录。单位空缺表示原数据未列单位。字段数按发布版、产品和字段三者组合计数，同名字段可能重复出现。

| 数据模型 | TAP 表 | TAP 字段 | DataLink 产品 | DataLink 字段 |
|---|---:|---:|---:|---:|
| [DR3 第 20 章](https://gea.esac.esa.int/archive/documentation/GDR3/Gaia_archive/chap_datamodel/) | 91 | 2,088 | 6 | 117 |
| [DR4 第 25 章](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/) | 120 | 5,459 | 21 | 494 |

DataLink 按官方各产品的字段定义与[检索参数](https://astroquery.readthedocs.io/en/latest/api/astroquery.gaia.Conf.html)整理。发布数据模型和下载后展平的表头可能不同，尤其要区分 DR3 原始数组和扁平结构。没有逐源下载验证这些产品。三种星等误差近似作为本地公式单列，不计入官方字段。未收录 EDR3、内部管线、私人表和其他服务的专有列。
