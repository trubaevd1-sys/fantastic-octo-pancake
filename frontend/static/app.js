/* SolarPredict AI — single-page dispatcher dashboard (vanilla JS + Plotly). */
"use strict";

// series palette validated for colour-vision deficiency on a white surface; band colours = badge dots
const C = {
  ink: "#0f172a", ink2: "#475569", ink3: "#64748b", grid: "#e2e8f0", surface: "#ffffff",
  s1: "#257de0", s2: "#e07a16", s3: "#00b894", s4: "#6a4ce2",
  band: { low: "#16a34a", medium: "#eab308", high: "#f97316", critical: "#dc2626" },
};
const SITE_NAMES = { LAB: "Тестова СЕС (2 стрінги)", P1: "Plant 1 (22 інв.)", P2: "Plant 2 (22 інв.)" };
const SITE_SHORT = { LAB: "Тестова СЕС", P1: "Plant 1", P2: "Plant 2" };
const BAND_UA = { low: "Низький", medium: "Середній", high: "Високий", critical: "Критичний" };
const TYPE_UA = {
  pv_array: "PV-масив", pv_string: "Стрінг панелей", inverter: "Інвертор", transformer: "Трансформатор",
  junction_box: "З'єднувальні комірки", weather_station: "Метеостанція",
};
const FAULT_UA = {
  normal: "Норма", short_circuit: "Коротке замикання", degradation: "Деградація з'єднання",
  open_circuit: "Обрив стрінга", shading: "Затінення", zero_output: "Нульова генерація",
  under_performance: "Недовиробіток", low_conversion_efficiency: "Низький ККД інвертора",
  missing_telemetry: "Відсутня телеметрія", night: "Ніч",
};
const KIND_UA = { fault_risk: "ризик несправності (класифікатор)", anomaly_index: "індекс аномалії (без міток)" };
const ACK = { new: ["Нове", "b-critical"], work: ["В роботі", "b-high"], done: ["Перевірено", "b-low"], false: ["Хибна тривога", "b-none"] };
const ROLES = ["Інженер O&M", "Диспетчер СЕС", "Керівник служби експлуатації", "Аналітик даних", "Журі / гість"];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (v, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? "—" : Number(v).toLocaleString("uk-UA", { maximumFractionDigits: d, minimumFractionDigits: 0 }));
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const bandOf = (r) => (r >= 80 ? "critical" : r >= 60 ? "high" : r >= 30 ? "medium" : "low");

async function api(path, opts = {}) {
  const r = await fetch(path, opts);
  let body = null;
  try { body = await r.json(); } catch { /* not json */ }
  if (!r.ok) throw new Error((body && (body.message || body.detail)) || `HTTP ${r.status}`);
  return body;
}

function toast(msg, err = false) {
  const t = $("#toast");
  t.textContent = msg; t.className = "toast show" + (err ? " err" : "");
  clearTimeout(t._h); t._h = setTimeout(() => (t.className = "toast"), 4200);
}

// ---------------------------------------------------------------- user cabinet store (this browser only)
const PREF_KEY = "solarpredict.cabinet.v1";
const DEFAULT_PREFS = { name: "", role: ROLES[0], site: "P1", threshold: 60, favorites: [], notes: {}, ack: {}, plan: {}, tint: 0.84, photo: null, helpSeen: false };
const prefs = (() => { try { return Object.assign({}, DEFAULT_PREFS, JSON.parse(localStorage.getItem(PREF_KEY) || "{}")); } catch { return { ...DEFAULT_PREFS }; } })();
function savePrefs() {
  try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); return true; }
  catch { toast("Браузер не дозволив зберегти налаштування (замале сховище або приватний режим)", true); return false; }
}
const isFav = (id) => prefs.favorites.includes(id);
function toggleFav(id) {
  prefs.favorites = isFav(id) ? prefs.favorites.filter((x) => x !== id) : [...prefs.favorites, id];
  savePrefs(); toast(isFav(id) ? `${id} додано в обрані` : `${id} прибрано з обраних`);
}
const starBtn = (id) => `<button class="star ${isFav(id) ? "on" : ""}" data-star="${esc(id)}" title="Обране" aria-label="Обране ${esc(id)}">${isFav(id) ? "★" : "☆"}</button>`;
document.addEventListener("click", (e) => {
  const s = e.target.closest("[data-star]");
  if (!s) return;
  e.stopPropagation(); e.preventDefault();
  toggleFav(s.dataset.star);
  $$(`[data-star="${CSS.escape(s.dataset.star)}"]`).forEach((b) => { b.classList.toggle("on", isFav(s.dataset.star)); b.textContent = isFav(s.dataset.star) ? "★" : "☆"; });
});
function applyLook() {
  document.documentElement.style.setProperty("--tint-alpha", prefs.tint);
  $("#station-bg").style.setProperty("--station-photo", prefs.photo ? `url("${prefs.photo}")` : "none");
}
const initials = (n) => (n || "Гість").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

function downloadCSV(name, rows) {
  const csv = "﻿" + rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  try {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    toast(`Файл ${name} сформовано`);
  } catch { toast("Браузер заблокував завантаження файлу", true); }
}

// ---------------------------------------------------------------- UI helpers
function badge(band, text) {
  const b = band && BAND_UA[band] ? band : "none";
  return `<span class="badge b-${b}"><span class="dot"></span>${esc(text ?? BAND_UA[band] ?? "—")}</span>`;
}
function statusBadge(d) {
  if (d.status === "no_telemetry") return `<span class="badge b-none">Немає телеметрії</span>`;
  if (d.status === "telemetry_only") return `<span class="badge b-info">Лише вимірювання</span>`;
  if (d.status === "no_data") return `<span class="badge b-none">Немає даних</span>`;
  return badge(d.status);
}
const head = (title, desc = "", right = "") => `<div class="card-header"><div><h2 class="card-title">${title}</h2>${desc ? `<div class="card-desc">${desc}</div>` : ""}</div>${right}</div>`;
const kpi = (label, tag, value, hl, hr) => `<div class="kpi"><div class="kpi-top"><span class="label">${label}</span>${tag}</div><div class="value">${value}</div><div class="hint"><span>${hl}</span>${hr}</div></div>`;
const probBar = (r) => `<div class="prob"><div class="prob-track"><div class="prob-fill" style="width:${Math.max(2, Math.min(100, r || 0))}%;background:${C.band[bandOf(r)]}"></div></div><span class="mono" style="min-width:42px;text-align:right">${fmt(r)}%</span></div>`;

