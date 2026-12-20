const $ = (id) => document.getElementById(id);
let view = location.hash === "#growth" ? "growth" : "stats",
  days = 30,
  metric = "active",
  demo = false,
  data,
  sequence = 0;
const fmt = (n) => n.toLocaleString("zh-CN");
const ratio = (n, d) => (d ? ((100 * n) / d).toFixed(1) + "%" : "—");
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
  $("notice").hidden = !!t.calls;
  $("copy").hidden = false;
  $("note").textContent = "所选时段暂无上报";
  $("hint").textContent =
    "在 CLI 开启统计后，升级成功或首次计数满 24 小时后的下一次使用会触发推送。";
  const growth = !!data.previous;
  $("popular").hidden = $("distributions").hidden = growth;
  $("retention").hidden =
    $("growthTable").hidden =
    $("explain").hidden =
      !growth;
  $("title").textContent = growth ? "增长分析" : "使用概览";
  document.title = $("title").textContent + " · engineer-cli";
  $("hint").textContent = growth
    ? "统计截止到前天。最近两天的上报可在使用概览中查看。"
    : $("hint").textContent;
  $("copy").hidden = growth;
  if (growth) renderGrowth();
  const cards = growth
    ? [
        ["新增环境", fmt(t.added), comparison("added"), "#6850dd"],
        ["活跃环境", fmt(t.active), comparison("active"), "#337ee8"],
        ["命令调用", fmt(t.calls), comparison("calls"), "#08997b"],
        ["累计环境", fmt(t.cumulative), comparison("cumulative"), "#d08024"],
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
        icon(growth ? [0, 4, 1, 0][i] : i) +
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
  if (!data.total.calls && !Math.max(...values))
    markup += label((left + end) / 2, h / 2 - 5, "等待上报数据");
  svg.innerHTML = markup + '<g id="cursor"></g>';
  const name = {
    active: "活跃环境",
    calls: "调用次数",
    added: "新增环境",
    cumulative: "累计环境",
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
      view = data.previous ? "growth" : "stats";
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
  const endpoint = data?.endpoint || (location.hostname === "127.0.0.1"
    ? "http://127.0.0.1:8787/v1/usage" : "");
  if (data?.endpointRequiresEnv) {
    $("hint").textContent = "请将 ENGINEER_CLI_TELEMETRY_ENDPOINT 设为 " +
      endpoint + "，再执行 engineer-cli --yes system telemetry enable";
    return;
  }
  const command = "engineer-cli --yes system telemetry enable" +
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

function updateControls() {
  const growth = view === "growth";
  for (const button of $("views").children)
    button.setAttribute("aria-pressed", String(button.dataset.view === view));
  for (const button of $("period").children) {
    button.hidden = growth && button.dataset.days === "90";
    button.setAttribute(
      "aria-pressed",
      String(Number(button.dataset.days) === days),
    );
  }
  if (!growth && ["added", "cumulative"].includes(metric)) metric = "active";
  for (const button of $("metric").children) {
    button.hidden =
      !growth && ["added", "cumulative"].includes(button.dataset.key);
    button.setAttribute("aria-pressed", String(button.dataset.key === metric));
  }
}
$("order").onchange = renderGrowth;
$("views").onclick = (event) => {
  if (event.target.dataset.view) location.hash = event.target.dataset.view;
};
window.onhashchange = () => {
  view = location.hash === "#growth" ? "growth" : "stats";
  if (view === "growth" && days === 90) days = 30;
  metric = view === "growth" ? "added" : "active";
  load();
};
if (view === "growth") metric = "added";
new ResizeObserver(chart).observe($("plot"));
setInterval(() => {
  if (!document.hidden && !demo) load();
  if (signedIn) checkSession();
}, 60000);
let signedIn = false,
  initializing = false,
  offset = 0;
function lockScreen(first, message = "", port = location.port) {
  signedIn = false;
  $("logout").hidden = true;
  $("management").close();
  $("login").showModal();
  initializing = first;
  $("setup-field").hidden = $("repeat-field").hidden = !first;
  $("setup").required = $("repeat").required = first;
  $("password").autocomplete = first ? "new-password" : "current-password";
  $("credentials").reset();
  $("login-title").textContent = first ? "设置管理员密码" : "管理员登录";
  $("login-help").textContent = first
    ? "请从运行后台的用户主目录打开 .engineer-cli/admin-setup-" +
      port +
      ".txt，复制初始化码。设置成功后该文件会自动删除。"
    : "登录后可查看注册环境，停用或恢复统计上报。";
  $("submit").textContent = first ? "设置密码并登录" : "登录";
  $("message").textContent = message;
}
$("cancel-login").onclick = () => $("login").close();
$("login").onclose = () => $("credentials").reset();
async function checkSession(manage = false) {
  try {
    const state = await (await fetch("/admin/session")).json();
    signedIn = state.authenticated;
    $("logout").hidden = !signedIn;
    if (!signedIn) $("management").close();
    if (manage) {
      if (signedIn) await devices(0);
      else lockScreen(state.setup,'',state.setupPort);
    }
  } catch {
    $("management").close();
    if (manage) alert("暂时无法连接后台，请刷新重试。");
  }
}
function post(route, fields = {}) {
  return fetch("/admin/" + route, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Engineer-Dashboard": "1",
    },
    body: JSON.stringify(fields),
  });
}
$("credentials").onsubmit = async (e) => {
  e.preventDefault();
  const password = $("password").value;
  if (initializing && password !== $("repeat").value) {
    $("message").textContent = "两次输入的密码不一致。";
    return;
  }
  $("submit").disabled = true;
  try {
    const response = await post("login", {
      username: "admin",
      password,
      ...(initializing ? { setup: $("setup").value.trim() } : {}),
    });
    if (response.status === 204) {
      $("login").close();
      await checkSession(true);
    }
    else
      $("message").textContent =
        response.status === 429
          ? "尝试过于频繁，请稍后再试。"
          : initializing
            ? "初始化失败，请核对初始化码后重试。"
            : "登录失败，请检查账号和密码。";
  } catch {
    $("message").textContent = "无法连接服务，请重试。";
  } finally {
    $("submit").disabled = false;
  }
};
$("logout").onclick = async () => {
  try {
    const res = await post("logout");
    if (res.status === 204 || res.status === 401) {
      signedIn = false;
      $("logout").hidden = true;
    }
    else throw Error();
  } catch {
    alert("退出失败，请检查服务连接后重试。");
  }
};
const timestamp = (n) =>
  n ? new Date(n).toLocaleString("zh-CN", { hour12: false }) : "—";
