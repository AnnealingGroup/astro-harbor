# C 项如何查高误差、污染与仪器伪信号

评审对象是作者实际采用的观测和论证。必须回答三个问题。用了哪些可能不可靠的数据？它们有没有支配主要结果？论文怎样支持保留、剔除或降权的决定？

## 从稿件到证据

先按[联合核验](verification.md)区分诊断量、可访问列和派生量。下列名称与检索式用于追溯资料。逐项核过目标服务的版本、表、字段、权限和覆盖后才能给具体操作建议。只有对实际入样的源或曝光才做对应的剔除敏感性检验。

1. **建立清单**。从方法、图注、表格、附录、数据声明、随稿代码中抽取“巡天、发布版本、管线、产品、波段、历元、源标识、质量字段、筛选条件、误差模型、主要结论”。标明用途是发现、验证、参考、还是训练标签。一个巡天有多个产品时分开查。
2. **按版本检索**。先查该版 release notes、known issues、caveats、数据模型和掩膜位表，再查管线论文与独立验证论文。用产品名和待检验现象反向搜伪影，即使稿件没有提到污染也要查。记录检索日期、链接、节号、适用条件以及该稿是否落在风险范围内。例子如下。
   - `site:irsa.ipac.caltech.edu ZTF DR24 lightcurve catflags cautionary notes`
   - `site:irsa.ipac.caltech.edu ZTF counter-moving ghost bright star mask airmass`
   - `site:gea.esac.esa.int GDR4 spurious_signal phot_g_corr_ipd scan angle`
   - `"Gaia" "scan-angle" "spurious periods" close pairs photometry`
   - 其他仪器替换版本、产品和效应词，例如 saturation、cross-talk、persistence、crowding、alias、window function、calibration floor。多个文档冲突时优先匹配处理时间与版本，列出未决差异。不联网时明确写明未外查。
3. **查实际测点**。先定位贡献最大的源、频率峰、极端事件、单夜、异常象限或被赋予过大权重的小误差点。能读全样本时统计全量，不能时写明抽查范围。保留源号、观测 ID、时间、误差、标记、影像和表格定位。大误差不等于污染，污染也可能有很小的形式误差。
4. **对照复算**。固定样本定义、模型与比较指标，对比原始处理、高误差剔除/降权、污染标记剔除、不同有效质量切分、逐夜或逐源留一。必要时用空白位置、邻星、独立波段或独立巡天验证。逐次记录有效样本量、分母、效应量、区间和结论是否越过论文判据。控制因删点导致时间窗、采样密度和亮度分布改变的混杂。禁止只挑能维持信号的筛选版本。
5. **分级**。对未披露的关键环节，先执行 [提问与复审](rounds.md)。下列上限只在有依据确认缺口或结束追问后评定稿件可见证据时使用。只写“数据已清洗”，而该结果确实易受具体高误差或仪器风险影响，且没有针对性检查时，C1 最高 2 级。已有可疑记录对关键结果有实质影响的迹象，却没有复算、等价建模或界限分析时，C2 最高 2 级。两个缺口须各有证据。材料不全用 U，外部评审者未亲自重跑不等于作者未做。若已证实唯一证据完全来自伪影且无独立支持，检查 V1。风险标记、振幅下降或相关性本身不足以否决。

## ZTF 光变曲线与鬼影