// ---------------------------------------------------------------- plotly helpers
function layout(extra = {}) {
  return Object.assign({
    paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
    font: { family: "Inter, Segoe UI, system-ui, sans-serif", color: C.ink2, size: 12 },
    margin: { l: 52, r: 16, t: 10, b: 40 },
    xaxis: { gridcolor: C.grid, linecolor: C.grid, zeroline: false },
    yaxis: { gridcolor: C.grid, linecolor: C.grid, zeroline: false },
    legend: { orientation: "h", y: 1.12, x: 0, font: { color: C.ink2 } },
    hovermode: "x unified",
    hoverlabel: { bgcolor: "#ffffff", bordercolor: "#cbd5e1", font: { color: C.ink } },
  }, extra);
}
const PCFG = { displaylogo: false, responsive: true, modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d"] };
const isMobile = () => matchMedia("(max-width: 860px)").matches;
const isTouch = () => matchMedia("(pointer: coarse)").matches;
function plot(id, data, lay = {}) {
  const el = document.getElementById(id);
  if (!el || !window.Plotly) return;
  const L = layout(lay);
  if (isMobile()) {
    // phones: no drag-zoom that hijacks page scrolling, no tool bar, tighter margins, tap shows the value
    L.dragmode = false;
    L.margin = Object.assign({}, L.margin, { l: Math.min(L.margin.l ?? 52, 42), r: Math.min(L.margin.r ?? 16, 10) });
    L.font = Object.assign({}, L.font, { size: 11 });
    L.legend = Object.assign({}, L.legend, { font: { size: 10, color: C.ink2 } });
    [L.xaxis, L.yaxis].forEach((a) => a && Object.assign(a, { fixedrange: true, automargin: true }));
    if (L.yaxis?.title && typeof L.yaxis.title === "string") L.yaxis.title = { text: L.yaxis.title, standoff: 4 };
  }
  Plotly.react(el, data, L, isMobile() ? { displaylogo: false, responsive: true, displayModeBar: false, scrollZoom: false } : PCFG);
}
function line(x, y, name, color, extra = {}) {
  return Object.assign({ x, y, name, type: "scatter", mode: "lines", line: { color, width: 2 } }, extra);
}

// ---------------------------------------------------------------- state & router
const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
  equipment: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"/>',
  prediction: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
  analytics: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
  history: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  reports: '<rect x="3" y="4" width="18" height="17" rx="2"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  cabinet: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-7 8-7s8 3 8 7"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  search: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  install: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M12 7v7M9 11l3 3 3-3"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
};
const svg = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k]}</svg>`;
const state = { summary: null, devices: null, selected: null };
const ROUTES = {
  dashboard: ["Головна панель", "Загальний стан станції, мнемосхема, план на сьогодні та генерація", viewDashboard, "Головна"],
  equipment: ["Моніторинг обладнання", "Реєстр пристроїв, стан, телеметрія, історія показників і нотатки", viewEquipment, "Вузли"],
  prediction: ["Прогноз відмов", "Ризик несправності (0–100%), тип, фактори впливу та рекомендації", viewPrediction, "Прогноз"],
  analytics: ["Аналітика", "Генерація, температура, напруга, струм, аномалії та динаміка ризику", viewAnalytics, "Графіки"],
  history: ["Історія попереджень", "Журнал попереджень, рівень ризику, причина, статус перевірки та експорт", viewHistory, "Журнал"],
  upload: ["Завантаження даних", "Завантажте CSV з телеметрією та отримайте аналіз", viewUpload, "CSV"],
  reports: ["Звіти", "Щоденні звіти: перевірені пристрої, аномалії, ризики, рекомендації", viewReports, "Звіти"],
  cabinet: ["Кабінет користувача", "Профіль, мій поріг уваги, обрані пристрої, нотатки та вигляд", viewCabinet, "Кабінет"],
};
const MOBILE = ["dashboard", "equipment", "prediction", "history"];

function renderNav() {
  const n = state.summary?.potential_faults;
  $("#nav").innerHTML = Object.entries(ROUTES).map(([k, r], i) => `<a href="#/${k}" data-route="${k}" title="${esc(r[0])} (клавіша ${i + 1})"><span class="nl">${svg(k)}<span>${esc(r[0])}</span></span>${k === "prediction" && n ? `<span class="nav-pill mono">${n}</span>` : ""}</a>`).join("");
  $("#mnav").innerHTML = MOBILE.map((k) => `<a href="#/${k}" data-route="${k}">${svg(k)}<span>${ROUTES[k][3]}</span>${k === "prediction" && n ? `<i class="mn-badge">${n}</i>` : ""}</a>`).join("")
    + `<button type="button" id="more-btn" data-route="more" aria-label="Інші розділи">${svg("more")}<span>Ще</span></button>`;
  $("#more-btn").addEventListener("click", openMore);
  markActive();
}
function markActive() {
  const cur = (location.hash.replace(/^#\//, "") || "dashboard").split("/")[0];
  $$("#nav a").forEach((a) => a.classList.toggle("active", a.dataset.route === cur));
  $$("#mnav a").forEach((a) => a.classList.toggle("active", a.dataset.route === cur));
  $("#more-btn")?.classList.toggle("active", ROUTES[cur] && !MOBILE.includes(cur));
}

// ---------------------------------------------------------------- phone: "Ще" sheet, device sheet, tables as cards
function openMore() {
  const tile = (href, icon, title, sub, id = "") => `<a class="more-tile" ${href ? `href="${href}"` : 'href="#" role="button"'} ${id ? `id="${id}"` : ""}>${svg(icon)}<b>${title}</b><span>${sub}</span></a>`;
  const docs = document.querySelector('.side-foot a[target="_blank"]');
  $("#more-body").innerHTML = `<div class="more-grid">
    ${["analytics", "upload", "reports", "cabinet"].map((k) => tile(`#/${k}`, k, ROUTES[k][3] === "CSV" ? "Завантажити CSV" : ROUTES[k][0], esc(ROUTES[k][1].split(",")[0]))).join("")}
    ${tile("", "search", "Пошук", "пристрій або розділ", "m-search")}
    ${tile("", "help", "Довідка", "як користуватися", "m-help")}
    ${tile("", "install", isStandalone() ? "Додаток встановлено" : "Встановити додаток", isStandalone() ? "ви вже в додатку ✓" : "іконка на екрані телефону", "m-install")}
    ${docs ? `<a class="more-tile" href="${docs.getAttribute("href")}" target="_blank" rel="noopener">${svg("code")}<b>${esc(docs.textContent.replace("↗", "").trim())}</b><span>відкриється в новій вкладці</span></a>` : ""}
  </div><div class="dim" style="margin-top:12px;text-align:center">${esc($("#ver").textContent)}</div>`;
  $("#more-bg").classList.add("open");
  $("#m-search").addEventListener("click", (e) => { e.preventDefault(); closeMore(); openPalette(); });
  $("#m-help").addEventListener("click", (e) => { e.preventDefault(); closeMore(); openHelp(); });
  $("#m-install").addEventListener("click", (e) => { e.preventDefault(); closeMore(); installApp(); });
  $$("#more-body a[href^='#/']").forEach((a) => a.addEventListener("click", closeMore));
}
const closeMore = () => $("#more-bg").classList.remove("open");

function openDevSheet() {
  if (!isMobile()) return;
  $("#dev-detail")?.classList.add("sheet-open"); $("#sheet-bg").classList.add("open"); document.body.classList.add("lock");
}
function closeDevSheet() {
  $("#dev-detail")?.classList.remove("sheet-open"); $("#sheet-bg").classList.remove("open"); document.body.classList.remove("lock");
}

// every table becomes a list of labelled cards on narrow screens (CSS does the layout, we add the labels)
function labelTables(root = document) {
  root.querySelectorAll("table").forEach((t) => {
    const heads = [...t.querySelectorAll("thead th")].map((th) => th.textContent.trim());
    if (!heads.length) return;
    t.classList.add("stack");
    t.querySelectorAll("tbody tr").forEach((tr) => [...tr.children].forEach((td, i) => {
      if (!td.hasAttribute("data-l")) td.setAttribute("data-l", td.colSpan > 1 ? "" : heads[i] || "");
    }));
  });
}
let labelQueued = false;
new MutationObserver(() => {
  if (labelQueued) return; labelQueued = true;
  requestAnimationFrame(() => { labelQueued = false; labelTables($("#view")); });
}).observe(document.getElementById("view"), { childList: true, subtree: true });

// ---------------------------------------------------------------- install as an app (PWA) & offline
let installEvt = null;
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; $$("[data-install-state]").forEach((el) => (el.textContent = "Готово до встановлення")); });
window.addEventListener("appinstalled", () => { installEvt = null; toast("Додаток встановлено — шукайте іконку SolarPredict на екрані"); });
async function installApp() {
  if (isStandalone()) { toast("Ви вже працюєте у встановленому додатку ✓"); return; }
  if (installEvt) {
    installEvt.prompt();
    const r = await installEvt.userChoice.catch(() => null);
    installEvt = null;
    if (r?.outcome === "accepted") toast("Встановлюємо…");
    return;
  }
  const ios = isIOS();
  $("#help-body").innerHTML = `<div class="install-hero"><img src="static/icons/icon-192.png" alt="" width="64" height="64"><div><b>SolarPredict на екрані телефону</b><div class="muted">Відкривається без адресного рядка, як звичайний додаток. Останні переглянуті дані доступні навіть без інтернету.</div></div></div>
    <div class="help-step"><b class="n">1</b><div><b>${ios ? "Відкрийте сайт у Safari" : "Відкрийте сайт у Chrome"}</b><div class="muted">${ios ? "На iPhone встановлення працює саме із Safari." : "Або в Samsung Internet / Edge."}</div></div></div>
    <div class="help-step"><b class="n">2</b><div><b>${ios ? "Натисніть «Поділитися» ⬆︎ внизу екрана" : "Натисніть меню ⋮ у правому верхньому куті"}</b></div></div>
    <div class="help-step"><b class="n">3</b><div><b>${ios ? "Оберіть «На екран „Додому“»" : "Оберіть «Встановити додаток» або «Додати на головний екран»"}</b><div class="muted">Потім натисніть «Додати».</div></div></div>
    <div class="note">На комп'ютері: значок ⊕ «Встановити» праворуч в адресному рядку Chrome / Edge.</div>`;
  $("#help-bg").classList.add("open");
}
function setNet(online) {
  $("#net-chip").hidden = online;
  document.body.classList.toggle("offline", !online);
}
window.addEventListener("offline", () => { setNet(false); toast("Немає інтернету — показую збережені дані", true); });
window.addEventListener("online", async () => { setNet(true); toast("З'єднання відновлено"); await refreshHeader(); await route(); });

