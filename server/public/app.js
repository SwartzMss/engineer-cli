const $ = (id) => document.getElementById(id);
const readView = () =>
  location.hash === "#growth"
    ? "growth"
    : location.hash === "#feedback"
      ? "feedback"
      : "stats";
let view = readView(),
  days = 30,
  metric = "active",
  demo = false,
  data,
  sequence = 0;
const fmt = (n) => n.toLocaleString("zh-CN");
const ratio = (n, d) => (d ? ((100 * n) / d).toFixed(1) + "%" : "—");
const categoryNames = {
  repeated_retries: "参数/调用试错",
  too_many_roundtrips: "多轮往返过多",
  skill_ambiguity: "Skill 指引含糊",
  output_bloat: "输出冗长",
  missing_capability: "缺少能力",
  slow_execution: "执行偏慢",
  other: "其他",
};
const severityNames = { high: "高优", medium: "中", low: "低" };
const icons = [
  "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 4a4 4 0 0 1 0 7M19 15q3 1 3 5",
  "m5 6 6 6-6 6M13 18h6",
  "M21 12a9 9 0 1 1-9-9q3 0 5 1M8 11l4 4L22 5",
  "M12 3 2 21h20ZM12 10v4M12 17v.1",
  "M4 4v16h17M9 15v-4M14 15V5M19 15V8",
];
const icon = (i) =>
  '<svg viewBox="0 0 24 24"><path d="' + icons[i] + '"/></svg>';
const empty = (title) => '<div class="empty">' + icon(4) + title + "</div>";
const colors = ["#7055eb", "#23b4ad", "#5393fa", "#f3ac57", "#b790ed"];
const escapeText = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

function render() {
  const { total: t, trend } = data;
  $("dates").textContent =
    trend[0].day + "  —  " + trend.at(-1).day + "  ·  UTC";
  $("badge").hidden = !data.demo;
  $("demo").textContent = data.demo ? "返回真实数据" : "查看示例";
  const growth = !!data.previous;
  const feedback = Array.isArray(data.recent);
  const hasData = feedback ? !!t.reports : !!t.calls;
  $("notice").hidden = hasData;
  $("copy").hidden = growth;
  $("copy").textContent = feedback ? "复制上报帮助" : "复制接入命令";
  $("note").textContent = feedback ? "所选时段暂无优化建议" : "所选时段暂无上报";
  $("hint").textContent = growth
    ? "统计截止到前天。最近两天的上报可在使用概览中查看。"
    : feedback
      ? "完成任务复盘后，经用户确认运行 engineer-cli --yes feedback submit 即可汇总到这里。"
      : "在 CLI 开启统计后，升级成功或首次计数满 24 小时后的下一次使用会触发推送。";
  $("popular").hidden = $("distributions").hidden = growth || feedback;
  $("retention").hidden =
    $("growthTable").hidden =
    $("explain").hidden =
      !growth;
  $("fbHotspotsSection").hidden = $("feedbackPanels").hidden = !feedback;
  $("title").textContent = growth
    ? "增长分析"
    : feedback
      ? "优化建议"
      : "使用概览";
  document.title = $("title").textContent + " · engineer-cli";
  if (growth) renderGrowth();
  const cards = growth
    ? [
        ["新增环境", fmt(t.added), comparison("added"), "#6850dd"],
        ["活跃环境", fmt(t.active), comparison("active"), "#337ee8"],
        ["命令调用", fmt(t.calls), comparison("calls"), "#08997b"],
        ["累计环境", fmt(t.cumulative), comparison("cumulative"), "#d08024"],
      ]
    : feedback
      ? [
          ["优化建议", fmt(t.reports), "所选时段内累计", "#6850dd"],
          ["反馈环境", fmt(t.environments), "所选时段内去重", "#337ee8"],
          ["高优建议", fmt(t.high), "高影响优先级", "#e45d67"],
          [
            "CLI / Skill",
            fmt(t.cli) + " / " + fmt(t.skill),
            "命令与 Skill 占比",
            "#08997b",
          ],
        ]
      : [
          ["活跃环境", fmt(t.active), "所选时段内去重", "#6850dd"],
          ["命令调用", fmt(t.calls), "包含预览和失败", "#337ee8"],
          [
            "执行成功率",
            ratio(t.successes, t.successes + t.errors),
            "不含预览",
            "#08997b",
          ],
          ["失败调用", fmt(t.errors), "执行出错的次数", "#e45d67"],
        ];
  $("kpis").innerHTML = cards
    .map(
      ([label, value, caption, color], i) =>
        '<div class="card"><div class="label"><span class="icon" style="--ink:' +
        color +
        '">' +
        icon(growth ? [0, 4, 1, 0][i] : feedback ? [4, 0, 3, 1][i] : i) +
        "</span>" +
        label +
        '</div><div class="num">' +
        value +
        '</div><div class="caption">' +
        caption +
        "</div></div>",
    )
    .join("");
  chart();
  if (growth) return;
  if (feedback) {
    renderFeedback();
    return;
  }
  ranking();
  distribution("platforms", data.platforms);
  distribution("versions", data.versions);
}