- 先确认产品是目录光变、差分测光、强制测光或告警。按 [DR24 发布说明](https://irsa.ipac.caltech.edu/data/ZTF/docs/releases/dr24/ztf_release_notes_dr24.pdf) 及 [IRSA 注意事项](https://irsa.ipac.caltech.edu/data/ZTF/docs/ztf_extended_cautionary_notes.pdf#page=9) 核对 `magerr`、`catflags` 和影像质量。对目录光变，`catflags & 32768` 对应整幅观测质量风险，另查低位。**它不等同于鬼影位。**
- [ZTF 管线说明 §6.5、§10.3、附录 B](https://irsa.ipac.caltech.edu/data/ZTF/docs/ztf_pipelines_deliverables.pdf#page=26) 描述了亮星光晕和位于焦平面另一侧的反射鬼影。按该说明，科学图像像素掩膜 BIT05（32）标亮源鬼影，BIT06（64）标早期电荷溢出鬼影（MJD ≤ 58779）。先核对本次处理版本和具体 FITS 掩膜头。不能把这两个位直接套到 `catflags` 或 `INFOBITS`。
- 按观测时刻、曝光、field、CCD、quadrant 和滤镜定位关键影像。用各曝光 WCS 投影核对目标、测光范围和背景环，分别检查科学图、掩膜、参考图及可用的差分图。检查亮星在对侧象限的几何关系，跨曝光比较伪影是否随指向改变，核对附近源是否同时起伏。上述管线说明指出，母星落在芯片空隙或视场外、靠近芯片边缘或大气质量过高时，掩膜可能漏报。对于所述反向鬼影算法，airmass > 2.2 时不做这一掩膜。不能凭零标记排除污染。
- 对疑似耀发，直接查看事件当夜像素与质心。对周期，比较去掉单夜、异常象限和鬼影候选曝光前后的功率、振幅、相位与全局假警报。若只有光变表，把“鬼影未核实”写入报告并列出最值得调取的曝光。不可声称已检查图像。

## Gaia 扫描方向

按[Gaia 字段库](gaia.md)逐版核查。不要把 DR3 的 `vari_spurious_signals` 和 DR4 的 `spurious_signal` 互换。随稿表的 `scan_deg` 可作为本地脚本输入别名，不能据此当成 ESA 原表列。

- 检查近邻、部分分辨双星、延展结构与拥挤。不同扫描方向可能改变进入观测窗口的光，和时间采样结合产生伪周期。核对 `gaia_source.ipd_gof_harmonic_amplitude`、相位、`ipd_frac_multi_peak` 等可用指标。它们是风险线索，不能单独证明变光为假。
- **DR3** 查 [vari_spurious_signals](https://gea.esac.esa.int/archive/documentation/GDR3/Gaia_archive/chap_datamodel/sec_dm_performance_verification/ssec_dm_vari_spurious_signals.html) 中的 `spearman_corr_ipd_g_fov`、`scan_angle_model_ampl_sig_g_fov`、拟合质量和历元数。表不覆盖所有源。没有匹配记录不等于无污染。
- **DR4** 用 [伪信号模型 §15.19.3](https://gea.esac.esa.int/archive/documentation/GDR4/Data_analysis/chap_cu7var/sec_cu7var_spursig/ssec_cu7var_spursig_calibration.html) 的 `phot_g_corr_ipd` 等词定位模型说明。不要从模型名拼出可查询的表列名。文档说明 DR3 与 DR4 的相关符号约定存在差异，星等与通量也会改变符号。核实版本后同时看绝对值、相位、邻源和有效历元，不能跨版本沿用带方向的硬阈值。天体测量轨道要查位置残差和对应天体测量诊断，不用光度模型代替。
- 按实际观测时刻、时间基准与 FoV 对齐角度，可参照 `commanded_scan_law`。在**完全相同的有效历元**画亮度或残差对扫描角、时刻和周期相位的关系。比较纯时间周期、纯扫描角、时间加扫描角三个模型。光度可用二倍角正余弦，DR4 可加入四倍角。检查设计矩阵、角度覆盖、时间窗和自由度，按时段留出或注入真实周期评估误消除。不要把扫描角当普通线性变量直接做相关。
- 若相位和扫描方向无法分离，写“现有数据无法判别”，寻找独立测光。加入角度项后振幅减小仅是线索。Gaia、ZTF 各有自己的混叠与污染机制，不能未经检验就把一方当作绝对真值。

## 本地数值初筛

`scripts/survey_check.py` 依赖 NumPy。一次处理一个目标、一个波段的 UTF-8 CSV。只用实际数据，保留原记录与 CSV 位置映射。必需列 `time,value,error` 分别为日、同一物理量及其正的 1σ 不确定度。可选列 `object,source_id,band,filtercode`。ZTF 可加十进制 `catflags,airmass,mask_or`，最后一列须是按每次曝光测光足迹提取的科学图像像素掩膜按位或。仅在核对位定义及 MJD 后用 `--verified-mask`。Gaia 用 `scan_deg` 提供与每条记录对齐的扫描角（度），不能拿天空位置角或目标的单一相位冒充。

```text
python scripts/survey_check.py ztf.csv --survey ztf --release DR24 --verified-mask --period 1.2 --max-error 0.1 --out ztf-check.json
python scripts/survey_check.py gaia.csv --survey gaia --release DR4 --period 1.2 --out gaia-check.json
```

周期和误差阈值仅作示例。没有指定误差阈值时用样本误差中位数的三倍作为诊断，不自动认定坏点。查看误差随星等和状态的变化，必要时分组重做。返回记录序号从 1 开始，不含表头。无效值剔除数、缺失标记数和实际参与各检验的样本量要一起报告。

拟合使用逐点给定误差和独立高斯误差假设。时间模型第一对系数对应固定候选周期的半振幅，角模型第一对是二倍角半振幅。联合模型第一对仍是时间半振幅。标准误为局部线性传播的形式误差，低信噪比、相关噪声或简并时不可直接用作显著性。脚本不自动查影像、构造角度、搜索周期或校准假警报，不能凭脚本输出自动否决。