async function route() {
  const [name, param] = (location.hash.replace(/^#\//, "") || "dashboard").split("/");
  if (name === "help") { openHelp(); history.replaceState(null, "", "#/dashboard"); if (state.routed) return; }
  const key = ROUTES[name] ? name : "dashboard";
  const r = ROUTES[key];
  markActive();
  closeDevSheet(); closeMore();
  if (state.lastRoute !== key) window.scrollTo({ top: 0 });
  state.lastRoute = key;
  document.title = `${r[0]} · SolarPredict AI`;
  $("#page-title").textContent = r[0];
  $("#page-sub").textContent = r[1];
  $("#sidebar").classList.remove("open");
  state.routed = true;
  const v = $("#view");
  v.innerHTML = `<div class="card empty"><span class="spinner"></span> Завантаження…</div>`;
  try { await r[2](v, param ? decodeURIComponent(param) : null); }
  catch (e) { v.innerHTML = `<div class="card empty">Помилка: ${esc(e.message)}</div>`; }
}

async function refreshHeader() {
  try {
    const h = await api("/health");
    $("#ver").textContent = `v${h.version} · днів оброблено: ${h.processed_days} · пристроїв: ${h.devices}`;
    $("#live-dot").classList.remove("off"); $("#live-txt").textContent = "ONLINE";
    const s = await api("/summary");
    state.summary = s;
    $("#date-chip").textContent = s.for_date ? `Дані за ${s.for_date}` : "Немає даних";
    $("#run-btn").disabled = !s.next_date;
    if (!s.next_date) $("#run-btn").textContent = "Усі дні оброблено";
  } catch (e) { $("#date-chip").textContent = "API недоступне"; $("#live-dot").classList.add("off"); $("#live-txt").textContent = "OFFLINE"; }
  renderNav();
}

// ---------------------------------------------------------------- Dashboard
const HEALTH = { ok: ["low", "Норма"], attention: ["medium", "Увага"], warning: ["high", "Потрібна перевірка"], critical: ["critical", "Критично"] };

function sldNodes(site, devs, s) {
  const of = (pred) => devs.filter(pred);
  const worst = (list) => list.filter((d) => d.latest).sort((a, b) => b.latest.risk_pct - a.latest.risk_pct)[0];
  const node = (id, name, list, m1, m2, link) => {
    const w = worst(list);
    const tel = list.some((d) => d.has_telemetry);
    const b = w ? badge(w.latest.band) : tel ? `<span class="badge b-info">Вимірювання</span>` : `<span class="badge b-none">Без телеметрії</span>`;
    const warn = w && w.latest.risk_pct >= prefs.threshold;
    return `<a class="sld-node ${warn ? "warn" : ""} ${tel ? "" : "off"}" ${link ? `href="${link}"` : ""} style="color:inherit;text-decoration:none">
      <div class="sld-head"><span class="sld-id">${esc(id)}</span>${b}</div>
      <div class="sld-name">${esc(name)}</div><div class="sld-metrics"><span>${m1}</span><span>${m2}</span></div></a>`;
  };
  const link = (lbl) => `<div class="sld-link"><div class="sld-line"></div>${lbl}</div>`;
  const alarms = (list) => list.filter((d) => d.latest && d.latest.risk_pct >= prefs.threshold).length;
  const maxR = (list) => { const w = worst(list); return w ? `${fmt(w.latest.risk_pct)}%` : "—"; };
  if (site === "LAB") {
    const str = of((d) => d.site === "LAB" && d.type === "pv_string"), arr = of((d) => d.id === "LAB-ARRAY-01");
    return [
      node("LAB-STR-1..2", "Стрінги панелей (8 модулів)", str, `макс. ризик ${maxR(str)}`, `тривог ${alarms(str)}`, `#/prediction/${worst(str)?.id || "LAB-STR-1"}`), link("DC"),
      node("LAB-ARRAY-01", "PV-масив, 16 модулів", arr, `ризик ${maxR(arr)}`, `E ${fmt(s.energy_kwh.LAB, 1)} кВт·год`, "#/prediction/LAB-ARRAY-01"), link("DC"),
      node("LAB-JB-01", "З'єднувальні комірки", of((d) => d.id === "LAB-JB-01"), "датчиків немає", "план збору", "#/equipment/LAB-JB-01"), link("DC"),
      node("LAB-INV-01", "Інвертор стенду", of((d) => d.id === "LAB-INV-01"), "датчиків немає", "план збору", "#/equipment/LAB-INV-01"),
    ].join("");
  }
  const ws = of((d) => d.id === `${site}-WS-01`), inv = of((d) => d.site === site && d.type === "inverter"), tr = of((d) => d.id === `${site}-TR-01`);
  const gen = s.generation.filter((g) => g.site === site), peak = gen.reduce((m, g) => Math.max(m, g.kw), 0);
  return [
    node(`${site}-WS-01`, "Метеостанція: радіація, T модуля", ws, "радіація", "T повітря/модуля", `#/equipment/${site}-WS-01`), link("дані"),
    node(`${site}-INV-01..22`, "Інвертори парку (22 шт.)", inv, `макс. індекс ${maxR(inv)}`, `тривог ${alarms(inv)}`, `#/prediction/${worst(inv)?.id || `${site}-INV-01`}`), link("AC"),
    node(`${site}-TR-01`, "Трансформаторна підстанція", tr, "датчиків немає", "план збору", `#/equipment/${site}-TR-01`), link("DC Σ"),
    node("Генерація", "Сумарна DC-генерація за добу", inv, `${fmt((s.energy_kwh[site] || 0) / 1000, 0)} МВт·год`, `пік ${fmt(peak / 1000, 1)} МВт`, `#/analytics/${site}`),
  ].join("");
}

function planItems(devs) {
  return devs.filter((d) => d.latest && d.latest.risk_pct >= prefs.threshold).sort((a, b) => b.latest.risk_pct - a.latest.risk_pct);
}

async function viewDashboard(v) {
  const [s, devs] = await Promise.all([api("/summary"), api("/devices")]);
  state.summary = s; state.devices = devs;
  if (!s.for_date) { v.innerHTML = `<div class="card empty">Немає оброблених днів. Натисніть «Запустити щоденний аналіз».</div>`; return; }
  const health = HEALTH[s.station_health] || ["none", "—"];
  const normal = s.bands.low, pctNorm = s.devices_scored ? (100 * normal) / s.devices_scored : 0;
  const plan = planItems(devs), day = s.for_date, done = prefs.plan[day] || {};
  const favs = devs.filter((d) => isFav(d.id));
  const site0 = ["P1", "P2", "LAB"].includes(prefs.site) ? prefs.site : "P1";
  v.innerHTML = `
  ${prefs.name ? `<div class="dim">Вітаємо, <b style="color:${C.ink}">${esc(prefs.name)}</b> · ${esc(prefs.role)} · ваш поріг уваги: <b style="color:${C.ink}">${prefs.threshold}%</b> (<a href="#/cabinet">змінити</a>)</div>` : ""}
  <div class="quick show-mob">
    <button type="button" class="q" id="q-plan"><b>${plan.length}</b><span>Мій план</span></button>
    <a class="q ${s.bands.critical ? "q-red" : ""}" href="#/history/critical"><b>${s.bands.critical}</b><span>Критичні</span></a>
    <a class="q" href="#/equipment/fav"><b>${favs.length}</b><span>★ Обрані</span></a>
    <button type="button" class="q" id="q-search"><b>⌕</b><span>Пошук</span></button>
  </div>
  <div class="grid kpis">
    ${kpi("Загальний стан станції", badge(health[0], health[1]), `${fmt(pctNorm, 1)}%`, "у нормі (низький ризик)", `<b>${normal} з ${s.devices_scored}</b>`)}
    ${kpi("Кількість обладнання", `<span class="tag mono">3 майданчики</span>`, `${s.devices_total} <small>вузли</small>`, "з телеметрією", `<b>${s.devices_monitored}</b>`)}
    ${kpi("Середній ризик", badge(bandOf(s.mean_risk)), `${fmt(s.mean_risk)}%`, "епізодів несправн. (LAB)", `<b>${s.fault_events}</b>`)}
    ${kpi("Попередження та критичні", s.potential_faults ? badge("critical", "Увага") : badge("low", "Норма"), `<span style="color:${C.band.high}">${s.bands.high}</span> / <span style="color:${C.band.critical}">${s.bands.critical}</span>`, `<span style="color:var(--orange-tx);font-weight:600">${s.bands.high} високий</span>`, `<span style="color:var(--red-tx);font-weight:600">${s.bands.critical} критичний</span>`)}
  </div>
  <div class="card">${head("Однолінійна мнемосхема станції", "Натисніть на вузол, щоб відкрити прогноз або телеметрію. Червона смуга — ризик вище вашого порогу.",
    `<div class="seg" id="sld-site">${["P1", "P2", "LAB"].map((k) => `<button data-s="${k}" class="${k === site0 ? "on" : ""}">${SITE_SHORT[k]}</button>`).join("")}</div>`)}
    <div class="sld" id="sld"></div></div>
  <div class="grid g2">
    <div class="card">${head("Добовий графік генерації потужності", "Фактична сумарна DC-потужність за останній оброблений день", `<span class="tag mono" id="gen-peak"></span>`)}<div id="ch-gen" class="chart"></div></div>
    <div class="card" id="plan-card">${head(`Мій план на ${esc(day)}`, `Пристрої з ризиком ≥ ${prefs.threshold}% (ваш поріг). Позначайте перевірені.`, `<span class="tag mono" id="plan-count"></span>`)}
      <div class="mini-list" id="plan">${plan.length ? plan.slice(0, 8).map((d) => `<label class="task ${done[d.id] ? "done" : ""}"><input type="checkbox" data-plan="${esc(d.id)}" ${done[d.id] ? "checked" : ""}>
        <span class="t-body"><span class="t-title mono">${esc(d.id)}</span> <span class="dim">${esc(TYPE_UA[d.type] || d.type)}</span><br><span class="mini-reason">${esc(FAULT_UA[d.latest.fault_type] || d.latest.fault_type)}</span></span>
        ${badge(d.latest.band, `${fmt(d.latest.risk_pct)}%`)}<a href="#/prediction/${esc(d.id)}" title="Відкрити прогноз">→</a></label>`).join("") : `<div class="empty">Немає пристроїв вище вашого порогу ✓</div>`}
      ${plan.length > 8 ? `<a href="#/history" class="dim">… ще ${plan.length - 8} у журналі попереджень</a>` : ""}</div>
      ${favs.length ? `<h3 style="margin-top:14px">Мої обрані</h3><div class="chips">${favs.map((d) => `<a class="chip" href="#/prediction/${esc(d.id)}">★ ${esc(d.id)} ${d.latest ? badge(d.latest.band, `${fmt(d.latest.risk_pct)}%`) : ""}</a>`).join("")}</div>`
        : `<div class="note">☆ Додавайте пристрої в обрані зірочкою — вони з'являться тут.</div>`}
    </div>
  </div>
  <div class="grid g2">
    <div class="card">${head("Контроль вузлів станції", "Обладнання з найвищим ризиком. Натисніть, щоб побачити причину.", `<span class="tag mono">LAB — класифікатор · P1/P2 — аномалії</span>`)}
      <div class="mini-list">${s.top_risk.map((p) => `<a class="mini" href="#/prediction/${esc(p.device_id)}"><div class="mini-top"><span><b class="mono">${esc(p.device_id)}</b> <span class="dim">${esc(SITE_SHORT[p.site] || p.site)}</span></span>${badge(p.band, `${BAND_UA[p.band]} · ${fmt(p.risk_pct)}%`)}</div>
        <div class="mini-reason">${esc(FAULT_UA[p.fault_type] || p.fault_type)} — ${esc(KIND_UA[p.score_kind] || p.score_kind)}</div></a>`).join("")}</div></div>
    <div class="card">${head("Розподіл рівнів ризику", `${s.devices_scored} оцінених пристроїв`)}<div id="ch-bands" class="chart short"></div>
      ${head("Динаміка ризику по днях", "середній ризик, %")}<div id="ch-trend" class="chart short"></div></div>
  </div>
  <div class="card">${head("Епізоди несправностей за 24 год", "Тестова СЕС: проміжки, коли модель тримала тривогу ≥ 60%")}
    ${s.events.length ? `<div class="table-wrap"><table><thead><tr><th>Початок</th><th>Кінець</th><th>Тип</th><th>Пік ризику</th><th>Вікон (30 с)</th></tr></thead><tbody>
    ${s.events.map((e) => `<tr><td class="mono">${esc(e.start_ts.slice(11))}</td><td class="mono">${esc(e.end_ts.slice(11))}</td><td>${esc(FAULT_UA[e.fault_type] || e.fault_type)}</td><td>${badge(bandOf(e.peak_risk), `${fmt(e.peak_risk)}%`)}</td><td class="mono">${e.windows}</td></tr>`).join("")}</tbody></table></div>`
      : `<div class="empty">Епізодів не виявлено</div>`}</div>`;

  const sites = {};
  s.generation.forEach((g) => { (sites[g.site] ||= { x: [], y: [] }); sites[g.site].x.push(g.ts); sites[g.site].y.push(g.kw); });
  const draw = (k) => {
    $("#sld").innerHTML = sldNodes(k, devs, s);
    $$("#sld-site button").forEach((b) => b.classList.toggle("on", b.dataset.s === k));
    const d = sites[k] || { x: [], y: [] }, mw = k !== "LAB", ys = d.y.map((v) => (mw ? v / 1000 : v));
    const pk = ys.reduce((m, v, i) => (v > m[0] ? [v, d.x[i]] : m), [0, null]);
    $("#gen-peak").textContent = pk[1] ? `${SITE_SHORT[k]} · пік ${fmt(pk[0], 2)} ${mw ? "МВт" : "кВт"} о ${pk[1].slice(11, 16)}` : SITE_SHORT[k];
    plot("ch-gen", [line(d.x, ys, SITE_NAMES[k], C.s2, { fill: "tozeroy", fillcolor: "rgba(224,122,22,.10)", hovertemplate: `%{x|%H:%M}: %{y:.2f} ${mw ? "МВт" : "кВт"}<extra></extra>` })],
      { showlegend: false, hovermode: "closest", yaxis: { title: mw ? "МВт" : "кВт", gridcolor: C.grid, rangemode: "tozero" } });
  };
  $$("#sld-site button").forEach((b) => b.addEventListener("click", () => draw(b.dataset.s)));
  draw(site0);
  $("#q-plan").addEventListener("click", () => $("#plan-card").scrollIntoView({ behavior: "smooth", block: "start" }));
  $("#q-search").addEventListener("click", openPalette);
  $("#plan-count").textContent = `${Object.keys(done).filter((k) => done[k]).length} / ${plan.length} перевірено`;
  $$("[data-plan]").forEach((cb) => cb.addEventListener("change", () => {
    (prefs.plan[day] ||= {})[cb.dataset.plan] = cb.checked;
    if (cb.checked) prefs.ack[`${cb.dataset.plan}|${day}`] = "done";
    savePrefs(); cb.closest(".task").classList.toggle("done", cb.checked);
    if (cb.checked && navigator.vibrate) navigator.vibrate(12);
    $("#plan-count").textContent = `${Object.values(prefs.plan[day]).filter(Boolean).length} / ${plan.length} перевірено`;
  }));
  const bands = ["low", "medium", "high", "critical"];
  plot("ch-bands", [{
    type: "bar", orientation: "h", y: bands.map((b) => BAND_UA[b]), x: bands.map((b) => s.bands[b]),
    marker: { color: bands.map((b) => C.band[b]) }, text: bands.map((b) => s.bands[b]), textposition: "outside",
    hovertemplate: "%{y}: %{x} пристроїв<extra></extra>", cliponaxis: false,
  }], { hovermode: "closest", yaxis: { autorange: "reversed", gridcolor: "rgba(0,0,0,0)" }, margin: { l: 80, r: 30, t: 6, b: 26 } });
  plot("ch-trend", [line(s.risk_trend.map((t) => t.for_date), s.risk_trend.map((t) => t.mean_risk), "Середній ризик", C.s1, { mode: "lines+markers", marker: { size: 8 } })],
    { showlegend: false, yaxis: { gridcolor: C.grid, rangemode: "tozero" } });
}

// ---------------------------------------------------------------- Equipment
async function viewEquipment(v, param) {
  const devs = await api("/devices");
  state.devices = devs;
  const types = [...new Set(devs.map((d) => d.type))];
  v.innerHTML = `
  <div class="card" style="padding:12px"><div class="toolbar">
    <div class="seg" id="f-type"><button data-t="" class="on">Усі типи</button>${types.map((t) => `<button data-t="${t}">${esc(TYPE_UA[t] || t)}</button>`).join("")}<button data-t="fav">★ Обрані</button></div>
    <div class="filters">
      <select id="f-site" aria-label="Майданчик"><option value="">Усі майданчики</option>${Object.entries(SITE_SHORT).map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select>
      <select id="f-band" aria-label="Стан"><option value="">Усі стани</option>${Object.entries(BAND_UA).map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}<option value="no_telemetry">Немає телеметрії</option></select>
      <input type="search" id="f-q" placeholder="Пошук по ID або типу…" aria-label="Пошук">
      <button class="btn" id="f-csv">⇩ Експорт CSV</button></div></div>
    <div class="dim" style="margin-top:8px" id="f-count"></div></div>
  <div class="split eq">
    <div class="card scroll" style="padding:0"><table><thead><tr><th></th><th>ID</th><th>Тип обладнання</th><th>Стан</th><th>Ризик</th><th>Відхилення</th></tr></thead><tbody id="dev-rows"></tbody></table></div>
    <div id="dev-detail" class="card"><div class="empty">Оберіть пристрій зі списку</div></div>
  </div>`;
  let type = "", list = devs;
  const render = () => {
    const site = $("#f-site").value, band = $("#f-band").value, q = $("#f-q").value.trim().toLowerCase();
    list = devs.filter((d) => (!site || d.site === site) && (!type || (type === "fav" ? isFav(d.id) : d.type === type)) && (!band || d.status === band)
      && (!q || `${d.id} ${d.name} ${TYPE_UA[d.type] || ""}`.toLowerCase().includes(q)));
    $("#f-count").textContent = `Показано ${list.length} з ${devs.length} пристроїв · клік по рядку відкриває картку`;
    $("#dev-rows").innerHTML = list.map((d) => `<tr class="click ${state.selected === d.id ? "sel" : ""}" data-id="${esc(d.id)}">
      <td>${starBtn(d.id)}</td><td class="mono nowrap"><b>${esc(d.id)}</b></td><td><div><div style="font-weight:600">${esc(TYPE_UA[d.type] || d.type)}</div><div class="dim">${esc(d.name)}</div></div></td><td>${statusBadge(d)}</td>
      <td>${d.latest ? probBar(d.latest.risk_pct) : "—"}</td><td class="muted">${d.latest ? esc(FAULT_UA[d.latest.fault_type] || d.latest.fault_type) : (d.has_telemetry ? "—" : "датчики не встановлені")}</td></tr>`).join("")
      || `<tr><td colspan="6" class="empty">Нічого не знайдено</td></tr>`;
    $$("#dev-rows tr[data-id]").forEach((tr) => tr.addEventListener("click", (e) => {
      if (e.target.closest("[data-star]")) return;
      state.selected = tr.dataset.id; render(); showDevice(tr.dataset.id); openDevSheet();
    }));
  };
  $$("#f-type button").forEach((b) => b.addEventListener("click", () => { type = b.dataset.t; $$("#f-type button").forEach((x) => x.classList.toggle("on", x === b)); render(); }));
  ["#f-site", "#f-band"].forEach((s) => $(s).addEventListener("change", render));
  $("#f-q").addEventListener("input", render);
  $("#f-csv").addEventListener("click", () => downloadCSV(`solarpredict_equipment_${state.summary?.for_date || "export"}.csv`,
    [["id", "name", "type", "site", "status", "risk_pct", "deviation", "for_date", "favorite"], ...list.map((d) => [d.id, d.name, TYPE_UA[d.type] || d.type, d.site, d.status, d.latest?.risk_pct ?? "", d.latest ? FAULT_UA[d.latest.fault_type] || d.latest.fault_type : "", d.latest?.for_date ?? "", isFav(d.id) ? "так" : ""])]));
  if (param === "fav") { type = "fav"; $$("#f-type button").forEach((x) => x.classList.toggle("on", x.dataset.t === "fav")); param = null; }
  render();
  const first = param || state.selected || devs.find((d) => d.id === "LAB-ARRAY-01")?.id;
  if (first) { state.selected = first; render(); showDevice(first); if (param) openDevSheet(); }
}

async function showDevice(id) {
  const box = $("#dev-detail");
  box.innerHTML = `<div class="empty"><span class="spinner"></span></div>`;
  const r = await api(`/devices/${encodeURIComponent(id)}?days=2`);
  const d = r.device, last = r.latest, det = last?.details || {};
  const tel = r.telemetry;
  const meta = d.meta || {};
  box.innerHTML = `
    <div class="sheet-top"><span class="grab"></span><button class="btn icon" id="dv-x" aria-label="Закрити">×</button></div>
    <div style="display:flex;justify-content:space-between;gap:10px;align-items:start">
      <div><div class="mono dim">${starBtn(d.id)} ${esc(d.id)}</div><h3 style="font-size:16px;margin:4px 0">${esc(d.name)}</h3>
      <div class="muted">${esc(TYPE_UA[d.type] || d.type)} · ${esc(SITE_SHORT[d.site] || d.site)}</div></div>
      <div style="text-align:right">${last ? `<div class="big">${fmt(last.risk_pct)}%</div>${badge(last.band)}` : statusBadge({ status: d.has_telemetry ? (d.type === "weather_station" ? "telemetry_only" : "no_data") : "no_telemetry" })}</div>
    </div>
    ${meta.note ? `<div class="note">ℹ ${esc(meta.note)}</div>` : ""}
    ${last ? `<dl class="kv" style="margin-top:12px"><dt>Поточний стан</dt><dd>${esc(det.fault_type_ua || FAULT_UA[last.fault_type] || last.fault_type)}</dd>
      <dt>Вид оцінки</dt><dd>${esc(KIND_UA[last.score_kind] || last.score_kind)}</dd><dt>Дата</dt><dd>${esc(last.for_date)}</dd>
      ${det.alarm_episodes !== undefined ? `<dt>Епізодів тривоги</dt><dd>${det.alarm_episodes}</dd>` : ""}
      ${det.dc_kwh !== undefined ? `<dt>DC-енергія за день</dt><dd>${fmt(det.dc_kwh)} кВт·год</dd>` : ""}
      ${det.missing_share !== undefined ? `<dt>Відсутні дані</dt><dd>${fmt(det.missing_share * 100, 0)}%</dd>` : ""}</dl>
      <div style="margin-top:10px"><a class="btn" href="#/prediction/${esc(d.id)}">Детальний AI-прогноз →</a></div>` : ""}
    ${tel.length ? `<h3 style="margin-top:16px">Телеметрія (останні 48 год)</h3><div id="dv-p" class="chart short"></div><div id="dv-t" class="chart short"></div>` : ""}
    ${r.prediction_history.length > 1 ? `<h3>Історія ризику</h3><div id="dv-h" class="chart short"></div>` : ""}
    ${r.children.length ? `<h3>Складові</h3>${r.children.map((c) => `<a class="chip" style="margin:2px" href="#/equipment/${esc(c.id)}">${esc(c.id)}</a>`).join("")}` : ""}
    <h3 style="margin-top:14px">Моя нотатка <small>зберігається в цьому браузері</small></h3>
    <textarea id="dv-note" placeholder="Напр.: «Перевірити MC4 на стрінгу 2 під час виїзду 15.05»">${esc(prefs.notes[d.id] || "")}</textarea>
    <div style="display:flex;gap:8px;margin-top:6px"><button class="btn" id="dv-save">Зберегти нотатку</button><span class="dim" id="dv-saved"></span></div>`;
  $("#dv-x").addEventListener("click", closeDevSheet);
  $("#dv-save").addEventListener("click", () => {
    const t = $("#dv-note").value.trim();
    if (t) prefs.notes[d.id] = t; else delete prefs.notes[d.id];
    if (savePrefs()) $("#dv-saved").textContent = "Збережено ✓";
  });
  if (tel.length) {
    const x = tel.map((t) => t.ts);
    const hasV = tel.some((t) => t.voltage_v !== null);
    plot("dv-p", [line(x, tel.map((t) => t.power_kw), "Потужність, кВт", C.s2)], { showlegend: false, yaxis: { title: "кВт", gridcolor: C.grid } });
    if (hasV) {
      plot("dv-t", [line(x, tel.map((t) => t.voltage_v), "Напруга, В", C.s1)], { showlegend: false, yaxis: { title: "В", gridcolor: C.grid } });
    } else {
      plot("dv-t", [line(x, tel.map((t) => t.temperature_c), "Температура модуля, °C", C.s2), line(x, tel.map((t) => t.ambient_c), "Температура повітря, °C", C.s1)], { yaxis: { title: "°C", gridcolor: C.grid } });
    }
  }
  if (r.prediction_history.length > 1) {
    const h = r.prediction_history;
    plot("dv-h", [{ type: "bar", x: h.map((p) => p.for_date), y: h.map((p) => p.risk_pct), marker: { color: h.map((p) => C.band[p.band]) }, hovertemplate: "%{x}: %{y:.1f}%<extra></extra>" }],
      { hovermode: "closest", yaxis: { range: [0, 100], gridcolor: C.grid }, showlegend: false });
  }
}

// ---------------------------------------------------------------- AI Prediction
function gaugeSVG(v, band) {
  const pct = Math.max(0, Math.min(100, v || 0));
  const R = 70, cx = 90, cy = 95, a0 = Math.PI, a1 = Math.PI * (1 - pct / 100);
  const p = (a) => [cx + R * Math.cos(a), cy - R * Math.sin(a)];
  const [x0, y0] = p(a0), [x1, y1] = p(a1), [xe, ye] = p(0);
  return `<svg class="gauge" viewBox="0 0 180 120" role="img" aria-label="Ризик ${fmt(pct)}%">
    <path d="M${x0} ${y0} A${R} ${R} 0 0 1 ${xe} ${ye}" stroke="${C.grid}" stroke-width="14" fill="none" stroke-linecap="round"/>
    ${pct > 0 ? `<path d="M${x0} ${y0} A${R} ${R} 0 0 1 ${x1} ${y1}" stroke="${C.band[band] || C.s2}" stroke-width="14" fill="none" stroke-linecap="round"/>` : ""}
    <text x="90" y="88" text-anchor="middle" fill="${C.ink}" font-size="30" font-weight="800" font-family="JetBrains Mono, monospace">${fmt(pct, 0)}%</text>
    <text x="90" y="110" text-anchor="middle" fill="${C.ink2}" font-size="12">${BAND_UA[band] || ""}</text></svg>`;
}

async function viewPrediction(v, param) {
  const devs = state.devices || (state.devices = await api("/devices"));
  const scored = devs.filter((d) => d.latest).sort((a, b) => b.latest.risk_pct - a.latest.risk_pct);
  const id = param || state.selected || "LAB-ARRAY-01";
  const [r, model] = await Promise.all([api(`/devices/${encodeURIComponent(id)}?days=1`), api("/model")]);
  const last = r.latest, det = last?.details || {};
  const tm = model.test_metrics;
  v.innerHTML = `
  <div class="card" style="padding:12px"><div class="filters"><label class="muted" for="p-dev">Пристрій:</label>
    <select id="p-dev">${scored.map((d) => `<option value="${esc(d.id)}" ${d.id === id ? "selected" : ""}>${isFav(d.id) ? "★ " : ""}${esc(d.id)} — ${esc(d.name)} (${fmt(d.latest.risk_pct)}%)</option>`).join("")}</select>
    ${starBtn(id)}<span class="dim hide-touch">Порада: <kbd>Ctrl K</kbd> — швидкий пошук будь-якого пристрою</span></div></div>
  ${!last ? `<div class="card empty">Для цього пристрою немає прогнозів (телеметрія відсутня).</div>` : `
  <div class="grid g2e">
    <div class="card">${head(`Прогноз ризику · ${esc(id)}`, `за ${esc(last.for_date)}`, badge(last.band))}
      <div class="gauge-wrap">${gaugeSVG(last.risk_pct, last.band)}
        <div><div class="muted">Тип потенційної несправності</div><div style="font-size:19px;font-weight:700;margin:4px 0 10px">${esc(det.fault_type_ua || FAULT_UA[last.fault_type] || last.fault_type)}</div>
        ${det.affected_string ? `<div class="muted">Уражений стрінг: <b style="color:${C.ink}">${esc(det.affected_string)}</b></div>` : ""}
        <div class="muted">Оцінка: ${esc(KIND_UA[last.score_kind] || last.score_kind)}</div>
        ${det.alarm_episodes !== undefined ? `<div class="muted">Епізодів тривоги за день: <b style="color:${C.ink}">${det.alarm_episodes}</b></div>` : ""}</div></div>
      <div class="legend-inline" style="margin-top:12px">${model.risk_bands.map((b) => `<span><i style="background:${C.band[b.band]}"></i>${b.from}–${b.to}% ${esc(b.label)}</span>`).join("")}</div>
      <div class="note">Пороги — попередні інтерпретаційні. Тривога моделі = ризик ≥ 60% (score ≥ ${fmt(model.threshold, 3)}, підібрано на валідації: максимум F1 при Recall ≥ 80%).</div>
    </div>
    <div class="card">${head("Основні фактори ризику", "Що найбільше вплинуло на оцінку")}
      ${(det.factors || []).length ? det.factors.map((f) => { const w = f.contribution !== undefined ? Math.min(100, Math.abs(f.contribution) * 15) : Math.min(100, Math.abs(1 - f.value) * 100);
        return `<div class="factor"><div><div class="name">${esc(f.label)}</div><div class="bar"><span style="width:${w}%"></span></div></div><div class="val">значення ${fmt(f.value, 3)}${f.contribution !== undefined ? `<br>внесок +${fmt(f.contribution, 2)}` : ""}</div></div>`; }).join("")
        : `<div class="muted">Суттєвих факторів ризику не виявлено.</div>`}
      <h3 style="margin-top:14px">Рекомендації щодо перевірки</h3>
      <ul class="recs">${(det.recommendations || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
    </div>
  </div>`}
  <div class="grid g2">
    <div class="card">${head("Ризик протягом дня", esc(id))}<div id="p-intraday" class="chart"></div></div>
    <div class="card">${head("Якість моделі", "Тестові дні, не бачені під час навчання")}
      <dl class="kv"><dt>Модель</dt><dd>${esc(model.binary_model)} (v${esc(model.version)})</dd>
      <dt>Recall (вікна)</dt><dd><b>${fmt(tm.recall * 100, 1)}%</b></dd><dt>Precision</dt><dd>${fmt(tm.precision * 100, 1)}%</dd>
      <dt>F1</dt><dd>${fmt(tm.f1, 3)}</dd><dt>ROC-AUC / PR-AUC</dt><dd>${fmt(tm.roc_auc, 3)} / ${fmt(tm.pr_auc, 3)}</dd>
      <dt>Виявлено епізодів</dt><dd><b>${tm.events.episodes_detected} з ${tm.events.episodes}</b> (95% ДІ ${fmt(tm.events.event_recall_95ci[0] * 100, 0)}–100%)</dd>
      <dt>Хибні тривоги</dt><dd>${fmt(tm.events.false_alarms_per_daylight_hour, 2)} / год світлового дня</dd></dl>
      <div class="note">${esc(model.risk_score_note)}</div></div>
  </div>
  <div class="card" style="padding:0">${`<div style="padding:16px 16px 0">${head("Прогнозування відмов обладнання (0–100%)", "Усі оцінені пристрої, від найвищого ризику. Клік — детальний прогноз.")}</div>`}
    <div class="table-wrap"><table><thead><tr><th></th><th>ID</th><th>Тип обладнання</th><th>Ризик</th><th>Рівень</th><th>Причина</th></tr></thead><tbody>
    ${scored.map((d) => `<tr class="click ${d.id === id ? "sel" : ""}" onclick="location.hash='#/prediction/${esc(d.id)}'"><td>${starBtn(d.id)}</td><td class="mono"><b>${esc(d.id)}</b></td><td>${esc(TYPE_UA[d.type] || d.type)}</td><td>${probBar(d.latest.risk_pct)}</td><td>${badge(d.latest.band)}</td><td class="muted">${esc(FAULT_UA[d.latest.fault_type] || d.latest.fault_type)}</td></tr>`).join("")}
    </tbody></table></div></div>
  <div class="card">${head("Історія прогнозів", esc(id))}
    <div class="table-wrap"><table><thead><tr><th>Дата</th><th>Ризик</th><th>Рівень</th><th>Тип</th><th>Вид оцінки</th></tr></thead><tbody>
    ${r.prediction_history.slice().reverse().map((p) => `<tr><td class="mono">${esc(p.for_date)}</td><td class="mono"><b>${fmt(p.risk_pct)}%</b></td><td>${badge(p.band)}</td><td>${esc(FAULT_UA[p.fault_type] || p.fault_type)}</td><td class="muted">${esc(KIND_UA[p.score_kind] || p.score_kind)}</td></tr>`).join("")}
    </tbody></table></div></div>`;
  $("#p-dev")?.addEventListener("change", (e) => { state.selected = e.target.value; location.hash = `#/prediction/${encodeURIComponent(e.target.value)}`; });
  const tel = r.telemetry.filter((t) => t.risk_pct !== null);
  if (tel.length) {
    plot("p-intraday", [
      { x: tel.map((t) => t.ts), y: tel.map((t) => t.risk_pct), type: "bar", name: "Ризик, %", marker: { color: tel.map((t) => C.band[bandOf(t.risk_pct)]) }, hovertemplate: "%{x}<br>%{y:.1f}%<extra></extra>" },
    ], { hovermode: "closest", showlegend: false, yaxis: { range: [0, 100], title: "%", gridcolor: C.grid }, bargap: 0 });
  } else { $("#p-intraday").innerHTML = `<div class="empty">Немає внутрішньоденних оцінок</div>`; }
}

// ---------------------------------------------------------------- Analytics
async function viewAnalytics(v, param) {
  const site = param || "LAB";
  v.innerHTML = `<div class="card" style="padding:12px"><div class="toolbar"><div class="seg" id="a-site">${["LAB", "P1", "P2"].map((s) => `<button data-s="${s}" class="${s === site ? "on" : ""}">${SITE_NAMES[s]}</button>`).join("")}</div>
    <select id="a-days" aria-label="Період"><option value="3">3 дні</option><option value="7" selected>7 днів</option><option value="14">14 днів</option><option value="34">Весь період</option></select></div></div><div id="a-body" class="view"><div class="card empty"><span class="spinner"></span></div></div>`;
  const load = async () => {
    const days = $("#a-days").value;
    const a = await api(`/analytics?site=${site}&days=${days}`);
    const b = $("#a-body");
    if (!a.telemetry) { b.innerHTML = `<div class="card empty">Немає даних</div>`; return; }
    const isLab = site === "LAB";
    b.innerHTML = `
    <div class="grid g2e"><div class="card">${head("Генерація електроенергії", isLab ? "DC, кВт" : "DC на інвертор, кВт (середнє за год; одиниці — за карткою датасету)")}<div id="a-gen" class="chart"></div></div>
    <div class="card">${head("Температурний профіль", "°C")}<div id="a-temp" class="chart"></div></div></div>
    <div class="grid g2e">
      <div class="card">${head(isLab ? "Напруга стрінгів DC" : "ККД перетворення DC→AC", isLab ? "В" : "AC / DC")}<div id="a-volt" class="chart"></div></div>
      <div class="card">${head(isLab ? "Струм стрінгів DC" : "Сонячна радіація", isLab ? "А" : "кВт/м²")}<div id="a-cur" class="chart"></div></div></div>
    <div class="grid g3">
      <div class="card">${head("Історія аномалій", "пристроїв з відхиленням, по днях")}<div id="a-anom" class="chart short"></div></div>
      <div class="card">${head("Порівняння обладнання", "середній ризик за період")}<div id="a-comp" class="chart short"></div></div>
      <div class="card">${head("Динаміка ризику", "пристрій × день")}<div id="a-heat" class="chart short"></div></div></div>
    ${isLab ? `<div class="card">${head("Журнал епізодів несправностей", "Тестова СЕС")}<div class="table-wrap"><table><thead><tr><th>Дата</th><th>Початок</th><th>Кінець</th><th>Тип</th><th>Пік ризику</th></tr></thead><tbody>
      ${a.events.slice(-40).reverse().map((e) => `<tr><td class="mono">${esc(e.for_date)}</td><td class="mono">${esc(e.start_ts.slice(11))}</td><td class="mono">${esc(e.end_ts.slice(11))}</td><td>${esc(FAULT_UA[e.fault_type] || e.fault_type)}</td><td>${badge(bandOf(e.peak_risk), `${fmt(e.peak_risk)}%`)}</td></tr>`).join("") || `<tr><td colspan="5" class="empty">Епізодів немає</td></tr>`}</tbody></table></div></div>` : ""}`;
    const by = (dev, key) => { const t = a.telemetry.filter((r) => r.device_id === dev); return [t.map((r) => r.ts), t.map((r) => r[key])]; };
    if (isLab) {
      const [x, y] = by("LAB-ARRAY-01", "power_kw");
      plot("a-gen", [line(x, y, "PV-масив", C.s2, { fill: "tozeroy", fillcolor: "rgba(224,122,22,.10)" })], { showlegend: false });
      const [xt, yt] = by("LAB-ARRAY-01", "temperature_c");
      plot("a-temp", [line(xt, yt, "Температура модуля", C.s2)], { showlegend: false });
      plot("a-volt", [line(...by("LAB-STR-1", "voltage_v"), "Стрінг 1", C.s1), line(...by("LAB-STR-2", "voltage_v"), "Стрінг 2", C.s2)]);
      plot("a-cur", [line(...by("LAB-STR-1", "current_a"), "Стрінг 1", C.s1), line(...by("LAB-STR-2", "current_a"), "Стрінг 2", C.s2)]);
    } else {
      const agg = (key) => { const m = {}; a.telemetry.forEach((r) => { if (r[key] === null) return; (m[r.ts] ||= []).push(r[key]); });
        const xs = Object.keys(m).sort(); return [xs, xs.map((k) => m[k].reduce((s, v) => s + v, 0) / m[k].length)]; };
      const worst = a.comparison[0]?.device_id;
      const w = (key) => { const t = a.telemetry.filter((r) => r.device_id === worst); return [t.map((r) => r.ts), t.map((r) => r[key])]; };
      plot("a-gen", [line(...agg("power_kw"), "Середнє по парку", C.s1), line(...w("power_kw"), `${worst} (найвищий ризик)`, C.s2)]);
      plot("a-temp", [line(...agg("temperature_c"), "Модуль", C.s2), line(...agg("ambient_c"), "Повітря", C.s1)]);
      plot("a-volt", [line(...agg("efficiency"), "Середнє по парку", C.s1), line(...w("efficiency"), worst, C.s2)], { yaxis: { gridcolor: C.grid, tickformat: ".1%" } });
      plot("a-cur", [line(...agg("irradiance"), "Радіація", C.s2)], { showlegend: false });
      $("#a-volt").insertAdjacentHTML("afterend", `<div class="note">Напруга та струм інверторів у відкритому датасеті відсутні — лише DC/AC-потужність. Див. архітектуру збору даних у docs/DATA_COLLECTION.md.</div>`);
    }
    plot("a-anom", [{ type: "bar", x: a.anomaly_history.map((r) => r.for_date), y: a.anomaly_history.map((r) => r.n), marker: { color: C.band.high }, hovertemplate: "%{x}: %{y}<extra></extra>" }], { hovermode: "closest", showlegend: false });
    const comp = a.comparison.slice(0, 12);
    plot("a-comp", [{ type: "bar", orientation: "h", y: comp.map((c) => c.device_id), x: comp.map((c) => c.mean_risk), marker: { color: C.s1 }, hovertemplate: "%{y}: %{x:.1f}%<extra></extra>" }],
      { hovermode: "closest", showlegend: false, yaxis: { autorange: "reversed", gridcolor: "rgba(0,0,0,0)" }, margin: { l: 92, r: 10, t: 6, b: 30 } });
    const devsH = [...new Set(a.risk.map((r) => r.device_id))], dates = [...new Set(a.risk.map((r) => r.for_date))];
    const z = devsH.map((d) => dates.map((dt) => a.risk.find((r) => r.device_id === d && r.for_date === dt)?.risk_pct ?? null));
    plot("a-heat", [{ type: "heatmap", x: dates, y: devsH, z, zmin: 0, zmax: 100, colorscale: [[0, "#f1f5f9"], [0.3, "#fde68a"], [0.6, "#f97316"], [1, "#b91c1c"]], hovertemplate: "%{y}<br>%{x}: %{z:.1f}%<extra></extra>", colorbar: { thickness: 8, tickfont: { color: C.ink2 } } }],
      { hovermode: "closest", margin: { l: 92, r: 10, t: 6, b: 40 }, yaxis: { gridcolor: "rgba(0,0,0,0)", tickfont: { size: 9 } } });
  };
  $$("#a-site button").forEach((bt) => bt.addEventListener("click", () => { location.hash = `#/analytics/${bt.dataset.s}`; }));
  $("#a-days").addEventListener("change", load);
  await load();
}

// ---------------------------------------------------------------- Alert history (user statuses)
async function viewHistory(v, param) {
  const [preds, evs] = await Promise.all([api("/predictions?min_risk=30&source=daily_pipeline&limit=3000"), api("/events?limit=500")]);
  const evCount = {};
  evs.forEach((e) => { const k = `${e.device_id}|${e.for_date}`; evCount[k] = (evCount[k] || 0) + 1; });
  const rows = preds.map((p) => ({ ...p, key: `${p.device_id}|${p.for_date}`, episodes: evCount[`${p.device_id}|${p.for_date}`] || 0 }));
  const st = (r) => prefs.ack[r.key] || "new";
  v.innerHTML = `
  <div class="card" style="padding:12px"><div class="toolbar"><div class="filters">
    <select id="h-band" aria-label="Рівень"><option value="">Усі рівні ризику</option><option value="critical">Критичний</option><option value="high">Високий</option><option value="medium">Середній</option><option value="mine">≥ мого порогу (${prefs.threshold}%)</option></select>
    <select id="h-site" aria-label="Майданчик"><option value="">Усі майданчики</option>${Object.entries(SITE_SHORT).map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select>
    <select id="h-st" aria-label="Статус"><option value="">Усі статуси</option>${Object.entries(ACK).map(([k, [n]]) => `<option value="${k}">${n}</option>`).join("")}</select>
    <input type="search" id="h-q" placeholder="Пошук пристрою…" aria-label="Пошук"><span class="tag mono" id="h-count"></span></div>
    <button class="btn dark" id="h-csv">⇩ Експорт CSV</button></div></div>
  <div class="card" style="padding:0"><div class="table-wrap"><table><thead><tr><th>Дата</th><th>Обладнання</th><th>Рівень ризику</th><th>Причина</th><th>Епізодів</th><th>Статус</th></tr></thead><tbody id="h-rows"></tbody></table></div></div>
  <div class="note">Журнал формується з щоденних прогнозів (ризик ≥ 30%). Статус перевірки ви ставите самі — він зберігається у вашому кабінеті в цьому браузері. Позначки «перевірено» з плану на головній потрапляють сюди автоматично.</div>`;
  let list = rows;
  const render = () => {
    const band = $("#h-band").value, site = $("#h-site").value, sv = $("#h-st").value, q = $("#h-q").value.trim().toLowerCase();
    list = rows.filter((r) => (!band || (band === "mine" ? r.risk_pct >= prefs.threshold : r.band === band)) && (!site || r.site === site) && (!sv || st(r) === sv) && (!q || `${r.device_id} ${r.name || ""}`.toLowerCase().includes(q)));
    $("#h-count").textContent = `Записів: ${list.length}`;
    $("#h-rows").innerHTML = list.slice(0, 400).map((r) => `<tr><td class="mono">${esc(r.for_date)}</td><td><a href="#/prediction/${esc(r.device_id)}"><b class="mono">${esc(r.device_id)}</b></a> <span class="dim">${esc(TYPE_UA[r.type] || r.type || "")}</span></td>
      <td>${badge(r.band, `${BAND_UA[r.band]} · ${fmt(r.risk_pct)}%`)}</td><td class="muted">${esc(FAULT_UA[r.fault_type] || r.fault_type)}</td><td class="mono">${r.episodes || "—"}</td>
      <td><select data-ack="${esc(r.key)}" aria-label="Статус">${Object.entries(ACK).map(([k, [n]]) => `<option value="${k}" ${st(r) === k ? "selected" : ""}>${n}</option>`).join("")}</select></td></tr>`).join("")
      || `<tr><td colspan="6" class="empty">Немає записів за цими фільтрами</td></tr>`;
    if (list.length > 400) $("#h-rows").insertAdjacentHTML("beforeend", `<tr><td colspan="6" class="dim">Показано перші 400 з ${list.length}. Звузьте фільтр або експортуйте CSV.</td></tr>`);
    $$("[data-ack]").forEach((s) => s.addEventListener("change", () => { prefs.ack[s.dataset.ack] = s.value; savePrefs(); toast(`Статус: ${ACK[s.value][0]}`); }));
  };
  if (["critical", "high", "medium", "mine"].includes(param)) $("#h-band").value = param;
  ["#h-band", "#h-site", "#h-st"].forEach((s) => $(s).addEventListener("change", render));
  $("#h-q").addEventListener("input", render);
  $("#h-csv").addEventListener("click", () => downloadCSV(`solarpredict_alerts_${state.summary?.for_date || "export"}.csv`,
    [["date", "device_id", "type", "site", "risk_pct", "band", "reason", "episodes", "status"], ...list.map((r) => [r.for_date, r.device_id, TYPE_UA[r.type] || r.type, r.site, r.risk_pct, BAND_UA[r.band], FAULT_UA[r.fault_type] || r.fault_type, r.episodes, ACK[st(r)][0]])]));
  render();
}

// ---------------------------------------------------------------- Upload
async function viewUpload(v) {
  v.innerHTML = `
  <div class="grid g2">
    <div class="card">${head("Завантажити CSV з телеметрією", "Сервіс сам визначить формат і поверне ризик, тип несправності та графік")}
      <div class="drop" id="drop"><div style="font-size:30px">⇪</div><b>Перетягніть CSV сюди</b> або натисніть, щоб обрати файл<div class="dim" style="margin-top:6px">до 25 МБ</div>
        <input type="file" id="file" accept=".csv" hidden></div>
      <div class="filters" style="margin-top:12px"><label class="muted" for="u-kind">Схема:</label>
        <select id="u-kind"><option value="auto">Автовизначення</option><option value="string">Стрінги (DC, 1 Гц)</option><option value="inverter">Інвертори (15 хв)</option></select>
        <label class="muted" for="u-plant">Модель парку:</label><select id="u-plant"><option value="1">Plant 1</option><option value="2">Plant 2</option></select></div>
    </div>
    <div class="card">${head("Формати та приклади")}
      <div class="muted"><b style="color:${C.ink}">Стрінги:</b> <span class="mono">vdc1, vdc2, idc1, idc2, irr, pvt</span> — 1 рядок/с, ≥ 30 рядків</div>
      <div class="muted" style="margin-top:6px"><b style="color:${C.ink}">Інвертори:</b> <span class="mono">DATE_TIME, SOURCE_KEY, DC_POWER, AC_POWER, IRRADIATION, MODULE_TEMPERATURE, AMBIENT_TEMPERATURE</span></div>
      <h3 style="margin-top:14px">Приклади (реальні фрагменти датасету Lazzaretti)</h3>
      <div style="display:flex;flex-direction:column;gap:6px">
        <a href="/samples/string_faults_day12.csv" download>string_faults_day12.csv — фрагмент з несправностями</a>
        <a href="/samples/string_normal_day5.csv" download>string_normal_day5.csv — нормальна робота</a>
        <a href="/samples/string_mixed_day14_test.csv" download>string_mixed_day14_test.csv — тестовий день</a></div></div>
  </div>
  <div id="u-result"></div>
  <div class="card">${head("Історія завантажень")}<div id="u-hist" class="table-wrap"></div></div>`;
  const drop = $("#drop"), file = $("#file");
  drop.addEventListener("click", () => file.click());
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); if (e.dataTransfer.files[0]) send(e.dataTransfer.files[0]); });
  file.addEventListener("change", () => file.files[0] && send(file.files[0]));
  const hist = async () => {
    const u = await api("/uploads?limit=20");
    $("#u-hist").innerHTML = u.length ? `<table><thead><tr><th>#</th><th>Файл</th><th>Час</th><th>Рядків</th><th>Схема</th><th>Ризик</th></tr></thead><tbody>${u.map((x) => `<tr><td class="mono">${x.id}</td><td>${esc(x.filename)}</td><td class="mono">${esc(x.created_at)}</td><td class="mono">${x.rows}</td><td>${esc(x.schema)}</td><td>${badge(x.summary?.band, `${fmt(x.summary?.risk_pct)}%`)}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">Ще немає завантажень</div>`;
  };
  async function send(f) {
    const out = $("#u-result");
    out.innerHTML = `<div class="card empty"><span class="spinner"></span> Аналіз «${esc(f.name)}»…</div>`;
    const fd = new FormData(); fd.append("file", f);
    try {
      const r = await api(`/upload?kind=${$("#u-kind").value}&plant=${$("#u-plant").value}`, { method: "POST", body: fd });
      const s = r.summary;
      out.innerHTML = `<div class="grid g2"><div class="card">${head("Результат аналізу", `${esc(f.name)} · ${r.rows} рядків · схема «${esc(r.schema)}»`, badge(s.band))}
        <div class="gauge-wrap">${gaugeSVG(s.risk_pct, s.band)}<div>
          <div class="muted">Тип</div><div style="font-size:18px;font-weight:700;margin:4px 0 8px">${esc(s.fault_type_ua || FAULT_UA[s.fault_type] || s.fault_type)}</div>
          ${r.schema === "string" ? `<div class="muted">Вікон 30 с: ${r.windows} (денних ${r.windows_daylight}) · епізодів тривоги: <b style="color:${C.ink}">${s.alarm_episodes}</b></div>
          <div class="muted">Типи у вікнах: ${Object.entries(r.fault_type_counts || {}).map(([k, n]) => `${esc(FAULT_UA[k] || k)} ${n}`).join(" · ")}</div>` :
          `<div class="muted">Інверторів: ${r.inverters} · аномальних інтервалів: ${fmt(s.anomalous_interval_share * 100, 1)}%</div>`}</div></div>
        ${(s.recommendations || []).length ? `<h3 style="margin-top:12px">Рекомендації</h3><ul class="recs">${s.recommendations.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}</div>
        <div class="card">${head(r.schema === "string" ? "Ризик по вікнах 30 с" : "Інвертори з найвищим індексом аномалії")}<div id="u-chart" class="chart"></div></div></div>`;
      if (r.schema === "string") {
        const sr = r.series.filter((p) => p.risk_pct !== null);
        plot("u-chart", [{ type: "bar", x: sr.map((p) => p.t_start_s / 60), y: sr.map((p) => p.risk_pct), marker: { color: sr.map((p) => C.band[p.band] || C.s1) }, hovertemplate: "хв %{x:.1f}: %{y:.1f}%<extra></extra>", name: "Ризик" }],
          { hovermode: "closest", showlegend: false, xaxis: { title: "хвилини від початку файлу", gridcolor: C.grid }, yaxis: { range: [0, 100], gridcolor: C.grid }, bargap: 0 });
      } else {
        const top = r.inverters_daily.slice(0, 12);
        plot("u-chart", [{ type: "bar", orientation: "h", y: top.map((i) => `${i.inverter_id.slice(0, 8)} ${i.date.slice(5)}`), x: top.map((i) => i.risk_pct), marker: { color: top.map((i) => C.band[i.band]) }, hovertemplate: "%{y}: %{x:.1f}<extra></extra>" }],
          { hovermode: "closest", showlegend: false, yaxis: { autorange: "reversed", gridcolor: "rgba(0,0,0,0)" }, margin: { l: 110, r: 10, t: 6, b: 30 } });
      }
      toast("Аналіз завершено, результат збережено в базі");
      hist();
    } catch (e) { out.innerHTML = `<div class="card" style="border-color:${C.band.critical}"><b>Помилка:</b> ${esc(e.message)}</div>`; toast(e.message, true); }
  }
  hist();
}

// ---------------------------------------------------------------- Reports
async function viewReports(v, param) {
  const list = await api("/reports");
  const runs = await api("/pipeline/runs?limit=10");
  const sel = param ? Number(param) : list[0]?.id;
  v.innerHTML = `
  <div class="split">
    <div class="card">${head("Щоденні звіти", "Формуються автоматично після кожного щоденного аналізу", `<button class="btn" id="gen">↻ Сформувати звіт за останній день</button>`)}
      <div class="table-wrap"><table><thead><tr><th>Дата</th><th>Перевірено</th><th>Аномалій</th><th>Високий ризик</th></tr></thead><tbody>
      ${list.map((r) => `<tr class="click ${r.id === sel ? "sel" : ""}" onclick="location.hash='#/reports/${r.id}'"><td class="mono">${esc(r.report_date)}</td><td class="mono">${r.devices_checked}</td><td class="mono">${r.anomalies_detected}</td><td>${r.high_risk ? badge("high", r.high_risk) : badge("low", 0)}</td></tr>`).join("")}</tbody></table></div>
      <h3 style="margin-top:18px">Журнал запусків аналізу</h3>
      <div class="table-wrap"><table><thead><tr><th>#</th><th>Дата даних</th><th>Запуск</th><th>Тригер</th><th>Статус</th></tr></thead><tbody>
      ${runs.map((r) => `<tr><td class="mono">${r.id}</td><td class="mono">${esc(r.for_date)}</td><td class="mono">${esc(r.started_at)}</td><td>${esc(r.trigger)}</td><td>${r.status === "ok" ? badge("low", "ok") : badge("critical", r.status)}</td></tr>`).join("")}</tbody></table></div></div>
    <div class="card" id="rep"><div class="empty">Оберіть звіт</div></div>
  </div>`;
  $("#gen").addEventListener("click", async () => { try { const r = await api("/reports/generate", { method: "POST" }); toast(`Звіт за ${r.report_date} сформовано`); location.hash = `#/reports/${r.id}`; route(); } catch (e) { toast(e.message, true); } });
  if (!sel) return;
  const r = await api(`/reports/${sel}`);
  const p = r.payload;
  $("#rep").innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:10px"><div><div class="dim">Щоденний звіт</div><h3 style="font-size:20px;margin:4px 0" class="mono">${esc(p.date)}</h3></div>
      <div class="no-print" style="display:flex;gap:8px"><a class="btn" href="/reports/${r.id}/markdown" target="_blank">Markdown</a><button class="btn" onclick="window.print()">Друк / PDF</button></div></div>
    <div class="grid kpis" style="margin:12px 0">
      ${kpi("Перевірено", "", p.devices_checked, "пристроїв", "")}${kpi("Аномалій", "", p.anomalies_detected, "за день", "")}
      ${kpi("Епізодів (LAB)", "", p.fault_events_lab, "тестова СЕС", "")}${kpi("Високий ризик", "", `<span style="color:${p.high_risk_devices.length ? C.band.high : C.ink}">${p.high_risk_devices.length}</span>`, "≥ 60%", "")}</div>
    <h3>По майданчиках</h3><div class="table-wrap"><table><thead><tr><th>Майданчик</th><th>Пристроїв</th><th>Сер. ризик</th><th>Макс.</th><th>≥60%</th></tr></thead><tbody>
      ${Object.entries(p.by_site).map(([k, s]) => `<tr><td title="${esc(s.site_name)}">${esc(SITE_SHORT[k] || k)}</td><td class="mono">${s.devices_checked}</td><td class="mono">${fmt(s.mean_risk)}%</td><td class="mono">${fmt(s.max_risk)}%</td><td class="mono">${s.high_or_critical}</td></tr>`).join("")}</tbody></table></div>
    <h3 style="margin-top:14px">Обладнання з високим ризиком</h3>
    ${p.high_risk_devices.length ? `<div class="table-wrap"><table><thead><tr><th>Пристрій</th><th>Ризик</th><th>Тип</th></tr></thead><tbody>${p.high_risk_devices.map((h) => `<tr class="click" onclick="location.hash='#/prediction/${esc(h.device_id)}'"><td class="mono">${esc(h.device_id)}</td><td>${badge(h.band, `${fmt(h.risk_pct)}%`)}</td><td>${esc(FAULT_UA[h.fault_type] || h.fault_type)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="muted">Немає</div>`}
    <h3 style="margin-top:14px">Рекомендації</h3><ul class="recs">${p.recommendations.map((x) => `<li><b class="mono">${esc(x.device_id)}</b>: ${esc(x.recommendation)}</li>`).join("") || "<li>Дій не потрібно</li>"}</ul>
    <div class="note">${esc(p.disclaimer)}</div>`;
}

// ---------------------------------------------------------------- User cabinet
async function viewCabinet(v) {
  const devs = state.devices || (state.devices = await api("/devices").catch(() => []));
  const ackVals = Object.values(prefs.ack);
  const planDone = Object.values(prefs.plan).reduce((n, d) => n + Object.values(d).filter(Boolean).length, 0);
  const notes = Object.entries(prefs.notes);
  v.innerHTML = `
  <div class="grid kpis">
    ${kpi("Обрані пристрої", "", prefs.favorites.length, "у списку «★»", "")}
    ${kpi("Перевірено з плану", "", planDone, "позначок «перевірено»", "")}
    ${kpi("Опрацьовано попереджень", "", ackVals.filter((x) => x !== "new").length, "хибних тривог", `<b>${ackVals.filter((x) => x === "false").length}</b>`)}
    ${kpi("Мій поріг уваги", badge(bandOf(prefs.threshold)), `${prefs.threshold}%`, "типово", "<b>60%</b>")}
  </div>
  <div class="grid g2e">
    <div class="card">${head("Профіль", "Як до вас звертатися і що показувати першим")}
      <div style="display:flex;gap:14px;align-items:center;margin-bottom:14px"><div class="avatar" id="c-av">${esc(initials(prefs.name))}</div>
        <div><b style="font-size:15px">${esc(prefs.name || "Гість")}</b><div class="dim">${esc(prefs.role)}</div></div></div>
      <div class="field"><label for="c-name">Ім'я та прізвище</label><input type="text" id="c-name" maxlength="60" value="${esc(prefs.name)}" placeholder="Напр.: Олена Коваль"></div>
      <div class="field"><label for="c-role">Роль</label><select id="c-role">${ROLES.map((r) => `<option ${r === prefs.role ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></div>
      <div class="field"><label for="c-site">Мій майданчик (відкривається першим на мнемосхемі)</label><select id="c-site">${["P1", "P2", "LAB"].map((k) => `<option value="${k}" ${k === prefs.site ? "selected" : ""}>${SITE_NAMES[k]}</option>`).join("")}</select></div>
      <button class="btn accent" id="c-save">Зберегти профіль</button>
    </div>
    <div class="card">${head("Пороги та сповіщення", "Особисті налаштування уваги — модель і її пороги не змінюються")}
      <div class="field"><div class="lbl"><span>Мій поріг уваги (план на сьогодні, червоні вузли)</span><span class="mono" id="c-thr-v">${prefs.threshold}%</span></div>
        <input type="range" id="c-thr" min="30" max="90" step="5" value="${prefs.threshold}"></div>
      <div class="note" style="margin:-4px 0 12px">Тривога моделі завжди = ризик ≥ 60% (підібрано на валідації). Ваш поріг лише вирішує, що потрапляє у ваш план і журнал «≥ мого порогу».</div>
      <div class="field"><div class="lbl"><span>Щільність світлої підкладки поверх фото СЕС</span><span class="mono" id="c-tint-v">${Math.round(prefs.tint * 100)}%</span></div>
        <input type="range" id="c-tint" min="0.55" max="0.97" step="0.01" value="${prefs.tint}"></div>
      <div class="field"><span class="lbl">Фото вашої СЕС на фоні</span>
        <div class="filters"><label class="btn" for="c-photo">🖼 Обрати фото</label><input type="file" id="c-photo" accept="image/*" hidden>
        <button class="btn" id="c-photo-x" ${prefs.photo ? "" : "disabled"}>Прибрати фото</button></div></div>
      <label class="check"><input type="checkbox" id="c-help" ${prefs.helpSeen ? "" : "checked"}> Показати довідку для новачків при наступному відкритті</label>
      <label class="check"><input type="checkbox" id="c-banner" ${prefs.bannerHidden ? "" : "checked"}> Показувати плашку про походження даних</label>
    </div>
  </div>
  <div class="grid g2e">
    <div class="card">${head("Мої обрані пристрої", "Додаються зірочкою ☆ у таблицях і прогнозі")}
      ${prefs.favorites.length ? `<div class="chips">${prefs.favorites.map((id) => { const d = devs.find((x) => x.id === id);
        return `<span class="chip"><a href="#/prediction/${esc(id)}">${esc(id)}</a>${d?.latest ? badge(d.latest.band, `${fmt(d.latest.risk_pct)}%`) : ""}${starBtn(id)}</span>`; }).join("")}</div>`
        : `<div class="empty">Поки порожньо. Відкрийте «Моніторинг обладнання» і натисніть ☆ біля пристрою.</div>`}</div>
    <div class="card">${head("Мої нотатки", "Нотатки до пристроїв з картки обладнання")}
      ${notes.length ? `<div class="mini-list">${notes.map(([id, t]) => `<a class="mini" href="#/equipment/${esc(id)}"><div class="mini-top"><b class="mono">${esc(id)}</b><span class="dim">відкрити →</span></div><div class="mini-reason">${esc(t)}</div></a>`).join("")}</div>`
        : `<div class="empty">Нотаток ще немає. Додайте їх у картці пристрою.</div>`}</div>
  </div>
  <div class="card install-card">${head("Додаток на телефоні", "Встановіть SolarPredict як застосунок: окрема іконка, повний екран, останні дані доступні без інтернету")}
    <div class="install-hero"><img src="static/icons/icon-192.png" alt="" width="56" height="56"><div>
      <b data-install-state>${isStandalone() ? "Ви вже у встановленому додатку ✓" : installEvt ? "Готово до встановлення" : isIOS() ? "iPhone / iPad: через Safari → «Поділитися» → «На екран „Додому“»" : "Android / ПК: кнопка нижче або меню браузера"}</b>
      <div class="muted">Працює на Android, iPhone і комп'ютері. Нічого не завантажується з магазинів застосунків.</div></div>
      <button class="btn primary" id="c-install" ${isStandalone() ? "disabled" : ""}>📱 Встановити</button></div></div>
  <div class="card">${head("Мої дані", "Кабінет зберігається лише в цьому браузері (localStorage) — без пароля й сервера")}
    <div class="filters"><button class="btn" id="c-exp">⇩ Експорт кабінету (JSON)</button><label class="btn" for="c-imp">⇧ Імпорт</label><input type="file" id="c-imp" accept="application/json,.json" hidden>
      <button class="btn" id="c-reset" style="color:var(--red-tx)">Скинути кабінет</button></div>
    <div class="note">Щоб перенести налаштування на інший комп'ютер — експортуйте файл і імпортуйте його там. Вхід з паролем і спільні командні акаунти потребують серверної авторизації — це в плані розвитку.</div></div>`;

  $("#c-save").addEventListener("click", () => {
    prefs.name = $("#c-name").value.trim(); prefs.role = $("#c-role").value; prefs.site = $("#c-site").value;
    if (savePrefs()) { toast("Профіль збережено"); route(); }
  });
  $("#c-thr").addEventListener("input", (e) => { $("#c-thr-v").textContent = `${e.target.value}%`; });
  $("#c-thr").addEventListener("change", (e) => { prefs.threshold = Number(e.target.value); savePrefs(); toast(`Мій поріг уваги: ${prefs.threshold}%`); });
  $("#c-tint").addEventListener("input", (e) => { prefs.tint = Number(e.target.value); $("#c-tint-v").textContent = `${Math.round(prefs.tint * 100)}%`; applyLook(); });
  $("#c-tint").addEventListener("change", savePrefs);
  $("#c-help").addEventListener("change", (e) => { prefs.helpSeen = !e.target.checked; savePrefs(); });
  $("#c-install").addEventListener("click", installApp);
  $("#c-banner").addEventListener("change", (e) => { prefs.bannerHidden = !e.target.checked; savePrefs(); toast("Застосується після оновлення сторінки"); });
  $("#c-photo").addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const cv = document.createElement("canvas"); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
      cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
      const old = prefs.photo; prefs.photo = cv.toDataURL("image/jpeg", 0.8);
      if (savePrefs()) { applyLook(); toast("Фото СЕС встановлено як фон"); route(); } else { prefs.photo = old; }
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => toast("Не вдалося прочитати зображення", true);
    img.src = URL.createObjectURL(f);
  });
  $("#c-photo-x").addEventListener("click", () => { prefs.photo = null; savePrefs(); applyLook(); route(); });
  $("#c-exp").addEventListener("click", () => {
    try {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify({ ...prefs, photo: null }, null, 2)], { type: "application/json" }));
      a.download = "solarpredict_cabinet.json"; document.body.appendChild(a); a.click(); a.remove();
    } catch { toast("Браузер заблокував завантаження файлу", true); }
  });
  $("#c-imp").addEventListener("change", async (e) => {
    try {
      const d = JSON.parse(await e.target.files[0].text());
      if (typeof d !== "object" || !d) throw new Error();
      for (const k of Object.keys(DEFAULT_PREFS)) if (k in d && k !== "photo") prefs[k] = d[k];
      prefs.threshold = Math.min(90, Math.max(30, Number(prefs.threshold) || 60));
      if (!Array.isArray(prefs.favorites)) prefs.favorites = [];
      savePrefs(); applyLook(); toast("Кабінет імпортовано"); route();
    } catch { toast("Це не файл кабінету SolarPredict", true); }
  });
  $("#c-reset").addEventListener("click", () => {
    if ($("#c-reset").dataset.sure !== "1") { $("#c-reset").dataset.sure = "1"; $("#c-reset").textContent = "Натисніть ще раз, щоб підтвердити"; return; }
    Object.keys(prefs).forEach((k) => delete prefs[k]); Object.assign(prefs, structuredClone(DEFAULT_PREFS), { helpSeen: true });
    savePrefs(); applyLook(); toast("Кабінет скинуто"); route();
  });
}