function ranking() {
  if (!data) return;
  const key = $("sort").value;
  const rows = [...data.commands]
    .sort((a, b) => b[key] - a[key])
    .filter((r) => r[key]);
  $("ranking").innerHTML =
    rows
      .map(
        (row, i) =>
          '<div class="row"><div class="line"><div><span class="rank">' +
          String(i + 1).padStart(2, "0") +
          "</span><code>" +
          escapeText(row.command) +
          "</code></div><b>" +
          fmt(row[key]) +
          '</b></div><div class="track"><div style="width:' +
          (100 * row[key]) / rows[0][key] +
          '%"></div></div></div>',
      )
      .join("") ||
    empty(
      key === "errors" && data.total.calls ? "没有失败记录" : "暂无命令记录",
    );
}

function distribution(id, rows) {
  if (!rows.length) {
    $(id).innerHTML = empty("暂无分布数据");
    return;
  }
  const names = {
    win32: "Windows",
    darwin: "macOS",
    linux: "Linux",
    other: "其他",
  };
  let offset = 0;
  const segments = rows.map((row, i) => {
    const start = offset;
    offset += (row.calls / data.total.calls) * 100;
    return colors[i % colors.length] + " " + start + "% " + offset + "%";
  });
  $(id).innerHTML =
    '<div class="legend"><div class="ring" style="background:conic-gradient(' +
    segments.join(",") +
    ')"></div><div class="list">' +
    rows
      .map(
        (row, i) =>
          '<div class="line"><span><i class="dot" style="background:' +
          colors[i % colors.length] +
          '"></i>' +
          escapeText(names[row.name] ?? "v" + row.name) +
          "</span><b>" +
          fmt(row.calls) +
          '<span class="share">' +
          ratio(row.calls, data.total.calls) +
          "</span></b></div>",
      )
      .join("") +
    "</div></div>";
}

