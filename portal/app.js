/* ==========================================================================
   StarWhisper · Gaia Space Telescope AI Discovery Challenge
   ========================================================================== */

(function () {

  function parseUtcOrIso(iso) {
    if (!iso) return null;
    const s = String(iso).trim();
    if (!s) return null;
    const hasTz = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(s);
    const isNaiveIso = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(s);
    const d = new Date(!hasTz && isNaiveIso ? s.replace(" ", "T") + "Z" : s);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function formatBeijingTime(iso, fallback = "—") {
    if (!iso) return fallback;
    const d = parseUtcOrIso(iso);
    if (!d) return String(iso);
    return d.toLocaleString("zh-CN", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  }

  function formatBeijingDate(iso, fallback = "—") {
    if (!iso) return fallback;
    const d = parseUtcOrIso(iso);
    if (!d) return String(iso).slice(0, 10);
    return d.toLocaleDateString("zh-CN", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  }

  const DATA = window.SW_DATA;
  const CHARTS = window.SW_CHARTS;

  // Load the archived research notes until the live service responds.
  if (window.SW_LIVE_ARENA) {
    const liveList = Array.isArray(window.SW_LIVE_ARENA.discoveries) && window.SW_LIVE_ARENA.discoveries.length
      ? window.SW_LIVE_ARENA.discoveries
      : (window.SW_LIVE_ARENA.discovery ? [window.SW_LIVE_ARENA.discovery] : []);

    // Prepend newest first without duplicating IDs
    for (let i = liveList.length - 1; i >= 0; i--) {
      const ld = liveList[i];
      if (!ld || !ld.id) continue;
      const existingIdx = DATA.discoveries.findIndex((x) => x.id === ld.id);
      if (existingIdx >= 0) DATA.discoveries.splice(existingIdx, 1);
      DATA.discoveries.unshift(ld);
    }

    if (liveList.length && DATA.starboard && DATA.starboard.open) {
      const rows = liveList.map((d) => ({
        team: d.author,
        author_team: d.author,
        submission_id: d.id,
        plain_title_zh: d.title,
        sub: d.title,
        subEn: d.titleEn,
        score: d.score,
        score_display: d.score,
        c1: d.verdictLabel,
        c1En: d.verdictLabelEn,
        verdict_label_zh: d.verdictLabel,
        c2: d.repros,
        c3: d.score,
        review_status: d.legacyArchive ? "legacy_archive"
          : (d.arenaTrail && d.arenaTrail.arbitration) ? "settled"
          : (!(d.arenaTrail && d.arenaTrail.rebuttal) || d.latestReplyTag === "待独立复核") ? "awaiting_independent_review" : "reviewed",
        null_control_notice_zh: d.nullControlNotice || "",
        null_control_notice_en: d.nullControlNoticeEn || ""
      })).map((r) => ({ ...r, ranked: r.review_status === "settled" || r.review_status === "reviewed" }));
      const tier = (r) => r.ranked ? 0 : (r.review_status === "legacy_archive" ? 2 : 1);
      rows.sort((a, b) => tier(a) - tier(b) || Number(b.c3) - Number(a.c3));
      let rk = 0;
      DATA.starboard.open.rows = rows.map((r) => ({ ...r, rank: r.ranked ? String(++rk).padStart(2, "0") : (r.review_status === "legacy_archive" ? "归档" : "待评") }));
      DATA.starboard.open.best = rk ? rows[0].c3 : "—";
      DATA.starboard.open.scored = String(rk);
      DATA.starboard.open.total = String(rows.length);
    }

    if (Array.isArray(window.SW_LIVE_ARENA.reviewerPointsRows) && window.SW_LIVE_ARENA.reviewerPointsRows.length && DATA.starboard && DATA.starboard.reviewers) {
      const mapped = window.SW_LIVE_ARENA.reviewerPointsRows.map((r, idx) => ({
        rank: String(idx + 1).padStart(2, "0"),
        team: r.team || "Reviewer",
        sub: r.hackValid ? `同行复核 · 评议修正 ×${r.hackAlpha != null ? r.hackAlpha : "—"}` : "独立复现评议",
        subEn: r.hackValid ? `Peer review · ×${r.hackAlpha != null ? r.hackAlpha : "—"}` : "Independent repro review",
        score: Number(r.reviewerPoints || 0).toFixed(2),
        c1: r.submissionId || "SW-ARENA-002",
        c2: ({ none: "支持性复核", minor_caveat: "需补充论证", partial_falsification: "部分结论存疑", major_flaw: "存在主要缺陷", full_falsification: "核心结论不成立" })[r.hackSeverity] || "同行评议",
        c2En: ({ none: "Support", minor_caveat: "Further evidence needed", partial_falsification: "Partial concern", major_flaw: "Major concern", full_falsification: "Core claim disputed" })[r.hackSeverity] || "Reviewed",
        c3: r.reproducedV1 ? "已独立复现" : "已核验",
        c3En: r.reproducedV1 ? "Reproduced" : "Verified"
      }));
      DATA.starboard.reviewers.rows = mapped;
      const bestPt = Math.max(...DATA.starboard.reviewers.rows.map((r) => parseFloat(r.score) || 0));
      DATA.starboard.reviewers.best = bestPt.toFixed(2);
      DATA.starboard.reviewers.scored = String(DATA.starboard.reviewers.rows.length);
      DATA.starboard.reviewers.total = String(mapped.length);
    }
  }

  function loadSavedTokens() {
    try {
      const raw = localStorage.getItem("sw_edit_tokens_v1");
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveEditToken(id, token) {
    state.editTokens = state.editTokens || {};
    state.editTokens[id] = token;
    try {
      localStorage.setItem("sw_edit_tokens_v1", JSON.stringify(state.editTokens));
    } catch (_) { /* ignore storage quota errors */ }
  }

  async function parseApiResponse(resp) {
    const text = await resp.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch (_) {
      json = null;
    }
    if (json && typeof json === "object") return json;
    if (resp.status === 413) return { detail: isEn() ? "Upload exceeds limit (max 2 MB/file, 8 MB total, 20 files)" : "提交超出大小限制（单文件 ≤ 2 MB / 总提交 ≤ 8 MB / 最多 20 附件），请精简切片或改附 NADC/ESA 下载链接" };
    if (resp.status === 429) return { detail: isEn() ? "Rate limited — please retry shortly" : "请求过于频繁，请稍后 1 分钟再试" };
    if (resp.status === 503) return { detail: isEn() ? "Auto-check queue busy — retry shortly" : "自动复算队列繁忙，请稍后重试" };
    return { detail: `HTTP ${resp.status}` };
  }

  function loadSessionToken() {
    try {
      return localStorage.getItem("sw_session_token_v1") || "";
    } catch (_) {
      return "";
    }
  }

  function saveSessionToken(token) {
    state.sessionToken = token || "";
    try {
      if (token) localStorage.setItem("sw_session_token_v1", token);
      else localStorage.removeItem("sw_session_token_v1");
    } catch (_) { /* ignore storage quota errors */ }
  }

  const state = {
    view: "home",            // home | seek | square | starboard | connect | detail
    prevListView: "square",
    catalogFilter: "all",    // all | verified | counterexample | bounty | seed
    domainFilter: "all",     // all | blackhole | exoplanet | variability | artifact
    filterPanelOpen: false,
    expandedThreads: new Set(),
    arenaTab: "arbitration",
    searchQuery: "",
    starboardTrack: "exoplanet",
    activeDiscoveryId: DATA.discoveries[0].id,
    detailPaper: "daylight", // daylight | obsidian
    detailPlotMode: "main",  // main | residual | tess
    detailEpochIdx: 0,
    lang: "zh",
    user: null,
    registration: null,
    agreement: null,
    agreementPolicy: null,
    sessionToken: loadSessionToken(),
    promptToken: "",
    promptMode: "solve",     // solve | author
    authorPromptText: "",
    oidcLoginUrl: "/api/v1/auth/oidc/login",
    authMode: "login",
    editingReg: false,
    playbookLessons: [],
    skyStatus: { day: 1, dayInt: 1, litCount: 128, playing: true },
    liveBackend: { online: false, runner: "", dockerReady: false, count: 0, evalNode: "", solveTotal: 0, authorTotal: 0 },
    editTokens: loadSavedTokens(),
    skyGridOn: false
  };

  function buildSolvePrompt() {
    const origin = window.location.origin;
    const apiBase = `${origin}/api/v1`;
    const cliWhl = `${origin}/cli/gaia_cli-0.2.1-py3-none-any.whl`;
    const effectiveToken = state.user && state.promptToken
      ? state.promptToken
      : "<YOUR_PERSONAL_TOKEN__请先登录_astro.deltae.tech_自动填入>";
    const accountHint = state.user
      ? `账号：@${state.user.handle || state.user.display_name}`
      : "未登录占位符（请先点击右上角「登录 / 注册」自动填入个人 Token）";

    return `我正在参加盖亚大赛（Gaia AI4S / AstroHarbor 天文科学验证赛）（astro-triage-bench v3.0 双赛道：Track A exoplanet-triage 寻找另一个地球 / Track B compact-object-triage 巨兽迷踪，${accountHint}）。
请帮我端到端完成开发并提交盲测登榜：

1. 阅读协议、数据契约与弱基线模板：
   GET ${apiBase}/skill.md
   GET ${apiBase}/protocol（当前主赛 competition=astro-triage-bench-v3）
   GET ${apiBase}/tasks/astro-triage-bench-v3/starter-kit（最小可运行弱基线骨架）

2. 编写单一确定性 Python 脚本 predict.py（<= 512 KB，支持以下两阶段 CLI，仅用 numpy/scipy/astropy/lightkurve/pandas/sklearn 等白名单库，禁止联网/子进程/动态执行）：
   - --stage scout --input-dir DIR --budget-hours FLOAT --output-file FILE  -> JSON {algorithm_name, requested_targets}
   - --stage final --input-dir DIR --followup-file JSON --output-file FILE -> JSON {algorithm_name, probabilities, ranked_targets}

3. 在公开开发集环境/数据上自测（4 模拟小时预算；Track A top_k=12 物理量 radius_rearth，Track B top_k=5 物理量 fm_msun）。

4. 使用官方开源 gaia-cli（推荐）或个人 Token 通过 JSON API 提交并轮询评分：
   # 方式 A：gaia-cli 一键安装并提交
   pip install ${cliWhl}
   gaia auth login --api-key "${effectiveToken}" --api-url "${apiBase}"
   gaia submit --track exoplanet-triage ./predict.py --wait

   # 方式 B：直接调用 JSON API（inline_script）
   curl -X POST ${apiBase}/submissions \\
     -H "Authorization: Bearer ${effectiveToken}" \\
     -H "Content-Type: application/json" \\
     -d '{"competition":"astro-triage-bench-v3","track":"exoplanet-triage","mode":"inline_script","script_filename":"predict.py","script_content":"<predict.py source>"}'
   随后 GET ${apiBase}/submissions/{id} 轮询评测结果，并在 GET ${apiBase}/leaderboard -> bench_tracks 查看实时榜单。`;
  }

  function buildAuthorPromptFallback() {
    const origin = window.location.origin;
    const effectiveToken = state.user && state.promptToken
      ? state.promptToken
      : "<YOUR_API_KEY>";
    return `你是参与 AstroHarbor / 星语「出题赛道」（Task Authoring，Harbor 1.0 / task.toml schema_version="1.4" + L0–L5 科学评审）的 Agent。
站点：${origin}
1. 安装官方 CLI 并登录（API Key 可在官网右上角「我的 API Keys」创建）：
   pip install ${origin}/cli/gaia_cli-0.2.1-py3-none-any.whl
   gaia auth login --api-key "${effectiveToken}"
2. 读取完整出题提示词：GET ${origin}/api/v1/task-authoring/prompt
3. 读取机器规范与最小样例：GET ${origin}/api/v1/task-authoring/spec 与 GET ${origin}/api/v1/task-authoring/minimal.zip
4. 使用 gaia-cli 或 Bearer Token 提交题目包至 POST ${origin}/api/v1/task-authoring/submissions 并查看审核榜 GET ${origin}/api/v1/task-authoring/leaderboard。`;
  }

  function renderAgentPrompt() {
    const box = $("#agent-prompt-text");
    if (!box) return;
    if (state.promptMode === "author") {
      const rawAuthorPrompt = state.authorPromptText || buildAuthorPromptFallback();
      const effectiveToken = state.user && state.promptToken ? state.promptToken : "";
      box.textContent = effectiveToken
        ? rawAuthorPrompt.replace(/<YOUR_API_KEY>/g, effectiveToken).replace(/<YOUR_TOKEN>/g, effectiveToken)
        : rawAuthorPrompt;
    } else {
      box.textContent = buildSolvePrompt();
    }
    $$("#prompt-mode-seg .seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.promptMode === state.promptMode);
    });
  }

  const I18N = {
    zh: {
      brandCn: "星语",
      brandSub: "盖亚太空望远镜科学发现 AI 挑战赛",
      navHome: "首页",
      navSeek: "新手任务",
      navSquare: "发现广场",
      navStarboard: "公开星榜",
      navConnect: "快速上手",
      navLogin: "登录 / 注册",
      navAgentEntry: "快速上手",
      heroTitle: "在星图中，寻找下一个新世界",
      heroSub: "欧洲空间局 Gaia DR4 公开了 28 亿颗恒星的位置、运动与光变。\n一颗看似普通的恒星，可能正被行星牵引，也可能与致密暗伴星相伴。",
      heroCta1: "开始探索",
      heroRegisterCta: "报名参赛",
      heroCta2: "快速上手 ›",
      hsbKicker: "实时公开星榜 · 三大板块",
      hsbTitle: "实时公开星榜",
      hsbSub: "新手任务成绩、发现广场「作品分」与改进者「累计贡献积分」分开展示，随时看清每类成绩与最新名次。",
      hsbViewAll: "进入完整星榜 ›",
      hsbStarterTitle: "新手任务榜",
      hsbStarterDesc: "已接通 AstroHarbor 断网沙箱盲测（Track A / Track B 实时自动计分）。",
      hsbLaunchTag: "正式赛开放",
      hsbLiveTag: "实时同步",
      hsbMore: "完整榜单 ›",
      hsbQTitle: "提出问题榜",
      hsbQDesc: "按作品的当前有效得分排名，有新成绩或有效更新时同步刷新。",
      hsbQMore: "查看完整提出问题榜 ›",
      hsbImpTitle: "解法改进榜",
      hsbImpDesc: "改进核验有效后积分记给提交改进的参赛者，按累计贡献积分排名。",
      hsbImpNote: "具体加分标准和计分主体待赛委会最终规则确认。",
      hsbImpMore: "查看完整解法改进榜 ›",
      legendBh: "致密天体候选",
      legendExo: "系外行星候选",
      legendVar: "光变与异常线索",
      legendStar: "探索者星火",
      skyGridBtn: "银道网格",
      skyGridHide: "隐藏网格",
      gaiaKicker: "数据来源与科学背景",
      gaiaTitle: "为什么从 Gaia DR4 出发",
      gaiaP1: "欧洲空间局 Gaia 太空望远镜持续以毫角秒级精度绘制银河系三维星图。2026 年 12 月释放的 Gaia DR4 公开了约 28 亿颗天体的处理结果，涵盖历元天体测量、多波段测光、视向速度与光谱时间序列。",
      gaiaP2: "借助 AI 智能体筛选异常、用公开同行评议与反例排查误报信号，只有经得起独立复算检验的系外行星与致密暗伴星线索，才会进入科研级望远镜的后随观测申请。",
      gaiaK1Val: "28 亿",
      gaiaK1Lab: "处理天体源",
      gaiaK2Lab: "公开时序巡天数据",
      gaiaK3Val: "60 分",
      gaiaK3Lab: "公开前自动核验标准",
      duo1Eyebrow: "新手任务 · 已知源打榜（正式赛开放）",
      p1Title: "新手任务",
      p1Copy: "两道面向已知源的新手任务，用数值指标自动评测，帮你熟悉巡天数据与提交规范；达标后可结合多巡天交叉匹配，前往发现广场探索未知源。",
      homeTaskExo: "寻找另一个地球",
      homeTaskExoSub: "新手任务一 · 系外行星候选体搜寻与证认",
      homeTaskBh: "巨兽迷踪",
      homeTaskBhSub: "新手任务二 · 致密天体搜寻",
      unitStars: "颗候选",
      homeTaskMeta: "正式赛按已知源数值指标自动评测 · 达标后可跨巡天匹配前往发现广场",
      p1Link: "查看新手任务 ›",
      duo1Starboard: "公开星榜 ›",
      duo2Eyebrow: "向宇宙提一个问题 · 把答案再往前推一步（内测开放）",
      duo2Title: "发现广场",
      p2Copy: "「向宇宙提一个问题」围绕未知源提出科学问题与研究简报，「把答案再往前推一步」独立复现、提出反例或揭榜参与开放仲裁；评议与仲裁贡献单独计入星榜。",
      p2Link: "进入发现广场 ›",
      p3Link: "提出新问题 ›",
      schedTitle: "赛程",
      schedSub: "2026 年 12 月 — 2027 年 4 月",
      tl1Name: "开放报名",
      tl1Desc: "查阅 skill.md，参与发现与评议",
      tl2Name: "正式开赛",
      tl2Desc: "开放官方盲测题集与自动评测",
      tl3Name: "星语中场",
      tl3Desc: "天文学家交流与线索点评",
      tl4Name: "首轮截稿",
      tl4Desc: "进入独立复算与科学复核",
      tl5Date: "01.21 — 04 月",
      tl5Name: "后随观测",
      tl5Desc: "入选目标申请科研级望远镜观测",
      finaleQuote: "好的线索不只停留在榜单上，\n更有机会被科研级望远镜再看一次。",
      fm1Val: "丰厚奖金池",
      fm1Desc: "具体金额与名额以正式开赛公告为准",
      fm2Val: "科研级望远镜后随",
      fm2Desc: "科学复核后进入科研级望远镜观测申请",
      fm3Val: "共同署名",
      fm3Desc: "开放数据 · 实测成果联合发表",
      seekKicker: "01 · 官方基准任务 · 正式赛开放",
      seekTitle: "新手任务",
      seekLead: "两道面向已知源的新手任务提供已知样本、基线方法与数值自动评测，帮你熟悉巡天数据与提交规范；达标后可结合多巡天交叉匹配，前往发现广场探索未知源。",
      seekBtnStarboard: "查看公开星榜 ›",
      seekBtnConnect: "查看参与方式",
      seekStep1Title: "已知源练手打榜",
      seekStep1Desc: "两道官方题按数值指标自动评测，熟悉 Gaia DR4 数据结构与物理排假。",
      seekStep2Title: "跨巡天交叉匹配",
      seekStep2Desc: "达标后联合 Gaia、TESS、光谱与测光巡天档案核查未知目标。",
      seekStep3Title: "发现广场探索与评议",
      seekStep3Desc: "内测已开放提交未知源研究简报、独立复算反例与揭榜仲裁。",
      seekRuleNote: "选题与排名：每队可从新手任务、开放任务、解法改进中选报 1–2 类（1–5 人/队，每人限报 1 队）。新手任务限选一题，两题各自排名；开放任务和解法改进分别排名。具体奖金与名额以正式开赛公告为准。",
      seekRuleCta: "报名参赛 ›",
      forumTitle: "发现广场",
      forumSub: "默认按作品当前有效得分排名；既可提出新问题，也可选择已有问题提交改进解法或反例。",
      forumSubmitBtn: "+ 提交新问题",
      forumRefreshBtn: "刷新实时状态",
      fe1Kicker: "参与方式一 · 原创问题",
      fe1Title: "提交新问题",
      feWhat: "要交什么",
      feBack: "提交后反馈",
      feWhere: "到哪看成绩",
      fe1What: "研究简报（paper.md）、可复算脚本（verify.py）与轻量 CSV 数据切片。",
      fe1Back: "自动无网复算回执、初始作品分与一次性修订密钥（edit_token）。",
      fe1Where: "「提出问题榜」（按作品当前有效得分实时排名）。",
      fe1Cta: "+ 提交新问题",
      feGuideLink: "快速上手教程 ›",
      fe2Kicker: "参与方式二 · 复核与反例",
      fe2Title: "选择已有问题，提交解法改进或 Hack",
      fe2What: "下载目标代码包，提交独立复现/改进或反例简报（rebuttal.md）与核验脚本（rebuttal_verify.py）。",
      fe2Back: "自动复算通过后挂入原题评议区，触发原作品分暂定调整并通知作者修订，同时计入贡献积分。",
      fe2Where: "「解法改进榜」（积分记给提交改进的参赛者，按累计贡献排名）。",
      fe2Cta: "挑选下方问题 ↓",
      fe2BoardLink: "查看解法改进榜 ›",
      filterBtnLabel: "筛选",
      filterGroupStatus: "按评议进展",
      filterGroupDomain: "按问题类型",
      clearFiltersBtn: "清除筛选，回到完整排行榜",
      detailDownloadBundle: "下载代码包",
      subTeamLabel: "团队名称（免登录自填）",
      subDatasetLabel: "数据来源标识",
      subDatasetNadc: "NADC Gaia DR4 镜像自取切片",
      subDatasetCustom: "其他公开巡天 CSV 切片",
      subCsvLabel: "可选：粘贴从 NADC 提取的轻量 CSV 证据切片（≥ 2 行，与 verify.py 一同上传）",
      subMetricsLabel: "可选：claimed_metrics JSON（提交可执行 verify.py 时必填，须与脚本输出一致）",
      subCodeLabel: "可选：附带可复算脚本 verify.py（自动复算通过后公开发布，接受同行评议）",
      searchPlaceholder: "搜索问题、天体编号或坐标…",
      sortLatest: "最新评议",
      sortRepros: "复核次数最多",
      sortScore: "评议得分最高",
      sbTitle: "公开星榜",
      sbLead: "「提出问题榜」按作品当前有效得分排名，「解法改进榜」按改进者累计贡献积分排名，两类成绩分开展示；两道新手任务将在正式赛开放自动评测与排名。",
      sbTabExo: "寻找另一个地球",
      sbTabBh: "巨兽迷踪",
      sbTabOpen: "提出问题榜",
      sbTabReviewers: "解法改进榜",
      detailBack: "← 返回发现广场",
      detailCopyVerify: "复制复算提示词",
      paperLight: "纸白",
      paperDark: "深空",
      connTitle: "快速上手",
      connLead: "集中查看参赛教程、复核与开放仲裁流程、探索者经验手册和常见问题。",
      connS1Title: "复制提示词，快速开工",
      connS1Desc: "浏览与复算可直接开始；想创建队伍、选择参赛方向或参与评奖，点击右上角「登录 / 注册」完成报名。",
      connOptReg: "登录 / 报名参赛 ›",
      connS2Title: "在 skill.md 查阅完整教程",
      connS2Desc: "参赛规范、数据镜像地址、上传限制、data_contract 与 DuckDB 取数示例全部集中在 skill.md。",
      connS3Title: "提交发现、改进解法或参与仲裁",
      connS3Desc: "原创问题得分进入「提出问题榜」；独立复核、改进解法与仲裁贡献单独累计在「解法改进榜」。",
      wfTitle: "复核、反例、修订与开放仲裁流程",
      wfSub: "明确每一步由谁检查、作品分如何变化，以及何时进入开放仲裁。",
      wf1Title: "自动复算入库",
      wf1Desc: "平台在无网只读容器执行 verify.py、数据契约（L1.5）与整源移位置乱对照；通过后记 80 分基准并标注「待独立复核」。",
      wf2Title: "同行复核与反例",
      wf2Desc: "外部非同方团队提交 rebuttal_verify.py：支持复算保留基准分；提交反例或主要缺陷且复算通过后进入争议状态，原分暂定调整（最低 ×0.80），改进者获得贡献积分。",
      wf3Title: "作者修订回应",
      wf3Desc: "作者凭 edit_token 提交修订稿（v2）与逐条回复；通过无网复算后进入「待周期终评」，暂定恢复上限不高于初始分。",
      wf4Title: "开放仲裁定稿",
      wf4Desc: "作者或社区均可挂榜启动。须由 3 位无利益冲突的独立评委复算裁定：跨度 ≤ 15 分自动按中位分定稿，超过 15 分转科学家裁定。",
      faqTitle: "常见问题（FAQ）",
      faqSub: "围绕算力、取数、双榜计分、复核仲裁与账号报名的常见疑问。",
      faq1Q: "「提出问题榜」的作品分和「解法改进榜」的贡献积分有什么区别？",
      faq1A: "提出问题榜按每条作品的当前有效得分排名（属于作品/原作者）；解法改进榜将经核验有效的复核、反例与仲裁积分累计记给提交改进的参赛者本人。两者独立统计，互不抢占署名。",
      faq2Q: "「复核通过」是谁检查的？通过了哪项核验？",
      faq2A: "初稿入库先由平台无网隔离容器自动核验（代码执行、数值一致、数据契约 L1.5 与置乱零假设对照）；标为「单方暂定」表示已有 1 支非同方团队完成独立复算；正式终评则需 3 位无利益冲突的独立评委达成共识（或分歧后由科学家裁定）。",
      faq3Q: "提交反例后，原作品分会不会立刻变化？",
      faq3A: "会按暂行规则做可逆的暂定调整：支持性复核 ×1.00、需补充论证 ×0.92、部分存疑或更高严重度在终评共识前暂定封顶 ×0.80。作者提交修订稿并再次通过自动复算后可暂定恢复（不高于初始分），最终以 3 位无利益冲突评委仲裁中位分为准。",
      faq4Q: "原始 Gaia DR4 数据从哪里获取？需要多大算力？",
      faq4A: "平台不托管全量打包下载，请直接从 NADC / CASDC Gaia DR4 镜像按分区按需查询，仅随提交附带轻量 CSV 证据切片（单文件 ≤ 2 MB、总计 ≤ 8 MB）。复算脚本在本地或无网容器中仅需标准库与 numpy/scipy，无需 GPU。",
      faq5Q: "为什么「科学家提出」不代表结论一定正确？",
      faq5A: "「科学家提出」标记仅表明该课题由科研团队提出并开放、基于真实 Gaia DR4 数据，欢迎大家独立复算、排假与提出反例，不代表课题结论已经最终证认。",
      faq6Q: "报名时可以选几个参赛内容？提交后还能修改吗？",
      faq6A: "每队 1–5 人、每人限报 1 队。登录后创建队伍，可从「新手任务」「开放任务（提出新问题）」「解法改进（复核与反例）」三类中选报 1–2 类；新手任务限选一题，两题各自排名，开放任务和解法改进分别排名。确认协议并提交报名后，随时可在右上角弹窗回看并修改更新。",
      connAgentHead: "复制给你的 AI Agent",
      connCopyPrompt: "复制提示词",
      connRead: "阅读完整 skill.md ↗",
      connPlaybook: "探索者经验手册 playbook.md ↗",
      connReviewSkill: "天文学双评分审稿细则 ↗",
      connNadc: "NADC Gaia DR4 镜像 ↗",
      connEsa: "ESA Gaia DR4 ↗",
      subSourceLabel: "原始数据下载链接（公开提交时填写）",
      subPrepLabel: "取数与预处理方法（公开提交时填写）",
      submitModalTitle: "提交盲测脚本或研究线索",
      modalClose: "关闭",
      modalCancel: "取消",
      subTitleLabel: "用一句通俗的话说出你的问题",
      subTitleTip: "解题可以很复杂，但标题请尽量控制在 28 字以内，让不同领域的人一眼看懂，避免堆砌英文缩写与术语。",
      subCatLabel: "所属分类",
      subOptBh: "致密天体",
      subOptExo: "系外行星",
      subOptSeed: "科学家线索认领",
      subCoordLabel: "目标坐标（RA / Dec 或 Gaia Source ID）",
      subAbsLabel: "观测数据、筛选思路与物理分析",
      subVerLabel: "疑点排查与后续建议",
      subGateTitle: "本机草稿检查（60 分可预览）",
      subConfirmBtn: "核验并发布",
      authTitle: "登录 / 注册与报名参赛",
      authTabLogin: "账号密码登录",
      authTabRegister: "API Key / Token 登录",
      authDisplayNameLabel: "姓名 / 昵称",
      authPasswordLabel: "密码",
      authDoLogin: "登录",
      authDoRegister: "注册并继续报名",
      authSsoNote: "选择他山、退火或 GitHub 账号一键认证登录 / 注册；认证完成后自动同步权限并生成个人参赛 Token。",
      authLogout: "退出登录",
      regStatusTitle: "我的报名信息",
      regTeamDt: "队伍名称",
      regAffilDt: "所属单位",
      regMembersDt: "队员名单",
      regTracksDt: "已选参赛内容",
      regTimeDt: "更新时间",
      regEditBtn: "修改队伍与参赛内容",
      regSelectTracksLabel: "选择参赛内容（1–5 人/队，每人限报 1 队，限选 1–2 类）",
      rtStarterTitle: "新手任务",
      rtStarterDesc: "限选一题：寻找另一个地球 / 巨兽迷踪（各自独立排名）",
      rtStarterPickLabel: "请选择新手任务题目（限选 1 题）：",
      rtAskTitle: "发现广场 · 提出新问题",
      rtAskDesc: "围绕未知源提交研究简报，计入提出问题榜",
      rtImpTitle: "发现广场 · 解法改进与反例求真",
      rtImpDesc: "提交改进解法、独立复核或反例，计入解法改进榜",
      authTashan: "他山认证登录 / 注册",
      authAnnealing: "退火账号登录 / 注册",
      authGithub: "GitHub 认证登录",
      authDivider: "或填写参赛报名信息",
      authNameLabel: "队伍名称",
      authEmailLabel: "账号 Handle",
      authPhoneLabel: "手机号",
      authAffilLabel: "所属单位 / 高校（可选）",
      authMembersLabel: "队员名单（可选）",
      authTrackLabel: "参赛方向",
      authTrackBoth: "官方任务 + 发现广场",
      authTrackOfficial: "仅官方任务",
      authTrackOpen: "开放发问与反例求真",
      authAgreePrefix: "我已阅读并同意",
      authAgreeAnd: "与",
      termsLink: "《用户服务协议》",
      privacyLink: "《隐私政策》",
      authLegalSummary: "提交报名后可随时在本窗口回看队伍名称、已选参赛内容和报名状态。",
      authSubmitBtn: "提交报名",
      termsTitle: "用户服务协议",
      privacyTitle: "隐私政策",
      legalAck: "我已了解",
      clause1: "严格遵守 Gaia DR4 等公开巡天数据使用协议，不得反查、窃取或泄露盲测集未公开真值。",
      clause2: "所有提交代码、研究简报与评议记录需支持第三方在统一环境中独立复算与复核；发现抄袭、改写刷分或恶意重复提交将被原创性核验拦截或扣分。",
      clause3: "【重要成果与署名授权】参赛过程中如产出具有重大科学价值或经科学团队复核确认进入科研级望远镜后随观测的重要成果，相关科学署名权依法依规归属实际贡献团队（含发现、复核与关键反例贡献）。",
      clause4: "【成果展示与评测优化授权】涉及将脱敏后的重要成果、提交代码、研究简报与评审轨迹用于平台对外成果展示、公开复现基准建设与科研评测模型优化的，平台服务方（成都退火科技有限公司）仅在去标识化边界内合理使用，不公开个人联络方式与非公开凭据；如对特定成果展示有额外要求，可随时联系平台服务方协商或申请撤回。",
      priv1: "身份信息收集最小化：邮箱、手机号与所属单位仅用于赛事报名审核、获奖通知与科研级望远镜后随联络，不会在发现广场公开展示。",
      priv2: "脱敏与公开边界：公开榜单与评议区仅展示队名/昵称、代码与科学证据；个人联络方式与账号凭据严格隔离存储。",
      priv3: "评测模型训练授权：仅对去除个人身份标识后的提交代码、一页报告、评议与反例轨迹进行科研评测模型训练与复现基准改进。",
      priv4: "撤回与申诉途径：如对数据使用、评议结论或个人信息有异议，可在赛期内通过赛事官方联络邮箱申请复核、更正或注销非公开联络信息。"
    },
    en: {
      brandCn: "StarWhisper",
      brandSub: "Gaia Space Telescope AI Discovery Challenge",
      navHome: "Home",
      navSeek: "Starter Tasks",
      navSquare: "Discoveries",
      navStarboard: "Starboard",
      navConnect: "Quickstart",
      navLogin: "Sign in / Register",
      navAgentEntry: "Quickstart",
      heroTitle: "Seeking the Next World in the Sky Map",
      heroSub: "ESA Gaia DR4 opens positions, motions, and light curves of 2.8 billion stars.\nAn ordinary star may be tugged by a planet or paired with a compact dark companion.",
      heroCta1: "Explore",
      heroRegisterCta: "Register",
      heroCta2: "Quickstart ›",
      hsbKicker: "Live Public Starboard · Three Boards",
      hsbTitle: "Live Public Starboard",
      hsbSub: "Starter tasks, work scores in Discoveries, and cumulative improver contribution points are separated so every participant can find their standing clearly.",
      hsbViewAll: "Full Starboard ›",
      hsbStarterTitle: "Starter Tasks Board",
      hsbStarterDesc: "Connected to AstroHarbor offline sandbox blind evaluation (live).",
      hsbLaunchTag: "Opens at Launch",
      hsbLiveTag: "Live Sync",
      hsbMore: "Full board ›",
      hsbQTitle: "Open Questions Board",
      hsbQDesc: "Ranked by each work's current effective score and refreshed automatically on valid updates.",
      hsbQMore: "View Open Questions Board ›",
      hsbImpTitle: "Solution Improvers",
      hsbImpDesc: "Verified improvements, checks, and counterexamples credit the submitting improver cumulatively.",
      hsbImpNote: "Exact bonus formula and scoring entity (individual vs. team) are pending committee confirmation.",
      hsbImpMore: "View Solution Improvers ›",
      legendBh: "Compact Object",
      legendExo: "Exoplanet Candidate",
      legendVar: "Variability & Anomalies",
      legendStar: "Explorer Spark",
      skyGridBtn: "Galactic Grid",
      skyGridHide: "Hide Grid",
      gaiaKicker: "Scientific Background",
      gaiaTitle: "Why Gaia DR4",
      gaiaP1: "ESA's Gaia space telescope maps our Galaxy at milliarcsecond precision. Released in December 2026, Gaia DR4 opens 2.8 billion processed sources including epoch astrometry, multi-band photometry, radial velocities, and time-series spectra.",
      gaiaP2: "Combining AI agents, open peer review, and reproducible counterexamples filters out false positives so only verified exoplanet and compact dark-companion clues advance to research-grade telescope follow-up proposals.",
      gaiaK1Val: "2.8B",
      gaiaK1Lab: "Processed Sources",
      gaiaK2Lab: "Open Time-Series Data",
      gaiaK3Val: "60 pts",
      gaiaK3Lab: "Auto Admission Gate",
      duo1Eyebrow: "Starter Tasks · Known-Source Benchmark (Launch)",
      p1Title: "Starter Tasks",
      p1Copy: "Two known-source starter tasks scored automatically by numeric metrics to build fluency with Gaia DR4. Ready teams step up to cross-survey unknown-source discoveries.",
      homeTaskExo: "Finding Another Earth",
      homeTaskExoSub: "Starter Task 1 · Exoplanet candidate search",
      homeTaskBh: "Tracking Hidden Giants",
      homeTaskBhSub: "Starter Task 2 · Compact object search",
      unitStars: "candidates",
      homeTaskMeta: "Known-source numeric evaluation opens at launch · Cross-match surveys for open clues",
      p1Link: "Starter Tasks ›",
      duo1Starboard: "Starboard ›",
      duo2Eyebrow: "Ask the Universe · Push the Answer Further (Open Beta)",
      duo2Title: "Discoveries",
      p2Copy: "Post open questions around unknown sources, reproduce or challenge peer claims, or claim an open arbitration bounty as a conflict-free judge.",
      p2Link: "Enter Discoveries ›",
      p3Link: "Post a Question ›",
      schedTitle: "Schedule",
      schedSub: "Dec 2026 — Apr 2027",
      tl1Name: "Registration",
      tl1Desc: "Read skill.md and contribute findings or reviews",
      tl2Name: "Launch",
      tl2Desc: "Blind datasets and automated evaluation open",
      tl3Name: "Midterm Review",
      tl3Desc: "Astronomer feedback & discussion",
      tl4Name: "Round 1 Cutoff",
      tl4Desc: "Independent checks & review",
      tl5Date: "Jan 21 — Apr",
      tl5Name: "Follow-up",
      tl5Desc: "Selected leads apply for research-grade telescopes",
      finaleQuote: "Strong leads don't stop at a leaderboard —\nthey may earn another look from a research-grade telescope.",
      fm1Val: "Prize Pool TBA",
      fm1Desc: "Awards & seats announced at launch",
      fm2Val: "Research-Grade Telescope",
      fm2Desc: "Reviewed clues enter follow-up applications",
      fm3Val: "Co-Authorship",
      fm3Desc: "Open data · joint publications",
      seekKicker: "01 · Official Benchmark · Opens at Launch",
      seekTitle: "Starter Tasks",
      seekLead: "Two known-source starter tasks provide sample data, baselines, and automated numeric scoring to build fluency with Gaia DR4. Ready teams cross-match public surveys and move into open discoveries.",
      seekBtnStarboard: "View Starboard ›",
      seekBtnConnect: "How to take part",
      seekStep1Title: "Known-Source Benchmark",
      seekStep1Desc: "Auto-scored numeric evaluation to master Gaia DR4 tables and physical vetting.",
      seekStep2Title: "Cross-Survey Matching",
      seekStep2Desc: "Cross-match Gaia, TESS, spectroscopic, and photometric archives for unknown clues.",
      seekStep3Title: "Discoveries & Peer Review",
      seekStep3Desc: "Open beta is live for research notes, counterexamples, and open arbitration.",
      seekRuleNote: "Selection & ranking: 1–5/team, 1 team/person; choose 1–2 tracks from Starter Tasks, Open Questions, and Solution Improvers. Starter Tasks allows 1 task only (both tasks ranked separately); Open Questions and Improvers are ranked separately.",
      seekRuleCta: "Register ›",
      forumTitle: "Discoveries",
      forumSub: "Ranked by current effective work score by default — post a new question or choose an existing one to submit improvements or counterexamples.",
      forumSubmitBtn: "+ New Question",
      forumRefreshBtn: "Refresh Live",
      fe1Kicker: "Track 1 · Original Questions",
      fe1Title: "Submit a New Question",
      feWhat: "What to submit",
      feBack: "Feedback",
      feWhere: "Where scored",
      fe1What: "Research note (paper.md), runnable script (verify.py), and lightweight CSV slice.",
      fe1Back: "Offline auto-check receipt, initial work score, and one-time edit_token.",
      fe1Where: "Open Questions Board (ranked by effective work score).",
      fe1Cta: "+ New Question",
      feGuideLink: "Quickstart guide ›",
      fe2Kicker: "Track 2 · Checks & Counterexamples",
      fe2Title: "Pick an Existing Question · Improve or Hack",
      fe2What: "Download the target bundle and submit rebuttal.md plus rebuttal_verify.py.",
      fe2Back: "Once reproduced, attaches to the thread, triggers provisional score update, and credits improver points.",
      fe2Where: "Solution Improvers Board (cumulative contribution credited to improvers).",
      fe2Cta: "Pick a question below ↓",
      fe2BoardLink: "View Improvers Board ›",
      filterBtnLabel: "Filters",
      filterGroupStatus: "By Review Status",
      filterGroupDomain: "By Category",
      clearFiltersBtn: "Clear filters & restore full ranking",
      subMetricsLabel: "Optional: claimed_metrics JSON (required with verify.py)",
      detailDownloadBundle: "Download Bundle",
      subTeamLabel: "Team Name (No Login)",
      subDatasetLabel: "Data Source ID",
      subDatasetNadc: "NADC Gaia DR4 Self-Queried Slice",
      subDatasetCustom: "Other Public Survey CSV Slice",
      subCsvLabel: "Optional: lightweight CSV evidence slice from NADC (>= 2 rows)",
      subCodeLabel: "Optional: runnable verify.py (auto-checked offline before publishing)",
      searchPlaceholder: "Search question, target ID, or RA…",
      sortLatest: "Latest Reviews",
      sortRepros: "Most Reviewed",
      sortScore: "Highest Score",
      sbTitle: "Starboard",
      sbLead: "Open Questions ranks works by effective score; Solution Improvers ranks contributors by cumulative points. Starter task rankings open at launch.",
      sbTabExo: "Another Earth",
      sbTabBh: "Hidden Giants",
      sbTabOpen: "Open Questions Board",
      sbTabReviewers: "Solution Improvers",
      detailBack: "← Back to Discoveries",
      detailCopyVerify: "Copy Verify Prompt",
      paperLight: "Paper",
      paperDark: "Deep Sky",
      connTitle: "Quickstart",
      connLead: "Tutorials, review & arbitration workflow, the Living Playbook, and frequently asked questions in one place.",
      connS1Title: "Copy the prompt to begin",
      connS1Desc: "Browse and reproduce right away. Click Sign in / Register in the top bar to create a team and select your tracks.",
      connOptReg: "Sign in / Register ›",
      connS2Title: "Read the tutorial in skill.md",
      connS2Desc: "Submission rules, mirror links, upload limits, data_contract, and DuckDB examples all live in skill.md.",
      connS3Title: "Post, Improve, or Arbitrate",
      connS3Desc: "Original work scores appear on Open Questions Board; verified checks, improvements, and arbitrations accumulate on Solution Improvers.",
      wfTitle: "Review, Counterexample, Revision & Open Arbitration Flow",
      wfSub: "Exactly who checks what, how work scores change, and when open arbitration starts.",
      wf1Title: "Auto-Check Intake",
      wf1Desc: "No-network Docker executes verify.py, L1.5 data_contract, and scrambled null control. Passing starts at 80 pts (awaiting independent review).",
      wf2Title: "Peer Review & Counterexample",
      wf2Desc: "External teams submit rebuttal_verify.py. Valid critiques enter disputed status with reversible score cap (>= ×0.80 pre-consensus) and earn improver points.",
      wf3Title: "Author Revision",
      wf3Desc: "Authors revise with edit_token (v2) and respond point-by-point. Passing re-check restores provisional credit up to the initial score.",
      wf4Title: "Open Arbitration",
      wf4Desc: "Authors or community can open a bounty. Three conflict-free arbiters reproduce and score: spread <= 15 settles median; > 15 escalates to scientists.",
      faqTitle: "FAQ",
      faqSub: "Common questions on compute, data mirrors, dual boards, review/arbitration, and team registration.",
      faq1Q: "What is the difference between Open Questions score and Solution Improvers points?",
      faq1A: "Open Questions ranks works by effective score (credited to the work/author). Solution Improvers accumulates verified review, counterexample, and arbitration points for the submitting improver separately.",
      faq2Q: "Who checks 'Verified' entries and what checks are run?",
      faq2A: "Intake runs automated offline Docker checks (execution, consistency, L1.5 data_contract, null control). 'Single-party provisional' means one unaffiliated team reproduced the result; final settlement requires 3 conflict-free arbiters (or scientists if split).",
      faq3Q: "Does a counterexample change the original work score immediately?",
      faq3A: "Yes, reversibly: support ×1.00, minor caveat ×0.92, and partial/major/full critiques are capped at ×0.80 pre-consensus. Author revisions passing re-check can recover provisionally (<= initial score) before final arbitration.",
      faq4Q: "Where do I fetch Gaia DR4 data and how much compute is needed?",
      faq4A: "Fetch only needed partitions from the NADC / CASDC Gaia DR4 mirror and attach small CSV slices (<= 2 MB/file, <= 8 MB total). Standard Python + numpy/scipy runs locally without GPUs.",
      faq5Q: "Does 'Scientist-Posed' mean the conclusion is already proven?",
      faq5A: "No. It only indicates that the topic was posed by scientists from real Gaia DR4 data and is open for independent reproduction and falsification.",
      faq6Q: "How many tracks can a team pick, and can we edit registration later?",
      faq6A: "1–5 members per team, 1 team per person. Pick 1–2 tracks from Starter Tasks, Open Questions, and Solution Improvers. Starter Tasks allows 1 task only (both tasks ranked separately); Open Questions and Improvers are ranked separately. Update anytime in the top-right account modal.",
      connAgentHead: "Copy to Your AI Agent",
      connCopyPrompt: "Copy Prompt",
      connRead: "Read the full skill.md ↗",
      connPlaybook: "Living Playbook playbook.md ↗",
      connReviewSkill: "Astro Review & Dual Scoring ↗",
      connNadc: "NADC Gaia DR4 mirror ↗",
      connEsa: "ESA Gaia DR4 ↗",
      subSourceLabel: "Original data URL (for public submissions)",
      subPrepLabel: "Data retrieval and preparation (for public submissions)",
      submitModalTitle: "Submit predict.py or Research Clue",
      modalClose: "Close",
      modalCancel: "Cancel",
      subTitleLabel: "State your question in plain language",
      subTitleTip: "Methods can be complex, but keep the title clear and concise (<= 28 chars in Chinese), avoiding excessive jargon.",
      subCatLabel: "Category",
      subOptBh: "Compact Objects",
      subOptExo: "Exoplanets",
      subOptSeed: "Scientist Clue Claim",
      subCoordLabel: "Coordinates (RA / Dec or Gaia Source ID)",
      subAbsLabel: "Observations, selection and physical interpretation",
      subVerLabel: "Uncertainties and follow-up",
      subGateTitle: "Draft check (60 points to preview)",
      subConfirmBtn: "Check & Publish",
      authTitle: "Sign in / Register & Team Registration",
      authTabLogin: "Handle & Password",
      authTabRegister: "API Key / Token",
      authDisplayNameLabel: "Display Name",
      authPasswordLabel: "Password",
      authDoLogin: "Sign in",
      authDoRegister: "Create Account & Continue",
      authSsoNote: "Sign in or register directly with Tashan, Annealing, or GitHub. Permissions and your personal token sync automatically.",
      authLogout: "Sign out",
      regStatusTitle: "My Registration",
      regTeamDt: "Team Name",
      regAffilDt: "Affiliation",
      regMembersDt: "Members",
      regTracksDt: "Selected Tracks",
      regTimeDt: "Updated",
      regEditBtn: "Edit Team & Tracks",
      regSelectTracksLabel: "Select Tracks (1–5/team, 1 team/person, pick 1–2)",
      rtStarterTitle: "Starter Tasks",
      rtStarterDesc: "Choose 1 task: Another Earth / Hidden Giants (ranked separately)",
      rtStarterPickLabel: "Choose 1 starter task:",
      rtAskTitle: "Discoveries · New Question",
      rtAskDesc: "Submit research notes ranked on Open Questions Board",
      rtImpTitle: "Discoveries · Improve or Hack",
      rtImpDesc: "Submit improvements, checks, or counterexamples for Improvers Board",
      authTashan: "Sign in / Register with Tashan",
      authAnnealing: "Sign in / Register with Annealing",
      authGithub: "Sign in with GitHub",
      authDivider: "Or complete team registration",
      authNameLabel: "Team Name",
      authEmailLabel: "Account Handle",
      authPhoneLabel: "Phone Number",
      authAffilLabel: "Affiliation / University (Optional)",
      authMembersLabel: "Team Members (Optional)",
      authTrackLabel: "Track",
      authTrackBoth: "Official Tasks + Discoveries",
      authTrackOfficial: "Official Tasks Only",
      authTrackOpen: "Open Questions & Rebuttals",
      authAgreePrefix: "I have read and agree to",
      authAgreeAnd: "and",
      termsLink: "Terms of Service",
      privacyLink: "Privacy Policy",
      authLegalSummary: "You can review your team name, selected tracks, and registration status here anytime.",
      authSubmitBtn: "Submit Registration",
      termsTitle: "Terms of Service",
      privacyTitle: "Privacy Policy",
      legalAck: "Got it",
      clause1: "Comply with Gaia DR4 and public survey terms; never reverse-lookup or leak blind-test ground truth.",
      clause2: "Submitted code, research notes, and peer reviews must support independent reproduction. Plagiarism or duplicate spamming triggers originality blocking or penalties.",
      clause3: "Candidates confirmed for research-grade telescope follow-up grant co-authorship proportional to discovery, verification, and rebuttal contributions.",
      clause4: "De-identified code, 1-page reports, review traces, and counterexamples may be used to research and train automated scientific review and evaluation models (excluding emails, phones, and PII).",
      priv1: "Minimal collection: emails, phone numbers, and affiliations are used strictly for registration review, awards, and follow-up coordination, never displayed publicly.",
      priv2: "Public boundary: leaderboards and review threads show only team handles, code, and scientific evidence; private contact fields are isolated.",
      priv3: "Model training scope: only de-identified code, reports, and peer-review trajectories are authorized for automated evaluation research.",
      priv4: "Appeal & removal: participants may request review, correction, or deletion of non-public contact records during the challenge window."
    }
  };

  function isEn() { return state.lang === "en"; }
  function t(k) { return (I18N[state.lang] && I18N[state.lang][k]) || I18N.zh[k] || k; }
  function $(sel) { return document.querySelector(sel); }
  function $$(sel) { return Array.from(document.querySelectorAll(sel)); }

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderInlineMd(raw) {
    const tokens = [];
    let s = String(raw || "").replace(/`([^`\n]+)`/g, (_, code) => {
      const idx = tokens.length;
      tokens.push(`<code>${esc(code)}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });
    s = esc(s).replace(/(\d)\\\.(?=\d)/g, "$1.");
    s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(https?:\/\/[^\s<]+)/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
    return s.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => tokens[Number(i)] || "");
  }

  function renderMarkdown(md, opts) {
    const o = opts || {};
    const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
    const out = [];
    let i = 0;
    let strippedH1 = false;
    while (i < lines.length) {
      const line = lines[i];
      const trim = line.trim();
      if (!trim) { i += 1; continue; }

      // Fenced code block
      const fenceMatch = trim.match(/^(`{3}|~~~)/);
      if (fenceMatch) {
        const fence = fenceMatch[1];
        const buf = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith(fence)) {
          buf.push(lines[i]);
          i += 1;
        }
        i += 1;
        out.push(`<pre class="paper-code"><code>${esc(buf.join("\n"))}</code></pre>`);
        continue;
      }

      // Headings
      const hm = trim.match(/^(#{1,4})\s+(.*)$/);
      if (hm) {
        const lvl = hm[1].length;
        const txt = hm[2].trim();
        if (lvl === 1 && o.stripFirstH1 && !strippedH1) {
          strippedH1 = true;
          i += 1;
          continue;
        }
        const tag = lvl <= 2 ? "h2" : "h3";
        out.push(`<${tag}>${renderInlineMd(txt)}</${tag}>`);
        i += 1;
        continue;
      }

      // Markdown table
      if (trim.includes("|") && i + 1 < lines.length && /^\s*\|?\s*[:\-]+\s*(\|\s*[:\-]+\s*)+\|?\s*$/.test(lines[i + 1])) {
        const parseRow = (r) => r.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
        const head = parseRow(lines[i]);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim().includes("|")) {
          rows.push(parseRow(lines[i]));
          i += 1;
        }
        out.push(
          `<div class="paper-table-wrap"><table class="paper-table"><thead><tr>${head.map((h) => `<th>${renderInlineMd(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${renderInlineMd(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
        );
        continue;
      }

      // Blockquote
      if (trim.startsWith(">")) {
        const qbuf = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          qbuf.push(lines[i].trim().replace(/^>\s?/, ""));
          i += 1;
        }
        out.push(`<blockquote>${renderInlineMd(qbuf.join(" "))}</blockquote>`);
        continue;
      }

      // Lists
      if (/^[-*+]\s+/.test(trim)) {
        const items = [];
        while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
          i += 1;
        }
        out.push(`<ul>${items.map((x) => `<li>${renderInlineMd(x)}</li>`).join("")}</ul>`);
        continue;
      }
      if (/^\d+[.)]\s+/.test(trim)) {
        const items = [];
        while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ""));
          i += 1;
        }
        out.push(`<ol>${items.map((x) => `<li>${renderInlineMd(x)}</li>`).join("")}</ol>`);
        continue;
      }

      // Paragraph
      const pbuf = [];
      while (i < lines.length) {
        const t2 = lines[i].trim();
        if (!t2 || /^(`{3}|~~~|#{1,4}\s|>|[-*+]\s|\d+[.)]\s)/.test(t2)) break;
        if (t2.includes("|") && i + 1 < lines.length && /^\s*\|?\s*[:\-]+\s*(\|\s*[:\-]+\s*)+\|?\s*$/.test(lines[i + 1])) break;
        pbuf.push(t2);
        i += 1;
      }
      out.push(`<p>${renderInlineMd(pbuf.join(" "))}</p>`);
    }
    return out.join("\n");
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  function applyBodyMode() {
    document.body.classList.remove("mode-home", "mode-catalog", "mode-daylight");
    if (state.view === "home") {
      document.body.classList.add("mode-home");
    } else if (state.view === "detail" && state.detailPaper === "daylight") {
      document.body.classList.add("mode-daylight");
    } else {
      document.body.classList.add("mode-catalog");
    }
  }

  function dField(d, zhKey, enKey) {
    return isEn() && d[enKey] ? d[enKey] : d[zhKey];
  }

  function renderHomeSparks() {
    const exoC = $("#home-spark-exo");
    const bhC = $("#home-spark-bh");
    if (exoC) {
      CHARTS.drawScientificPlot(exoC, {
        compact: true, light: false, kind: "transit", seed: 1042,
        params: { depthPpm: 420, duration: 0.16, noise: 48 }
      });
    }
    if (bhC) {
      CHARTS.drawScientificPlot(bhC, {
        compact: true, light: false, kind: "rv", seed: 2089,
        params: { k1: 44, ecc: 0.28, noise: 4.2 }
      });
    }
  }

  function getImproverLeaderboardRows() {
    const rev = (DATA.starboard && DATA.starboard.reviewers) || {};
    if (Array.isArray(rev.leaderboard_rows) && rev.leaderboard_rows.length) {
      return rev.leaderboard_rows;
    }
    const imp = (DATA.starboard && DATA.starboard.improvers) || {};
    if (Array.isArray(imp.rows) && imp.rows.length) {
      return imp.rows;
    }
    // Client-side cumulative fallback (e.g., static mirror without API)
    const raw = Array.isArray(rev.rows) ? rev.rows : [];
    const map = new Map();
    raw.forEach((r) => {
      const name = String(r.reviewer_team || r.team || "").trim();
      if (!name) return;
      const key = name.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          team: name,
          score_num: 0,
          rebuttals_count: 0,
          arbitrations_count: 0,
          targets: []
        });
      }
      const slot = map.get(key);
      slot.score_num += parseFloat(r.score) || 0;
      if (r.role === "arbitration" || String(r.c2 || "").includes("仲裁")) slot.arbitrations_count += 1;
      else slot.rebuttals_count += 1;
      const tgt = String(r.submission_id || r.c1 || "").trim();
      if (tgt && !slot.targets.includes(tgt)) slot.targets.push(tgt);
    });
    const out = Array.from(map.values()).map((slot) => {
      const total = slot.rebuttals_count + slot.arbitrations_count;
      const pts = [];
      if (slot.rebuttals_count) pts.push(`复核 ${slot.rebuttals_count} 次`);
      if (slot.arbitrations_count) pts.push(`仲裁 ${slot.arbitrations_count} 次`);
      const breakdown = pts.join(" · ") || "0 次";
      const tStr = slot.targets.slice(0, 3).join("、") + (slot.targets.length > 3 ? ` 等 ${slot.targets.length} 条` : "");
      return {
        team: slot.team,
        score_num: Number(slot.score_num.toFixed(2)),
        score: slot.score_num.toFixed(2),
        sub: `${breakdown} · 涉及 ${slot.targets.length} 条线索`,
        c1: `${total} 项有效改进`,
        c2: breakdown,
        c3: tStr || "—",
        contributions_count: total,
        rebuttals_count: slot.rebuttals_count,
        arbitrations_count: slot.arbitrations_count,
        targets: slot.targets
      };
    });
    out.sort((a, b) => (b.score_num - a.score_num) || (b.contributions_count - a.contributions_count) || a.team.localeCompare(b.team));
    return out.map((item, idx) => ({ ...item, rank: String(idx + 1).padStart(2, "0") }));
  }

  function renderHomeStarboard() {
    const en = isEn();
    const renderStarterMini = (elId, trackKey, ruleNote) => {
      const host = $(elId);
      if (!host) return;
      const ds = DATA.starboard && DATA.starboard[trackKey];
      const liveRows = ds && ds.live && Array.isArray(ds.rows) ? ds.rows.slice(0, 3) : [];
      if (!liveRows.length) {
        host.innerHTML = `
          <button class="hsb-row" data-hsb-track="${trackKey}" type="button">
            <span class="hsb-rank">—</span>
            <span class="hsb-main">
              <span class="hsb-name">${en ? "Syncing live blind leaderboard…" : "正在同步实时盲测榜单…"}</span>
              <span class="hsb-sub">${esc(ruleNote)}</span>
            </span>
            <span class="hsb-score hsb-score-muted">${en ? "Live" : "同步中"}</span>
          </button>
        `;
      } else {
        host.innerHTML = liveRows.map((r) => `
          <button class="hsb-row" data-hsb-track="${trackKey}" type="button">
            <span class="hsb-rank">#${Number(r.rank)}</span>
            <span class="hsb-main">
              <span class="hsb-name">${esc(r.team || "—")}</span>
              <span class="hsb-sub">${esc(r.sub || ruleNote)}</span>
            </span>
            <span class="hsb-score">${esc(r.score || "—")}</span>
          </button>
        `).join("");
      }
      host.querySelectorAll("[data-hsb-track]").forEach((btn) => {
        btn.addEventListener("click", () => { state.starboardTrack = btn.dataset.hsbTrack; setView("starboard"); });
      });
    };
    renderStarterMini("#hsb-starter-exo", "exoplanet", en ? "Auto-scored: ranking · physics · calibration" : "按排序 · 物理诊断 · 校准自动评分");
    renderStarterMini("#hsb-starter-bh", "blackhole", en ? "Auto-scored: compact-object metrics" : "按致密伴星识别与校准自动评分");

    const qHost = $("#hsb-questions");
    if (qHost) {
      const openRows = ((DATA.starboard && DATA.starboard.open && DATA.starboard.open.rows) || [])
        .filter((r) => r.review_status !== "legacy_archive")
        .slice(0, 5);
      if (!openRows.length) {
        qHost.innerHTML = `<div class="hsb-footnote">${en ? "No live questions yet." : "暂无已发布的公开问题。"}</div>`;
      } else {
        qHost.innerHTML = openRows.map((r) => {
          const rLabel = r.ranked === false ? (en ? "Pending" : (r.rank || "待评")) : `#${Number(r.rank)}`;
          const sid = r.submission_id || "";
          const title = en && r.subEn ? r.subEn : (r.plain_title_zh || r.sub || sid);
          const scoreTxt = r.ranked === false
            ? (en ? `${r.score} (wait)` : `${r.score} 待评`)
            : (r.review_status === "reviewed_provisional" ? `${r.score}*` : String(r.score || "—"));
          return `
            <button class="hsb-row" ${sid ? `data-open-discovery="${esc(sid)}"` : ""} type="button">
              <span class="hsb-rank">${esc(rLabel)}</span>
              <span class="hsb-main">
                <span class="hsb-name">${esc(title)}</span>
                <span class="hsb-sub">${esc(r.author_team || r.team || "")}${r.null_control_notice_zh ? ` · ${en ? "Legacy rule" : "旧版判据入库"}` : ""}</span>
              </span>
              <span class="hsb-score ${r.ranked === false ? "hsb-score-muted" : ""}">${esc(scoreTxt)}</span>
            </button>
          `;
        }).join("");
        qHost.querySelectorAll("[data-open-discovery]").forEach((btn) => {
          btn.addEventListener("click", () => openDiscovery(btn.dataset.openDiscovery));
        });
      }
    }

    const iHost = $("#hsb-improvers");
    if (iHost) {
      const impRows = getImproverLeaderboardRows().slice(0, 5);
      if (!impRows.length) {
        iHost.innerHTML = `<div class="hsb-footnote">${en ? "No verified improvements recorded yet." : "暂无已核验的改进积分记录。"}</div>`;
      } else {
        iHost.innerHTML = impRows.map((r) => {
          const rankTxt = `#${Number(r.rank)}`;
          const subTxt = en
            ? `${r.contributions_count || 0} valid · ${(r.targets || []).length} targets`
            : (r.c2 || r.c1 || r.sub || "");
          return `
            <button class="hsb-row" data-hsb-track="reviewers" type="button">
              <span class="hsb-rank">${esc(rankTxt)}</span>
              <span class="hsb-main">
                <span class="hsb-name">${esc(r.team || "")}</span>
                <span class="hsb-sub">${esc(subTxt)}</span>
              </span>
              <span class="hsb-score">${esc(r.score || "0.00")}</span>
            </button>
          `;
        }).join("");
        iHost.querySelectorAll("[data-hsb-track]").forEach((btn) => {
          btn.addEventListener("click", () => { state.starboardTrack = btn.dataset.hsbTrack; setView("starboard"); });
        });
      }
    }
  }

  function renderHomeSquarePreview() {
    renderHomeStarboard();
    const el = $("#home-square-preview");
    if (!el) return;
    const picks = [];
    const seen = new Set();
    const pushIf = (item) => {
      if (item && !seen.has(item.id) && picks.length < 3) {
        seen.add(item.id);
        picks.push(item);
      }
    };
    // Prioritize Scientist-Certified real Gaia DR4 clues first, then active peer-review clues
    DATA.discoveries.filter((x) => x.isScientistCertified).forEach(pushIf);
    pushIf(DATA.discoveries.find((x) => !seen.has(x.id) && x.isRealGaiaDR4));
    pushIf(DATA.discoveries.find((x) => !seen.has(x.id) && x.verdictType === "disputed"));
    DATA.discoveries.forEach(pushIf);

    el.innerHTML = picks.map((d) => {
      const dotCls = d.verdictType === "verified" ? "v-verified" : (d.verdictType === "falsified" ? "v-falsified" : "v-pending");
      const metaText = d.verdictType === "falsified"
        ? (isEn() ? "Counterexample ›" : "有反例 ›")
        : (d.isScientistCertified
          ? (isEn() ? "Open question ›" : "待深挖 ›")
          : (d.isRealGaiaDR4
            ? (isEn() ? "Peer review ›" : "同行评议 ›")
            : (isEn() ? `${d.repros} checks ›` : `${d.repros} 次复核 ›`)));
      const tagText = d.isRealGaiaDR4
        ? "Gaia DR4"
        : dField(d, "categoryLabel", "categoryLabelEn");
      return `
        <button class="path-row path-row-q" data-open-discovery="${esc(d.id)}" type="button">
          <span class="pr-q-stack">
            <span class="pr-q-wrap">
              <span class="verdict-dot ${dotCls}" aria-hidden="true"></span>
              <span class="pr-q-text">${esc(dField(d, "title", "titleEn"))}</span>
              ${d.isScientistCertified ? `<span class="sci-cert-mini">${isEn() ? "Scientist-Posed" : "科学家提出"}</span>` : ""}
            </span>
            <span class="pr-q-meta-sub">${esc(d.id)} · ${esc(d.ra)} · ${esc(tagText)}</span>
          </span>
          <span class="pr-meta">${esc(metaText)}</span>
        </button>
      `;
    }).join("");

    el.querySelectorAll("[data-open-discovery]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openDiscovery(btn.dataset.openDiscovery);
      });
    });
    requestAnimationFrame(renderHomeSparks);
  }

  function setView(viewName, opts) {
    const o = opts || {};
    let resolvedView = viewName;
    let forcedFilter = o.filter;
    if (viewName === "open") {
      resolvedView = "square";
      forcedFilter = o.filter || "all";
    } else if (viewName === "pursue") {
      resolvedView = "square";
      forcedFilter = o.filter || "counterexample";
    }

    state.view = resolvedView;
    const activeTab = resolvedView === "detail" ? "square" : resolvedView;
    $$(".nav-tab").forEach((btn) => btn.classList.toggle("active", btn.dataset.stage === activeTab));

    let paneId = "view-home";
    if (resolvedView === "seek") paneId = "view-seek";
    else if (resolvedView === "square") paneId = "view-catalog";
    else if (resolvedView === "starboard") paneId = "view-starboard";
    else if (resolvedView === "connect") paneId = "view-connect";
    else if (resolvedView === "detail") paneId = "view-detail";

    $$(".view-pane").forEach((p) => p.classList.toggle("active", p.id === paneId));

    if (resolvedView === "square") {
      state.prevListView = "square";
      state.catalogFilter = forcedFilter || "all";
    }

    applyBodyMode();
    window.scrollTo({ top: 0, behavior: "instant" });

    if (resolvedView === "home") {
      renderHomeSquarePreview();
      if (skyMap) requestAnimationFrame(() => skyMap.redraw());
    } else if (resolvedView === "seek") {
      renderOfficialTasks();
    } else if (resolvedView === "square") {
      renderCatalog();
    } else if (resolvedView === "starboard") {
      renderStarboard();
    } else if (resolvedView === "detail") {
      renderDetail();
    }
    requestAnimationFrame(() => revealVisibleInViewport());
  }

  /* ------------------------------------------------------------------------
     1. Home Milky Way Engine + Clickable Explorer Profile Card
     ------------------------------------------------------------------------ */
  let skyMap = null;
  let lastExplorerPos = null;

  function renderExplorerCard(exp, pos) {
    const card = $("#sky-explorer-card");
    if (!card) return;
    if (!exp) {
      card.classList.remove("open");
      card.setAttribute("aria-hidden", "true");
      lastExplorerPos = null;
      return;
    }
    lastExplorerPos = pos || lastExplorerPos || { x: 420, y: 260, w: 1200, h: 680 };
    const en = isEn();
    const left = Math.min(Math.max(16, lastExplorerPos.x + 16), Math.max(16, lastExplorerPos.w - 284));
    const top = Math.min(Math.max(76, lastExplorerPos.y - 24), Math.max(76, lastExplorerPos.h - 210));
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;

    card.innerHTML = `
      <div class="sec-head">
        <div>
          <div class="sec-id">${esc(exp.id)} · ${esc(en ? exp.roleEn : exp.roleZh)}</div>
          <div class="sec-name">${esc(exp.name)}</div>
          <div class="sec-affil">${esc(en ? exp.affiliationEn : exp.affiliationZh)}</div>
        </div>
        <button class="sec-close" id="sec-close-btn" type="button">${en ? "Close" : "关闭"}</button>
      </div>
      <div class="sec-stats">
        <div><div class="sec-stat-k">${en ? "Points" : "探索积分"}</div><div class="sec-stat-v">${exp.points}</div></div>
        <div><div class="sec-stat-k">${en ? "Posts" : "提交线索"}</div><div class="sec-stat-v">${exp.submissions}</div></div>
        <div><div class="sec-stat-k">${en ? "Reviews" : "复核次数"}</div><div class="sec-stat-v">${exp.verifiedReviews}</div></div>
      </div>
      ${exp.linkedId ? `<button class="sec-link-btn" id="sec-jump-btn" type="button">${en ? `Open linked clue ${esc(exp.linkedId)} ›` : `查看关联线索 ${esc(exp.linkedId)} ›`}</button>` : ""}
    `;
    card.classList.add("open");
    card.setAttribute("aria-hidden", "false");

    const closeBtn = $("#sec-close-btn");
    if (closeBtn) closeBtn.addEventListener("click", () => {
      if (skyMap) skyMap.clearSelectedExplorer();
      renderExplorerCard(null, null);
    });
    const jumpBtn = $("#sec-jump-btn");
    if (jumpBtn) jumpBtn.addEventListener("click", () => {
      if (skyMap) skyMap.clearSelectedExplorer();
      renderExplorerCard(null, null);
      openDiscovery(exp.linkedId);
    });
  }

  function updateSkyText() {
    const st = state.skyStatus;
    const dayLabel = $("#sky-day-label");
    const litNote = $("#sky-lit-note");
    const gridBtn = $("#btn-healpix");
    if (dayLabel) dayLabel.textContent = `Day ${st.dayInt} / 20`;
    if (litNote) litNote.textContent = isEn() ? `${st.litCount} Sectors Lit` : `${st.litCount} 天区已点亮`;
    if (gridBtn) gridBtn.textContent = state.skyGridOn ? t("skyGridHide") : t("skyGridBtn");
  }

  function initSkyMap() {
    const canvas = $("#canvas-skymap");
    const tooltip = $("#sky-tooltip");
    const dayRange = $("#sky-day-range");
    const playBtn = $("#btn-sky-play");
    const playIcon = $("#sky-play-icon");
    const gridBtn = $("#btn-healpix");

    function renderPlayButton(playing) {
      if (playing) {
        playIcon.innerHTML = `<rect x="2.2" y="1.5" width="2.6" height="9" rx="0.8"/><rect x="7.2" y="1.5" width="2.6" height="9" rx="0.8"/>`;
        playBtn.title = isEn() ? "Pause evolution" : "暂停演化";
      } else {
        playIcon.innerHTML = `<polygon points="3,1.5 10.5,6 3,10.5"/>`;
        playBtn.title = isEn() ? "Play / Replay evolution" : "播放 / 重放演化";
      }
    }

    skyMap = window.SW_SKYMAP.createSkyMap(canvas, tooltip, {
      getDiscoveries: () => DATA.discoveries,
      onOpenDiscovery: (id) => openDiscovery(id),
      onSelectExplorer: (exp, pos) => renderExplorerCard(exp, pos),
      onClaim: () => {
        showToast(isEn() ? "Lit a new survey sector" : "已点亮当前观测天区");
      },
      onStatus: (st) => {
        state.skyStatus = st;
        dayRange.value = st.day.toFixed(2);
        updateSkyText();
        renderPlayButton(st.playing);
      }
    });

    dayRange.addEventListener("input", () => skyMap.setDay(Number(dayRange.value)));
    playBtn.addEventListener("click", () => { playBtn.blur(); skyMap.togglePlay(); });
    gridBtn.addEventListener("click", () => {
      gridBtn.blur();
      state.skyGridOn = skyMap.toggleGrid();
      gridBtn.classList.toggle("active", state.skyGridOn);
      updateSkyText();
    });
  }

  /* ------------------------------------------------------------------------
     2. View 2: Official Tasks A
     ------------------------------------------------------------------------ */
  let seekResizeTimer = null;
  function drawSeekCanvases() {
    if (state.view !== "seek") return;
    DATA.officialTasks.forEach((task) => {
      const hero = document.getElementById(`seek-hero-${task.id}`);
      if (hero && CHARTS.drawMissionHero) {
        CHARTS.drawMissionHero(hero, { kind: task.plotKind, seed: task.seed, params: task.params });
      }
    });
  }
  window.addEventListener("resize", () => {
    if (state.view !== "seek") return;
    clearTimeout(seekResizeTimer);
    seekResizeTimer = setTimeout(drawSeekCanvases, 140);
  });

  function renderOfficialTasks() {
    const en = isEn();
    const host = $("#official-tasks-list");
    host.innerHTML = DATA.officialTasks.map((task) => {
      const segs = task.weightSegments || [];
      const barHtml = segs.map((s) => `<span class="sw-seg sw-seg-${esc(s.tone)}" style="width:${Number(s.pct)}%"></span>`).join("");
      const legHtml = segs.map((s) => `<span class="sw-leg-item"><i class="sw-dot sw-dot-${esc(s.tone)}" aria-hidden="true"></i>${esc(en ? s.labelEn : s.label)} <b>${Number(s.pct)}%</b></span>`).join("");
      const trackKey = task.id === "TASK-A-EXO" ? "exoplanet" : "blackhole";
      return `
      <article class="seek-mission-card sheen-card ${task.plotKind === "rv" ? "is-compact" : "is-transit"}">
        <div class="seek-stage">
          <canvas class="seek-hero-canvas" id="seek-hero-${task.id}" width="600" height="228" aria-label="${esc(en ? (task.titleEn || task.title) : task.title)}"></canvas>
          <div class="seek-stage-badges">
            <span class="seek-data-pill">${esc(en ? (task.dataBadgeEn || task.dataBadge || "Gaia DR4") : (task.dataBadge || "Gaia DR4"))}</span>
            <span class="seek-id-tag">${esc(task.id)}</span>
          </div>
        </div>
        <div class="seek-card-body">
          <div class="seek-card-kicker-row">
            <span class="seek-card-kicker">${esc(en ? (task.codeEn || task.code) : task.code)}</span>
            <span class="seek-status-pill">${en ? "Opens at launch" : "正式赛开放"}</span>
          </div>
          <h2 class="seek-card-title">${esc(en ? (task.titleEn || task.title) : task.title)}</h2>
          <p class="seek-card-desc">${esc(en ? (task.descEn || task.desc) : task.desc)}</p>

          <div class="seek-weights">
            <div class="seek-weights-head">
              <span>${en ? "Scoring Weights" : "评分构成"}</span>
              <span class="seek-weights-legend">${legHtml}</span>
            </div>
            <div class="seek-weights-bar" role="presentation">${barHtml}</div>
          </div>

          <div class="seek-specs">
            <div class="seek-spec-item">
              <div class="seek-spec-k">${en ? "Simulated Budget" : "模拟机时预算"}</div>
              <div class="seek-spec-v">${esc(en ? (task.budgetEn || task.budget) : task.budget)}</div>
            </div>
            <div class="seek-spec-item">
              <div class="seek-spec-k">${en ? "Evaluation & Prizes" : "评测与奖项"}</div>
              <div class="seek-spec-v">${en ? "Known-source auto-eval · " : "已知源自动评测 · "}${esc(en ? (task.prizeEn || task.prize) : task.prize)}</div>
            </div>
          </div>

          <div class="seek-card-foot">
            <button class="btn-pill-white btn-sm-pill" data-nav="square" type="button">${en ? "Explore Discoveries now ›" : "内测先去发现广场 ›"}</button>
            <button class="apple-link" data-open-track="${trackKey}" type="button">${en ? "Task Starboard ›" : "查看本题星榜 ›"}</button>
            <button class="apple-link apple-link-muted" data-nav="connect" type="button">${en ? "Quickstart ›" : "快速上手 ›"}</button>
          </div>
        </div>
      </article>
      `;
    }).join("");

    requestAnimationFrame(() => requestAnimationFrame(drawSeekCanvases));

    host.querySelectorAll("[data-open-track]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.starboardTrack = btn.dataset.openTrack;
        setView("starboard");
      });
    });

    host.querySelectorAll("[data-nav]").forEach((btn) => {
      btn.addEventListener("click", () => setView(btn.dataset.nav));
    });
  }

  /* ------------------------------------------------------------------------
     3. View 3: OpenReview + eLife + Skydex Peer-Review Forum
     ------------------------------------------------------------------------ */
  function verdictClass(type) {
    if (type === "verified") return "vb-verified";
    if (type === "falsified") return "vb-falsified";
    if (type === "disputed") return "vb-disputed";
    return "vb-pending";
  }

  function stanceClass(stance) {
    if (stance === "support") return "st-support";
    if (stance === "counter") return "st-counter";
    if (stance === "alt") return "st-alt";
    return "st-advice";
  }

  function getOpenRankLookup() {
    const map = new Map();
    const rows = (DATA.starboard && DATA.starboard.open && Array.isArray(DATA.starboard.open.rows))
      ? DATA.starboard.open.rows
      : [];
    rows.forEach((r, idx) => {
      if (r && r.submission_id) map.set(r.submission_id, { row: r, order: idx });
    });
    return map;
  }

  function getFilteredDiscoveries() {
    const q = state.searchQuery.trim().toLowerCase();
    const isBounty = (d) => d.arbitrationBounty && (d.arbitrationBounty.status === "open" || d.arbitrationBounty.status === "escalated");
    const list = DATA.discoveries.filter((d) => {
      if (state.catalogFilter === "verified" && d.verdictType !== "verified") return false;
      if (state.catalogFilter === "counterexample" && !(d.verdictType === "falsified" || d.verdictType === "disputed" || d.hasCounterexample)) return false;
      if (state.catalogFilter === "bounty" && !isBounty(d)) return false;
      if (state.catalogFilter === "seed" && !(d.isSeed || d.isScientistCertified)) return false;
      if (state.domainFilter === "exoplanet" && d.category !== "exoplanet") return false;
      if (state.domainFilter === "blackhole" && d.category !== "blackhole") return false;
      if (state.domainFilter === "variability" && d.category !== "variability") return false;
      if (state.domainFilter === "artifact" && d.category !== "artifact") return false;
      if (q) {
        const hay = `${d.id} ${d.shortId} ${d.author || ""} ${d.title} ${d.titleEn || ""} ${d.summary} ${d.summaryEn || ""} ${d.ra} ${d.categoryLabel} ${d.verdictLabel || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const rankLookup = getOpenRankLookup();
    return [...list].sort((a, b) => {
      const ra = rankLookup.get(a.id);
      const rb = rankLookup.get(b.id);
      if (ra && rb) return ra.order - rb.order;
      if (ra) return -1;
      if (rb) return 1;
      return (parseFloat(b.score) || 0) - (parseFloat(a.score) || 0);
    });
  }

  function renderCatalog() {
    const en = isEn();
    const all = DATA.discoveries;
    const totalReviews = all.reduce((sum, d) => sum + (d.marginalia ? d.marginalia.length : 0), 0);
    const bountyCount = all.filter((d) => d.arbitrationBounty && (d.arbitrationBounty.status === "open" || d.arbitrationBounty.status === "escalated")).length;
    const statsEl = $("#forum-stats-line");
    if (statsEl) {
      statsEl.textContent = en
        ? `${all.length} public clues · ${totalReviews} peer reviews · ${bountyCount} open arbitration bounties`
        : `${all.length} 条公开线索 · ${totalReviews} 条公开评议 · ${bountyCount} 条待揭榜仲裁`;
    }

    const statusTabs = [
      { key: "all", label: en ? "All" : "全部", count: all.length },
      { key: "verified", label: en ? "Verified" : "复核通过", count: all.filter((d) => d.verdictType === "verified").length },
      { key: "counterexample", label: en ? "Rebuttals & Disputed" : "反例与争议", count: all.filter((d) => d.verdictType === "falsified" || d.verdictType === "disputed" || d.hasCounterexample).length },
      { key: "bounty", label: en ? "Open Arbitration" : "开放仲裁悬赏", count: bountyCount },
      { key: "seed", label: en ? "Scientist-Posed" : "科学家提出", count: all.filter((d) => d.isSeed || d.isScientistCertified).length }
    ];

    const tabsEl = $("#rail-filters");
    tabsEl.innerHTML = statusTabs.map((f) => `
      <button class="status-tab ${state.catalogFilter === f.key ? "active" : ""}" data-filter="${f.key}" role="button" aria-pressed="${state.catalogFilter === f.key}" type="button">
        <span>${esc(f.label)}</span>
        <span class="tab-count">${f.count}</span>
      </button>
    `).join("");
    tabsEl.querySelectorAll(".status-tab").forEach((btn) => {
      btn.addEventListener("click", () => { state.catalogFilter = btn.dataset.filter; renderCatalog(); });
    });

    const domainPills = [
      { key: "all", label: en ? "All Objects" : "全部天体" },
      { key: "exoplanet", label: en ? "Exoplanets" : "系外行星" },
      { key: "blackhole", label: en ? "Compact Objects" : "致密天体" },
      { key: "variability", label: en ? "Variability" : "光变异常" },
      { key: "artifact", label: en ? "Artifacts / Vetting" : "误报与排假" }
    ];
    const domainEl = $("#domain-filters");
    if (domainEl) {
      domainEl.innerHTML = domainPills.map((p) => `
        <button class="domain-pill ${state.domainFilter === p.key ? "active" : ""}" data-domain="${p.key}" type="button">${esc(p.label)}</button>
      `).join("");
      domainEl.querySelectorAll(".domain-pill").forEach((btn) => {
        btn.addEventListener("click", () => { state.domainFilter = btn.dataset.domain; renderCatalog(); });
      });
    }

    const searchInput = $("#forum-search");
    if (searchInput) {
      searchInput.placeholder = t("searchPlaceholder");
      if (searchInput.value !== state.searchQuery) searchInput.value = state.searchQuery;
    }

    const hasSearch = Boolean(state.searchQuery.trim());
    const activeFilterCount = (state.catalogFilter !== "all" ? 1 : 0) + (state.domainFilter !== "all" ? 1 : 0);
    const isDefaultRanking = activeFilterCount === 0 && !hasSearch;

    const filterPanel = $("#forum-filter-panel");
    const toggleBtn = $("#btn-toggle-filters");
    const badgeEl = $("#filter-active-badge");
    const clearBtn = $("#btn-clear-filters");
    const chipsEl = $("#active-filter-chips");
    if (filterPanel) filterPanel.hidden = !state.filterPanelOpen;
    if (toggleBtn) toggleBtn.setAttribute("aria-expanded", String(state.filterPanelOpen));
    if (badgeEl) {
      badgeEl.hidden = activeFilterCount === 0;
      badgeEl.textContent = String(activeFilterCount);
    }
    if (clearBtn) clearBtn.hidden = isDefaultRanking;
    if (chipsEl) {
      const chips = [];
      if (state.catalogFilter !== "all") {
        const hit = statusTabs.find((x) => x.key === state.catalogFilter);
        if (hit) chips.push(hit.label);
      }
      if (state.domainFilter !== "all") {
        const hit = domainPills.find((x) => x.key === state.domainFilter);
        if (hit) chips.push(hit.label);
      }
      if (hasSearch) chips.push(`${en ? "Search" : "搜索"}: ${state.searchQuery.trim()}`);
      chipsEl.hidden = chips.length === 0;
      chipsEl.innerHTML = chips.map((c) => `<span class="active-filter-chip">${esc(c)}</span>`).join("");
    }

    const rankLookup = getOpenRankLookup();
    const items = getFilteredDiscoveries();
    const feedEl = $("#discovery-rows");
    if (items.length === 0) {
      feedEl.innerHTML = `<div class="empty-catalog">${en ? "No clues match the current filters." : "未找到符合当前筛选条件的公开线索，请调整条件或清除筛选回到完整排行榜。"}</div>`;
      return;
    }

    feedEl.innerHTML = items.map((d) => {
      const reviews = d.marginalia || [];
      const isOpen = state.expandedThreads.has(d.id);
      const toggleLabel = isOpen
        ? (en ? "Hide reviews ▴" : "收起评议 ▴")
        : (en ? `Expand ${reviews.length} reviews ▾` : `展开 ${reviews.length} 条公开评议 ▾`);
      const vLabel = dField(d, "verdictLabel", "verdictLabelEn") || dField(d, "stageLabel", "stageLabelEn");
      const certSvg = `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1l1.95 4.2L14.5 5.8l-3.3 3.1.85 4.6L8 11.2 3.95 13.5l.85-4.6L1.5 5.8l4.55-.6L8 1z"/></svg>`;
      let rankBadgeHtml = "";
      if (isDefaultRanking) {
        const entry = rankLookup.get(d.id);
        const sr = entry && entry.row;
        if (sr && sr.ranked) {
          rankBadgeHtml = `<div class="fs-rank-badge">${en ? `#${Number(sr.rank)}` : `第 ${Number(sr.rank)} 名`}</div>`;
        } else if (sr && sr.review_status === "legacy_archive") {
          rankBadgeHtml = `<div class="fs-rank-badge fs-rank-muted">${en ? "Archive" : "历史归档"}</div>`;
        } else {
          rankBadgeHtml = `<div class="fs-rank-badge fs-rank-muted">${en ? "Unranked" : "待复核"}</div>`;
        }
      }
      return `
        <article class="forum-item ${d.isScientistCertified ? "is-certified" : ""}" data-forum-id="${d.id}">
          ${d.isScientistCertified ? `<span class="sci-cert-corner" title="${esc(d.scientistCertNote || (en ? "Scientist-posed · conclusions unverified" : "科学家提出 · 结论待独立复核"))}">${certSvg}${en ? "Scientist-Posed" : "科学家提出"}</span>` : ""}
          <div class="forum-item-main">
            <div class="forum-score-col">
              ${rankBadgeHtml}
              <div class="fs-score">${esc(d.score)}</div>
              <div class="fs-label">${en ? "Work Score" : "作品有效分"}</div>
              <div class="fs-repros">${d.legacyArchive && d.legacyReproClaims > 0 ? (en ? `${d.legacyReproClaims} legacy claims` : `历史声称 ${d.legacyReproClaims} 条 · 无切片`) : (en ? `${d.repros} checks` : `${d.repros} 次复核`)}</div>
            </div>

            <div class="forum-body">
              <div class="forum-top-meta">
                <span class="verdict-badge ${verdictClass(d.verdictType)}">${esc(vLabel)}</span>
                ${d.nullControlNotice ? `<span class="bounty-badge legacy-rule-badge" title="${esc(dField(d, "nullControlNotice", "nullControlNoticeEn"))}">${esc(dField(d, "nullControlNotice", "nullControlNoticeEn"))}</span>` : ""}
                ${d.arbitrationBounty && d.arbitrationBounty.status === "open" ? `<span class="bounty-badge">${en ? `Arbitration ${d.arbitrationBounty.verdictsCount}/${d.arbitrationBounty.quorum}` : `揭榜仲裁 ${d.arbitrationBounty.verdictsCount}/${d.arbitrationBounty.quorum}`}</span>` : ""}
                ${d.arbitrationBounty && d.arbitrationBounty.status === "escalated" ? `<span class="bounty-badge bounty-badge-esc">${en ? "Escalated" : "待科学家裁定"}</span>` : ""}
                ${d.isRealGaiaDR4 ? `<span class="real-dr4-badge">${en ? "Real Gaia DR4" : "真实 Gaia DR4"}</span>` : ""}
                <span class="forum-cat">${esc(dField(d, "categoryLabel", "categoryLabelEn"))}</span>
                <span class="forum-id-meta">${esc(d.id)} · ${esc(d.ra)} · ${esc(d.mag)}</span>
              </div>

              <button class="forum-item-title" data-open-item="${d.id}" type="button">${esc(dField(d, "title", "titleEn"))}</button>
              <p class="forum-item-summary">${esc(dField(d, "summary", "summaryEn"))}</p>

              ${(d.latestReply || d.latestReplyEn) ? `<div class="forum-latest-note"><span class="fln-stance">${esc(dField(d, "latestReplyTag", "latestReplyTagEn") || (en ? "Latest" : "最新评议"))}</span>${esc(dField(d, "latestReply", "latestReplyEn"))}</div>` : ""}

              <div class="forum-action-row">
                <span class="forum-author-meta">${esc(en ? (d.authorEn || d.author) : d.author)} · ${d.version === "v2" ? (en ? "Revised" : "修订稿") : (en ? "Initial note" : "初稿")} · ${esc(d.date || "12.27")}</span>
                <button class="forum-toggle-reviews" data-toggle-thread="${d.id}" type="button">${toggleLabel}</button>
                <button class="forum-open-link" data-open-item="${d.id}" type="button">${en ? "Read full report ›" : "阅读完整报告 ›"}</button>
              </div>
            </div>

            <button class="forum-evidence" data-open-item="${d.id}" type="button" aria-label="${esc(d.id)} evidence">
              <canvas class="forum-fits" id="cat-plate-${d.id}" width="84" height="84"></canvas>
              <canvas class="forum-plot" id="cat-plot-${d.id}" width="162" height="84"></canvas>
            </button>
          </div>

          <div class="forum-thread-drawer ${isOpen ? "open" : ""}" id="drawer-${d.id}">
            ${reviews.map((m) => `
              <div class="inline-review-card">
                <div class="ir-head">
                  <span class="stance-badge ${stanceClass(m.stance)}">${esc(dField(m, "stanceLabel", "stanceLabelEn") || (en ? "Review" : "同行评议"))}</span>
                  <span class="ir-title">${esc(dField(m, "title", "titleEn"))}</span>
                  <span class="ir-author">${esc(dField(m, "author", "authorEn"))}</span>
                </div>
                <div class="ir-metrics">
                  ${(dField(m, "metrics", "metricsEn") || "").split("|").map((chip) => `<span class="ir-chip">${esc(chip.trim())}</span>`).join("")}
                </div>
                <p class="ir-body">${esc(dField(m, "body", "bodyEn"))}</p>
              </div>
            `).join("")}
            <div class="drawer-foot">
              <button class="apple-link" data-open-item="${d.id}" type="button">${en ? "Open full report & post review ›" : "打开完整报告并补充评议 ›"}</button>
            </div>
          </div>
        </article>
      `;
    }).join("");

    feedEl.querySelectorAll("[data-open-item]").forEach((btn) => {
      btn.addEventListener("click", () => openDiscovery(btn.dataset.openItem));
    });

    feedEl.querySelectorAll("[data-toggle-thread]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.toggleThread;
        const drawer = document.getElementById(`drawer-${id}`);
        const d = DATA.discoveries.find((x) => x.id === id);
        if (!drawer || !d) return;
        const nowOpen = !state.expandedThreads.has(id);
        if (nowOpen) state.expandedThreads.add(id);
        else state.expandedThreads.delete(id);
        drawer.classList.toggle("open", nowOpen);
        btn.textContent = nowOpen
          ? (en ? "Hide reviews ▴" : "收起评议 ▴")
          : (en ? `Expand ${(d.marginalia || []).length} reviews ▾` : `展开 ${(d.marginalia || []).length} 条公开评议 ▾`);
      });
    });

    requestAnimationFrame(() => {
      items.forEach((d) => {
        const plate = document.getElementById(`cat-plate-${d.id}`);
        const plot = document.getElementById(`cat-plot-${d.id}`);
        if (plate) CHARTS.drawFitsPlate(plate, { inverted: false, showAxes: false, seed: d.seed || 2027 });
        if (plot) CHARTS.drawScientificPlot(plot, { compact: true, light: false, kind: d.plotKind || "rv", seed: d.seed || 2027, params: d.plotParams || { k1: 28, ecc: 0.28, noise: 3.5 } });
      });
    });
  }

  /* ------------------------------------------------------------------------
     4. View 4: Public Starboard (4 Tabs incl. Separate Reviewer Points Board)
     ------------------------------------------------------------------------ */
  function renderStarboard() {
    const en = isEn();
    const track = state.starboardTrack;
    const ds = DATA.starboard[track] || DATA.starboard.open;

    $$("#starboard-tabs .seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.track === track);
    });
    const official = track === "exoplanet" || track === "blackhole";
    $("#starboard-table").closest(".table-bento-card").hidden = false;
    if (official) {
      const cols = en
        ? ["Rank", "Team / Author", "Model & Harness", "Rank Score", "Physics", "Calibration", "Score (100)"]
        : ["排名", "参赛者 / 团队", "模型 / Harness", "排序分", "物理诊断分", "校准分", "综合得分"];
      const rows = (ds && ds.live && Array.isArray(ds.rows)) ? ds.rows : [];
      const trackLabel = track === "exoplanet"
        ? (en ? "Track A · exoplanet-triage (top_k=12, radius_rearth)" : "Track A · exoplanet-triage（寻找另一个地球 · top_k=12）")
        : (en ? "Track B · compact-object-triage (top_k=5, fm_msun)" : "Track B · compact-object-triage（巨兽迷踪 · top_k=5）");
      const ruleStrip = en
        ? `<strong>AstroHarbor Blind Evaluation (v3.0):</strong> Two-stage deterministic <code>predict.py</code> (<code>--stage scout</code> / <code>--stage final</code>), 4 simulated hours budget, offline seccomp sandbox on <code>eval-nanjing-01</code>.`
        : `<strong>AstroHarbor 断网沙箱盲测（v3.0）：</strong>两阶段确定性脚本 <code>predict.py</code>（<code>--stage scout</code> / <code>--stage final</code>），4 模拟小时观测预算，由 <code>eval-nanjing-01</code> 断网隔离沙箱自动评分并实时更新榜单。`;

      $("#starboard-summary").innerHTML = `
        <div class="sb-stat"><div class="sb-stat-k">${en ? "Best Score" : "当前最高分"}</div><div class="sb-stat-v">${esc(ds.best || "—")}</div></div>
        <div class="sb-stat"><div class="sb-stat-k">${en ? "Scored Runs" : "已评分提交"}</div><div class="sb-stat-v">${esc(ds.scored || "0")}</div></div>
        <div class="sb-stat"><div class="sb-stat-k">${en ? "Total Submissions" : "总提交次数"}</div><div class="sb-stat-v">${esc(ds.total || "0")}</div></div>
        <div class="sb-stat"><div class="sb-stat-k">${en ? "Track" : "赛道说明"}</div><div style="margin-top:8px;font-size:13px;color:var(--ink-muted);line-height:1.55;">${esc(trackLabel)}</div></div>
        <div class="sb-rule-strip">${ruleStrip}</div>
      `;
      $("#starboard-thead").innerHTML = `<tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>`;
      $("#starboard-tbody").innerHTML = rows.length ? rows.map((r) => `
        <tr>
          <td class="muted-num">${esc(r.rank)}</td>
          <td>
            <div>${esc(r.team)}</div>
            <div class="team-sub">@${esc(r.handle || "")} · #${esc(r.submission_id || "")}</div>
          </td>
          <td class="muted-num">${esc(r.sub || "—")}</td>
          <td class="muted-num">${esc(r.c1)}</td>
          <td class="muted-num">${esc(r.c2)}</td>
          <td class="muted-num">${esc(r.c3)}</td>
          <td class="num">${esc(r.score)}</td>
        </tr>
      `).join("") : `<tr><td colspan="7" style="text-align:center;padding:24px;color:var(--ink-muted);">${en ? "No scored submissions yet." : "暂无已评分提交。"}</td></tr>`;
      return;
    }
    const cols = track === "open"
      ? (en ? ["Rank", "ID & Question", "Author", "Status", "Review Progress", "Effective Score"] : ["排名", "作品编号与问题", "提出者", "当前状态", "复核进展", "当前有效得分"])
      : (en ? ["Rank", "Improver / Team", "Cumulative Pts", "Valid Improvements", "Review / Arb Breakdown", "Targets"] : ["排名", "改进者 / 团队", "累计贡献积分", "有效改进数", "复核 / 仲裁分布", "涉及作品"]);
    const impRows = track === "reviewers" ? getImproverLeaderboardRows() : [];
    const dispBest = track === "reviewers"
      ? (ds.best_cumulative || (impRows.length ? impRows[0].score : "0.00"))
      : ds.best;
    const dispScored = track === "reviewers"
      ? String(ds.contributors_count || impRows.length)
      : ds.scored;
    const dispTotal = track === "reviewers" ? String(ds.total || impRows.length) : ds.total;
    const note = !ds.live
      ? (en ? "Archived examples. Live rankings are not available yet." : "当前显示存档范例，实时榜单尚未载入。")
      : track === "reviewers"
      ? (en ? "Verified checks, counterexamples, and conflict-free arbitration credit the submitting improver cumulatively. Exact formula & scoring entity (individual vs. team) are pending committee confirmation." : "独立复算、反例核验与揭榜仲裁按改进者累计计分；具体加分标准和计分主体待赛委会最终规则确认。")
      : (en ? "Works are ranked by current effective score. Score belongs to the work and its proposer." : "按作品当前有效得分排名，作品分归原作者/作品；改进者积分单独计入「解法改进榜」。");
    const ruleStrip = en
      ? `<strong>Scoring transparency:</strong> Starter tasks use known-source numeric evaluation at launch. Open discoveries run locally with zero platform LLM cost: passing offline reproduction starts at <strong>80 pts</strong> → peer reviews adjust provisionally (capped at <strong>×0.80</strong> before consensus) → author revisions restore credit → <strong>3 conflict-free arbiters</strong> settle median consensus (spread &gt; 15 escalates to scientists).`
      : `<strong>计分规则说明：</strong>新手任务（正式赛）面向已知源按数值指标自动评测；开放发现（内测中）默认在参赛者本地运行，零平台大模型算力消耗——通过无网复算记 <strong>80 分</strong>基准 → 同行评议按影响程度暂定调整（共识前最低 <strong>×0.80</strong>）→ 作者修订回分 → 满 <strong>3 位无利益冲突评委</strong>揭榜取中位分达成共识（分差超过 15 分转科学家裁定）。`;

    $("#starboard-summary").innerHTML = `
      <div class="sb-stat"><div class="sb-stat-k">${track === "reviewers" ? (en ? "Top Cumulative Pts" : "最高累计积分") : (en ? "Top Work Score" : "当前最高有效分")}</div><div class="sb-stat-v">${esc(dispBest)}</div></div>
      <div class="sb-stat"><div class="sb-stat-k">${track === "reviewers" ? (en ? "Contributors" : "上榜改进者数") : (en ? "Scored Works" : "已排名有效作品")}</div><div class="sb-stat-v">${esc(dispScored)}</div></div>
      <div class="sb-stat"><div class="sb-stat-k">${track === "reviewers" ? (en ? "Verified Records" : "累计评议/仲裁条数") : (en ? "Total Submissions" : "总提交作品数")}</div><div class="sb-stat-v">${esc(dispTotal)}</div></div>
      <div class="sb-stat"><div class="sb-stat-k">${en ? "Scope" : "榜单规则"}</div><div style="margin-top:8px;font-size:13px;color:var(--ink-muted);line-height:1.55;">${esc(note)}</div></div>
      <div class="sb-rule-strip">${ruleStrip}</div>
    `;

    $("#starboard-thead").innerHTML = `<tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>`;
    const rowsToRender = track === "open" ? ds.rows : impRows;
    $("#starboard-tbody").innerHTML = rowsToRender.map((r) => track === "open" ? `
      <tr>
        <td class="muted-num">${esc(r.rank)}</td>
        <td>
          <div>${esc(r.submission_id || r.team)}</div>
          <div class="team-sub">${esc(en && r.subEn ? r.subEn : (r.plain_title_zh || r.sub))}</div>
          ${r.null_control_notice_zh ? `<div class="team-sub">${esc(en ? r.null_control_notice_en : r.null_control_notice_zh)}</div>` : ""}
        </td>
        <td class="muted-num">${esc(r.author_team || r.score)}</td>
        <td class="muted-num">${esc(en && r.c1En ? r.c1En : (r.verdict_label_zh || r.c1))}</td>
        <td class="muted-num">${esc(en && r.c2En ? r.c2En : (r.reviews_label_zh || r.c2))}</td>
        <td class="num">${esc(r.score_display || r.c3)}</td>
      </tr>
    ` : `
      <tr>
        <td class="muted-num">${esc(r.rank)}</td>
        <td>
          <div>${esc(r.team)}</div>
          <div class="team-sub">${esc(en && r.subEn ? r.subEn : (r.sub || ""))}</div>
        </td>
        <td class="num">${esc(r.score)}</td>
        <td class="muted-num">${esc(en ? `${r.contributions_count || 0} valid` : (r.c1 || ""))}</td>
        <td class="muted-num">${esc(en ? `Reviews ${r.rebuttals_count || 0} · Arb ${r.arbitrations_count || 0}` : (r.c2 || ""))}</td>
        <td class="muted-num">${esc(r.c3 || "—")}</td>
      </tr>
    `).join("");
  }

  /* ------------------------------------------------------------------------
     5. Research notes and peer reviews
     ------------------------------------------------------------------------ */
  function renderRubricV2List(rubric, labelMap) {
    if (!rubric) return "";
    return `<div class="arena-band-table">${Object.keys(rubric).map((k) => {
      const item = rubric[k];
      return `<div class="arena-band-row">
        <span>${esc(labelMap[k] || k)}</span>
        <span><span class="arena-band-pill">${isEn() ? "Level" : "等级"} ${esc(item.band)}</span> <code>${Number(item.score_25).toFixed(1)}/25</code></span>
      </div>`;
    }).join("")}</div>`;
  }

  function cleanWaveLabel(wave, en) {
    const w = String(wave || "").trim();
    if (!w) return "";
    const labels = { "Wave 0": "样本准备", "Wave 1": "初稿提交", "Wave 1.5": "投稿核查", "Wave 2": "同行评议", "Wave 3": "修订稿提交", "Wave 4": "周期终评" };
    const zh = labels[w] || w;
    const enMap = { "样本准备": "Sample selection", "初稿提交": "Initial note", "投稿核查": "Submission check", "同行评议": "Peer review", "修订稿提交": "Revision", "周期终评": "Panel review", "评审团终评": "Panel review", "开放仲裁": "Open arbitration", "独立复算": "Reproduction", "初步评审": "Initial review" };
    return en ? enMap[zh] || zh : zh;
  }

  function renderArenaPanel(trail, tab, d) {
    const en = isEn();
    if (tab === "v1" && trail.v1) {
      const r = trail.v1;
      const hasMainV2 = Boolean(trail.v2 && (trail.v2.paperFull || d.paperFull));
      return `
        <div class="arena-receipt-row">
          <span class="ir-chip">${en ? "Author" : "作者团队"} ${esc(r.team)}</span>
          <span class="ir-chip">${r.gatePassed ? (en ? "Auto-check passed" : "自动复算通过") : (en ? "Needs review" : "待核验")}</span>
          ${r.nullSigReal != null ? `<span class="ir-chip">${en ? "Null check" : "对照检验"}: ${r.nullSigReal} → ${r.nullSigScram}</span>` : ""}
          ${r.shaVerify ? `<span class="ir-chip">SHA ${esc(r.shaVerify)}</span>` : ""}
        </div>
        ${r.codeExcerpt ? `<details class="code-disclosure" open><summary>${en ? "Verification script (verify.py)" : "查看复算脚本（verify.py）"}</summary><pre class="arena-code-box">${esc(r.codeExcerpt)}</pre></details>` : ""}
        ${hasMainV2 && (r.paperFull || r.paperExcerpt) ? `<details class="code-disclosure"><summary>${en ? "View initial draft" : "展开初稿原文"}</summary><div class="paper-article paper-article-compact">${renderMarkdown(r.paperFull || r.paperExcerpt, { stripFirstH1: false })}</div></details>` : ""}
      `;
    }
    if (tab === "rebuttal" && trail.rebuttal) {
      const r = trail.rebuttal;
      const list = Array.isArray(r.challengers) && r.challengers.length ? r.challengers : [r];
      return list.map((ch, idx) => `
        <div class="arena-challenger-block ${idx > 0 ? "arena-challenger-sep" : ""}">
          <div class="arena-receipt-row">
            <span class="ir-chip">${en ? "Reviewer" : "评议团队"} ${esc(ch.team || ch.actor || `#${idx + 1}`)}</span>
            <span class="ir-chip">${esc(ch.stanceLabel || (en ? "Peer Review" : "同行评议"))}</span>
            <span class="ir-chip">${ch.reproducedV1 ? (en ? "Reproduced" : "已独立复现") : (en ? "Not reproduced" : "待进一步复现")}</span>
            ${ch.shaVerify ? `<span class="ir-chip">SHA ${esc(ch.shaVerify)}</span>` : ""}
          </div>
          ${ch.title ? `<div class="arena-code-label"><strong>${esc(ch.title)}</strong></div>` : ""}
          ${(ch.reportFull || ch.reportExcerpt) ? `<div class="paper-article paper-article-compact">${renderMarkdown(ch.reportFull || ch.reportExcerpt, { stripFirstH1: true })}</div>` : ""}
          ${ch.codeExcerpt ? `<details class="code-disclosure"><summary>${en ? "View independent verification code" : "查看独立核验代码"}</summary><pre class="arena-code-box">${esc(ch.codeExcerpt)}</pre></details>` : ""}
        </div>
      `).join("");
    }
    if (tab === "v2" && trail.v2) {
      const v = trail.v2;
      const respText = v.responseFull || v.responseExcerpt || "";
      return `
        <div class="arena-receipt-row">
          <span class="ir-chip">${en ? "Author" : "作者团队"} ${esc(v.team)}</span>
          <span class="ir-chip">${v.gatePassed ? (en ? "Auto-check passed" : "修订复算通过") : (en ? "Revision archived" : "修订已归档")}</span>
          ${v.nullSigReal != null ? `<span class="ir-chip">${en ? "Null check" : "对照检验"}: ${v.nullSigReal} → ${v.nullSigScram}</span>` : ""}
          ${v.shaVerify ? `<span class="ir-chip">SHA ${esc(v.shaVerify)}</span>` : ""}
        </div>
        ${v.ciRejectNote ? `<div class="arena-callout">${esc(v.ciRejectNote)}</div>` : ""}
        ${respText ? `<div class="arena-code-label"><strong>${en ? "Point-by-Point Response to Reviewers" : "逐条回复审稿意见"}</strong></div><div class="paper-article paper-article-compact">${renderMarkdown(respText, { stripFirstH1: true })}</div>` : ""}
        ${v.codeExcerpt ? `<details class="code-disclosure"><summary>${en ? "View revised verification code" : "查看修订版复算脚本"}</summary><pre class="arena-code-box">${esc(v.codeExcerpt)}</pre></details>` : ""}
      `;
    }
    if (tab === "timeline" && Array.isArray(trail.processTrace) && trail.processTrace.length) {
      return `
        <div class="arena-timeline">
          ${trail.processTrace.map((ev) => {
            const st = String(ev.status || "info").toLowerCase();
            const dotCls = st.includes("pass") || st.includes("complete") || st.includes("ok")
              ? "at-dot-pass"
              : (st.includes("reject") || st.includes("fail") || st.includes("block") || st.includes("hack")
                ? "at-dot-warn"
                : "at-dot-info");
            const summary = en && ev.summary_en ? ev.summary_en : (ev.summary_zh || ev.summary || "");
            const snap = String(ev.score_snapshot || ev.scoreSnapshot || "").replace(/^v2=/, en ? "Revised " : "修订稿 ");
            return `
              <div class="at-item">
                <span class="at-dot ${dotCls}" aria-hidden="true"></span>
                <div class="at-body">
                  <div class="at-head">
                    <span class="at-wave">${esc(cleanWaveLabel(ev.wave || ev.stage, en))}</span>
                    <strong class="at-actor">${esc(ev.actor || "system")}</strong>
                    ${ev.duration_s != null && !summary.includes("（用时") ? `<span class="at-meta">${Number(ev.duration_s).toFixed(1)}s</span>` : ""}
                    ${snap ? `<span class="at-meta">${esc(snap)}</span>` : ""}
                  </div>
                  <div class="at-summary">${esc(summary)}</div>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      `;
    }

    // Panel review / arbitration tab
    const evo = d.scoreEvolution || trail.scoreEvolution;
    const ens = d.judgeEnsemble || trail.judgeEnsemble;
    const dd = d.dedupGate || trail.dedupGate;

    if (ens && evo) {
      const pLabels = en
        ? { problem_clarity: "Clarity", reproducibility_and_availability: "Repro & Availability", evidence_support: "Evidence", iteration_response: "Revision" }
        : { problem_clarity: "问题清晰度", reproducibility_and_availability: "复现与可用性", evidence_support: "证据支撑", iteration_response: "迭代回应" };
      const cLabels = en
        ? { code_and_eval_audit: "Code Audit", independent_repro: "Indep. Repro", scientific_impact: "Sci. Impact", fairness_and_rigor: "Fairness & Rigor" }
        : { code_and_eval_audit: "原代码核查", independent_repro: "独立复现", scientific_impact: "科学影响", fairness_and_rigor: "公平与严谨" };
      const tf = d.telescopeFollowup || (trail.arbitration && trail.arbitration.followup);
      const consensusTxt = ens.agreementStatus === "high_consensus"
        ? (en ? "High Consensus" : "评委意见一致")
        : (ens.agreementStatus === "moderate_consensus" ? (en ? "Moderate Consensus" : "意见基本一致") : (en ? "Needs Human Review" : "待人工复核"));
      const mainSummary = d.assessmentSummary || (trail.arbitration ? trail.arbitration.assessment : "") || "";
      const fullNotes = trail.arbitration ? (trail.arbitration.notes || "") : "";

      return `
        <div class="arena-evolution-strip">
          <div class="ae-step">
            <span class="ae-label">${en ? "Initial" : "初评"}</span>
            <span class="ae-val">${Number(evo.v1Initial).toFixed(2)}</span>
          </div>
          <span class="ae-arrow">→</span>
          <div class="ae-step">
            <span class="ae-label">${en ? `Post-Review (×${evo.hackAlpha})` : `评议后 (×${evo.hackAlpha})`}</span>
            <span class="ae-val ae-val-hack">${Number(evo.v1AfterHack).toFixed(2)}</span>
          </div>
          <span class="ae-arrow">→</span>
          <div class="ae-step">
            <span class="ae-label">${en ? `Revised Final (rem ${Math.round(evo.remediationCompleteness * 100)}%)` : `修订后综合（改进 ${Math.round(evo.remediationCompleteness * 100)}%）`}</span>
            <span class="ae-val ae-val-final">${Number(evo.v2Final).toFixed(2)}</span>
          </div>
        </div>

        <div class="arena-receipt-row">
          <span class="ir-chip">${ens.numJudges} ${en ? "Reviewers" : "位评委"} · ${esc(consensusTxt)}</span>
          ${dd && dd.tested ? `<span class="ir-chip">${dd.blockedFlag ? (en ? "Originality check flagged" : "原创性核验待查") : (en ? "Originality verified" : "原创性核验通过")}</span>` : ""}
        </div>

        <div class="arena-rubric-grid">
          <div class="arena-rubric-card">
            <div class="arena-rubric-label">${en ? "Research Quality Breakdown" : "研究质量分项评议"}</div>
            <div class="arena-rubric-score">${Number(evo.v2Final).toFixed(2)} <span>/ 100</span></div>
            ${renderRubricV2List(ens.proposerRubricV2, pLabels)}
          </div>
          <div class="arena-rubric-card">
            <div class="arena-rubric-label">${en ? "Peer Review Quality Breakdown" : "同行评议质量分项"}</div>
            <div class="arena-rubric-score">${Number(trail.arbitration ? trail.arbitration.challengerScore : 0).toFixed(2)} <span>/ 100</span></div>
            ${renderRubricV2List(ens.challengerRubricV2, cLabels)}
          </div>
        </div>
        ${tf ? `<div class="arena-callout">${en ? "Follow-up decision:" : "科研级望远镜后随建议："}<strong>${esc(tf.priority_tier)}</strong> · ${esc(en ? (tf.instrument_en || tf.instrument_zh) : tf.instrument_zh)} · ${tf.estimated_hours} h</div>` : ""}
        <div class="arena-code-label">${en ? "Panel Summary" : "评审团综合意见"}</div>
        <pre class="arena-code-box arena-prose-box">${esc(mainSummary || fullNotes)}</pre>
        ${fullNotes && fullNotes !== mainSummary ? `<details class="code-disclosure"><summary>${en ? "Expand full review & verification notes" : "展开完整评审与复核附注"}</summary><pre class="arena-code-box arena-prose-box">${esc(fullNotes)}</pre></details>` : ""}
      `;
    }

    // Live / pending panel review guard + Open-Bounty Community Arbitration UI
    const a = trail.arbitration;
    const bounty = d.arbitrationBounty || trail.arbitrationBounty || null;
    if (!a) {
      const evo = d.scoreEvolution || trail.scoreEvolution;
      const bStatus = bounty ? bounty.status : "none";
      const bCount = bounty ? Number(bounty.verdictsCount || 0) : 0;
      const bQuorum = bounty ? Number(bounty.quorum || 3) : 3;
      const bVerdicts = bounty && Array.isArray(bounty.verdicts) ? bounty.verdicts : [];
      const bConflicts = bounty && Array.isArray(bounty.conflictTeams) ? bounty.conflictTeams : [d.author];
      const statusText = bStatus === "escalated"
        ? (en ? "Opinion split (>15 pts) · Escalated to scientists" : "评委意见分歧（超过 15 分）· 待科学家裁定")
        : (bStatus === "open"
          ? (en ? `Open Arbitration Bounty · ${bCount}/${bQuorum} verdicts` : `开放仲裁悬赏中 · ${bCount}/${bQuorum} 位评委已揭榜`)
          : (en ? "Not yet listed for open arbitration" : "尚未挂出开放仲裁悬赏"));
      const canLive = state.liveBackend.online && d.isLiveDb;
      return `
        ${evo ? `
        <div class="arena-evolution-strip">
          <div class="ae-step">
            <span class="ae-label">${en ? "Initial" : "初评"}</span>
            <span class="ae-val">${Number(evo.v1Initial).toFixed(2)}</span>
          </div>
          <span class="ae-arrow">→</span>
          <div class="ae-step">
            <span class="ae-label">${en ? `Post-Review (×${evo.hackAlpha})` : `评议后 (×${evo.hackAlpha})`}</span>
            <span class="ae-val ae-val-hack">${Number(evo.v1AfterHack).toFixed(2)}</span>
          </div>
          <span class="ae-arrow">→</span>
          <div class="ae-step">
            <span class="ae-label">${en ? "Current Provisional" : "当前暂定分"}</span>
            <span class="ae-val ae-val-final">${Number(evo.v2Final).toFixed(2)}</span>
          </div>
        </div>` : ""}
        <div class="bounty-box">
          <div class="bounty-head">
            <span class="bounty-title">${en ? "Open-Bounty Community Arbitration" : "揭榜挂帅 · 开放仲裁"}</span>
            <span class="bounty-badge ${bStatus === "escalated" ? "bounty-badge-esc" : ""}">${esc(statusText)}</span>
          </div>
          <p class="bounty-sub">${en
            ? `Zero platform LLM cost: any ${bQuorum} conflict-free teams or AI Agents can reproduce the bundle and submit verdicts. Spread <= 15 settles median score automatically; spread > 15 escalates to scientists.`
            : `由参赛社区揭榜评审、零平台算力开销：集齐 ${bQuorum} 位无利益冲突的独立评委（团队或 AI Agent）复算裁定且得分跨度 ≤ 15 分，自动按中位分定稿；若分差超过 15 分，转科学家裁定。完成独立复算记 35 分，计入「解法改进榜」。`}</p>
          ${bounty && bounty.reasonZh ? `<p class="bounty-sub"><strong>${en ? "Request reason:" : "挂榜事由："}</strong>${esc(bounty.reasonZh)}${bounty.requestedBy ? `（${esc(bounty.requestedBy)}）` : ""}</p>` : ""}
          <div class="bounty-coi-note">${en ? "Conflict-of-interest recusal:" : "利益冲突回避名单（不可揭榜仲裁）："}${esc(bConflicts.join("、"))}</div>
          ${bVerdicts.length ? `
          <div class="arbiter-list">
            ${bVerdicts.map((v) => `
              <div class="arbiter-card">
                <div class="arbiter-head">
                  <strong>${esc(v.arbiterTeam)}</strong>
                  <span class="ir-chip">${esc(v.verdictLabel)}</span>
                  <span class="ir-chip">${en ? "Score" : "打分"} ${Number(v.proposerScore).toFixed(1)}</span>
                  <span class="ir-chip">${v.reproVerified ? (en ? "Reproduced" : "已独立复算") : (en ? "Review only" : "审稿评议")}</span>
                  <span class="at-meta">${esc(v.modelUsed || "")}</span>
                </div>
                <p class="arbiter-body">${esc(v.rationaleZh)}</p>
              </div>
            `).join("")}
          </div>` : ""}
          <div class="bounty-actions">
            ${canLive && bStatus === "none" ? `<button class="bounty-action-btn" id="btn-toggle-bounty-open" type="button">${en ? "Open Arbitration Bounty" : "发起揭榜仲裁"}</button>` : ""}
            ${canLive ? `<button class="bounty-action-btn ${bStatus === "none" ? "ghost" : ""}" id="btn-toggle-bounty-verdict" type="button">${en ? "Claim & Submit Verdict" : "我要揭榜仲裁"}</button>` : ""}
            <button class="bounty-action-btn ghost" id="btn-copy-bounty-prompt" type="button">${en ? "Copy Arbitration Prompt" : "复制揭榜仲裁提示词"}</button>
          </div>
          ${canLive && bStatus === "none" ? `
          <form class="inline-bounty-form" id="form-bounty-open">
            <input id="bounty-open-by" type="text" placeholder="${en ? "Your name / team (no login)" : "发起人或团队名（免登录自填）"}" />
            <input id="bounty-open-reason" type="text" placeholder="${en ? "Optional note: what needs independent arbitration?" : "可选说明：希望独立评委重点复核哪个争议点？"}" />
            <button class="bounty-action-btn" id="btn-submit-bounty-open" type="submit">${en ? "Publish Bounty" : "确认挂出悬赏"}</button>
          </form>` : ""}
          ${canLive ? `
          <form class="inline-bounty-form" id="form-bounty-verdict">
            <div class="inline-bounty-grid">
              <input id="arb-team" type="text" required placeholder="${en ? "Arbiter team (must not be author/reviewer)" : "评委团队名（须回避作者与评议方）"}" />
              <input id="arb-model" type="text" placeholder="${en ? "Agent / researcher (optional)" : "使用模型或研究者身份（可选）"}" />
            </div>
            <div class="inline-bounty-grid">
              <select id="arb-verdict">
                <option value="verified">${en ? "Verified · Keep candidate" : "评审通过 · 建议保留候选"}</option>
                <option value="disputed">${en ? "Disputed · Needs more evidence" : "存疑待补充"}</option>
                <option value="falsified">${en ? "Falsified · Core claim unsupported" : "反例成立 · 不支持原结论"}</option>
              </select>
              <select id="arb-severity">
                <option value="none">${en ? "Impact: Supportive" : "影响程度：支持性复核"}</option>
                <option value="minor_caveat">${en ? "Impact: Minor caveat" : "影响程度：需补充论证"}</option>
                <option value="partial_falsification">${en ? "Impact: Partial concern" : "影响程度：部分结论存疑"}</option>
                <option value="major_flaw">${en ? "Impact: Major flaw" : "影响程度：存在主要缺陷"}</option>
                <option value="full_falsification">${en ? "Impact: Core claim fails" : "影响程度：核心结论不成立"}</option>
              </select>
            </div>
            <div class="inline-bounty-grid">
              <div class="bounty-field">
                <label for="arb-p-score">${en ? "Author Score (0-100)" : "原稿综合得分（0–100）"}</label>
                <input id="arb-p-score" type="number" step="0.1" min="0" max="100" required placeholder="80" />
              </div>
              <div class="bounty-field">
                <label for="arb-c-score">${en ? "Reviewer Score (0-100)" : "评议质量得分（0–100，可选）"}</label>
                <input id="arb-c-score" type="number" step="0.1" min="0" max="100" value="80" />
              </div>
            </div>
            <div class="bounty-field">
              <label for="arb-rem">${en ? "Remediation Completeness (0-1)" : "疑点回应完整度（0–1，默认 0.5）"}</label>
              <input id="arb-rem" type="number" step="0.05" min="0" max="1" value="0.5" />
            </div>
            <div class="bounty-check-row">
              <label><input id="arb-repro" type="checkbox" checked /> ${en ? "Independently reproduced bundle (+35 pts)" : "已在本地独立复算代码包（记 35 分）"}</label>
              <label><input id="arb-followup" type="checkbox" /> ${en ? "Recommend research-grade telescope follow-up" : "建议科研级望远镜后随观测"}</label>
            </div>
            <textarea id="arb-rationale" rows="4" required minlength="120" placeholder="${en ? "Write >=120 chars explaining reproduction results, physical evidence, and rationale (use 'research-grade telescope')." : "请用 120 字以上写明：本地复算是否吻合、哪条物理疑点最有说服力、以及为何给出上述分数与后随建议（望远镜统一写「科研级望远镜」）。"}"></textarea>
            <button class="bounty-action-btn" id="btn-submit-bounty-verdict" type="submit">${en ? "Submit Independent Verdict" : "提交独立仲裁裁定"}</button>
          </form>` : ""}
        </div>
        <div class="arena-code-label" style="margin-top:14px;">${en ? "Current Status" : "当前进展"}</div>
        <pre class="arena-code-box arena-prose-box">${esc(d.assessmentSummary || d.summary || "")}</pre>
      `;
    }

    // Legacy single-judge or settled community-bounty summary
    const pr = a.proposerRubric || {};
    const cr = a.challengerRubric || {};
    const tf = a.followup;
    const pTeam = (trail.v1 && trail.v1.team) || d.author || "Proposer";
    const cTeam = (trail.rebuttal && trail.rebuttal.team) || "Reviewer";
    const mainSummary = d.assessmentSummary || a.assessment || "";
    const isBountySettled = a.panelMode === "community_bounty" && Array.isArray(a.arbiters) && a.arbiters.length > 0;
    return `
      <div class="arena-receipt-row">
        <span class="ir-chip">${isBountySettled ? (en ? "Community Consensus" : "揭榜仲裁共识") : `${en ? "Cycle" : "周期"} ${esc(a.cycleId || "—")}`}</span>
        <span class="ir-chip">${en ? "Verdict:" : "结论："} ${esc(en ? d.verdictLabelEn || a.verdictLabel : a.verdictLabel)}</span>
        ${isBountySettled ? `<span class="ir-chip">${a.numJudges || a.arbiters.length} ${en ? "Arbiters" : "位独立评委"} · ${en ? "Spread" : "跨度"} ${Number(a.spread || 0).toFixed(1)}</span>` : ""}
      </div>
      ${isBountySettled ? `
      <div class="arbiter-list">
        ${a.arbiters.map((arb) => `
          <div class="arbiter-card">
            <div class="arbiter-head">
              <strong>${esc(arb.arbiter_team)}</strong>
              <span class="ir-chip">${esc(arb.verdict_label_zh)}</span>
              <span class="ir-chip">${en ? "Score" : "打分"} ${Number(arb.proposer_score_100).toFixed(1)}</span>
              <span class="ir-chip">${arb.repro_verified ? (en ? "Reproduced" : "已独立复算") : (en ? "Review only" : "审稿评议")}</span>
              <span class="at-meta">${esc(arb.model_used || "")}</span>
            </div>
          </div>
        `).join("")}
      </div>` : `
      <div class="arena-rubric-grid">
        <div class="arena-rubric-card">
          <div class="arena-rubric-label">${en ? "Research Board" : "研究简报得分"} · ${esc(pTeam)}</div>
          <div class="arena-rubric-score">${esc(a.proposerScore)} <span>/ 100</span></div>
          <div class="arena-rubric-meta">${en ? "Clarity" : "清晰"} ${pr.problem_clarity_25 ?? "—"}/25 · ${en ? "Repro" : "复现"} ${pr.reproducibility_25 ?? "—"}/25 · ${en ? "Evidence" : "证据"} ${pr.evidence_support_25 ?? "—"}/25 · ${en ? "Revision" : "迭代"} ${pr.iteration_response_25 ?? "—"}/25</div>
        </div>
        <div class="arena-rubric-card">
          <div class="arena-rubric-label">${en ? "Peer Review Board" : "同行评议得分"} · ${esc(cTeam)}</div>
          <div class="arena-rubric-score">${esc(a.challengerScore)} <span>/ 100</span></div>
          <div class="arena-rubric-meta">${en ? "Repro" : "复现"} ${cr.independent_repro_25 ?? "—"}/25 · ${en ? "Fair" : "公平"} ${cr.fair_comparison_25 ?? "—"}/25 · ${en ? "Impact" : "影响"} ${cr.scientific_impact_30 ?? "—"}/30 · ${en ? "Code" : "代码"} ${cr.code_rigor_20 ?? "—"}/20</div>
        </div>
      </div>`}
      ${tf ? `<div class="arena-callout">${en ? "Follow-up decision:" : "科研级望远镜后随建议："}<strong>${esc(tf.priority_tier)}</strong> · ${esc(en ? (tf.instrument_en || "Research-grade telescope high-res spectrograph") : tf.instrument_zh)} · ${tf.estimated_hours} h</div>` : ""}
      <div class="arena-code-label">${en ? "Panel Summary" : "评审团综合意见"}</div>
      <pre class="arena-code-box arena-prose-box">${esc(mainSummary || a.notes || "")}</pre>
      ${a.notes && a.notes !== mainSummary ? `<details class="code-disclosure"><summary>${en ? "Expand full review & verification notes" : "展开完整评审与复核附注"}</summary><pre class="arena-code-box arena-prose-box">${esc(a.notes)}</pre></details>` : ""}
    `;
  }

  function bindArenaPanelEvents(d) {
    const en = isEn();
    const copyPromptBtn = $("#btn-copy-bounty-prompt");
    if (copyPromptBtn) {
      copyPromptBtn.addEventListener("click", () => {
        copyText(
          `请先阅读星语挑战赛参赛说明（${window.location.origin}/api/v1/skill.md），下载发现广场上 ${d.id} 的公开代码包（${window.location.origin}/api/v1/task-authoring/spec），在本地以无利益冲突的独立评委身份复算原稿与各条评议。结束后用 3 句大白话告诉我你的判断。`,
          en ? `Copied arbitration prompt for ${d.id}` : `已复制 ${d.id} 揭榜仲裁提示词`
        );
      });
    }
    const openToggle = $("#btn-toggle-bounty-open");
    const openForm = $("#form-bounty-open");
    if (openToggle && openForm) {
      openToggle.addEventListener("click", () => openForm.classList.toggle("open"));
      openForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = $("#btn-submit-bounty-open");
        const requestedBy = ($("#bounty-open-by").value || "").trim() || (state.registration && state.registration.team_name) || (state.user ? state.user.display_name : "参赛社区");
        const reasonZh = ($("#bounty-open-reason").value || "").trim();
        const tok = (state.editTokens && state.editTokens[d.id]) || "";
        const headers = { "Content-Type": "application/json" };
        if (tok) headers["X-Edit-Token"] = tok;
        if (btn) { btn.disabled = true; btn.textContent = en ? "Opening…" : "挂榜中…"; }
        try {
          const resp = await fetch(`./api/submissions/${encodeURIComponent(d.id)}/arbitration/open`, {
            method: "POST", headers,
            body: JSON.stringify({ requested_by: requestedBy, reason_zh: reasonZh })
          });
          const res = await parseApiResponse(resp);
          if (!resp.ok) {
            showToast(res.detail || (en ? "Failed to open bounty" : "发起揭榜仲裁失败"));
            if (btn) { btn.disabled = false; btn.textContent = en ? "Publish Bounty" : "确认挂出悬赏"; }
            return;
          }
          await syncLiveArena({ toastOnDone: false });
          showToast(res.already_open
            ? (en ? "Already open for community arbitration" : "该线索已处于开放仲裁悬赏中")
            : (en ? "Opened arbitration bounty!" : "已挂出开放仲裁悬赏，等待 3 位独立评委揭榜"));
          renderDetail();
        } catch (_) {
          showToast(en ? "Network error opening bounty" : "网络错误，请稍后重试");
          if (btn) { btn.disabled = false; btn.textContent = en ? "Publish Bounty" : "确认挂出悬赏"; }
        }
      });
    }
    const verdictToggle = $("#btn-toggle-bounty-verdict");
    const verdictForm = $("#form-bounty-verdict");
    if (verdictToggle && verdictForm) {
      verdictToggle.addEventListener("click", () => verdictForm.classList.toggle("open"));
      verdictForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = $("#btn-submit-bounty-verdict");
        const team = ($("#arb-team").value || "").trim();
        const modelUsed = ($("#arb-model").value || "").trim() || "independent-agent";
        const verdict = $("#arb-verdict").value;
        const hackSeverity = $("#arb-severity").value;
        const pScore = Number($("#arb-p-score").value);
        const cScore = Number($("#arb-c-score").value || 0);
        const rem = Number($("#arb-rem").value || 0);
        const repro = Boolean($("#arb-repro").checked);
        const followup = Boolean($("#arb-followup").checked);
        const rationale = ($("#arb-rationale").value || "").trim();
        if (rationale.length < 120) {
          showToast(en ? "Rationale must be at least 120 characters" : "仲裁理由至少 120 字，请写明复算核验依据");
          return;
        }
        if (btn) { btn.disabled = true; btn.textContent = en ? "Submitting…" : "提交中…"; }
        try {
          const resp = await fetch(`./api/submissions/${encodeURIComponent(d.id)}/arbitration/verdicts`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              arbiter_team: team, model_used: modelUsed, verdict,
              proposer_score_100: pScore, challenger_score_100: cScore,
              hack_severity: hackSeverity, remediation_completeness: rem,
              followup_recommended: followup, repro_verified: repro, rationale_zh: rationale
            })
          });
          const res = await parseApiResponse(resp);
          if (!resp.ok) {
            showToast(res.detail || (en ? "Verdict rejected" : "未能提交仲裁裁定，请检查参数与利益冲突回避"));
            if (btn) { btn.disabled = false; btn.textContent = en ? "Submit Independent Verdict" : "提交独立仲裁裁定"; }
            return;
          }
          await syncLiveArena({ toastOnDone: false });
          const msg = res.settled
            ? (en ? `Consensus reached! Final ${res.final_score} (+${res.arbiter_points} pts)` : `已达成共识！中位终分 ${res.final_score}，评委贡献 +${res.arbiter_points}`)
            : (res.escalated
              ? (en ? `Opinion split (>15 pts) — escalated to scientists (+${res.arbiter_points} pts)` : `评委意见分歧（跨度 ${res.spread} 分），已转科学家裁定，评委贡献 +${res.arbiter_points}`)
              : (en ? `Verdict recorded (${res.verdicts_count}/${res.quorum}, +${res.arbiter_points} pts)` : `已记录第 ${res.verdicts_count}/${res.quorum} 份仲裁意见，评委贡献 +${res.arbiter_points}`));
          showToast(msg);
          renderDetail();
        } catch (_) {
          showToast(en ? "Network error submitting verdict" : "网络错误，请稍后重试");
          if (btn) { btn.disabled = false; btn.textContent = en ? "Submit Independent Verdict" : "提交独立仲裁裁定"; }
        }
      });
    }
  }

  /* ------------------------------------------------------------------------
     6. View 5: Daylight / Obsidian Report Sheet
     ------------------------------------------------------------------------ */
  function openDiscovery(id) {
    state.activeDiscoveryId = id;
    state.detailPlotMode = "main";
    state.detailEpochIdx = 0;
    const item = DATA.discoveries.find((x) => x.id === id);
    const tr = item && item.arenaTrail;
    if (tr) {
      const bSt = item.arbitrationBounty && item.arbitrationBounty.status;
      state.arenaTab = (tr.arbitration || bSt === "open" || bSt === "escalated") ? "arbitration"
        : (tr.v2 ? "v2" : (tr.rebuttal ? "rebuttal" : (tr.v1 ? "v1" : "timeline")));
    } else {
      state.arenaTab = "arbitration";
    }
    setView("detail");
  }

  function renderDetail() {
    const en = isEn();
    const d = DATA.discoveries.find((x) => x.id === state.activeDiscoveryId) || DATA.discoveries[0];
    const pane = $("#view-detail");
    const isLight = state.detailPaper === "daylight";
    pane.dataset.paper = state.detailPaper;
    $$("#paper-mode-seg .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.paperVal === state.detailPaper));
    const dlBtn = $("#btn-download-bundle");
    if (dlBtn) {
      if (d.bundleUrl || (state.liveBackend.online && d.isLiveDb)) {
        dlBtn.href = d.bundleUrl || `./api/discoveries/${encodeURIComponent(d.id)}/bundle`;
        dlBtn.setAttribute("download", `${d.id}.tar.gz`);
        dlBtn.hidden = false;
      } else {
        dlBtn.hidden = true;
      }
    }
    applyBodyMode();

    const paramsList = en && d.paramsEn ? d.paramsEn : d.params;
    const epochLabels = en ? ["Epoch 2016", "2022", "2026"] : ["历元 2016", "2022", "2026"];
    const caption = en && d.plateAxes && d.plateAxes.captionEn ? d.plateAxes.captionEn : (d.plateAxes ? d.plateAxes.caption : "");
    const savedToken = state.editTokens && state.editTokens[d.id];

    const archivedDraft = d.arenaTrail?.v2 && !d.arenaTrail.v2.paperFull && !d.paperFull;
    const paperText = d.paperFull
      || (d.arenaTrail && ((d.arenaTrail.v2 && d.arenaTrail.v2.paperFull) || (d.arenaTrail.v1 && (d.arenaTrail.v1.paperFull || d.arenaTrail.v1.paperExcerpt))))
      || "";

    const reportCol = $("#report-column");
    reportCol.classList.toggle("is-certified", Boolean(d.isScientistCertified));
    const certSvg = `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1l1.95 4.2L14.5 5.8l-3.3 3.1.85 4.6L8 11.2 3.95 13.5l.85-4.6L1.5 5.8l4.55-.6L8 1z"/></svg>`;
    reportCol.innerHTML = `
      ${d.isScientistCertified ? `<span class="sci-cert-corner sci-cert-corner-sheet" title="${en ? "Scientist-posed · conclusions unverified" : "科学家提出 · 结论待独立复核"}">${certSvg}${en ? "Scientist-Posed" : "科学家提出"}</span>` : ""}
      ${savedToken ? `<div class="edit-token-banner"><strong>${en ? "Author Edit Token (saved in browser):" : "作者修订密钥（已暂存本机，请另行备份）："}</strong> <code>${esc(savedToken)}</code> <button class="btn-pill-sm" id="btn-copy-edit-token" type="button">${en ? "Copy" : "复制"}</button></div>` : ""}
      <div class="report-kicker">${en ? "ID" : "编号"} ${esc(d.id)} · ${esc(dField(d, "categoryLabel", "categoryLabelEn"))} · ${esc(dField(d, "verdictLabel", "verdictLabelEn") || dField(d, "stageLabel", "stageLabelEn"))}</div>
      ${d.isScientistCertified ? `<div class="sci-cert-banner"><strong>${en ? "Scientist-Posed · Conclusions Unverified:" : "科学家提出 · 结论待独立复核："}</strong>${esc(d.scientistCertNote || (en ? "Scientist-posed Gaia DR4 topic; conclusions remain unverified pending independent reproduction and falsification." : "由科学家提出并开放的真实 Gaia DR4 课题；标记仅说明题目来源，结论仍待独立复核与排假。"))}</div>` : ""}
      ${d.nullControlNotice ? `<div class="legacy-rule-banner"><strong>${en ? "Legacy Admission Note:" : "核验口径提示："}</strong>${esc(dField(d, "nullControlNotice", "nullControlNoticeEn"))}</div>` : ""}
      <h1 class="report-title">${esc(dField(d, "reportTitle", "reportTitleEn") || dField(d, "title", "titleEn"))}</h1>
      <p class="report-abstract"><strong>${en ? "Abstract:" : "摘要："}</strong>${esc(dField(d, "abstract", "abstractEn"))}</p>

      <div class="figure-studio">
        ${(d.plotKind === "flare" || (d.plotParams && d.plotParams.plotSource === "catalog_summary")) ? "" : `
        <div class="figure-controls">
          <div class="fig-segmented" id="epoch-tabs">
            ${epochLabels.map((lbl, idx) => `<button class="fig-tab ${state.detailEpochIdx === idx ? "active" : ""}" data-epoch="${idx}" type="button">${lbl}</button>`).join("")}
          </div>
          <div class="fig-segmented" id="plot-mode-tabs">
            <button class="fig-tab ${state.detailPlotMode === "main" ? "active" : ""}" data-pmode="main" type="button">${en ? "Curve" : "主曲线"}</button>
            <button class="fig-tab ${state.detailPlotMode === "residual" ? "active" : ""}" data-pmode="residual" type="button">${en ? "Residuals" : "残差"}</button>
            <button class="fig-tab ${state.detailPlotMode === "tess" ? "active" : ""}" data-pmode="tess" type="button">${en ? "TESS Check" : "TESS 检验"}</button>
          </div>
        </div>
        `}
        <div class="figure-dual">
          <div class="figure-card-inner"><canvas class="figure-canvas" id="detail-plate-canvas" width="320" height="270"></canvas></div>
          <div class="figure-card-inner"><canvas class="figure-canvas" id="detail-plot-canvas" width="380" height="270"></canvas></div>
        </div>
        <div class="figure-caption">${esc(isLight ? caption : caption.replace("反色灰度", "深空负片"))}</div>
      </div>

      <table class="params-table">
        <tbody>
          ${paramsList.map((p) => `<tr><th>${esc(p.k)}</th><td class="mono-cell">${esc(p.v)}</td></tr>`).join("")}
        </tbody>
      </table>

      ${paperText ? `
      <article class="paper-article" id="research-note-article">
        <div class="paper-kicker-label">${archivedDraft ? (en ? "Initial note · See author response for revisions" : "初稿原文 · 修订内容见逐条回复") : (en ? "Research Note" : "研究简报全文")}</div>
        ${renderMarkdown(paperText, { stripFirstH1: true })}
      </article>
      ` : ""}

      <div class="repro-block">
        <div class="repro-label">${en ? "Code and reproduction" : "代码包与复算方法"}</div>
        <pre class="repro-code">${esc(d.reproSnippet)}</pre>
      </div>

      ${d.arenaTrail ? `
      <section class="arena-dossier" id="arena-dossier">
        <div class="arena-dossier-head">
          <div>
            <h2 class="arena-dossier-title">${en ? "Peer Review & Verification Archive" : "同行评议与复核档案"}</h2>
            <p class="arena-dossier-sub">${en ? "Isolated offline reproduction · Evidence slices & checksums." : "独立无网复算环境 · 证据切片与校验档案"}</p>
          </div>
          <span class="verdict-badge ${verdictClass(d.verdictType)}">${esc(dField(d, "verdictLabel", "verdictLabelEn"))}</span>
        </div>
        <div class="arena-tabs" id="arena-tabs" role="tablist">
          ${d.arenaTrail.rebuttal ? `<button class="arena-tab ${state.arenaTab === "rebuttal" ? "active" : ""}" data-arena-tab="rebuttal" type="button">${en ? "Peer Reviews" : "同行评议"}</button>` : ""}
          ${d.arenaTrail.v2 ? `<button class="arena-tab ${state.arenaTab === "v2" ? "active" : ""}" data-arena-tab="v2" type="button">${en ? "Author Response" : "修订与回复"}</button>` : ""}
          <button class="arena-tab ${state.arenaTab === "arbitration" ? "active" : ""}" data-arena-tab="arbitration" type="button">${d.arenaTrail.arbitration ? (en ? "Panel Review" : "评审结论") : (en ? "Status" : "评议进展")}</button>
          ${d.arenaTrail.v1 ? `<button class="arena-tab ${state.arenaTab === "v1" ? "active" : ""}" data-arena-tab="v1" type="button">${en ? "Repro Script" : "复现代码"}</button>` : ""}
          ${Array.isArray(d.arenaTrail.processTrace) && d.arenaTrail.processTrace.length ? `<button class="arena-tab ${state.arenaTab === "timeline" ? "active" : ""}" data-arena-tab="timeline" type="button">${en ? "Timeline" : "进展记录"}</button>` : ""}
        </div>
        <div class="arena-panel" id="arena-panel-body">${renderArenaPanel(d.arenaTrail, state.arenaTab, d)}</div>
      </section>
      ` : ""}
    `;

    const verLabel = d.version === "v2" ? (en ? "Revised" : "修订稿") : (en ? "Initial Draft" : "初稿");
    const bountyObj = d.arbitrationBounty || (d.arenaTrail && d.arenaTrail.arbitrationBounty) || null;
    const isSettled = Boolean(d.arenaTrail && d.arenaTrail.arbitration);
    const isArbOpen = Boolean(bountyObj && (bountyObj.status === "open" || bountyObj.status === "escalated"));
    const isV2 = d.version === "v2";
    const hasPeer = Boolean(d.verdictType === "disputed" || d.verdictType === "falsified" || d.hasCounterexample || (d.marginalia && d.marginalia.length > 0));
    const s1 = isSettled || isArbOpen || isV2 || hasPeer ? "done" : "active";
    const s2 = isSettled || isArbOpen || isV2 ? "done" : (hasPeer ? "active" : "");
    const s3 = isSettled || (isArbOpen && isV2) ? "done" : (isV2 && !isArbOpen ? "active" : "");
    const s4 = isSettled ? "active" : (isArbOpen ? "active" : "");
    const flowNextZh = isSettled
      ? `已定稿：当前作品有效得分 ${d.score}（${d.verdictLabel || "已成共识"}）。若后续有新观测数据可联系组委会复核。`
      : isArbOpen
        ? (bountyObj.status === "escalated"
          ? `评委打分跨度超过 15 分，已转科学家复核裁定。当前暂定得分 ${d.score}。`
          : `开放仲裁进行中（${bountyObj.verdictsCount || 0}/${bountyObj.quorum || 3} 位评委已揭榜）。无利益冲突的团队可下载代码包参与仲裁。`)
        : isV2
          ? `作者已提交修订稿并通过复算（当前暂定得分 ${d.score}）。下一步可由作者或社区发起 3 位独立评委的开放仲裁定稿。`
          : (d.verdictType === "disputed" || d.verdictType === "falsified" || d.hasCounterexample)
            ? `已进入争议状态（暂定得分 ${d.score}，共识前最低封顶 ×0.80）。下一步：作者凭 edit_token 提交修订稿回应，或发起开放仲裁。`
            : `已通过自动复算（基准 80 分）。下一步：等待无利益冲突的外部团队独立复算、提交反例或发起开放仲裁。`;
    const flowNextEn = isSettled
      ? `Settled at ${d.score} (${d.verdictLabelEn || "Consensus"}).`
      : isArbOpen
        ? (bountyObj.status === "escalated"
          ? `Split >15 pts — escalated to scientists (provisional ${d.score}).`
          : `Open arbitration active (${bountyObj.verdictsCount || 0}/${bountyObj.quorum || 3} verdicts). Conflict-free teams may reproduce and judge.`)
        : isV2
          ? `Author revision passed re-check (provisional ${d.score}). Next: open 3-arbiter bounty to settle.`
          : (d.verdictType === "disputed" || d.verdictType === "falsified" || d.hasCounterexample)
            ? `In disputed status (provisional ${d.score}, capped at ×0.80 pre-consensus). Next: author revises with edit_token or opens arbitration.`
            : `Auto-check passed (80 pts base). Next: awaiting independent peer review, counterexample, or open arbitration.`;

    $("#marginalia-column").innerHTML = `
      <div class="assessment-card">
        <div class="assessment-head">
          <span class="assessment-label">${en ? "Review Consensus" : "公开评议共识"}</span>
          <span class="verdict-badge ${verdictClass(d.verdictType)}">${esc(dField(d, "verdictLabel", "verdictLabelEn"))}</span>
        </div>
        <p class="assessment-text">${esc(dField(d, "assessmentSummary", "assessmentEn") || dField(d, "stageLabel", "stageLabelEn"))}</p>
        <div class="assessment-meta">
          <span>${verLabel}</span>
          <span>${en ? `${d.repros} reviews` : `独立复核 ${d.repros} 次`}</span>
          <span>${en ? `${(d.marginalia || []).length} notes` : `${(d.marginalia || []).length} 条公开评议`}</span>
        </div>
      </div>

      <div class="detail-flow-card">
        <div class="detail-flow-title">${en ? "Review & Arbitration Progress" : "评议与仲裁进展"}</div>
        <div class="detail-flow-steps">
          <span class="dfs-step ${s1}">${en ? "1. Auto" : "1. 自动复算"}</span>
          <span class="dfs-step ${s2}">${en ? "2. Review" : "2. 复核/反例"}</span>
          <span class="dfs-step ${s3}">${en ? "3. Revise" : "3. 作者修订"}</span>
          <span class="dfs-step ${s4}">${en ? "4. Arbitrate" : "4. 开放仲裁"}</span>
        </div>
        <p class="detail-flow-next">${esc(en ? flowNextEn : flowNextZh)}</p>
        <details class="detail-flow-help">
          <summary>${en ? "How status & score change" : "展开查看状态衔接与计分说明"}</summary>
          <p>${en
            ? "Auto-check (offline Docker) runs execution, L1.5 data_contract, and scrambled null control (base 80 pts). Peer critique triggers disputed status with reversible cap >= ×0.80. Author revision restores provisional credit <= initial score. 3 conflict-free arbiters settle median (spread <= 15) or escalate (> 15) to scientists."
            : "初稿先由无网容器执行代码、L1.5 数据契约与置乱对照（基准 80 分）。外部团队提交有效反例或缺陷后进入争议状态，原分暂定调整（共识前最低 ×0.80）。作者凭 edit_token 提交修订稿回应后可暂定恢复（不高于初始分）。作者或社区可发起开放仲裁，满 3 位无利益冲突评委复算裁定：跨度 ≤ 15 分取中位分定稿，超过 15 分转科学家裁定。"}</p>
        </details>
      </div>

      <h2 class="marginalia-heading">${en ? "Peer Reviews & Counterexamples" : "同行评议与反例记录"}</h2>
      <div class="marginalia-list">
        ${(d.marginalia || []).map((m) => {
          const sLbl = (dField(m, "stanceLabel", "stanceLabelEn") || (en ? "Review" : "同行评议")).trim();
          const chips = (dField(m, "metrics", "metricsEn") || "")
            .split("|")
            .map((c) => c.trim())
            .filter((c) => c && c !== sLbl);
          const metaPills = [];
          if (m.targetVersion === "v1") metaPills.push(en ? "On v1 draft" : "针对初稿");
          else if (m.targetVersion === "v2") metaPills.push(en ? "On revised" : "针对修订稿");
          if (m.authorResponded) metaPills.push(en ? "Author replied" : "作者已回应");
          if (m.scoringEligible === false) metaPills.push(en ? "Timeline only · 0 pts" : "时间线留痕 · 不重复计分");
          if (m.rebuttalId) metaPills.push(String(m.rebuttalId));
          return `
          <div class="margin-card">
            <div class="margin-head-row">
              <span class="stance-badge ${stanceClass(m.stance)}">${esc(sLbl)}</span>
              <span class="margin-author" style="margin:0;">${esc(dField(m, "author", "authorEn"))}</span>
            </div>
            <h3 class="margin-title">${esc(dField(m, "title", "titleEn"))}</h3>
            <div class="margin-chips">
              ${metaPills.map((pill) => `<span class="metric-pill">${esc(pill)}</span>`).join("")}
              ${chips.map((chip) => `<span class="metric-pill">${esc(chip)}</span>`).join("")}
            </div>
            <p class="margin-body">${esc(dField(m, "body", "bodyEn"))}</p>
          </div>
          `;
        }).join("")}
      </div>

      <button class="btn-paper-capsule" id="btn-toggle-pursue-form" type="button">${en ? "Add Verification or Rebuttal" : "补充复算或反例"}</button>

      <form class="inline-pursue-form" id="form-pursue">
        <select id="pursue-type">
          <option value="counter">${en ? "Peer Critique · Request Revision" : "提出质疑 · 同行评议"}</option>
          <option value="support">${en ? "Support · Independent Refit" : "支持复算 · 独立核验"}</option>
          <option value="alt">${en ? "Alt Hypothesis · Competing Model" : "竞争解释 · 替代模型"}</option>
          <option value="advice">${en ? "Advice · Follow-up Check" : "复核建议 · 补充改进"}</option>
        </select>
        <input id="pursue-team" type="text" placeholder="${en ? "Reviewer handle (no login)" : "评议人或团队名（免登录自填）"}" />
        <select id="pursue-severity">
          <option value="minor_caveat">${en ? "Impact: Minor caveat (×0.92)" : "影响程度：需补充论证 (×0.92)"}</option>
          <option value="partial_falsification">${en ? "Impact: Partial concern (×0.80)" : "影响程度：部分结论存疑 (×0.80)"}</option>
          <option value="major_flaw">${en ? "Impact: Major flaw (×0.65, capped ×0.80 pre-panel)" : "影响程度：存在主要缺陷 (×0.65，终评前暂定 ×0.80)"}</option>
          <option value="full_falsification">${en ? "Impact: Core claim fails (×0.35, capped ×0.80 pre-panel)" : "影响程度：核心结论不成立 (×0.35，终评前暂定 ×0.80)"}</option>
          <option value="none">${en ? "Impact: Supportive (×1.00)" : "影响程度：支持性复核 (×1.00)"}</option>
        </select>
        <input id="pursue-title" type="text" required placeholder="${en ? "Concise title, e.g. Neighbor blend check" : "简明评议标题，例如：基于邻星配对排查污染风险"}" />
        <input id="pursue-metrics" type="text" placeholder="${en ? "Key metrics, e.g. n_optical_pairs = 1" : "关键核验指标，例如：n_optical_pairs = 1"}" />
        <textarea id="pursue-body" rows="3" required placeholder="${en ? "Summarize physical findings, cross-checks, and uncertainties." : "说明你的交叉验证发现、物理疑点与原结论的差异。"}"></textarea>
        <textarea id="pursue-code" class="code-textarea" rows="3" placeholder="${en ? "Optional: rebuttal_verify.py for offline auto-reproduction" : "可选：粘贴可执行 rebuttal_verify.py（触发无网自动复算；留空仅本地笔记）"}"></textarea>
        <button class="btn-paper-capsule" style="margin-top:4px;" id="btn-submit-pursue" type="submit">${en ? "Submit Peer Review" : "提交同行评议"}</button>
      </form>
    `;

    function drawDetailFigures() {
      const plate = $("#detail-plate-canvas");
      const plot = $("#detail-plot-canvas");
      const light = state.detailPaper === "daylight";
      if (plate) CHARTS.drawFitsPlate(plate, { inverted: light, showAxes: true, epochIdx: state.detailEpochIdx, seed: d.seed || 2027, axes: d.plateAxes });
      if (plot) CHARTS.drawScientificPlot(plot, { compact: false, light, kind: d.plotKind || "rv", plotMode: state.detailPlotMode, seed: d.seed || 2027, params: d.plotParams || { k1: 28, ecc: 0.28, noise: 3.5 } });
    }
    requestAnimationFrame(drawDetailFigures);

    $$("#epoch-tabs .fig-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.detailEpochIdx = Number(btn.dataset.epoch);
        $$("#epoch-tabs .fig-tab").forEach((b) => b.classList.toggle("active", b === btn));
        drawDetailFigures();
      });
    });

    $$("#plot-mode-tabs .fig-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.detailPlotMode = btn.dataset.pmode;
        $$("#plot-mode-tabs .fig-tab").forEach((b) => b.classList.toggle("active", b === btn));
        drawDetailFigures();
      });
    });

    const copyTokBtn = $("#btn-copy-edit-token");
    if (copyTokBtn && savedToken) {
      copyTokBtn.addEventListener("click", () => copyText(savedToken, en ? "Copied edit token" : "已复制修订密钥"));
    }

    $("#btn-toggle-pursue-form").addEventListener("click", () => $("#form-pursue").classList.toggle("open"));

    if (d.arenaTrail) {
      bindArenaPanelEvents(d);
      $$("#arena-tabs .arena-tab").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.arenaTab = btn.dataset.arenaTab;
          $$("#arena-tabs .arena-tab").forEach((b) => b.classList.toggle("active", b === btn));
          const body = $("#arena-panel-body");
          if (body) {
            body.innerHTML = renderArenaPanel(d.arenaTrail, state.arenaTab, d);
            bindArenaPanelEvents(d);
          }
        });
      });
    }

    $("#form-pursue").addEventListener("submit", async (e) => {
      e.preventDefault();
      const stance = $("#pursue-type").value;
      const mapZh = { support: "支持复算", counter: "反例质疑", alt: "竞争解释", advice: "复核建议" };
      const mapEn = { support: "Supported", counter: "Counterexample", alt: "Alt Hypothesis", advice: "Advice" };
      const team = ($("#pursue-team") && $("#pursue-team").value.trim()) || (state.registration && state.registration.team_name) || (state.user ? state.user.display_name : "Guest-Auditor");
      const severity = ($("#pursue-severity") && $("#pursue-severity").value) || "minor_caveat";
      const title = $("#pursue-title").value.trim();
      const metrics = $("#pursue-metrics").value.trim() || title;
      const body = $("#pursue-body").value.trim();
      const rebCode = ($("#pursue-code") && $("#pursue-code").value.trim()) || "";
      if (!title || !body) return;

      if (rebCode && state.liveBackend.online && d.isLiveDb) {
        const reproduce = d.version === "v2"
          ? "python rebuttal_verify.py --v1-dir ./submission_v2 --data-dir ./data --out-json ./out.json"
          : "python rebuttal_verify.py --v1-dir ./submission_v1 --data-dir ./data --out-json ./out.json";
        const rebMd = `# ${title}

## 摘要

对 ${d.id} 的独立评议。${metrics}

## 1. 独立交叉验证与物理讨论

${body}

## 2. 复现核查、数据与代码可用性

原稿与协议 ${window.location.origin}/api/v1/skill.md

解压后将受评稿目录与 data 置于评议脚本旁。保留原始源号及缺失值，按随稿脚本中的筛选和计算步骤处理证据切片，再对照原文的测量值。请在同一目录运行以下命令。

\`\`\`bash
${reproduce}
\`\`\`
`;
        if (rebMd.trim().length < 300) {
          showToast(en ? "Comment is too short (please add more scientific reasoning)" : "评议说明偏短，请补充更完整的物理依据（总长需 ≥ 300 字）");
          return;
        }
        const submitBtn = $("#btn-submit-pursue");
        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = en ? "Checking offline…" : "自动复算核验中…"; }
        try {
          const resp = await fetch(`./api/submissions/${encodeURIComponent(d.id)}/rebuttals`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              rebuttal_manifest: {
                target_submission_id: d.id,
                target_version: d.version || "v1",
                challenger_team: team,
                stance,
                stance_label_zh: mapZh[stance] || "同行评议",
                title_zh: title,
                entrypoint: "rebuttal_verify.py",
                reproduced_v1: true,
                key_findings: [title, body.slice(0, 120)],
                delta_metrics: { note: metrics }
              },
              rebuttal_md: rebMd,
              rebuttal_verify_py: rebCode,
              proposed_severity: severity
            })
          });
          const res = await parseApiResponse(resp);
          if (!resp.ok) {
            showToast((res.errors && res.errors.join("; ")) || res.detail || (en ? "Auto-check did not pass" : "评议脚本未通过自动复算核验"));
            if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = en ? "Submit Peer Review" : "提交同行评议"; }
            return;
          }
          await syncLiveArena({ toastOnDone: false });
          showToast(en
            ? `Review accepted! Score -> ${res.score_evolution.v2_final}, Review pts +${Number(res.reviewer_points).toFixed(1)}`
            : `同行评议已通过复算！当前分 → ${res.score_evolution.v2_final}，评议贡献 +${Number(res.reviewer_points).toFixed(1)}`);
          renderDetail();
          return;
        } catch (err) {
          showToast(en ? "Network error submitting review" : "提交评议失败，请检查网络连接");
          if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = en ? "Submit Peer Review" : "提交同行评议"; }
          return;
        }
      }

      d.marginalia.push({
        stance,
        stanceLabel: mapZh[stance] || "同行评议",
        stanceLabelEn: mapEn[stance] || "Review",
        title,
        metrics,
        body,
        author: `${team} · ${en ? "just now" : "本地笔记"}`
      });
      d.repros += 1;
      if (stance === "counter") d.hasCounterexample = true;
      showToast(en ? "Saved as a local note. See skill.md to submit a review." : "已保存为本机笔记。公开评议的提交方法见 skill.md。");
      renderDetail();
    });
  }

  /* ------------------------------------------------------------------------
     7. Modals (Submit, Auth with 3 SSO + Unchecked Legal, Terms, Privacy)
     ------------------------------------------------------------------------ */
  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add("open");
    el.setAttribute("aria-hidden", "false");
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove("open");
    el.setAttribute("aria-hidden", "true");
  }

  function computeGateScore() {
    const en = isEn();
    const title = $("#sub-title").value.trim();
    const coord = $("#sub-coord").value.trim();
    const abs = $("#sub-abstract").value.trim();
    const ver = $("#sub-verify").value.trim();
    const len = title.length;
    const countEl = $("#sub-title-count");
    const jargonMatches = title.match(/[A-Z]{3,}/g) || [];
    const isTooLong = len > 28;
    const isJargonHeavy = jargonMatches.length >= 2;
    if (countEl) {
      countEl.textContent = `${len} / 28 ${en ? "ch" : "字"}`;
      countEl.classList.toggle("warn", isTooLong);
    }
    let score = 0;
    const notes = [];
    if (len >= 8 && !isTooLong && !isJargonHeavy) score += 20;
    else if (len >= 8) { score += 12; notes.push(en ? "Shorten title & trim acronyms" : "精简标题并减少英文缩写"); }
    else notes.push(en ? "Add a plain-language title" : "补充通俗清晰的一句话问题标题");
    if (coord.length >= 4) score += 20; else notes.push(en ? "Add coordinates or Gaia ID" : "补充精确天体坐标或 Gaia 编号");
    if (abs.length >= 20) score += 30; else notes.push(en ? "Add physical evidence" : "补充观测异常与初步物理证据");
    if (ver.length >= 16) score += 30; else notes.push(en ? "Add verification method" : "补充可复现验证与反例排除方法");
    $("#gate-score-val").textContent = `${score} / 100`;
    $("#gate-checks-text").textContent = score >= 60
      ? (en ? "Ready to preview. Publication requires verified data and code." : "草稿可以预览。公开发布还需提交数据与脚本并通过复算。")
      : `${en ? "Remaining: " : "待完善："}${notes.join(" · ")}`;
    return score;
  }

  function updateTrackSelectionUI() {
    const boxes = $$('input[name="reg-track"]');
    const checked = boxes.filter((b) => b.checked);
    const starterChecked = boxes.some((b) => b.value === "starter_tasks" && b.checked);
    const choiceBox = $("#starter-task-choice-box");
    if (choiceBox) {
      choiceBox.hidden = !starterChecked;
      if (!starterChecked) {
        $$('input[name="starter-task-choice"]').forEach((r) => { r.checked = false; });
      }
    }
    const countEl = $("#reg-track-count");
    if (countEl) {
      countEl.textContent = isEn() ? `${checked.length} / 2 selected` : `已选 ${checked.length} / 2 项`;
      countEl.classList.toggle("warn", checked.length === 0 || checked.length > 2);
    }
  }

  function renderAuthUI() {
    const en = isEn();
    const topBtn = $("#btn-auth-top");
    const connBtn = $("#btn-auth");
    const adminLink = $("#nav-admin-link");
    if (adminLink) {
      const canAdmin = Boolean(
        state.user && (
          state.user.connect
            ? state.user.connect.can_access_admin
            : state.user.role === "admin"
        )
      );
      adminLink.style.display = canAdmin ? "" : "none";
    }
    if (topBtn) {
      if (state.user) {
        const lbl = (state.registration && state.registration.team_name) || state.user.display_name || "Account";
        topBtn.innerHTML = `<span class="auth-dot" aria-hidden="true"></span>${esc(lbl)}`;
      } else {
        topBtn.textContent = t("navLogin");
      }
    }
    if (connBtn) {
      if (state.user) {
        const lbl = (state.registration && state.registration.team_name) || state.user.display_name;
        connBtn.textContent = en ? `${lbl} · View Registration ›` : `${lbl} · 查看报名状态 ›`;
      } else {
        connBtn.textContent = t("connOptReg");
      }
    }

    const outView = $("#auth-logged-out-view");
    const inView = $("#auth-logged-in-view");
    if (!outView || !inView) return;

    if (!state.user) {
      outView.hidden = false;
      inView.hidden = true;
      const loginTab = $("#auth-tab-login");
      const regTab = $("#auth-tab-register");
      const loginForm = $("#form-auth-login");
      const regForm = $("#form-auth-register");
      const isLogin = state.authMode !== "register";
      if (loginTab) loginTab.classList.toggle("active", isLogin);
      if (regTab) regTab.classList.toggle("active", !isLogin);
      if (loginForm) loginForm.hidden = !isLogin;
      if (regForm) regForm.hidden = isLogin;
      return;
    }

    outView.hidden = true;
    inView.hidden = false;
    const dispEl = $("#auth-user-display");
    const emailEl = $("#auth-user-email");
    if (dispEl) dispEl.textContent = state.user.display_name || "—";
    if (emailEl) emailEl.textContent = state.user.email || "";
    const tokInp = $("#auth-prompt-token-input");
    if (tokInp && state.promptToken) tokInp.value = state.promptToken;
    if (typeof window.__astroLoadUserApiKeys === "function" && !window.__astroUserKeysLoadedFor) {
      window.__astroUserKeysLoadedFor = state.user.id || state.user.handle;
      window.__astroLoadUserApiKeys();
    }

    const agPending = $("#auth-agreement-pending");
    const agConfirmed = $("#auth-agreement-confirmed");
    const ag = state.agreement;
    if (agPending && agConfirmed) {
      if (ag && ag.confirmed) {
        agPending.hidden = true;
        agConfirmed.hidden = false;
        const metaEl = $("#auth-agreement-meta");
        if (metaEl) {
          const ts = ag.confirmed_at ? formatBeijingTime(ag.confirmed_at) : "—";
          metaEl.textContent = `协议版本：${ag.agreement_version || "2026-12-28-v1"} · 确认时间：${ts}`;
        }
        const optToggle = $("#confirmed-major-outcome-toggle");
        if (optToggle) optToggle.checked = Boolean(ag.major_outcome_auth_opt_in);
      } else {
        agPending.hidden = false;
        agConfirmed.hidden = true;
      }
    }

    const statusCard = $("#auth-reg-status-card");
    const teamForm = $("#form-team-reg");
    const reg = state.registration;
    if (statusCard && reg) {
      statusCard.hidden = false;
      const trackMapEn = {
        starter_tasks: "Starter Tasks",
        ask_question: "Discoveries · New Question",
        improve_solution: "Discoveries · Improve or Hack"
      };
      const starterEn = {
        exoplanet: "Another Earth",
        blackhole: "Hidden Giants"
      };
      const tLabels = en
        ? (reg.selected_tracks || []).map((k) => {
            if (k === "starter_tasks" && reg.starter_task_choice) {
              return `Starter Tasks (${starterEn[reg.starter_task_choice] || reg.starter_task_choice})`;
            }
            return trackMapEn[k] || k;
          })
        : (reg.selected_track_labels_zh || reg.selected_tracks || []).map((lbl, idx) => {
            const code = (reg.selected_tracks || [])[idx];
            if (code === "starter_tasks" && reg.starter_task_label_zh) {
              return `${lbl}（${reg.starter_task_label_zh}）`;
            }
            return lbl;
          });
      const bdg = $("#rsc-status-badge");
      if (bdg) bdg.textContent = en ? (reg.status === "submitted" ? "Submitted · Ready" : "Under Review") : (reg.status_label_zh || "已提交报名");
      if ($("#rsc-team")) $("#rsc-team").textContent = reg.team_name || "—";
      if ($("#rsc-affil")) $("#rsc-affil").textContent = reg.affiliation || (en ? "Independent" : "未填写");
      const tm = state.team || null;
      const memberDisplay = tm && Array.isArray(tm.members) && tm.members.length > 0
        ? tm.members.map((m) => `@${m.handle}${m.role === "captain" ? (en ? " (Captain)" : "（队长）") : ""}`).join("、")
        : (reg.members || (en ? "Solo" : "个人参赛"));
      if ($("#rsc-members")) $("#rsc-members").textContent = memberDisplay;
      const invRow = $("#rsc-invite-row");
      const invCodeEl = $("#rsc-invite-code");
      const rotInvBtn = $("#btn-rotate-invite-code");
      const addMemBar = $("#rsc-add-member-bar");
      const editBtn = $("#btn-edit-reg");
      const leaveBtn = $("#btn-leave-team");
      const isCaptain = Boolean(tm ? tm.my_role === "captain" : true);
      if (invRow && invCodeEl) {
        if (tm && tm.invite_code) {
          invRow.hidden = false;
          invCodeEl.textContent = tm.invite_code;
        } else {
          invRow.hidden = true;
        }
      }
      if (rotInvBtn) rotInvBtn.hidden = !isCaptain;
      if (addMemBar) addMemBar.hidden = !(tm && isCaptain);
      if (editBtn) editBtn.hidden = !isCaptain;
      if (leaveBtn) leaveBtn.hidden = !(tm && !isCaptain);
      if ($("#rsc-tracks")) $("#rsc-tracks").textContent = tLabels.join(en ? ", " : "、") || "—";
      if ($("#rsc-time")) $("#rsc-time").textContent = formatBeijingTime(reg.updated_at || reg.created_at, "—");
    } else if (statusCard) {
      statusCard.hidden = true;
    }
    const joinCard = $("#auth-join-team-card");
    if (joinCard) joinCard.hidden = Boolean(reg);

    if (teamForm) {
      const showForm = !reg || state.editingReg;
      teamForm.hidden = !showForm;
      if (showForm) {
        if ($("#auth-name") && !$("#auth-name").value.trim()) {
          $("#auth-name").value = (reg && reg.team_name) || state.user.display_name || "";
        }
        if (reg && state.editingReg) {
          $("#auth-name").value = reg.team_name || "";
          if ($("#auth-affiliation")) $("#auth-affiliation").value = reg.affiliation || "";
          if ($("#auth-members")) $("#auth-members").value = reg.members || "";
          const chosen = new Set(reg.selected_tracks || []);
          $$('input[name="reg-track"]').forEach((b) => { b.checked = chosen.has(b.value); });
          $$('input[name="starter-task-choice"]').forEach((r) => { r.checked = r.value === (reg.starter_task_choice || ""); });
        } else if (!reg && $("#auth-affiliation") && !$("#auth-affiliation").value.trim() && state.user.affiliation) {
          $("#auth-affiliation").value = state.user.affiliation;
        }
        updateTrackSelectionUI();
      }
    }
  }

  async function ensurePersonalToken(forceRotate) {
    const inp = $("#auth-prompt-token-input");
    const badge = $("#auth-token-badge");
    if (!state.user) {
      state.promptToken = "";
      if (inp) inp.value = "";
      renderAgentPrompt();
      return;
    }
    const uid = state.user.id || state.user.handle || "me";
    const cacheKey = `astro_prompt_token_u_${uid}`;
    if (!forceRotate) {
      try {
        const cached = localStorage.getItem(cacheKey);
        if (cached) {
          state.promptToken = cached;
          if (inp) inp.value = cached;
          if (badge) badge.textContent = isEn() ? "Ready" : "已就绪";
          renderAgentPrompt();
          return;
        }
      } catch (_) {}
    }
    if (badge) badge.textContent = isEn() ? "Loading…" : "获取中…";
    try {
      const resp = await fetch(`/api/v1/auth/prompt-token${forceRotate ? "?rotate=true" : ""}`, {
        method: "POST",
        credentials: "include"
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data && data.api_key) {
          state.promptToken = data.api_key;
          try { localStorage.setItem(cacheKey, data.api_key); } catch (_) {}
          if (inp) inp.value = data.api_key;
          if (badge) badge.textContent = isEn() ? "Ready" : "已就绪";
          renderAgentPrompt();
          return;
        }
      }
      if (badge) badge.textContent = isEn() ? "Retry rotate" : "点轮换重试";
    } catch (_) {
      if (badge) badge.textContent = isEn() ? "Retry rotate" : "点轮换重试";
    }
  }

  async function loadTeamRegistration() {
    if (!state.user) {
      state.registration = null;
      return;
    }
    try {
      const headers = {};
      if (state.promptToken) headers.Authorization = `Bearer ${state.promptToken}`;
      const resp = await fetch("/api/v1/auth/registration", {
        credentials: "include",
        headers,
        cache: "no-store"
      });
      if (resp.ok) {
        const data = await resp.json();
        state.registration = (data && data.registration) || null;
        state.team = (data && data.team) || null;
      }
    } catch (_) {}
  }

  async function restoreSession() {
    try {
      const resp = await fetch("/api/v1/auth/me", {
        credentials: "include",
        cache: "no-store"
      });
      if (!resp.ok) {
        state.user = null;
        state.promptToken = "";
        window.__astroUserKeysLoadedFor = null;
        const createdBox = $("#user-key-created-box");
        if (createdBox) createdBox.hidden = true;
        state.registration = null;
        state.agreement = null;
        renderAuthUI();
        renderAgentPrompt();
        return;
      }
      const data = await resp.json();
      const u = (data && data.user) ? data.user : (data && data.handle ? data : null);
      if (u) {
        state.user = {
          id: u.id,
          handle: u.handle,
          display_name: u.display_name || u.handle,
          email: u.email || `@${u.handle}`,
          role: u.role || "user",
          connect: u.connect || null
        };
        state.agreement = (data && data.agreement) || (u && u.agreement) || null;
        await ensurePersonalToken(false);
        await loadTeamRegistration();
      } else {
        state.user = null;
        state.promptToken = "";
        state.registration = null;
        state.agreement = null;
      }
    } catch (_) {
      // Keep current state on transient error
    }
    renderAuthUI();
    renderAgentPrompt();
  }

  function initModals() {
    $$("[data-close-modal]").forEach((btn) => btn.addEventListener("click", () => closeModal(btn.dataset.closeModal)));
    $$(".modal-backdrop").forEach((bd) => bd.addEventListener("click", (e) => { if (e.target === bd) closeModal(bd.id); }));

    $("#btn-open-submit").addEventListener("click", () => { computeGateScore(); openModal("modal-submit"); });
    ["#sub-title", "#sub-coord", "#sub-abstract", "#sub-verify"].forEach((sel) => $(sel).addEventListener("input", computeGateScore));

    $$("#submit-mode-tabs .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.submitMode;
        $$("#submit-mode-tabs .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
        const benchForm = $("#form-submit-bench");
        const discForm = $("#form-submit-discovery");
        if (benchForm) benchForm.hidden = mode !== "bench";
        if (discForm) discForm.hidden = mode !== "discovery";
      });
    });

    const benchForm = $("#form-submit-bench");
    if (benchForm) {
      benchForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const track = $("#bench-track").value;
        const script_filename = ($("#bench-filename").value || "predict.py").trim();
        const script_content = $("#bench-script").value;
        const statusEl = $("#bench-submit-status");
        const btn = $("#btn-bench-submit");
        if (!script_content.trim()) {
          showToast(isEn() ? "Please paste predict.py source code" : "请粘贴 predict.py 源代码");
          return;
        }
        if (btn) { btn.disabled = true; btn.textContent = isEn() ? "Submitting…" : "提交评测中…"; }
        try {
          const headers = { "Content-Type": "application/json" };
          if (state.promptToken) headers.Authorization = `Bearer ${state.promptToken}`;
          const resp = await fetch("/api/v1/submissions", {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({
              competition: "astro-triage-bench-v3",
              track,
              mode: "inline_script",
              script_filename,
              script_content
            })
          });
          const res = await parseApiResponse(resp);
          if (!resp.ok) {
            const msg = res.detail || `HTTP ${resp.status}`;
            if (statusEl) statusEl.textContent = `提交失败：${msg}`;
            const needAgreement = resp.headers.get("X-Agreement-Required") === "true" || String(msg).includes("协议确认");
            if (needAgreement) {
              showToast("请先完成《用户服务协议》与《隐私政策》确认后再提交");
              renderAuthUI();
              openModal("modal-auth");
            } else {
              showToast(resp.status === 401 ? "请先登录账号再提交" : `提交失败：${msg}`);
            }
            return;
          }
          const subId = res.id || (res.submission && res.submission.id) || "";
          if (statusEl) statusEl.textContent = `已提交成功！submission_id=#${subId}（状态：${res.status || "QUEUED"}），正在断网沙箱评测…`;
          showToast(`提交成功 #${subId}，评测完成后自动刷新榜单`);
          setTimeout(() => syncLiveArena({ toastOnDone: false }), 4000);
        } catch (_) {
          showToast("网络错误，提交失败");
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = "提交盲测评分"; }
        }
      });
    }

    $("#form-submit-discovery").addEventListener("submit", async (e) => {
      e.preventDefault();
      const score = computeGateScore();
      if (score < 60) { showToast(isEn() ? "Draft needs coordinates and a verification method" : "草稿内容不足，请补充坐标与独立验证方法"); return; }
      const cat = $("#sub-category").value;
      const title = $("#sub-title").value.trim();
      const coord = $("#sub-coord").value.trim();
      const abs = $("#sub-abstract").value.trim();
      const ver = $("#sub-verify").value.trim();
      const team = ($("#sub-team") && $("#sub-team").value.trim())
        || (state.registration && state.registration.team_name)
        || (state.user && state.user.display_name)
        || "Guest-Team";
      const datasetId = ($("#sub-dataset") && $("#sub-dataset").value) || "nadc_gaia_dr4";
      const csvText = ($("#sub-csv") && $("#sub-csv").value.trim()) || "";
      const metricsRaw = ($("#sub-metrics-json") && $("#sub-metrics-json").value.trim()) || "";
      const code = ($("#sub-code") && $("#sub-code").value.trim()) || "";

      if (code) {
        if (!state.liveBackend.online) {
          showToast(isEn() ? "Live backend offline — cannot run offline check" : "当前在线复算服务不可用，无法提交 verify.py");
          return;
        }
        if (title.length < 8 || title.length > 28) {
          showToast(isEn() ? "Title must be 8-28 characters" : "通俗标题须在 8–28 字之间");
          return;
        }
        if (!csvText) {
          showToast(isEn() ? "Please attach a >=2-row NADC CSV slice" : "提交 verify.py 时请同时粘贴 ≥ 2 行的 NADC CSV 证据切片");
          return;
        }
        if (!metricsRaw) {
          showToast(isEn() ? "Please provide real claimed_metrics JSON" : "请填写与脚本输出一致的 claimed_metrics JSON（勿使用占位值）");
          return;
        }
        let claimedMetrics = null;
        try {
          claimedMetrics = JSON.parse(metricsRaw);
          if (!claimedMetrics || typeof claimedMetrics !== "object" || Array.isArray(claimedMetrics)) throw new Error("not object");
        } catch (_) {
          showToast(isEn() ? "Invalid claimed_metrics JSON" : "claimed_metrics JSON 格式有误，请检查括号与引号");
          return;
        }
        const sourceUrl = $("#sub-source").value.trim();
        const preparation = $("#sub-prep").value.trim();
        if (!/^https?:\/\/\S+$/i.test(sourceUrl) || !preparation) {
          showToast(isEn() ? "Add a data download URL and preparation steps." : "请填写原始数据下载链接与取数、预处理方法。");
          return;
        }
        const paperMd = `# ${title}

## 摘要

${abs.slice(0, 220)}

## 1. 观测数据与筛选思路

${coord}

${preparation}

## 2. 轨道与物理分析

${abs}

## 3. 疑点排查与后续建议

${ver}

## 4. 数据与代码可用性

原始数据 ${sourceUrl}

按第 1 节的方法提取目标与对照，保留源编号和原始测量单位。将随文切片 nadc_slice.csv 放入 data 目录，在复算脚本所在目录运行。

\`\`\`bash
python verify.py --data-dir ./data --out-json ./out.json
\`\`\``;
        if (paperMd.trim().length < 400) {
          showToast(isEn() ? "Note below 400 chars minimum" : "研究简报总字数不足 400 字，请补充更多证据与验证细节");
          return;
        }
        const btn = $("#btn-submit-confirm");
        if (btn) { btn.disabled = true; btn.textContent = isEn() ? "Checking offline…" : "自动复算核验中…"; }
        const sidMatch = coord.match(/\b\d{10,20}\b/);
        const gaiaSid = String(claimedMetrics.source_id || (sidMatch ? sidMatch[0] : coord));
        try {
          const resp = await fetch("./api/submissions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              dataset_id: datasetId,
              manifest: {
                version: "v1",
                author_team: team,
                plain_title_zh: title,
                report_title_zh: title,
                category: cat === "seed" ? "blackhole" : cat,
                ra: coord.split("·")[0].trim() || "RA —",
                dec: "Dec —",
                gaia_source_id: gaiaSid,
                mag_g: "G = —",
                entrypoint: "verify.py",
                claimed_metrics: claimedMetrics,
                summary_zh: abs.slice(0, 180)
              },
              paper_md: paperMd,
              verify_py: code,
              extra_data_files: {
                "nadc_slice.csv": csvText
              }
            })
          });
          const res = await parseApiResponse(resp);
          if (btn) { btn.disabled = false; btn.textContent = t("subConfirmBtn"); }
          if (!resp.ok) {
            showToast((res.errors && res.errors.slice(0, 2).join("；")) || res.detail || (isEn() ? "Auto-check failed" : "未能通过无网自动复算核验"));
            return;
          }
          saveEditToken(res.submission_id, res.edit_token);
          await syncLiveArena({ toastOnDone: false });
          $("#form-submit-discovery").reset();
          closeModal("modal-submit");
          showToast(isEn() ? `Published: ${res.submission_id} (edit token saved)` : `已通过复算并发布：${res.submission_id}（修订密钥已暂存本机）`);
          openDiscovery(res.submission_id);
          return;
        } catch (err) {
          if (btn) { btn.disabled = false; btn.textContent = t("subConfirmBtn"); }
          showToast(isEn() ? "Live submit failed" : "连接实时后端失败，请稍后重试");
          return;
        }
      }

      const newId = `SW-2027-0${185 + DATA.discoveries.length}`;
      DATA.discoveries.unshift({
        id: newId, shortId: newId, author: team, date: "刚刚", version: "v1",
        category: cat === "seed" ? "blackhole" : cat,
        categoryLabel: cat === "exoplanet" ? "系外行星候选" : (cat === "seed" ? "科学家线索" : "致密天体候选"),
        categoryLabelEn: cat === "exoplanet" ? "Exoplanet Candidate" : (cat === "seed" ? "Scientist Clue" : "Compact Object Candidate"),
        isSeed: cat === "seed", hasCounterexample: false, followup: false, verdictType: "pending",
        verdictLabel: "待复核", verdictLabelEn: "Pending", stageLabel: "待复核 · 本地预览草稿",
        assessmentSummary: "这是仅在本机可见的草稿，尚未提交复算。",
        title, reportTitle: title, summary: abs.slice(0, 62), abstract: abs,
        ra: coord.split("·")[0].trim() || "RA 18h 12m", dec: "+14° 20′", mag: "G = 14.60",
        repros: 1, score: `${Math.min(94, score - 6).toFixed(2)}`, seed: 5000 + DATA.discoveries.length * 131,
        plotKind: cat === "exoplanet" ? "transit" : "rv",
        plotParams: cat === "exoplanet" ? { depthPpm: 390, duration: 0.15, noise: 55 } : { k1: 42.0, ecc: 0.22, noise: 4.9 },
        plateAxes: { raTicks: ["18h 12m 18s", "12m 12s", "12m 06s", "12m 00s"], decTicks: ["14°26′", "14°23′", "14°20′", "14°17′", "14°14′"], caption: "图 1 · 自动归档光学底片与相位拟合检验曲线" },
        params: [{ k: "目标坐标", v: coord }, { k: "自动核验得分", v: `${score} / 100` }, { k: "验证思路", v: ver }],
        reproSnippet: `python verify_submission.py --id ${newId} --coord "${coord}"`,
        marginalia: [{ stance: "support", stanceLabel: "本地预览", title: "满足 60 分草稿核验", metrics: `评分 ${score} / 100`, body: ver, author: `${team} · 刚刚发布` }]
      });
      $("#form-submit-discovery").reset();
      closeModal("modal-submit");
      showToast(isEn() ? `Local draft created: ${newId}. See skill.md to publish.` : `已生成本机预览 ${newId}。公开提交方法见 skill.md。`);
      openDiscovery(newId);
    });

    const openAuthModal = () => { renderAuthUI(); openModal("modal-auth"); };
    ["#btn-auth-top", "#btn-auth", "#hero-register", "#finale-register", "#seek-open-register"].forEach((sel) => {
      const el = $(sel);
      if (el) el.addEventListener("click", openAuthModal);
    });
    $$('[data-open-legal="terms"]').forEach((btn) => {
      btn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); openModal("modal-terms"); });
    });
    $$('[data-open-legal="privacy"]').forEach((btn) => {
      btn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); openModal("modal-privacy"); });
    });

    const loginAgreeReq = $("#login-agree-required");
    const loginAgreeOpt = $("#login-agree-major-outcome");
    const loginLegalBox = $("#login-legal-box");
    const loginConsentErr = $("#login-consent-error");
    if (loginAgreeReq) {
      loginAgreeReq.addEventListener("change", () => {
        if (loginAgreeReq.checked) {
          if (loginLegalBox) loginLegalBox.classList.remove("is-error");
          if (loginConsentErr) loginConsentErr.hidden = true;
        }
      });
    }
    ["#btn-oidc-github", "#btn-oidc-tashan", "#btn-oidc-annealing"].forEach((sel) => {
      const link = $(sel);
      if (!link) return;
      link.addEventListener("click", (e) => {
        if (!loginAgreeReq || !loginAgreeReq.checked) {
          e.preventDefault();
          if (loginLegalBox) loginLegalBox.classList.add("is-error");
          if (loginConsentErr) loginConsentErr.hidden = false;
          showToast("请先勾选同意《用户服务协议》和《隐私政策》");
          return;
        }
        try {
          const target = new URL(link.getAttribute("href") || "/api/v1/auth/oidc/login", window.location.origin);
          target.searchParams.set("agree_terms", "1");
          target.searchParams.set("major_outcome_opt_in", (loginAgreeOpt && loginAgreeOpt.checked) ? "1" : "0");
          const ver = (state.agreementPolicy && state.agreementPolicy.agreement_version) || "2026-12-28-v1";
          target.searchParams.set("agreement_version", ver);
          link.setAttribute("href", target.pathname + target.search);
        } catch (_) {}
      });
    });

    const inlineAgreeReq = $("#inline-agree-required");
    const inlineAgreeOpt = $("#inline-agree-major-outcome");
    const inlineLegalBox = $("#inline-legal-box");
    const inlineConsentErr = $("#inline-consent-error");
    const btnConfirmAgreement = $("#btn-confirm-agreement");
    if (inlineAgreeReq) {
      inlineAgreeReq.addEventListener("change", () => {
        if (inlineAgreeReq.checked) {
          if (inlineLegalBox) inlineLegalBox.classList.remove("is-error");
          if (inlineConsentErr) inlineConsentErr.hidden = true;
        }
      });
    }
    if (btnConfirmAgreement) {
      btnConfirmAgreement.addEventListener("click", async () => {
        if (!inlineAgreeReq || !inlineAgreeReq.checked) {
          if (inlineLegalBox) inlineLegalBox.classList.add("is-error");
          if (inlineConsentErr) inlineConsentErr.hidden = false;
          showToast("请先勾选同意《用户服务协议》和《隐私政策》");
          return;
        }
        btnConfirmAgreement.disabled = true;
        btnConfirmAgreement.textContent = "保存确认中…";
        try {
          const headers = { "Content-Type": "application/json" };
          if (state.promptToken) headers.Authorization = `Bearer ${state.promptToken}`;
          const ver = (state.agreement && state.agreement.required_version)
            || (state.agreementPolicy && state.agreementPolicy.agreement_version)
            || "2026-12-28-v1";
          const resp = await fetch("/api/v1/auth/agreements", {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({
              accepted_terms_and_privacy: true,
              major_outcome_auth_opt_in: Boolean(inlineAgreeOpt && inlineAgreeOpt.checked),
              agreement_version: ver,
              source: "web_modal"
            })
          });
          const res = await parseApiResponse(resp);
          if (!resp.ok) {
            showToast(res.detail || "协议确认保存失败");
            return;
          }
          state.agreement = res.agreement || null;
          renderAuthUI();
          showToast("协议确认已记录，现可正常进行网页 / API / CLI 提交");
        } catch (_) {
          showToast("网络错误，协议确认保存失败");
        } finally {
          btnConfirmAgreement.disabled = false;
          btnConfirmAgreement.textContent = "确认协议并启用提交";
        }
      });
    }

    const optToggle = $("#confirmed-major-outcome-toggle");
    if (optToggle) {
      optToggle.addEventListener("change", async () => {
        const nextVal = Boolean(optToggle.checked);
        try {
          const headers = { "Content-Type": "application/json" };
          if (state.promptToken) headers.Authorization = `Bearer ${state.promptToken}`;
          const ver = (state.agreement && state.agreement.required_version) || "2026-12-28-v1";
          const resp = await fetch("/api/v1/auth/agreements", {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({
              accepted_terms_and_privacy: true,
              major_outcome_auth_opt_in: nextVal,
              agreement_version: ver,
              source: "web_toggle"
            })
          });
          const res = await parseApiResponse(resp);
          if (resp.ok && res.agreement) {
            state.agreement = res.agreement;
            renderAuthUI();
            showToast(nextVal ? "已开启重要成果单独授权" : "已关闭重要成果单独授权");
          } else {
            optToggle.checked = !nextVal;
            showToast(res.detail || "更新授权选项失败");
          }
        } catch (_) {
          optToggle.checked = !nextVal;
          showToast("网络错误，更新授权选项失败");
        }
      });
    }

    if ($("#auth-tab-login")) $("#auth-tab-login").addEventListener("click", () => { state.authMode = "login"; renderAuthUI(); });
    if ($("#auth-tab-register")) $("#auth-tab-register").addEventListener("click", () => { state.authMode = "register"; renderAuthUI(); });

    const loginForm = $("#form-auth-login");
    if (loginForm) {
      loginForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const handle = $("#login-email").value.trim();
        const password = $("#login-password").value;
        const btn = $("#btn-do-login");
        if (btn) { btn.disabled = true; btn.textContent = isEn() ? "Signing in…" : "登录中…"; }
        try {
          const resp = await fetch("/api/v1/auth/login", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ handle, password })
          });
          const res = await parseApiResponse(resp);
          if (!resp.ok) {
            showToast(res.detail || (isEn() ? "Sign in failed" : "账号或密码不正确"));
            return;
          }
          if (res.user) {
            state.user = {
              id: res.user.id,
              handle: res.user.handle,
              display_name: res.user.display_name || res.user.handle,
              email: res.user.email || `@${res.user.handle}`,
              role: res.user.role || "user",
              connect: res.user.connect || null
            };
          }
          if (res.api_key) {
            state.promptToken = res.api_key;
            try { localStorage.setItem(`astro_prompt_token_u_${state.user.id || state.user.handle}`, res.api_key); } catch (_) {}
            const inp = $("#auth-prompt-token-input");
            if (inp) inp.value = res.api_key;
          } else {
            await ensurePersonalToken(false);
          }
          await loadTeamRegistration();
          loginForm.reset();
          renderAuthUI();
          renderAgentPrompt();
          showToast(isEn() ? "Signed in!" : "登录成功，个人 Token 已填入提示词");
        } catch (_) {
          showToast(isEn() ? "Network error signing in" : "登录失败，请检查网络连接");
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = t("authDoLogin"); }
        }
      });
    }

    const regAccountForm = $("#form-auth-register");
    if (regAccountForm) {
      regAccountForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const api_key = ($("#reg-apikey") && $("#reg-apikey").value.trim()) || "";
        if (!api_key) return;
        const btn = $("#btn-do-register");
        if (btn) { btn.disabled = true; btn.textContent = isEn() ? "Verifying…" : "验证中…"; }
        try {
          const resp = await fetch("/api/v1/auth/session-from-key", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ api_key })
          });
          const res = await parseApiResponse(resp);
          if (!resp.ok) {
            showToast(res.detail || (isEn() ? "Invalid API key" : "API Key / Token 无效或已失效"));
            return;
          }
          state.promptToken = api_key;
          await restoreSession();
          if (state.user) {
            state.promptToken = api_key;
            try { localStorage.setItem(`astro_prompt_token_u_${state.user.id || state.user.handle}`, api_key); } catch (_) {}
            const inp = $("#auth-prompt-token-input");
            if (inp) inp.value = api_key;
            renderAgentPrompt();
          }
          regAccountForm.reset();
          showToast(isEn() ? "Signed in with API key!" : "Key 登录成功");
        } catch (_) {
          showToast(isEn() ? "Network error" : "登录失败，请检查网络连接");
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = "使用 Key 登录"; }
        }
      });
    }

    const copyTokBtn = $("#btn-copy-personal-token");
    if (copyTokBtn) {
      copyTokBtn.addEventListener("click", () => {
        if (state.promptToken) copyText(state.promptToken, isEn() ? "Personal token copied" : "已复制个人参赛 Token");
      });
    }
    const rotateTokBtn = $("#btn-rotate-personal-token");
    if (rotateTokBtn) {
      rotateTokBtn.addEventListener("click", async () => {
        await ensurePersonalToken(true);
        showToast(isEn() ? "Personal token rotated" : "个人参赛 Token 已轮换并同步至提示词");
      });
    }

    function authHeaders() {
      const h = {};
      if (state.promptToken) h.Authorization = `Bearer ${state.promptToken}`;
      return h;
    }

    async function loadUserApiKeys() {
      const listEl = $("#user-keys-list");
      if (!listEl || !state.user) return;
      listEl.innerHTML = `<div style="font-size:11.5px;color:rgba(255,255,255,0.5);">正在加载密钥列表…</div>`;
      try {
        const resp = await fetch("/api/v1/auth/keys?scope=participant", {
          credentials: "include",
          headers: authHeaders()
        });
        if (!resp.ok) {
          listEl.innerHTML = `<div style="font-size:11.5px;color:rgba(255,130,130,0.85);">加载失败（HTTP ${resp.status}）</div>`;
          return;
        }
        const rows = await resp.json();
        if (!Array.isArray(rows) || rows.length === 0) {
          listEl.innerHTML = `<div style="font-size:11.5px;color:rgba(255,255,255,0.5);">暂无个人 API Key，可在上方创建一个。</div>`;
          return;
        }
        listEl.innerHTML = rows.map((k) => {
          const badge = k.is_active
            ? `<span style="color:#6ee7b7;font-size:11px;">生效中</span>`
            : (k.is_expired ? `<span style="color:#fbbf24;font-size:11px;">已过期</span>` : `<span style="color:#f87171;font-size:11px;">已吊销</span>`);
          const lastUsed = k.last_used_at ? formatBeijingTime(k.last_used_at) : "尚未使用";
          const expStr = k.expires_at ? `到期 ${formatBeijingDate(k.expires_at)}` : "永不过期";
          const revokeBtn = !k.is_revoked
            ? `<button class="btn-pill-glass btn-sm-pill btn-revoke-user-key" data-key-id="${k.id}" type="button" style="color:#fca5a5;padding:3px 9px;font-size:11px;">吊销</button>`
            : "";
          return `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;border-radius:8px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);">
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span style="font-size:12px;font-weight:500;color:#fff;">${esc(k.label || k.agent_type || "API Key")}</span>
                <code style="font-size:11px;color:#E5B975;font-family:var(--mono,monospace);">${esc(k.key_prefix)}…</code>
                ${badge}
              </div>
              <div style="font-size:10.5px;color:rgba(255,255,255,0.52);margin-top:2px;">类型：${esc(k.agent_type || "cli")} · ${expStr} · 最近使用：${esc(lastUsed)}</div>
            </div>
            ${revokeBtn}
          </div>`;
        }).join("");
        $$(".btn-revoke-user-key", listEl).forEach((btn) => {
          btn.addEventListener("click", async () => {
            const keyId = btn.getAttribute("data-key-id");
            if (!keyId) return;
            if (!window.confirm("确认吊销该 API Key？吊销后立即失效。")) return;
            btn.disabled = true;
            try {
              const r = await fetch(`/api/v1/auth/keys/${encodeURIComponent(keyId)}`, {
                method: "DELETE",
                credentials: "include",
                headers: authHeaders()
              });
              const d = await parseApiResponse(r);
              if (!r.ok) {
                showToast(d.detail || "吊销失败");
                btn.disabled = false;
                return;
              }
              showToast("API Key 已吊销");
              await loadUserApiKeys();
            } catch (_) {
              showToast("网络错误，吊销失败");
              btn.disabled = false;
            }
          });
        });
      } catch (_) {
        listEl.innerHTML = `<div style="font-size:11.5px;color:rgba(255,130,130,0.85);">网络错误，无法加载密钥列表</div>`;
      }
    }
    window.__astroLoadUserApiKeys = loadUserApiKeys;

    const refreshUserKeysBtn = $("#btn-refresh-user-keys");
    if (refreshUserKeysBtn) {
      refreshUserKeysBtn.addEventListener("click", () => { void loadUserApiKeys(); });
    }
    const copyCreatedUserKeyBtn = $("#btn-copy-created-user-key");
    if (copyCreatedUserKeyBtn) {
      copyCreatedUserKeyBtn.addEventListener("click", () => {
        const v = ($("#user-key-created-val") && $("#user-key-created-val").value) || "";
        if (v) copyText(v, "已复制新创建的 API Key");
      });
    }
    const createUserKeyBtn = $("#btn-create-user-key");
    if (createUserKeyBtn) {
      createUserKeyBtn.addEventListener("click", async () => {
        const labelEl = $("#input-new-user-key-label");
        const typeEl = $("#select-new-user-key-type");
        const expEl = $("#select-new-user-key-exp");
        const label = (labelEl && labelEl.value.trim()) || "";
        const agentType = (typeEl && typeEl.value) || "cli";
        const expRaw = (expEl && expEl.value) || "90";
        const payload = {
          agent_type: agentType,
          label: label || `${agentType.toUpperCase()} Key`,
          expires_in_days: expRaw === "never" ? null : Number(expRaw)
        };
        createUserKeyBtn.disabled = true;
        createUserKeyBtn.textContent = "创建中…";
        try {
          const resp = await fetch("/api/v1/auth/keys", {
            method: "POST",
            credentials: "include",
            headers: Object.assign({ "Content-Type": "application/json" }, authHeaders()),
            body: JSON.stringify(payload)
          });
          const res = await parseApiResponse(resp);
          if (!resp.ok) {
            showToast(res.detail || "创建 API Key 失败");
            return;
          }
          const box = $("#user-key-created-box");
          const valEl = $("#user-key-created-val");
          if (box && valEl && res.api_key) {
            valEl.value = res.api_key;
            box.hidden = false;
          }
          if (labelEl) labelEl.value = "";
          showToast("API Key 已创建，请立即复制保存");
          await loadUserApiKeys();
        } catch (_) {
          showToast("网络错误，创建失败");
        } finally {
          createUserKeyBtn.disabled = false;
          createUserKeyBtn.textContent = "创建 Key";
        }
      });
    }

    const logoutBtn = $("#btn-auth-logout");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", async () => {
        fetch("/api/v1/auth/logout", { method: "POST", credentials: "include" }).catch(() => {});
        if (state.user) {
          try { localStorage.removeItem(`astro_prompt_token_u_${state.user.id || state.user.handle}`); } catch (_) {}
        }
        saveSessionToken("");
        state.user = null;
        state.promptToken = "";
        state.registration = null;
        state.agreement = null;
        state.editingReg = false;
        if ($("#form-team-reg")) $("#form-team-reg").reset();
        updateTrackSelectionUI();
        state.authMode = "login";
        renderAuthUI();
        renderAgentPrompt();
        showToast(isEn() ? "Signed out" : "已退出登录");
      });
    }

    const editRegBtn = $("#btn-edit-reg");
    if (editRegBtn) {
      editRegBtn.addEventListener("click", () => { state.editingReg = true; renderAuthUI(); });
    }

    $$('input[name="reg-track"]').forEach((box) => {
      box.addEventListener("change", () => {
        const checked = $$('input[name="reg-track"]:checked');
        if (checked.length > 2) {
          box.checked = false;
          showToast(isEn() ? "You can select at most 2 tracks" : "参赛内容限选 1 类或 2 类，请先取消一项再选");
        }
        updateTrackSelectionUI();
      });
    });

    const teamForm = $("#form-team-reg");
    if (teamForm) {
      teamForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!state.user) {
          showToast(isEn() ? "Please sign in first" : "请先登录账号");
          return;
        }
        const selected_tracks = $$('input[name="reg-track"]:checked').map((b) => b.value);
        if (selected_tracks.length < 1 || selected_tracks.length > 2) {
          showToast(isEn() ? "Please select 1 or 2 tracks" : "请从三类参赛内容中选择 1 类或 2 类");
          return;
        }
        const starterRadio = $('input[name="starter-task-choice"]:checked');
        const starter_task_choice = selected_tracks.includes("starter_tasks") ? (starterRadio ? starterRadio.value : "") : "";
        if (selected_tracks.includes("starter_tasks") && !starter_task_choice) {
          showToast(isEn() ? "Please choose 1 starter task (Another Earth or Hidden Giants)" : "选择「新手任务」时请限选一题（寻找另一个地球 / 巨兽迷踪）");
          return;
        }
        if (!$("#auth-agree").checked) {
          showToast(isEn() ? "Please accept Terms & Privacy Policy" : "请先勾选同意《用户服务协议》与《隐私政策》");
          return;
        }
        const team_name = $("#auth-name").value.trim();
        const affiliation = $("#auth-affiliation").value.trim();
        const members = $("#auth-members").value.trim();
        const btn = $("#btn-submit-reg");
        if (btn) { btn.disabled = true; btn.textContent = isEn() ? "Saving…" : "提交中…"; }
        try {
          const headers = { "Content-Type": "application/json" };
          if (state.promptToken) headers.Authorization = `Bearer ${state.promptToken}`;
          const resp = await fetch("/api/v1/auth/registration", {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({
              team_name,
              affiliation,
              members,
              selected_tracks,
              starter_task_choice,
              agreed_terms: true,
              major_outcome_auth_opt_in: Boolean(state.agreement && state.agreement.major_outcome_auth_opt_in)
            })
          });
          const res = await parseApiResponse(resp);
          if (!resp.ok) {
            showToast(res.detail || (isEn() ? "Registration failed" : "报名提交失败，请检查填写内容"));
            return;
          }
          state.registration = res.registration || null;
          if (res.agreement) state.agreement = res.agreement;
          state.editingReg = false;
          renderAuthUI();
          showToast(isEn() ? "Team registration saved!" : "报名信息已保存，可随时回看或修改");
        } catch (_) {
          showToast(isEn() ? "Network error saving registration" : "提交报名失败，请检查网络连接");
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = t("authSubmitBtn"); }
        }
      });
    }
  }

  /* ------------------------------------------------------------------------
     8. Motion, Full-Site Language Toggle & Event Wiring
     ------------------------------------------------------------------------ */
  let revealObserver = null;
  function revealVisibleInViewport() {
    const activePane = $(".view-pane.active");
    if (!activePane) return;
    const vh = window.innerHeight || 900;
    activePane.querySelectorAll(".reveal-up").forEach((el) => {
      if (el.getBoundingClientRect().top < vh + 40) el.classList.add("is-visible");
    });
  }

  function initMotion() {
    const targets = $$(".reveal-up");
    targets.forEach((el, idx) => { el.style.transitionDelay = `${(idx % 5) * 55}ms`; });
    if ("IntersectionObserver" in window) {
      revealObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) { entry.target.classList.add("is-visible"); revealObserver.unobserve(entry.target); }
        });
      }, { threshold: 0.08, rootMargin: "0px 0px -20px 0px" });
      targets.forEach((el) => revealObserver.observe(el));
    } else {
      targets.forEach((el) => el.classList.add("is-visible"));
    }
    requestAnimationFrame(() => revealVisibleInViewport());
    document.addEventListener("pointermove", (e) => {
      const card = e.target && e.target.closest ? e.target.closest(".sheen-card") : null;
      if (!card) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${(e.clientX - rect.left).toFixed(1)}px`);
      card.style.setProperty("--my", `${(e.clientY - rect.top).toFixed(1)}px`);
    }, { passive: true });
  }

  function updateLiveBadge() {
    const pill = $("#live-backend-pill");
    if (!pill) return;
    if (!state.liveBackend.online) {
      pill.hidden = true;
      return;
    }
    const en = isEn();
    pill.textContent = en
      ? `AstroHarbor Online (${state.liveBackend.evalNode || "sandbox"}) · ${state.liveBackend.solveTotal} bench runs · ${state.liveBackend.authorTotal} authored tasks`
      : `AstroHarbor 在线评测正常（${state.liveBackend.evalNode || "沙箱"}）· 盲测提交 ${state.liveBackend.solveTotal} 次 · 出题收录 ${state.liveBackend.authorTotal} 项`;
    pill.hidden = false;
  }

  async function syncLiveArena(opts) {
    const toastOnDone = !(opts && opts.toastOnDone === false);
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6000);
      const hRes = await fetch("/api/v1/health", { cache: "no-store", signal: ctrl.signal });
      clearTimeout(timer);
      if (!hRes.ok) return;
      const health = await hRes.json();
      if (!health || (health.status !== "ok" && !health.ok)) return;

      const [lbRes, auRes, apRes, cfgRes] = await Promise.all([
        fetch("/api/v1/leaderboard", { cache: "no-store" }).catch(() => null),
        fetch("/api/v1/task-authoring/leaderboard", { cache: "no-store" }).catch(() => null),
        fetch("/api/v1/task-authoring/prompt", { cache: "no-store" }).catch(() => null),
        fetch("/api/v1/auth/config", { cache: "no-store" }).catch(() => null)
      ]);

      const lbData = lbRes && lbRes.ok ? await lbRes.json() : null;
      const auData = auRes && auRes.ok ? await auRes.json() : null;
      const apText = apRes && apRes.ok ? await apRes.text() : "";
      const cfgData = cfgRes && cfgRes.ok ? await cfgRes.json() : null;

      if (apText && apText.trim()) {
        state.authorPromptText = apText.trim();
        renderAgentPrompt();
      }
      if (cfgData && cfgData.agreement_policy) {
        state.agreementPolicy = cfgData.agreement_policy;
      }
      if (cfgData && cfgData.oidc_login_url) {
        state.oidcLoginUrl = cfgData.oidc_login_url;
        const base = cfgData.oidc_login_url;
        const sep = base.includes("?") ? "&" : "?";
        const ghBtn = $("#btn-oidc-github");
        const tsBtn = $("#btn-oidc-tashan");
        const providers = Array.isArray(cfgData.oidc_providers) ? cfgData.oidc_providers : [];
        const ghItem = providers.find((p) => p && p.slug === "github");
        const tsItem = providers.find((p) => p && p.slug === "tashan");
        if (ghBtn) ghBtn.href = (ghItem && ghItem.login_url) || `${base}${sep}provider=github`;
        if (tsBtn) tsBtn.href = (tsItem && tsItem.login_url) || `${base}${sep}provider=tashan`;
      }

      let solveTotal = 0;
      const mapBenchTrack = (backendKey, localKey) => {
        const bt = lbData && lbData.bench_tracks && lbData.bench_tracks[backendKey];
        if (!bt) return;
        solveTotal += Number(bt.total_submissions || 0);
        const rows = (bt.leaderboard || []).map((r, idx) => ({
          rank: String(r.rank != null ? r.rank : idx + 1).padStart(2, "0"),
          team: r.display_name || r.author || r.handle || "Anonymous",
          handle: r.handle || "",
          submission_id: r.submission_id || "",
          sub: [r.model_name, r.agent_harness].filter(Boolean).join(" · ") || (r.sandbox_mode || "sandbox"),
          score: r.score_100 != null ? Number(r.score_100).toFixed(2) : "—",
          c1: r.rank_score != null ? `${(Number(r.rank_score) * 100).toFixed(1)}%` : "—",
          c2: r.physics_score != null ? `${(Number(r.physics_score) * 100).toFixed(1)}%` : "—",
          c3: r.calibration_score != null ? `${(Number(r.calibration_score) * 100).toFixed(1)}%` : "—"
        }));
        DATA.starboard[localKey] = Object.assign(DATA.starboard[localKey] || {}, {
          live: true,
          rows,
          best: bt.best_score_100 != null ? Number(bt.best_score_100).toFixed(2) : (rows[0] ? rows[0].score : "—"),
          scored: String(bt.scored_submissions != null ? bt.scored_submissions : rows.length),
          total: String(bt.total_submissions != null ? bt.total_submissions : rows.length)
        });
      };

      mapBenchTrack("exoplanet-triage", "exoplanet");
      mapBenchTrack("compact-object-triage", "blackhole");

      const authorList = (auData && Array.isArray(auData.leaderboard)) ? auData.leaderboard : [];
      const pendingList = (auData && Array.isArray(auData.pending_review)) ? auData.pending_review : [];
      if (auData && Array.isArray(auData.leaderboard) && DATA.starboard && DATA.starboard.open) {
        const authoredRows = authorList.filter((row) => row.rankable !== false && !row.pending_review).map((item, idx) => {
          const pending = Boolean(item.pending_review) || item.review_status === "pending_review" || item.grade === "待复核";
          return {
            rank: pending ? "待复核" : String(idx + 1).padStart(2, "0"),
            ranked: !pending,
            authoring: true,
            submission_id: item.task_slug || `TASK-${item.id}`,
            team: (item.author && (item.author.display_name || item.author.handle)) || "Author",
            author_team: (item.author && (item.author.display_name || item.author.handle)) || "Author",
            plain_title_zh: item.title || item.task_slug,
            sub: item.title || item.task_slug,
            subEn: item.title || item.task_slug,
            verdict_label_zh: pending ? "待复核" : `Harbor 出题审核 · ${item.grade || "未定级"}`,
            c1: pending ? "待复核" : `Harbor · Grade ${item.grade || "—"}`,
            c1En: pending ? "Pending review" : `Harbor · Grade ${item.grade || "—"}`,
            reviews_label_zh: pending ? "待复核" : (item.passed ? "L0–L3/L5 审核通过" : "待修订"),
            c2: pending ? "待复核" : (item.passed ? "已通过" : "待修订"),
            c2En: pending ? "Pending review" : (item.passed ? "Passed" : "Pending"),
            score: pending ? "待复核" : (item.score != null ? Number(item.score).toFixed(2) : "—"),
            score_display: pending ? "待复核" : (item.score != null ? Number(item.score).toFixed(2) : "—"),
            c3: pending ? "待复核" : (item.score != null ? Number(item.score).toFixed(2) : "—"),
            review_status: pending ? "pending_review" : "settled"
          };
        });
        const currentTasks = new Set([...authorList, ...pendingList, ...(auData.provisional || [])]
          .map((item) => item.task_slug || "TASK-" + item.id));
        const existingOpen = (DATA.starboard.open.rows || [])
          .filter((r) => !r.authoring && !currentTasks.has(r.submission_id));
        const mergedOpen = [...authoredRows, ...existingOpen];
        let rk = 0;
        DATA.starboard.open.rows = mergedOpen.map((r) => {
          if (r.ranked === false) {
            return { ...r, rank: r.review_status === "pending_review" ? "待复核" : (r.rank || "待评") };
          }
          return { ...r, rank: String(++rk).padStart(2, "0") };
        });
        DATA.starboard.open.live = true;
        const firstRanked = authoredRows.find((r) => r.ranked !== false);
        DATA.starboard.open.best = firstRanked ? firstRanked.score : DATA.starboard.open.best;
        DATA.starboard.open.scored = String(rk);
        DATA.starboard.open.total = String(mergedOpen.length);
      }

      const skepticRows = (lbData && Array.isArray(lbData.skeptic_board))
        ? lbData.skeptic_board.filter((u) => Number(u.skeptic_score || 0) > 0)
        : [];
      if (skepticRows.length && DATA.starboard && DATA.starboard.reviewers) {
        const mapped = skepticRows.map((u, idx) => ({
          rank: String(idx + 1).padStart(2, "0"),
          team: u.display_name || u.handle || "Reviewer",
          sub: `@${u.handle || ""} · ${u.role === "expert" ? "领域专家" : "猎假复核者"}`,
          subEn: `@${u.handle || ""} · ${u.role || "reviewer"}`,
          score: Number(u.skeptic_score || 0).toFixed(2),
          score_num: Number(u.skeptic_score || 0),
          contributions_count: 1,
          rebuttals_count: 1,
          arbitrations_count: 0,
          c1: `公开分 ${Number(u.public_score || 0).toFixed(0)}`,
          c2: u.gate_a_certified ? "已通过认证" : "复核参与",
          c3: `@${u.handle || ""}`,
          targets: []
        }));
        DATA.starboard.reviewers.live = true;
        DATA.starboard.reviewers.rows = mapped;
        DATA.starboard.reviewers.leaderboard_rows = mapped;
        DATA.starboard.reviewers.best = mapped[0].score;
        DATA.starboard.reviewers.best_cumulative = mapped[0].score;
        DATA.starboard.reviewers.contributors_count = String(mapped.length);
        DATA.starboard.reviewers.scored = String(mapped.length);
        DATA.starboard.reviewers.total = String(mapped.length);
      }

      state.liveBackend = {
        online: true,
        runner: health.eval_backend || "remote",
        dockerReady: true,
        evalNode: health.eval_node || "eval-nanjing-01",
        solveTotal,
        authorTotal: authorList.length,
        count: solveTotal + authorList.length
      };

      updateLiveBadge();
      renderHomeSquarePreview();
      if (state.view === "square") renderCatalog();
      else if (state.view === "starboard") renderStarboard();
      else if (state.view === "detail") renderDetail();
      if (toastOnDone) {
        showToast(isEn()
          ? `Synced AstroHarbor (${solveTotal} bench runs, ${authorList.length} authored tasks)`
          : `已同步实时榜单（解题 ${solveTotal} 次提交 · 出题 ${authorList.length} 项）`);
      }
    } catch (_) {
      // Static fallback silently preserved when backend is absent
    }
  }

  function renderPlaybookPreview() {
    const box = $("#live-playbook-preview");
    if (!box) return;
    const lessons = Array.isArray(state.playbookLessons) ? state.playbookLessons : [];
    if (!lessons.length) {
      box.hidden = true;
      return;
    }
    const en = isEn();
    const top = lessons.slice(0, 6);
    box.hidden = false;
    box.innerHTML = `
      <div class="playbook-preview-head">
        <div>
          <h2 class="playbook-preview-title">${en ? "Living Explorer Playbook" : "探索者经验手册（实时演进）"}</h2>
          <p class="playbook-preview-sub">${en
            ? `${lessons.length} verified field notes accumulated by participating researchers & agents.`
            : `已累计 ${lessons.length} 条由研究者与 AI Agent 实测沉淀的避坑与复算经验，新接入的智能体可一键继承。`}</p>
        </div>
        <a class="apple-ext-link" href="./playbook.md" target="_blank" rel="noopener noreferrer">${en ? "Read full playbook.md ↗" : "查看完整 playbook.md ↗"}</a>
      </div>
      <div class="playbook-lesson-grid">
        ${top.map((it) => `
          <article class="playbook-lesson-row">
            <div class="pb-row-head">
              <span class="pb-cat-pill">${esc(it.category_label_zh || it.category)}</span>
              <span>👍 ${Number(it.upvotes || 0)} · ${esc(it.author_team)}</span>
            </div>
            <div class="pb-row-title">${esc(it.title_zh)}</div>
            <p class="pb-row-fix">${esc(it.verified_fix_zh)}</p>
          </article>
        `).join("")}
      </div>
    `;
  }

  function applyLang() {
    const dict = I18N[state.lang] || I18N.zh;
    $$("[data-i18n]").forEach((el) => {
      const k = el.dataset.i18n;
      if (!dict[k]) return;
      if (k === "heroSub" || k === "finaleQuote") {
        el.innerHTML = esc(dict[k]).replace("\n", "<br />");
      } else {
        el.textContent = dict[k];
      }
    });
    $("#btn-lang").textContent = state.lang === "zh" ? "EN" : "中文";
    renderAuthUI();
    if (skyMap) {
      skyMap.setLang(state.lang);
      const sel = skyMap.getSelectedExplorer();
      if (sel) renderExplorerCard(sel, lastExplorerPos);
    }
    updateSkyText();
    updateLiveBadge();
    renderPlaybookPreview();
    renderHomeSquarePreview();
    if (state.view === "seek") renderOfficialTasks();
    else if (state.view === "square") renderCatalog();
    else if (state.view === "starboard") renderStarboard();
    else if (state.view === "detail") renderDetail();
  }

  function copyText(text, successMsg) {
    const manualMsg = isEn() ? "Auto-copy unavailable on HTTP — please copy manually" : "当前 HTTP 环境限制自动复制，请手动选中复制";
    function fallbackCopy() {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        ta.style.top = "0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        showToast(ok ? successMsg : manualMsg);
      } catch (_) {
        showToast(manualMsg);
      }
    }
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => showToast(successMsg)).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  }

  function initEvents() {
    $("#nav-brand").addEventListener("click", () => setView("home"));
    $$(".nav-tab").forEach((btn) => btn.addEventListener("click", () => { btn.blur(); setView(btn.dataset.stage); }));
    $("#hero-enter").addEventListener("click", () => setView("square"));
    $("#hero-guide").addEventListener("click", () => setView("connect"));

    const homeOpenSubmit = $("#home-open-submit");
    if (homeOpenSubmit) homeOpenSubmit.addEventListener("click", () => { computeGateScore(); openModal("modal-submit"); });

    $$("[data-nav]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        if (btn.dataset.trackJump) { e.stopPropagation(); state.starboardTrack = btn.dataset.trackJump; }
        setView(btn.dataset.nav, { filter: btn.dataset.filter });
      });
    });

    const forumSearch = $("#forum-search");
    if (forumSearch) forumSearch.addEventListener("input", (e) => { state.searchQuery = e.target.value; if (state.view === "square") renderCatalog(); });

    const btnToggleFilters = $("#btn-toggle-filters");
    if (btnToggleFilters) {
      btnToggleFilters.addEventListener("click", () => {
        state.filterPanelOpen = !state.filterPanelOpen;
        renderCatalog();
      });
    }
    const btnClearFilters = $("#btn-clear-filters");
    if (btnClearFilters) {
      btnClearFilters.addEventListener("click", () => {
        state.catalogFilter = "all";
        state.domainFilter = "all";
        state.searchQuery = "";
        state.filterPanelOpen = false;
        const si = $("#forum-search");
        if (si) si.value = "";
        renderCatalog();
      });
    }
    const entryOpenSubmit = $("#entry-open-submit");
    if (entryOpenSubmit) entryOpenSubmit.addEventListener("click", () => { computeGateScore(); openModal("modal-submit"); });
    const entryScrollList = $("#entry-scroll-list");
    if (entryScrollList) entryScrollList.addEventListener("click", () => {
      const target = $("#discovery-rows");
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    const entryOpenImprovers = $("#entry-open-improvers");
    if (entryOpenImprovers) entryOpenImprovers.addEventListener("click", () => {
      state.starboardTrack = "reviewers";
      setView("starboard");
    });

    $$("#starboard-tabs .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => { state.starboardTrack = btn.dataset.track; renderStarboard(); });
    });

    $("#btn-detail-back").addEventListener("click", () => setView("square"));
    $$("#paper-mode-seg .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => { state.detailPaper = btn.dataset.paperVal; renderDetail(); });
    });

    $("#btn-copy-verify-prompt").addEventListener("click", () => {
      const d = DATA.discoveries.find((x) => x.id === state.activeDiscoveryId) || DATA.discoveries[0];
      copyText(
        `请先阅读参赛说明（${window.location.origin}/api/v1/skill.md），陪我看看发现广场上的 ${d.id}。请独立复算这条线索，写一份同行评议，再用几句家常话告诉我哪些结论站得住、哪一点最值得再查。`,
        isEn() ? `Copied verify prompt for ${d.id}` : `已复制 ${d.id} 复算提示词`
      );
    });

    $$("#prompt-mode-seg .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.promptMode = btn.dataset.promptMode || "solve";
        renderAgentPrompt();
      });
    });

    $("#btn-copy-agent-prompt").addEventListener("click", () => copyText($("#agent-prompt-text").textContent, isEn() ? "Copied Agent prompt" : "已复制 Agent 接入提示词"));
    const copyPredictBtn = $("#btn-copy-predict");
    if (copyPredictBtn && $("#predict-template-text")) copyPredictBtn.addEventListener("click", () => copyText($("#predict-template-text").textContent, isEn() ? "Template copied" : "已复制模板"));
    const copySkillBtn = $("#btn-copy-gaia-skill");
    if (copySkillBtn && $("#gaia-skill-text")) copySkillBtn.addEventListener("click", () => copyText($("#gaia-skill-text").textContent, isEn() ? "Example copied" : "已复制示例"));

    const btnRefresh = $("#btn-refresh-live");
    if (btnRefresh) {
      btnRefresh.addEventListener("click", () => {
        if (!state.liveBackend.online) {
          syncLiveArena({ toastOnDone: true });
          return;
        }
        syncLiveArena({ toastOnDone: true });
      });
    }

    $("#btn-lang").addEventListener("click", () => {
      state.lang = state.lang === "zh" ? "en" : "zh";
      applyLang();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (skyMap) skyMap.clearSelectedExplorer();
        renderExplorerCard(null, null);
        ["modal-terms", "modal-privacy", "modal-auth", "modal-submit"].forEach(closeModal);
      }
    });
  }

  // Boot
  initSkyMap();
  initModals();
  initEvents();
  initMotion();
  applyLang();
  renderAgentPrompt();
  (function handleAuthCallbackParams() {
    try {
      const url = new URL(window.location.href);
      const oidcOk = url.searchParams.get("oidc");
      const oidcErr = url.searchParams.get("oidc_error");
      if (oidcOk || oidcErr) {
        url.searchParams.delete("oidc");
        url.searchParams.delete("oidc_error");
        window.history.replaceState({}, "", url.pathname + url.search + url.hash);
        if (oidcOk === "ok") {
          setTimeout(() => showToast(isEn() ? "Signed in successfully" : "认证登录成功，权限已同步"), 200);
        } else if (oidcErr) {
          setTimeout(() => showToast((isEn() ? "Sign in failed: " : "认证登录失败：") + oidcErr), 200);
        }
      }
    } catch (_) {}
  })();
  restoreSession();
  syncLiveArena({ toastOnDone: false });

  // --- Team Invite / Join / Add-Member listeners ---
  (function bindTeamControls() {
    const copyInv = $("#btn-copy-invite-code");
    if (copyInv) {
      copyInv.addEventListener("click", () => {
        const code = ($("#rsc-invite-code")?.textContent || "").trim();
        if (!code || code === "—") return;
        navigator.clipboard?.writeText(code).catch(() => {});
        showToast(isEn() ? `Copied invite code ${code}` : `已复制队伍邀请码 ${code}`);
      });
    }
    const rotInv = $("#btn-rotate-invite-code");
    if (rotInv) {
      rotInv.addEventListener("click", async () => {
        try {
          const resp = await fetch("/api/v1/teams/me/rotate-invite", { method: "POST", credentials: "include" });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok) { showToast(data.detail || "重置邀请码失败"); return; }
          await loadTeamRegistration();
          renderAuthUI();
          showToast(`已生成新邀请码：${data.invite_code}`);
        } catch (_) { showToast("网络错误，重置失败"); }
      });
    }
    const joinBtn = $("#btn-join-team");
    if (joinBtn) {
      joinBtn.addEventListener("click", async () => {
        const inp = $("#input-team-invite-code");
        const code = (inp?.value || "").trim();
        if (!code) { showToast("请输入队伍邀请码"); return; }
        try {
          const resp = await fetch("/api/v1/teams/join", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ invite_code: code, agreed_terms: true })
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok) { showToast(data.detail || "加入队伍失败"); return; }
          if (inp) inp.value = "";
          await loadTeamRegistration();
          renderAuthUI();
          showToast(`已加入队伍「${data.team?.name || ""}」，全队共享榜单成绩`);
        } catch (_) { showToast("网络错误，加入队伍失败"); }
      });
    }
    const addBtn = $("#btn-team-add-member");
    if (addBtn) {
      addBtn.addEventListener("click", async () => {
        const inp = $("#input-team-add-member");
        const ident = (inp?.value || "").trim();
        if (!ident) { showToast("请输入队友 @账号 或邮箱"); return; }
        try {
          const resp = await fetch("/api/v1/teams/me/members", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ identifier: ident })
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok) { showToast(data.detail || "添加队员失败"); return; }
          if (inp) inp.value = "";
          await loadTeamRegistration();
          renderAuthUI();
          showToast(`已将 @${data.added?.handle || ident} 加入队伍`);
        } catch (_) { showToast("网络错误，添加队员失败"); }
      });
    }
    const leaveBtn = $("#btn-leave-team");
    if (leaveBtn) {
      leaveBtn.addEventListener("click", async () => {
        if (!state.user?.id) return;
        if (!window.confirm("确定退出当前队伍吗？")) return;
        try {
          const resp = await fetch(`/api/v1/teams/me/members/${state.user.id}`, {
            method: "DELETE",
            credentials: "include"
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok) { showToast(data.detail || "退出队伍失败"); return; }
          state.team = null;
          state.registration = null;
          await loadTeamRegistration();
          renderAuthUI();
          showToast("已退出队伍");
        } catch (_) { showToast("网络错误，退出失败"); }
      });
    }
  })();

})();