// ---------------------------------------------------------------- search palette (Ctrl+K)
let palItems = [], palSel = 0;
async function openPalette() {
  $("#pal-bg").classList.add("open");
  $("#pal-input").value = ""; $("#pal-input").focus();
  if (!state.devices) { try { state.devices = await api("/devices"); } catch { state.devices = []; } }
  renderPalette();
}
function closePalette() { $("#pal-bg").classList.remove("open"); }
function renderPalette() {
  const q = $("#pal-input").value.trim().toLowerCase();
  const pages = Object.entries(ROUTES).map(([k, r]) => ({ href: `#/${k}`, title: r[0], sub: "Розділ", right: "" }));
  const devs = (state.devices || []).map((d) => ({ href: d.latest ? `#/prediction/${d.id}` : `#/equipment/${d.id}`, title: d.id, sub: `${TYPE_UA[d.type] || d.type} · ${d.name}`, right: d.latest ? badge(d.latest.band, `${fmt(d.latest.risk_pct)}%`) : "", fav: isFav(d.id) }));
  palItems = [...pages, ...devs].filter((i) => !q || `${i.title} ${i.sub}`.toLowerCase().includes(q))
    .sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0)).slice(0, 30);
  palSel = Math.min(palSel, Math.max(0, palItems.length - 1));
  $("#pal-list").innerHTML = palItems.map((i, k) => `<div class="pal-item ${k === palSel ? "on" : ""}" data-k="${k}"><div><b class="${i.sub === "Розділ" ? "" : "mono"}">${i.fav ? "★ " : ""}${esc(i.title)}</b> <span class="dim">${esc(i.sub)}</span></div>${i.right}</div>`).join("")
    || `<div class="empty">Нічого не знайдено</div>`;
  $$(".pal-item").forEach((el) => el.addEventListener("click", () => { location.hash = palItems[+el.dataset.k].href; closePalette(); }));
}
$("#pal-input").addEventListener("input", () => { palSel = 0; renderPalette(); });
$("#pal-input").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { palSel = Math.min(palItems.length - 1, palSel + 1); renderPalette(); e.preventDefault(); }
  if (e.key === "ArrowUp") { palSel = Math.max(0, palSel - 1); renderPalette(); e.preventDefault(); }
  if (e.key === "Enter" && palItems[palSel]) { location.hash = palItems[palSel].href; closePalette(); }
});
$("#pal-bg").addEventListener("click", (e) => { if (e.target.id === "pal-bg") closePalette(); });
$("#search-btn").addEventListener("click", openPalette);