function chart() {
  if (!data) return;
  const points = data.trend,
    svg = $("chart"),
    w = svg.clientWidth,
    h = svg.clientHeight;
  const values = points.map((row) => row[metric]);
  const step = Math.max(1, Math.ceil(Math.max(...values) / 4));
  const left = Math.max(35, fmt(4 * step).length * 7 + 10),
    end = w - 19;
  const x = (i) => left + (i * (end - left)) / (points.length - 1);
  const y = (n) => h - 31 - ((h - 51) * n) / (step * 4);
  const label = (a, b, text, anchor = "middle") =>
    '<text x="' +
    a +
    '" y="' +
    b +
    '" fill="#858ba0" font-size="11" text-anchor="' +
    anchor +
    '">' +
    text +
    "</text>";
  const line = (a, b, c, d) =>
    '<path d="M' +
    a +
    " " +
    b +
    "L" +
    c +
    " " +
    d +
    '" stroke="#e7e9f2" stroke-dasharray="4 4"/>';
  let markup =
    '<defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="#8064f5" stop-opacity=".26"/><stop offset="1" stop-color="#8064f5" stop-opacity=".01"/></linearGradient></defs>';
  for (let i = 0; i <= 4; i++)
    markup +=
      line(left, y(i * step), end, y(i * step)) +
      label(left - 9, y(i * step) + 4, fmt(i * step), "end");
  const ticks = Math.max(1, Math.min(6, Math.floor((end - left) / 65)));
  for (let i = 0; i <= ticks; i++) {
    const j = Math.round((i * (points.length - 1)) / ticks);
    markup += label(x(j), h - 6, points[j].day.slice(5).replace("-", "/"));
  }
  const path = values
    .map((v, i) => (i ? "L" : "M") + x(i) + " " + y(v))
    .join(" ");
  markup +=
    '<path d="' +
    path +
    "L" +
    end +
    " " +
    y(0) +
    "L" +
    left +
    " " +
    y(0) +
    'Z" fill="url(#fade)"/><path d="' +
    path +
    '" stroke="#7152ec" stroke-width="2.6"/>';
  if (
    !(Array.isArray(data.recent) ? data.total.reports : data.total.calls) &&
    !Math.max(...values)
  )
    markup += label((left + end) / 2, h / 2 - 5, "等待上报数据");
  svg.innerHTML = markup + '<g id="cursor"></g>';
  const name = {
    active: "活跃环境",
    calls: "调用次数",
    added: "新增环境",
    cumulative: "累计环境",
    reports: "建议条数",
    high: "高优建议",
  }[metric];
  svg.setAttribute(
    "aria-label",
    name + "，每日最高 " + fmt(Math.max(...values)),
  );
  $("tip").hidden = true;
  svg.onpointermove = (event) => {
    const pct =
      (event.clientX - svg.getBoundingClientRect().left - left) / (end - left);
    const i = Math.round(Math.min(1, Math.max(0, pct)) * (points.length - 1));
    $("cursor").innerHTML =
      line(x(i), 20, x(i), y(0)) +
      '<circle cx="' +
      x(i) +
      '" cy="' +
      y(values[i]) +
      '" r="5" fill="#7354ed" stroke="white" stroke-width="2"/>';
    const tip = $("tip");
    tip.textContent = points[i].day + " · " + name + " " + fmt(values[i]);
    tip.hidden = false;
    tip.style.left =
      Math.max(0, Math.min(x(i) - tip.offsetWidth / 2, w - tip.offsetWidth)) +
      "px";
  };
  svg.onpointerleave = () => {
    $("cursor").replaceChildren();
    $("tip").hidden = true;
  };
}

async function load() {
  const seq = ++sequence;
  $("sync").textContent = "正在刷新";
  try {
    const response = await fetch(
      "/" + view + "?days=" + days + "&demo=" + Number(demo),
      { signal: AbortSignal.timeout(8000) },
    );
    if (!response.ok) throw Error();
    const next = await response.json();
    if (seq !== sequence) return;
    data = next;
    updateControls();
    render();
    $("sync").className = "";
    $("sync").textContent = data.demo
      ? "示例模式"
      : "已更新 " + new Date().toLocaleTimeString("zh-CN", { hour12: false });
  } catch {
    if (seq !== sequence) return;
    $("sync").className = "error";
    $("sync").textContent = "刷新失败";
    $("notice").hidden = false;
    $("note").textContent = "暂时无法读取统计数据";
    $("hint").textContent =
      "请检查统计服务和数据库后刷新。现有图表保留上次结果。";
    $("copy").hidden = true;
    demo = data?.demo ?? false;
    if (data) {
      days = data.trend.length;
      view = data.previous
        ? "growth"
        : Array.isArray(data.recent)
          ? "feedback"
          : "stats";
      updateControls();
      chart();
    }
  }
}
for (const id of ["period", "metric"]) {
  $(id).onclick = (event) => {
    if (event.target.tagName !== "BUTTON") return;
    for (const button of $(id).children)
      button.setAttribute("aria-pressed", String(button === event.target));
    if (id === "period") {
      days = Number(event.target.dataset.days);
      load();
    } else {
      metric = event.target.dataset.key;
      chart();
    }
  };
}
$("sort").onchange = ranking;
$("demo").onclick = () => {
  demo = !demo;
  load();
};
$("refresh").onclick = load;
$("copy").onclick = async () => {
  const isFeedback = Array.isArray(data?.recent);
  if (isFeedback) {
    const command = "engineer-cli feedback submit --help";
    try {
      await navigator.clipboard.writeText(command);
      $("copy").textContent = "已复制";
      setTimeout(() => ($("copy").textContent = "复制上报帮助"), 2000);
    } catch {
      $("hint").textContent = command;
    }
    return;
  }
  const endpoint =
    data?.endpoint ||
    (location.hostname === "127.0.0.1" ? "http://127.0.0.1:8787/v1/usage" : "");
  if (data?.endpointRequiresEnv) {
    $("hint").textContent =
      "请将 ENGINEER_CLI_TELEMETRY_ENDPOINT 设为 " +
      endpoint +
      "，再执行 engineer-cli --yes system telemetry enable";
    return;
  }
  const command =
    "engineer-cli --yes system telemetry enable" +
    (endpoint ? " --endpoint " + endpoint : "");
  try {
    await navigator.clipboard.writeText(command);
    $("copy").textContent = "已复制";
    setTimeout(() => ($("copy").textContent = "复制接入命令"), 2000);
  } catch {
    $("hint").textContent = command;
  }
};
function change(current, previous) {
  if (!data.comparable) return "历史不足";
  if (!previous) return current ? "上期为零" : "—";
  const delta = current - previous;
  if (!delta) return "持平";
  return (
    '<b class="' +
    (delta > 0 ? "up" : "down") +
    '">' +
    (delta > 0 ? "↑ " : "↓ ") +
    ratio(Math.abs(delta), previous) +
    "</b>"
  );
}

