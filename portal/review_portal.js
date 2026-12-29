/* Gaia Stage 2/3/4 Portal Integration: Public Task Bank, Community Peer Review & Reviewer Leaderboard */
(function () {
  "use strict";

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtTime(iso) {
    if (!iso) return "—";
    try {
      var s = String(iso).trim();
      var hasTz = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(s);
      var isNaive = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(s);
      var d = new Date(!hasTz && isNaive ? s.replace(" ", "T") + "Z" : s);
      if (isNaN(d.getTime())) return String(iso);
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
    } catch (_) {
      return String(iso);
    }
  }

  async function apiGet(url) {
    const resp = await fetch(url, { credentials: "include" });
    if (!resp.ok) throw new Error("HTTP " + resp.status);
    return resp.json();
  }

  async function renderRefreshBanner() {
    const el = document.getElementById("gaia-refresh-banner");
    if (!el) return;
    try {
      const data = await apiGet("/api/v1/task-authoring/governance");
      const gov = data.governance || {};
      const dr = data.daily_refresh || {};
      const last = dr.last_refresh;
      const frozenBadge = gov.submission_frozen
        ? '<span style="display:inline-block;margin-right:10px;padding:2px 9px;border-radius:999px;background:rgba(245,158,11,0.2);color:#fcd34d;font-weight:600;">集中 Review 窗口（新题提交冻结）</span>'
        : '<span style="display:inline-block;margin-right:10px;padding:2px 9px;border-radius:999px;background:rgba(16,185,129,0.18);color:#6ee7b7;font-weight:600;">社区 Review 开放中</span>';
      el.innerHTML =
        frozenBadge +
        '<span>每日定时刷新：<strong>' + esc(dr.schedule || "18:00 Asia/Shanghai") + '</strong></span>' +
        ' · <span>下次刷新：' + esc(fmtTime(dr.next_refresh_at)) + '</span>' +
        (last ? ' · <span>最近刷新：' + esc(fmtTime(last.refreshed_at)) + '</span>' : '');
    } catch (_) {}
  }

  async function renderReviewerLeaderboard() {
    const thead = document.getElementById("starboard-thead");
    const tbody = document.getElementById("starboard-tbody");
    const summary = document.getElementById("starboard-summary");
    if (!thead || !tbody) return;
    try {
      const data = await apiGet("/api/v1/reviews/leaderboard?limit=50");
      const rows = data.leaderboard || [];
      if (summary) {
        const totalPts = rows.reduce(function (a, r) { return a + Number(r.points || 0); }, 0);
        const totalAcc = rows.reduce(function (a, r) { return a + Number(r.accepted_reviews || 0); }, 0);
        summary.innerHTML =
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:14px;">' +
          '<div style="padding:14px 16px;border-radius:14px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.03);"><div style="font-size:11px;opacity:.65;">上榜 Reviewer</div><div style="font-size:22px;font-weight:700;margin-top:4px;">' + rows.length + '</div></div>' +
          '<div style="padding:14px 16px;border-radius:14px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.03);"><div style="font-size:11px;opacity:.65;">已采纳社区 Review</div><div style="font-size:22px;font-weight:700;margin-top:4px;color:#6ee7b7;">' + totalAcc + '</div></div>' +
          '<div style="padding:14px 16px;border-radius:14px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.03);"><div style="font-size:11px;opacity:.65;">累计发放贡献积分</div><div style="font-size:22px;font-weight:700;margin-top:4px;color:#93c5fd;">' + totalPts.toFixed(1) + '</div></div>' +
          '</div>';
      }
      thead.innerHTML =
        "<tr><th>排名</th><th>Reviewer / 队伍</th><th>贡献积分</th><th>采纳 / 总 Review</th><th>反例 / 改进版 Fork</th><th>最近参与</th></tr>";
      if (!rows.length) {
        tbody.innerHTML =
          '<tr><td colspan="6" style="text-align:center;padding:28px;opacity:.7;">暂无已采纳的社区 Review 积分记录（前往「发现广场」公开题库或运行 <code>gaia review --id &lt;id&gt;</code> 发起评议，采纳即获 +10 积分）。</td></tr>';
        return;
      }
      tbody.innerHTML = rows
        .map(function (r) {
          return (
            "<tr>" +
            "<td><strong>#" + esc(r.rank) + "</strong></td>" +
            "<td><strong>" + esc(r.display_name || r.handle) + "</strong>" +
            (r.team_name ? ' <span style="font-size:11px;opacity:.65;">(' + esc(r.team_name) + ")</span>" : "") +
            "</td>" +
            '<td style="color:#6ee7b7;font-weight:700;">+' + esc(Number(r.points || 0).toFixed(1)) + "</td>" +
            "<td>" + esc(r.accepted_reviews) + " / " + esc(r.total_reviews) + "</td>" +
            "<td>" + esc(r.counterexamples || 0) + " 反例 · " + esc(r.fork_improvements || 0) + " Fork</td>" +
            '<td style="font-size:12px;opacity:.7;">' + esc(fmtTime(r.last_review_at)) + "</td>" +
            "</tr>"
          );
        })
        .join("");
    } catch (_) {}
  }

  async function openReviewDrawer(task) {
    let modal = document.getElementById("gaia-review-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "gaia-review-modal";
      modal.style.cssText =
        "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.72);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:18px;";
      document.body.appendChild(modal);
    }
    let reviewsHtml = '<div style="opacity:.65;font-size:12px;">加载社区评议记录中...</div>';
    try {
      const rData = await apiGet("/api/v1/task-authoring/submissions/" + task.id + "/reviews");
      const list = rData.reviews || [];
      reviewsHtml = list.length
        ? list
            .map(function (r) {
              return (
                '<div style="padding:10px 12px;border-radius:10px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.03);margin-bottom:8px;">' +
                '<div style="display:flex;justify-content:space-between;font-size:12px;">' +
                '<strong>#' + r.id + " · " + esc(r.title || r.summary) + "</strong>" +
                '<span style="opacity:.75;">' + esc(r.review_type) + " · " + esc(r.status) + (r.reviewer_points ? " (+" + r.reviewer_points + "分)" : "") + "</span>" +
                "</div>" +
                '<div style="font-size:12px;opacity:.85;margin-top:4px;">' + esc(r.summary) + "</div>" +
                '<div style="font-size:11px;opacity:.6;margin-top:4px;">发起人：' + esc(r.reviewer_display_name) + " · " + esc(fmtTime(r.created_at)) + "</div>" +
                "</div>"
              );
            })
            .join("")
        : '<div style="opacity:.65;font-size:12px;">暂无社区 Review，欢迎发起首条公开评议！</div>';
    } catch (_) {}

    modal.innerHTML =
      '<div style="width:min(720px,100%);max-height:88vh;overflow:auto;border-radius:20px;border:1px solid rgba(255,255,255,0.14);background:#0f1117;color:#fff;padding:22px 24px;box-shadow:0 24px 80px rgba(0,0,0,0.6);">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px;">' +
      '<div><div style="font-size:11px;color:#93c5fd;text-transform:uppercase;letter-spacing:.08em;">阶段三 · 社区公开同行 Review</div>' +
      '<h3 style="margin:4px 0 0;font-size:18px;">#' + task.id + " " + esc(task.title) + ' <span style="font-size:12px;opacity:.65;">(' + esc(task.version_tag || "v1") + ")</span></h3></div>" +
      '<button id="gaia-review-close" type="button" style="background:rgba(255,255,255,0.1);color:#fff;border:0;border-radius:999px;width:30px;height:30px;cursor:pointer;">✕</button>' +
      "</div>" +
      '<div style="margin-bottom:16px;">' +
      '<div style="font-size:12px;font-weight:600;margin-bottom:8px;">已有公开 Review 讨论</div>' +
      reviewsHtml +
      "</div>" +
      '<form id="gaia-review-form" style="border-top:1px solid rgba(255,255,255,0.1);padding-top:14px;display:flex;flex-direction:column;gap:10px;">' +
      '<div style="font-size:13px;font-weight:600;">发起新 Review（需登录；亦支持 CLI <code>gaia review --id ' + task.id + ' --summary "..."</code>）</div>' +
      '<div style="display:grid;grid-template-columns:1fr 2fr;gap:8px;">' +
      '<select id="gr-type" style="padding:8px 10px;border-radius:10px;border:1px solid rgba(255,255,255,0.15);background:#161a24;color:#fff;font-size:12px;">' +
      '<option value="critique">路径 A · 科学质疑 / 公开评议</option>' +
      '<option value="counterexample">路径 A · 评测器漏洞反例 (Weak Solution)</option>' +
      '<option value="fork_improvement">路径 B · 提交改进版说明 (v2)</option>' +
      "</select>" +
      '<input id="gr-title" placeholder="简短标题（如：边界样本缺少污染过滤）" style="padding:8px 10px;border-radius:10px;border:1px solid rgba(255,255,255,0.15);background:#161a24;color:#fff;font-size:12px;" />' +
      "</div>" +
      '<textarea id="gr-summary" required rows="3" placeholder="详述题目或 evaluator 存在的问题、改进建议或复现结论（至少 4 字）" style="padding:9px 10px;border-radius:10px;border:1px solid rgba(255,255,255,0.15);background:#161a24;color:#fff;font-size:12px;"></textarea>' +
      '<textarea id="gr-code" rows="2" placeholder="可选：反例代码片段（如 1 行绕过 evaluator 的代码）" style="padding:9px 10px;border-radius:10px;border:1px solid rgba(255,255,255,0.15);background:#161a24;color:#fcd34d;font-family:monospace;font-size:12px;"></textarea>' +
      '<div id="gr-msg" style="font-size:12px;color:#93c5fd;"></div>' +
      '<div style="display:flex;justify-content:flex-end;gap:8px;">' +
      '<a href="' + esc(task.bundle_url || "/api/v1/task-authoring/bank/" + task.id + "/bundle") + '" style="padding:8px 14px;border-radius:999px;border:1px solid rgba(255,255,255,0.2);color:#fff;text-decoration:none;font-size:12px;">下载完整题包 (solution + evaluator)</a>' +
      '<button type="submit" style="padding:8px 16px;border-radius:999px;border:0;background:#fff;color:#000;font-weight:600;font-size:12px;cursor:pointer;">提交公开 Review</button>' +
      "</div></form></div>";

    modal.style.display = "flex";
    document.getElementById("gaia-review-close").onclick = function () {
      modal.style.display = "none";
    };
    modal.onclick = function (ev) {
      if (ev.target === modal) modal.style.display = "none";
    };
    document.getElementById("gaia-review-form").onsubmit = async function (ev) {
      ev.preventDefault();
      const msgEl = document.getElementById("gr-msg");
      msgEl.textContent = "提交中...";
      try {
        const resp = await fetch("/api/v1/task-authoring/submissions/" + task.id + "/reviews", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            review_type: document.getElementById("gr-type").value,
            title: document.getElementById("gr-title").value,
            summary: document.getElementById("gr-summary").value,
            counterexample_code: document.getElementById("gr-code").value || undefined,
          }),
        });
        const out = await resp.json().catch(function () { return {}; });
        if (!resp.ok) {
          msgEl.style.color = "#fda4af";
          msgEl.textContent = "提交失败：" + (out.detail || "请先登录后再发起 Review");
          return;
        }
        msgEl.style.color = "#6ee7b7";
        msgEl.textContent = "已公开提交 Review #" + out.id + "，等待 Editor 仲裁！";
        setTimeout(function () {
          void renderPublicBank();
          void openReviewDrawer(task);
        }, 700);
      } catch (e) {
        msgEl.style.color = "#fda4af";
        msgEl.textContent = "网络错误：" + e.message;
      }
    };
  }

  async function renderPublicBank() {
    const box = document.getElementById("gaia-public-bank-section");
    if (!box) return;
    try {
      const [bankRes, govRes] = await Promise.all([
        apiGet("/api/v1/task-authoring/bank?limit=20"),
        apiGet("/api/v1/task-authoring/governance").catch(function () { return {}; }),
      ]);
      const tasks = bankRes.tasks || [];
      const gov = govRes.governance || {};
      const headerHtml =
        '<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin-bottom:14px;">' +
        '<div>' +
        '<div style="font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#93c5fd;font-weight:600;">阶段二已通过 · 公开题库与社区同行 Review（阶段三）</div>' +
        '<h3 style="margin:3px 0 0;font-size:17px;">公开题库（' + tasks.length + ' 道题开放下载 solution + evaluator 与公开评议）</h3>' +
        "</div>" +
        '<div style="font-size:12px;color:rgba(255,255,255,0.72);">' +
        (gov.submission_frozen ? "🔒 当前为集中 Review 窗口（提交冻结）" : "🟢 社区 Review 开放中 · 采纳获 +10 积分") +
        ' · <code>gaia bank</code> / <code>gaia review --id &lt;id&gt;</code>' +
        "</div></div>";

      if (!tasks.length) {
        box.innerHTML =
          headerHtml +
          '<div style="font-size:13px;opacity:.7;padding:10px 0;">暂无通过阶段二（L5 科学评审）进入公开题库的题目。</div>';
        return;
      }

      const cards = tasks
        .map(function (t) {
          const rs = t.review_stats || {};
          const sci = (t.review && t.review.scientific_review && t.review.scientific_review.scores) || {};
          const cl = Array.isArray(t.checklist_feedback) ? t.checklist_feedback.slice(0, 3) : [];
          const clHtml = cl.length
            ? '<div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:6px;">' +
              cl
                .map(function (c) {
                  return (
                    '<span style="font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(245,158,11,0.16);color:#fcd34d;">' +
                    esc(c.code) + " " + esc(c.label) + " " + esc(c.delta) +
                    "</span>"
                  );
                })
                .join("") +
              "</div>"
            : "";
          return (
            '<div style="padding:14px 16px;border-radius:14px;border:1px solid rgba(255,255,255,0.1);background:rgba(0,0,0,0.22);display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;">' +
            '<div style="flex:1;min-width:260px;">' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
            '<span style="font-family:monospace;font-size:12px;opacity:.65;">#' + t.id + "</span>" +
            '<strong style="font-size:15px;">' + esc(t.title) + "</strong>" +
            '<span style="font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(56,189,248,0.18);color:#7dd3fc;">' + esc(t.version_tag || "v1") + "</span>" +
            '<span style="font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(16,185,129,0.18);color:#6ee7b7;">正式分 ' + esc(t.score) + " (" + esc(t.grade) + ")</span>" +
            (sci.Q != null ? '<span style="font-size:11px;opacity:.72;">Q=' + esc(sci.Q) + " · T=" + esc(sci.T) + "</span>" : "") +
            "</div>" +
            '<div style="font-size:12px;opacity:.75;margin-top:4px;">作者：' + esc((t.author && (t.author.display_name || t.author.handle)) || "参赛者") +
            " · 社区 Review：" + esc(rs.total || 0) + " 条（已采纳 " + esc(rs.accepted || 0) + "）</div>" +
            clHtml +
            "</div>" +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
            '<a href="' + esc(t.bundle_url || "/api/v1/task-authoring/bank/" + t.id + "/bundle") + '" style="padding:7px 12px;border-radius:999px;border:1px solid rgba(255,255,255,0.18);color:#e4e4e7;text-decoration:none;font-size:12px;">下载题包</a>' +
            '<button type="button" class="gaia-open-review-btn" data-task-id="' + t.id + '" style="padding:7px 14px;border-radius:999px;border:0;background:#fff;color:#000;font-weight:600;font-size:12px;cursor:pointer;">公开评议 / 发起 Review (' + esc(rs.total || 0) + ")</button>" +
            "</div></div>"
          );
        })
        .join("");

      box.innerHTML = headerHtml + '<div style="display:flex;flex-direction:column;gap:10px;">' + cards + "</div>";
      box.querySelectorAll(".gaia-open-review-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
          const tid = Number(btn.getAttribute("data-task-id"));
          const found = tasks.find(function (x) { return x.id === tid; });
          if (found) void openReviewDrawer(found);
        });
      });
    } catch (_) {}
  }

  function hookStarboardTabs() {
    const tabs = document.getElementById("starboard-tabs");
    if (!tabs) return;
    tabs.addEventListener("click", function (ev) {
      const btn = ev.target && ev.target.closest ? ev.target.closest("button[data-track]") : null;
      if (!btn) return;
      if (btn.getAttribute("data-track") === "reviewers") {
        setTimeout(function () {
          void renderReviewerLeaderboard();
        }, 60);
      }
    });
  }

  function init() {
    void renderRefreshBanner();
    void renderPublicBank();
    hookStarboardTabs();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