// ---------------------------------------------------------------- help
const HELP = [
  ["Головна панель", "Стан станції, мнемосхема (клік по вузлу — деталі), графік генерації і «Мій план на сьогодні» — пристрої вище вашого порогу. Ставте галочку, коли перевірили."],
  ["Моніторинг обладнання", "Усі 53 пристрої. Фільтри зверху, ☆ — додати в обрані, клік по рядку — картка з графіками і вашою нотаткою."],
  ["Прогноз відмов", "Ризик 0–100%, тип несправності, чому модель так вирішила і що перевірити. 60% і вище — тривога моделі. Це індекс ризику, а не ймовірність поломки."],
  ["Аналітика", "Графіки генерації, температури, напруги/струму, аномалій і теплова карта ризику. Оберіть майданчик і період."],
  ["Історія попереджень", "Журнал усіх підвищених ризиків. Ставте статус «В роботі», «Перевірено» або «Хибна тривога» та вивантажуйте CSV."],
  ["Завантаження даних", "Перетягніть CSV — сервіс сам визначить формат і поверне ризик."],
  ["Звіти", "Щоденний підсумок: скільки перевірено, що знайдено, що робити. Можна роздрукувати в PDF."],
  ["Кабінет", "Ваше ім'я, роль, особистий поріг уваги, обрані, нотатки та фото вашої СЕС на фоні."],
];
function openHelp() {
  $("#help-body").innerHTML = HELP.map(([t, d], i) => `<div class="help-step"><b class="n">${i + 1}</b><div><b>${esc(t)}</b><div class="muted">${esc(d)}</div></div></div>`).join("")
    + (isTouch() ? `<div class="note"><b>На телефоні:</b> нижнє меню — головні розділи, «Ще» — решта, пошук і встановлення додатку. У таблицях кожен рядок — картка; натисніть на пристрій, щоб відкрити деталі знизу. Графіки: торкніться, щоб побачити значення.</div>` : "")
    + `<div class="note"><b>Гарячі клавіші:</b> <kbd>Ctrl</kbd>+<kbd>K</kbd> або <kbd>/</kbd> — пошук · <kbd>1</kbd>–<kbd>8</kbd> — розділи · <kbd>?</kbd> — ця довідка · <kbd>Esc</kbd> — закрити.</div>
       <div class="note">Дані — відкриті датасети (Lazzaretti 2020, Kaggle), не телеметрія KNESS.</div>`;
  $("#help-bg").classList.add("open");
  prefs.helpSeen = true; savePrefs();
}
const closeHelp = () => $("#help-bg").classList.remove("open");
$("#help-x").addEventListener("click", closeHelp);
$("#help-bg").addEventListener("click", (e) => { if (e.target.id === "help-bg") closeHelp(); });
$("#help-link").addEventListener("click", (e) => { e.preventDefault(); openHelp(); });