function comparison(key) {
  const old = data.previous[key];
  if (!data.comparable) return "上期历史不足";
  return "上期 " + fmt(old) + "　" + change(data.total[key], old);
}

function renderGrowth() {
  const { previous: p, retention: r, history } = data;
  $("dates").textContent =
    data.total.start +
    " — " +
    data.total.end +
    " · UTC　对比 " +
    p.start +
    " — " +
    p.end;
  $("explain").textContent =
    "预留一天等待上报，统计截至前天，迟到数据将回补。新增和累计从 " +
    history +
    " 起按首次活跃计算，受 90 天保留期限制。";
  $("cohort").textContent =
    r.start + " 至 " + r.end + " 首次活跃 · " + fmt(r.base) + " 个环境";
  $("returns").innerHTML = r.base
    ? [
        ["次日留存", r.d1],
        ["第 7 日留存", r.d7],
      ]
        .map(
          ([title, n]) =>
            '<div class="ret"><div class="line"><strong>' +
            title +
            "</strong><span>" +
            fmt(n) +
            " / " +
            fmt(r.base) +
            "　<b>" +
            ratio(n, r.base) +
            '</b></span></div><div class="track"><div style="width:' +
            ratio(n, r.base) +
            '"></div></div></div>',
        )
        .join("")
    : empty("暂无已满 7 天的新增环境");
  const order = $("order").value;
  const score = (row) =>
    order === "calls"
      ? row.calls
      : (row.calls - row.previous) * (order === "drop" ? -1 : 1);
  $("changes").innerHTML =
    [...data.commands]
      .sort((a, b) => score(b) - score(a))
      .map((row) => {
        const delta = row.calls - row.previous;
        return (
          "<tr><td><code>" +
          escapeText(row.command) +
          "</code></td><td>" +
          fmt(row.calls) +
          "</td><td>" +
          (data.comparable ? fmt(row.previous) : "—") +
          "</td><td>" +
          (data.comparable ? (delta > 0 ? "+" : "") + fmt(delta) : "—") +
          "</td><td>" +
          change(row.calls, row.previous) +
          "</td></tr>"
        );
      })
      .join("") || '<tr><td colspan="5">暂无命令记录</td></tr>';
}

function renderFeedback() {
  const hotspots = data.targets ?? [];
  $("fbHotspots").innerHTML =
    hotspots
      .map(
        (row, i) =>
          '<div class="row"><div class="line"><div><span class="rank">' +
          String(i + 1).padStart(2, "0") +
          '</span><span class="tag' +
          (row.target_type === "skill" ? " skill" : "") +
          '">' +
          escapeText(row.target_type.toUpperCase()) +
          "</span> <code>" +
          escapeText(row.target) +
          '</code></div><b>' +
          fmt(row.reports) +
          (row.high ? "（高优 " + fmt(row.high) + "）" : "") +
          '</b></div><div class="track"><div style="width:' +
          (100 * row.reports) / hotspots[0].reports +
          '%"></div></div></div>',
      )
      .join("") || empty("暂无热点摩擦记录");

  const categories = data.categories ?? [];
  if (!categories.length) {
    $("fbCategories").innerHTML = empty("暂无分类数据");
  } else {
    const total = data.total.reports || 1;
    let offset = 0;
    const segments = categories.map((row, i) => {
      const start = offset;
      offset += (row.reports / total) * 100;
      return colors[i % colors.length] + " " + start + "% " + offset + "%";
    });
    $("fbCategories").innerHTML =
      '<div class="legend"><div class="ring" style="background:conic-gradient(' +
      segments.join(",") +
      ')"></div><div class="list">' +
      categories
        .map(
          (row, i) =>
            '<div class="line"><span><i class="dot" style="background:' +
            colors[i % colors.length] +
            '"></i>' +
            escapeText(categoryNames[row.category] ?? row.category) +
            "</span><b>" +
            fmt(row.reports) +
            '<span class="share">' +
            ratio(row.reports, total) +
            "</span></b></div>",
        )
        .join("") +
      "</div></div>";
  }

  renderFeedbackItems();
}