async function devices(page) {
  $("management").showModal();
  $("records").replaceChildren();
  $("summary").textContent = "正在读取注册环境…";
  try {
    const res = await fetch("/admin/installations?offset=" + page);
    if (res.status === 401) return lockScreen(false, "会话已过期。");
    if (!res.ok) throw Error();
    const { stats, rows } = await res.json();
    offset = page;
    $("summary").textContent =
      "累计注册 " +
      stats.total +
      "　今日新增 " +
      stats.today +
      "（UTC）　有效 " +
      stats.valid +
      "　已停用 " + stats.paused + (stats.revoked ? "　历史吊销 " + stats.revoked : "");
    $("prev").disabled = page === 0;
    $("next").disabled = page + 50 >= stats.total;
    $("records").innerHTML =
      rows
        .map((row) => {
          const state = row.revoked
            ? "已吊销"
            : row.paused ? "已停用"
            : row.expires <= Date.now()
              ? "已过期"
              : "有效";
          return (
            "<tr><td>#" +
            row.id +
            "</td><td>" +
            timestamp(row.created) +
            "</td><td>" +
            timestamp(row.last_seen) +
            "</td><td>" +
            timestamp(row.expires) +
            "</td><td>" +
            state +
            "</td><td>" +
            (row.revoked ? "—" :
              '<button data-id="' + row.id + '" data-action="' +
              (row.paused ? 'resume">恢复' : 'pause">停用') + '</button>') +
            "</td></tr>"
          );
        })
        .join("") || '<tr><td colspan="6">暂无注册环境</td></tr>';
  } catch {
    $("summary").textContent = "读取失败，请稍后重试。";
  }
}
$("records").onclick = async (e) => {
  const id = Number(e.target.dataset.id);
  const action = e.target.dataset.action;
  if (!id || !["pause", "resume"].includes(action)) return;
  const message = action === "pause"
    ? "停用环境 #" + id + " 的统计？客户端收到通知后会清空待发计数，历史统计保留。"
    : "恢复环境 #" + id + " 的统计？客户端将在下次检查时恢复，每 24 小时最多检查一次。";
  if (!confirm(message)) return;
  try {
    const res = await post(action, { id });
    if (res.status === 401) return lockScreen(false, "会话已过期。");
    if (!res.ok) throw Error();
    await devices(offset);
  } catch {
    alert("操作失败，请刷新后重试。");
  }
};
$("devices").onclick = () => checkSession(true);
$("prev").onclick = () => devices(Math.max(0, offset - 50));
$("next").onclick = () => devices(offset + 50);
$("close").onclick = () => $("management").close();
load();
window.addEventListener("pageshow", () => checkSession());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && signedIn) checkSession();
});