document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "");
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); return; }
  if (e.key === "Escape") { closePalette(); closeHelp(); closeMore(); closeDevSheet(); return; }
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "/") { e.preventDefault(); openPalette(); }
  else if (e.key === "?") openHelp();
  else if (/^[1-8]$/.test(e.key)) location.hash = `#/${Object.keys(ROUTES)[+e.key - 1]}`;
});

// ---------------------------------------------------------------- boot
$("#run-btn").addEventListener("click", async (e) => {
  const b = e.currentTarget; b.disabled = true; const t = b.innerHTML; b.innerHTML = `<span class="spinner"></span> Аналіз…`;
  try {
    const r = await api("/pipeline/run", { method: "POST" });
    toast(r.status === "ok" ? `Оброблено ${r.for_date}: ${r.predictions} прогнозів, високий ризик — ${r.high_risk}` : r.message);
    state.devices = null;
    await refreshHeader(); await route();
  } catch (err) { toast(err.message, true); }
  b.innerHTML = t; await refreshHeader();
});
$("#burger").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
$("#search-ico").addEventListener("click", openPalette);
$("#more-x").addEventListener("click", closeMore);
$("#more-bg").addEventListener("click", (e) => { if (e.target.id === "more-bg") closeMore(); });
$("#sheet-bg").addEventListener("click", closeDevSheet);
$("#banner-x").addEventListener("click", (e) => { e.stopPropagation(); prefs.bannerHidden = true; savePrefs(); $("#banner").remove(); });
$("#banner").addEventListener("click", () => $("#banner").classList.toggle("expanded"));
if (prefs.bannerHidden) $("#banner").remove();
// swipe down on a bottom sheet's handle closes it
document.addEventListener("touchstart", (e) => {
  const sheet = e.target.closest(".sheet-open, .modal-bg.sheet.open .modal");
  if (!sheet || sheet.scrollTop > 0) return;
  const y0 = e.touches[0].clientY;
  const end = (ev) => { if (ev.changedTouches[0].clientY - y0 > 90) { closeDevSheet(); closeMore(); closeHelp(); } };
  document.addEventListener("touchend", end, { once: true });
}, { passive: true });
if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  navigator.serviceWorker.register("sw.js").catch(() => { /* not allowed here (e.g. sandboxed viewer) — site still works */ });
}
setNet(navigator.onLine);
window.addEventListener("hashchange", route);
window.addEventListener("load", async () => {
  applyLook(); renderNav();
  await refreshHeader(); await route();
  if (!prefs.helpSeen) openHelp();
});