function renderFeedbackItems() {
  if (!data || !Array.isArray(data.recent)) return;
  const targetFilter = $("fbTargetFilter").value;
  const categoryFilter = $("fbCategoryFilter").value;
  const rows = data.recent.filter(
    (item) =>
      (targetFilter === "all" || item.target_type === targetFilter) &&
      (categoryFilter === "all" || item.category === categoryFilter),
  );
  $("fbItems").innerHTML = rows.length
    ? '<div class="fb-list">' +
      rows
        .map((item) => {
          const evidence = [];
          if (item.commands?.length)
            evidence.push("命令：" + item.commands.join(", "));
          if (typeof item.retries === "number")
            evidence.push("重试：" + item.retries + " 次");
          if (item.error_codes?.length)
            evidence.push("错误码：" + item.error_codes.join(", "));
          return (
            '<article class="fb-item"><div class="fb-meta"><div class="fb-tags"><span class="tag' +
            (item.target_type === "skill" ? " skill" : "") +
            '">' +
            escapeText(item.target_type.toUpperCase()) +
            "</span><code>" +
            escapeText(item.target) +
            '</code><span class="tag cat">' +
            escapeText(categoryNames[item.category] ?? item.category) +
            '</span><span class="tag sev-' +
            escapeText(item.severity) +
            '">' +
            escapeText(severityNames[item.severity] ?? item.severity) +
            '</span></div><span class="caption">' +
            escapeText(item.day + " · v" + item.version + " · " + item.platform) +
            '</span></div><div class="fb-summary">' +
            escapeText(item.summary) +
            '</div><div class="fb-suggestion">建议：' +
            escapeText(item.suggestion) +
            "</div>" +
            (evidence.length
              ? '<div class="fb-evidence">' +
                evidence
                  .map((part) => "<span>" + escapeText(part) + "</span>")
                  .join("") +
                "</div>"
              : "") +
            "</article>"
          );
        })
        .join("") +
      "</div>"
    : empty("没有符合筛选条件的优化建议");
}

function updateControls() {
  const growth = view === "growth";
  const feedback = view === "feedback";
  for (const button of $("views").children)
    button.setAttribute("aria-pressed", String(button.dataset.view === view));
  for (const button of $("period").children) {
    button.hidden = growth && button.dataset.days === "90";
    button.setAttribute(
      "aria-pressed",
      String(Number(button.dataset.days) === days),
    );
  }
  const allowedMetrics = feedback
    ? ["reports", "high"]
    : growth
      ? ["added", "cumulative", "active", "calls"]
      : ["active", "calls"];
  if (!allowedMetrics.includes(metric)) metric = allowedMetrics[0];
  for (const button of $("metric").children) {
    button.hidden = !allowedMetrics.includes(button.dataset.key);
    button.setAttribute("aria-pressed", String(button.dataset.key === metric));
  }
}
$("order").onchange = renderGrowth;
$("fbTargetFilter").onchange = renderFeedbackItems;
$("fbCategoryFilter").onchange = renderFeedbackItems;
$("views").onclick = (event) => {
  if (event.target.dataset.view) location.hash = event.target.dataset.view;
};
window.onhashchange = () => {
  view = readView();
  if (view === "growth" && days === 90) days = 30;
  metric =
    view === "growth" ? "added" : view === "feedback" ? "reports" : "active";
  load();
};
if (view === "growth") metric = "added";
if (view === "feedback") metric = "reports";
new ResizeObserver(chart).observe($("plot"));
setInterval(() => {
  if (!document.hidden && !demo) load();
}, 60000);
load();
