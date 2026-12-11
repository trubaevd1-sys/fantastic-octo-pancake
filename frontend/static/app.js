/* SolarPredict AI — single-page dashboard (vanilla JS + Plotly). */
"use strict";

const C = {
  ink: "#e8eef7", ink2: "#9fb0c8", ink3: "#6f819c", grid: "#243352", surface: "#0f1a2e",
  s1: "#338ced", s2: "#00a888", s3: "#e76624", s4: "#9887ef", s5: "#d28e05",
  band: { low: "#0aac23", medium: "#fbb315", high: "#f18a59", critical: "#dc3c3d" },
};
const SITE_COLORS = { LAB: C.s2, P1: C.s1, P2: C.s3 };
const SITE_NAMES = { LAB: "Тестова СЕС (2 стрінги)", P1: "Plant 1 (22 інв.)", P2: "Plant 2 (22 інв.)" };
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

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (v, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? "—" : Number(v).toLocaleString("uk-UA", { maximumFractionDigits: d, minimumFractionDigits: 0 }));
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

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

function badge(band, text) {
  const b = band && BAND_UA[band] ? band : "none";
  return `<span class="badge b-${b}">${esc(text ?? BAND_UA[band] ?? "—")}</span>`;
}
function statusBadge(d) {
  if (d.status === "no_telemetry") return `<span class="badge b-none">Немає телеметрії</span>`;
  if (d.status === "telemetry_only") return `<span class="badge b-info">Лише вимірювання</span>`;
  if (d.status === "no_data") return `<span class="badge b-none">Немає даних</span>`;
  return badge(d.status);
}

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
    hoverlabel: { bgcolor: "#14223b", bordercolor: C.grid, font: { color: C.ink } },
  }, extra);
}
const PCFG = { displaylogo: false, responsive: true, modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d"] };
function plot(id, data, lay = {}) {
  const el = document.getElementById(id);
  if (!el || !window.Plotly) return;
  Plotly.react(el, data, layout(lay), PCFG);
}
function line(x, y, name, color, extra = {}) {
  return Object.assign({ x, y, name, type: "scatter", mode: "lines", line: { color, width: 2 } }, extra);
}

// ---------------------------------------------------------------- state & router
const state = { summary: null, devices: null, selected: null };
const ROUTES = {
  dashboard: ["Dashboard", "Загальний стан електростанції за останній оброблений день", viewDashboard],
  equipment: ["Обладнання", "Реєстр пристроїв, стан, телеметрія та історія показників", viewEquipment],
  prediction: ["AI Prediction", "Ризик несправності, тип, фактори впливу та рекомендації", viewPrediction],
  analytics: ["Аналітика", "Генерація, температура, напруга, струм, аномалії та динаміка ризику", viewAnalytics],
  upload: ["Завантаження даних", "Завантажте CSV з телеметрією та отримайте аналіз", viewUpload],
  reports: ["Звіти", "Щоденні звіти: перевірені пристрої, аномалії, ризики, рекомендації", viewReports],
};

async function route() {
  const [name, param] = (location.hash.replace(/^#\//, "") || "dashboard").split("/");
  const r = ROUTES[name] || ROUTES.dashboard;
  $$("nav a").forEach((a) => a.classList.toggle("active", a.dataset.route === (ROUTES[name] ? name : "dashboard")));
  $("#page-title").textContent = r[0];
  $("#page-sub").textContent = r[1];
  $("#sidebar").classList.remove("open");
  const v = $("#view");
  v.innerHTML = `<div class="empty"><span class="spinner"></span> Завантаження…</div>`;
  try { await r[2](v, param ? decodeURIComponent(param) : null); }
  catch (e) { v.innerHTML = `<div class="card empty">Помилка: ${esc(e.message)}</div>`; }
}

async function refreshHeader() {
  try {
    const h = await api("/health");
    $("#ver").textContent = `v${h.version} · днів оброблено: ${h.processed_days}`;
    const s = await api("/summary");
    state.summary = s;
    $("#date-chip").textContent = s.for_date ? `Дані за ${s.for_date}` : "Немає даних";
    $("#run-btn").disabled = !s.next_date;
    if (!s.next_date) $("#run-btn").textContent = "Усі дні оброблено";
  } catch (e) { $("#date-chip").textContent = "API недоступне"; }
}

// ---------------------------------------------------------------- Dashboard
async function viewDashboard(v) {
  const s = await api("/summary");
  state.summary = s;
  if (!s.for_date) { v.innerHTML = `<div class="card empty">Немає оброблених днів. Натисніть «Запустити щоденний аналіз».</div>`; return; }
  const health = { ok: ["low", "Норма"], attention: ["medium", "Увага"], warning: ["high", "Потрібна перевірка"], critical: ["critical", "Критично"] }[s.station_health];
  v.innerHTML = `
  <div class="grid kpis">
    <div class="card kpi accent"><div class="label">Стан електростанції</div><div class="value" style="font-size:22px;margin-top:10px">${badge(health[0], health[1])}</div><div class="hint">за ${esc(s.for_date)}</div></div>
    <div class="card kpi"><div class="label">Пристроїв під контролем</div><div class="value">${s.devices_monitored}</div><div class="hint">з ${s.devices_total} у реєстрі · оцінено ${s.devices_scored}</div></div>
    <div class="card kpi"><div class="label">Потенційні несправності</div><div class="value" style="color:${s.potential_faults ? C.band.high : C.ink}">${s.potential_faults}</div><div class="hint">ризик ≥ 60%</div></div>
    <div class="card kpi"><div class="label">Середній ризик</div><div class="value">${fmt(s.mean_risk)}%</div><div class="hint">усі оцінені пристрої</div></div>
    <div class="card kpi"><div class="label">Епізоди несправностей</div><div class="value">${s.fault_events}</div><div class="hint">тестова СЕС, за 24 год</div></div>
    <div class="card kpi"><div class="label">Генерація за 24 год, DC</div><div class="value">${fmt((s.energy_kwh.P1 || 0) / 1000 + (s.energy_kwh.P2 || 0) / 1000, 0)}<span style="font-size:15px;color:${C.ink2}"> МВт·год</span></div><div class="hint">P1 ${fmt((s.energy_kwh.P1 || 0) / 1000, 0)} · P2 ${fmt((s.energy_kwh.P2 || 0) / 1000, 0)} МВт·год · LAB ${fmt(s.energy_kwh.LAB, 1)} кВт·год</div></div>
  </div>
  <div class="grid g2" style="margin-top:16px">
    <div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><h3>Графік генерації за 24 години <small>сумарна DC-потужність</small></h3>
      <div class="seg" id="gen-site">${["P1", "P2", "LAB"].map((k, i) => `<button data-s="${k}" class="${i === 0 ? "on" : ""}">${SITE_NAMES[k]}</button>`).join("")}</div></div><div id="ch-gen" class="chart"></div></div>
    <div class="card"><h3>Розподіл рівнів ризику</h3><div id="ch-bands" class="chart"></div></div>
  </div>
  <div class="grid g2" style="margin-top:16px">
    <div class="card"><h3>Обладнання з найвищим ризиком</h3>
      <table><thead><tr><th>ID</th><th>Майданчик</th><th>Тип відхилення</th><th>Ризик</th><th>Рівень</th></tr></thead>
      <tbody>${s.top_risk.map((p) => `<tr class="click" onclick="location.hash='#/prediction/${esc(p.device_id)}'">
        <td class="mono">${esc(p.device_id)}</td><td>${esc(p.site)}</td><td>${esc(FAULT_UA[p.fault_type] || p.fault_type)}</td>
        <td><b>${fmt(p.risk_pct)}%</b></td><td>${badge(p.band)}</td></tr>`).join("")}</tbody></table>
      <div class="note">LAB — ризик несправності з класифікатора (є мітки). P1/P2 — індекс аномалії без міток відмов.</div>
    </div>
    <div class="card"><h3>Динаміка ризику по днях <small>середній ризик, %</small></h3><div id="ch-trend" class="chart short"></div>
      <h3 style="margin-top:6px">Пристрої з ризиком ≥ 60%</h3><div id="ch-high" class="chart short"></div></div>
  </div>
  <div class="card" style="margin-top:16px"><h3>Епізоди несправностей за 24 год <small>тестова СЕС</small></h3>
    ${s.events.length ? `<table><thead><tr><th>Початок</th><th>Кінець</th><th>Тип</th><th>Пік ризику</th><th>Вікон (30 с)</th></tr></thead><tbody>
    ${s.events.map((e) => `<tr><td class="mono">${esc(e.start_ts.slice(11))}</td><td class="mono">${esc(e.end_ts.slice(11))}</td><td>${esc(FAULT_UA[e.fault_type] || e.fault_type)}</td><td>${fmt(e.peak_risk)}%</td><td>${e.windows}</td></tr>`).join("")}</tbody></table>`
      : `<div class="empty">Епізодів не виявлено</div>`}
  </div>`;

  const sites = {};
  s.generation.forEach((g) => { (sites[g.site] ||= { x: [], y: [] }); sites[g.site].x.push(g.ts); sites[g.site].y.push(g.kw); });
  const drawGen = (k) => {
    const d = sites[k] || { x: [], y: [] }, mw = k !== "LAB";
    plot("ch-gen", [line(d.x, d.y.map((v) => (mw ? v / 1000 : v)), SITE_NAMES[k], SITE_COLORS[k], { fill: "tozeroy", fillcolor: "rgba(51,140,237,.08)" })],
      { showlegend: false, yaxis: { title: mw ? "МВт" : "кВт", gridcolor: C.grid } });
    $$("#gen-site button").forEach((b) => b.classList.toggle("on", b.dataset.s === k));
  };
  $$("#gen-site button").forEach((b) => b.addEventListener("click", () => drawGen(b.dataset.s)));
  drawGen("P1");
  const bands = ["low", "medium", "high", "critical"];
  plot("ch-bands", [{
    type: "bar", orientation: "h", y: bands.map((b) => BAND_UA[b]), x: bands.map((b) => s.bands[b]),
    marker: { color: bands.map((b) => C.band[b]) }, text: bands.map((b) => s.bands[b]), textposition: "outside",
    hovertemplate: "%{y}: %{x} пристроїв<extra></extra>", cliponaxis: false,
  }], { hovermode: "closest", yaxis: { autorange: "reversed", gridcolor: "rgba(0,0,0,0)" }, margin: { l: 90, r: 30, t: 10, b: 30 } });
  plot("ch-trend", [line(s.risk_trend.map((t) => t.for_date), s.risk_trend.map((t) => t.mean_risk), "Середній ризик", C.s1, { mode: "lines+markers", marker: { size: 8 } })],
    { showlegend: false, yaxis: { gridcolor: C.grid, rangemode: "tozero" } });
  plot("ch-high", [{ type: "bar", x: s.risk_trend.map((t) => t.for_date), y: s.risk_trend.map((t) => t.high), marker: { color: C.band.high }, name: "≥60%", hovertemplate: "%{x}: %{y}<extra></extra>" }],
    { showlegend: false, hovermode: "closest", bargap: 0.25 });
}

// ---------------------------------------------------------------- Equipment
async function viewEquipment(v, param) {
  const devs = await api("/devices");
  state.devices = devs;
  v.innerHTML = `
  <div class="filters">
    <select id="f-site"><option value="">Усі майданчики</option><option value="LAB">Тестова СЕС</option><option value="P1">Plant 1</option><option value="P2">Plant 2</option></select>
    <select id="f-type"><option value="">Усі типи</option>${Object.entries(TYPE_UA).map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select>
    <select id="f-band"><option value="">Будь-який стан</option>${Object.entries(BAND_UA).map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}<option value="no_telemetry">Немає телеметрії</option></select>
    <span class="dim" id="f-count"></span>
  </div>
  <div class="split eq">
    <div class="card scroll" style="padding:12px"><table><thead><tr><th>ID</th><th>Тип</th><th>Майданчик</th><th>Стан</th><th>Ризик</th><th>Відхилення</th></tr></thead><tbody id="dev-rows"></tbody></table></div>
    <div id="dev-detail" class="card"><div class="empty">Оберіть пристрій зі списку</div></div>
  </div>`;
  const render = () => {
    const site = $("#f-site").value, type = $("#f-type").value, band = $("#f-band").value;
    const list = devs.filter((d) => (!site || d.site === site) && (!type || d.type === type) && (!band || d.status === band));
    $("#f-count").textContent = `${list.length} пристроїв`;
    $("#dev-rows").innerHTML = list.map((d) => `<tr class="click ${state.selected === d.id ? "sel" : ""}" data-id="${esc(d.id)}">
      <td class="mono nowrap">${esc(d.id)}</td><td>${esc(TYPE_UA[d.type] || d.type)}</td><td>${esc(d.site)}</td><td>${statusBadge(d)}</td>
      <td>${d.latest ? `<b>${fmt(d.latest.risk_pct)}%</b>` : "—"}</td><td class="muted">${d.latest ? esc(FAULT_UA[d.latest.fault_type] || d.latest.fault_type) : (d.has_telemetry ? "—" : "датчики не встановлені")}</td></tr>`).join("");
    $$("#dev-rows tr").forEach((tr) => tr.addEventListener("click", () => { state.selected = tr.dataset.id; render(); showDevice(tr.dataset.id); }));
  };
  ["#f-site", "#f-type", "#f-band"].forEach((s) => $(s).addEventListener("change", render));
  render();
  const first = param || state.selected || devs.find((d) => d.id === "LAB-ARRAY-01")?.id;
  if (first) { state.selected = first; render(); showDevice(first); }
}

async function showDevice(id) {
  const box = $("#dev-detail");
  box.innerHTML = `<div class="empty"><span class="spinner"></span></div>`;
  const r = await api(`/devices/${encodeURIComponent(id)}?days=2`);
  const d = r.device, last = r.latest, det = last?.details || {};
  const tel = r.telemetry;
  const meta = d.meta || {};
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;gap:10px;align-items:start">
      <div><div class="mono dim">${esc(d.id)}</div><h3 style="font-size:17px;margin:4px 0">${esc(d.name)}</h3>
      <div class="muted">${esc(TYPE_UA[d.type] || d.type)} · майданчик ${esc(d.site)}</div></div>
      <div style="text-align:right">${last ? `<div class="big">${fmt(last.risk_pct)}%</div>${badge(last.band)}` : statusBadge({ status: d.has_telemetry ? (d.type === "weather_station" ? "telemetry_only" : "no_data") : "no_telemetry" })}</div>
    </div>
    ${meta.note ? `<div class="note">ℹ ${esc(meta.note)}</div>` : ""}
    ${last ? `<dl class="kv" style="margin-top:12px"><dt>Поточний стан</dt><dd>${esc(det.fault_type_ua || FAULT_UA[last.fault_type] || last.fault_type)}</dd>
      <dt>Вид оцінки</dt><dd>${esc(KIND_UA[last.score_kind] || last.score_kind)}</dd><dt>Дата</dt><dd>${esc(last.for_date)}</dd>
      ${det.alarm_episodes !== undefined ? `<dt>Епізодів тривоги</dt><dd>${det.alarm_episodes}</dd>` : ""}
      ${det.dc_kwh !== undefined ? `<dt>DC-енергія за день</dt><dd>${fmt(det.dc_kwh)} кВт·год</dd>` : ""}
      ${det.missing_share !== undefined ? `<dt>Відсутні дані</dt><dd>${fmt(det.missing_share * 100, 0)}%</dd>` : ""}</dl>
      <div style="margin-top:10px"><a href="#/prediction/${esc(d.id)}">Детальний AI-прогноз →</a></div>` : ""}
    ${tel.length ? `<h3 style="margin-top:16px">Телеметрія (останні 48 год)</h3><div id="dv-p" class="chart short"></div><div id="dv-t" class="chart short"></div>` : ""}
    ${r.prediction_history.length > 1 ? `<h3>Історія ризику</h3><div id="dv-h" class="chart short"></div>` : ""}
    ${r.children.length ? `<h3>Складові</h3>${r.children.map((c) => `<a class="badge b-info" style="margin:2px" href="#/equipment/${esc(c.id)}">${esc(c.id)}</a>`).join("")}` : ""}`;
  if (tel.length) {
    const x = tel.map((t) => t.ts);
    const hasV = tel.some((t) => t.voltage_v !== null);
    const traces = [line(x, tel.map((t) => t.power_kw), "Потужність, кВт", C.s1)];
    plot("dv-p", traces, { yaxis: { title: "кВт", gridcolor: C.grid } });
    if (hasV) {
      plot("dv-t", [line(x, tel.map((t) => t.voltage_v), "Напруга, В", C.s2)], { yaxis: { title: "В", gridcolor: C.grid } });
    } else {
      plot("dv-t", [line(x, tel.map((t) => t.temperature_c), "Температура модуля, °C", C.s3), line(x, tel.map((t) => t.ambient_c), "Температура повітря, °C", C.s1)], { yaxis: { title: "°C", gridcolor: C.grid } });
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
    <text x="90" y="88" text-anchor="middle" fill="${C.ink}" font-size="30" font-weight="800">${fmt(pct, 0)}%</text>
    <text x="90" y="110" text-anchor="middle" fill="${C.ink2}" font-size="12">${BAND_UA[band] || ""}</text></svg>`;
}

async function viewPrediction(v, param) {
  const devs = state.devices || (state.devices = await api("/devices"));
  const scored = devs.filter((d) => d.latest);
  const id = param || state.selected || "LAB-ARRAY-01";
  const [r, model] = await Promise.all([api(`/devices/${encodeURIComponent(id)}?days=1`), api("/model")]);
  const last = r.latest, det = last?.details || {};
  const tm = model.test_metrics;
  v.innerHTML = `
  <div class="filters"><label class="muted">Пристрій:</label>
    <select id="p-dev">${scored.map((d) => `<option value="${esc(d.id)}" ${d.id === id ? "selected" : ""}>${esc(d.id)} — ${esc(d.name)} (${fmt(d.latest.risk_pct)}%)</option>`).join("")}</select></div>
  ${!last ? `<div class="card empty">Для цього пристрою немає прогнозів (телеметрія відсутня).</div>` : `
  <div class="grid g2e">
    <div class="card"><h3>Прогноз ризику <small>${esc(last.for_date)}</small></h3>
      <div class="gauge-wrap">${gaugeSVG(last.risk_pct, last.band)}
        <div><div class="muted">Тип потенційної несправності</div><div style="font-size:20px;font-weight:700;margin:4px 0 10px">${esc(det.fault_type_ua || FAULT_UA[last.fault_type] || last.fault_type)}</div>
        ${det.affected_string ? `<div class="muted">Уражений стрінг: <b style="color:${C.ink}">${esc(det.affected_string)}</b></div>` : ""}
        <div class="muted">Оцінка: ${esc(KIND_UA[last.score_kind] || last.score_kind)}</div>
        ${det.alarm_episodes !== undefined ? `<div class="muted">Епізодів тривоги за день: <b style="color:${C.ink}">${det.alarm_episodes}</b></div>` : ""}</div></div>
      <div class="legend-inline" style="margin-top:12px">${model.risk_bands.map((b) => `<span><i style="background:${C.band[b.band]}"></i>${b.from}–${b.to}% ${esc(b.label)}</span>`).join("")}</div>
      <div class="note">Пороги — попередні інтерпретаційні. Тривога моделі = ризик ≥ 60% (score ≥ ${fmt(model.threshold, 3)}, підібрано на валідації: максимум F1 при Recall ≥ 80%).</div>
    </div>
    <div class="card"><h3>Основні фактори ризику</h3>
      ${(det.factors || []).length ? det.factors.map((f) => { const w = f.contribution !== undefined ? Math.min(100, Math.abs(f.contribution) * 15) : Math.min(100, Math.abs(1 - f.value) * 100);
        return `<div class="factor"><div><div class="name">${esc(f.label)}</div><div class="bar"><span style="width:${w}%"></span></div></div><div class="val">значення ${fmt(f.value, 3)}${f.contribution !== undefined ? `<br>внесок +${fmt(f.contribution, 2)}` : ""}</div></div>`; }).join("")
        : `<div class="muted">Суттєвих факторів ризику не виявлено.</div>`}
      <h3 style="margin-top:14px">Рекомендації щодо перевірки</h3>
      <ul class="recs">${(det.recommendations || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
    </div>
  </div>`}
  <div class="grid g2" style="margin-top:16px">
    <div class="card"><h3>Ризик протягом дня <small>${esc(id)}</small></h3><div id="p-intraday" class="chart"></div></div>
    <div class="card"><h3>Якість моделі <small>тестові дні, не бачені при навчанні</small></h3>
      <dl class="kv"><dt>Модель</dt><dd>${esc(model.binary_model)} (v${esc(model.version)})</dd>
      <dt>Recall (вікна)</dt><dd><b>${fmt(tm.recall * 100, 1)}%</b></dd><dt>Precision</dt><dd>${fmt(tm.precision * 100, 1)}%</dd>
      <dt>F1</dt><dd>${fmt(tm.f1, 3)}</dd><dt>ROC-AUC / PR-AUC</dt><dd>${fmt(tm.roc_auc, 3)} / ${fmt(tm.pr_auc, 3)}</dd>
      <dt>Виявлено епізодів</dt><dd><b>${tm.events.episodes_detected} з ${tm.events.episodes}</b> (95% ДІ ${fmt(tm.events.event_recall_95ci[0] * 100, 0)}–100%)</dd>
      <dt>Хибні тривоги</dt><dd>${fmt(tm.events.false_alarms_per_daylight_hour, 2)} / год світлового дня</dd></dl>
      <div class="note">${esc(model.risk_score_note)}</div></div>
  </div>
  <div class="card" style="margin-top:16px"><h3>Історія прогнозів</h3>
    <table><thead><tr><th>Дата</th><th>Ризик</th><th>Рівень</th><th>Тип</th><th>Вид оцінки</th></tr></thead><tbody>
    ${r.prediction_history.slice().reverse().map((p) => `<tr><td>${esc(p.for_date)}</td><td><b>${fmt(p.risk_pct)}%</b></td><td>${badge(p.band)}</td><td>${esc(FAULT_UA[p.fault_type] || p.fault_type)}</td><td class="muted">${esc(KIND_UA[p.score_kind] || p.score_kind)}</td></tr>`).join("")}
    </tbody></table></div>`;
  $("#p-dev")?.addEventListener("change", (e) => { state.selected = e.target.value; location.hash = `#/prediction/${encodeURIComponent(e.target.value)}`; });
  const tel = r.telemetry.filter((t) => t.risk_pct !== null);
  if (tel.length) {
    plot("p-intraday", [
      { x: tel.map((t) => t.ts), y: tel.map((t) => t.risk_pct), type: "bar", name: "Ризик, %", marker: { color: tel.map((t) => C.band[t.risk_pct >= 80 ? "critical" : t.risk_pct >= 60 ? "high" : t.risk_pct >= 30 ? "medium" : "low"]) }, hovertemplate: "%{x}<br>%{y:.1f}%<extra></extra>" },
    ], { hovermode: "closest", showlegend: false, yaxis: { range: [0, 100], title: "%", gridcolor: C.grid }, bargap: 0 });
  } else { $("#p-intraday").innerHTML = `<div class="empty">Немає внутрішньоденних оцінок</div>`; }
}

// ---------------------------------------------------------------- Analytics
async function viewAnalytics(v, param) {
  const site = param || "LAB";
  v.innerHTML = `<div class="filters"><div class="seg" id="a-site">${["LAB", "P1", "P2"].map((s) => `<button data-s="${s}" class="${s === site ? "on" : ""}">${SITE_NAMES[s]}</button>`).join("")}</div>
    <select id="a-days"><option value="3">3 дні</option><option value="7" selected>7 днів</option><option value="14">14 днів</option><option value="34">Весь період</option></select></div><div id="a-body"><div class="empty"><span class="spinner"></span></div></div>`;
  const load = async () => {
    const days = $("#a-days").value;
    const a = await api(`/analytics?site=${site}&days=${days}`);
    const b = $("#a-body");
    if (!a.telemetry) { b.innerHTML = `<div class="card empty">Немає даних</div>`; return; }
    const isLab = site === "LAB";
    b.innerHTML = `
    <div class="grid g2e"><div class="card"><h3>Генерація електроенергії <small>${isLab ? "DC, кВт" : "DC на інвертор, кВт (середнє за год; одиниці — за карткою датасету)"}</small></h3><div id="a-gen" class="chart"></div></div>
    <div class="card"><h3>Температура <small>°C</small></h3><div id="a-temp" class="chart"></div></div></div>
    <div class="grid g2e" style="margin-top:16px">
      <div class="card"><h3>${isLab ? "Напруга стрінгів <small>В</small>" : "ККД перетворення DC→AC"}</h3><div id="a-volt" class="chart"></div></div>
      <div class="card"><h3>${isLab ? "Струм стрінгів <small>А</small>" : "Сонячна радіація <small>кВт/м²</small>"}</h3><div id="a-cur" class="chart"></div></div></div>
    <div class="grid g3" style="margin-top:16px">
      <div class="card"><h3>Історія аномалій <small>пристроїв з відхиленням, по днях</small></h3><div id="a-anom" class="chart short"></div></div>
      <div class="card"><h3>Порівняння обладнання <small>середній ризик за період</small></h3><div id="a-comp" class="chart short"></div></div>
      <div class="card"><h3>Динаміка ризику <small>пристрій × день</small></h3><div id="a-heat" class="chart short"></div></div></div>
    ${isLab ? `<div class="card" style="margin-top:16px"><h3>Журнал епізодів несправностей</h3><table><thead><tr><th>Дата</th><th>Початок</th><th>Кінець</th><th>Тип</th><th>Пік ризику</th></tr></thead><tbody>
      ${a.events.slice(-40).reverse().map((e) => `<tr><td>${esc(e.for_date)}</td><td class="mono">${esc(e.start_ts.slice(11))}</td><td class="mono">${esc(e.end_ts.slice(11))}</td><td>${esc(FAULT_UA[e.fault_type] || e.fault_type)}</td><td>${fmt(e.peak_risk)}%</td></tr>`).join("") || `<tr><td colspan="5" class="empty">Епізодів немає</td></tr>`}</tbody></table></div>` : ""}`;
    const by = (dev, key) => { const t = a.telemetry.filter((r) => r.device_id === dev); return [t.map((r) => r.ts), t.map((r) => r[key])]; };
    if (isLab) {
      const [x, y] = by("LAB-ARRAY-01", "power_kw");
      plot("a-gen", [line(x, y, "PV-масив", C.s2, { fill: "tozeroy", fillcolor: "rgba(0,168,136,.12)" })], { showlegend: false });
      const [xt, yt] = by("LAB-ARRAY-01", "temperature_c");
      plot("a-temp", [line(xt, yt, "Температура модуля", C.s3)], { showlegend: false });
      plot("a-volt", [line(...by("LAB-STR-1", "voltage_v"), "Стрінг 1", C.s1), line(...by("LAB-STR-2", "voltage_v"), "Стрінг 2", C.s2)]);
      plot("a-cur", [line(...by("LAB-STR-1", "current_a"), "Стрінг 1", C.s1), line(...by("LAB-STR-2", "current_a"), "Стрінг 2", C.s2)]);
    } else {
      const agg = (key) => { const m = {}; a.telemetry.forEach((r) => { if (r[key] === null) return; (m[r.ts] ||= []).push(r[key]); });
        const xs = Object.keys(m).sort(); return [xs, xs.map((k) => m[k].reduce((s, v) => s + v, 0) / m[k].length)]; };
      const worst = a.comparison[0]?.device_id;
      const w = (key) => { const t = a.telemetry.filter((r) => r.device_id === worst); return [t.map((r) => r.ts), t.map((r) => r[key])]; };
      plot("a-gen", [line(...agg("power_kw"), "Середнє по парку", C.s1), line(...w("power_kw"), `${worst} (найвищий ризик)`, C.s3)]);
      plot("a-temp", [line(...agg("temperature_c"), "Модуль", C.s3), line(...agg("ambient_c"), "Повітря", C.s1)]);
      plot("a-volt", [line(...agg("efficiency"), "Середнє по парку", C.s1), line(...w("efficiency"), worst, C.s3)], { yaxis: { gridcolor: C.grid, tickformat: ".1%" } });
      plot("a-cur", [line(...agg("irradiance"), "Радіація", C.s5)], { showlegend: false });
      $("#a-volt").insertAdjacentHTML("afterend", `<div class="note">Напруга та струм інверторів у відкритому датасеті відсутні — лише DC/AC-потужність. Див. архітектуру збору даних у docs/DATA_COLLECTION.md.</div>`);
    }
    plot("a-anom", [{ type: "bar", x: a.anomaly_history.map((r) => r.for_date), y: a.anomaly_history.map((r) => r.n), marker: { color: C.band.high }, hovertemplate: "%{x}: %{y}<extra></extra>" }], { hovermode: "closest", showlegend: false });
    const comp = a.comparison.slice(0, 12);
    plot("a-comp", [{ type: "bar", orientation: "h", y: comp.map((c) => c.device_id), x: comp.map((c) => c.mean_risk), marker: { color: C.s1 }, hovertemplate: "%{y}: %{x:.1f}%<extra></extra>" }],
      { hovermode: "closest", showlegend: false, yaxis: { autorange: "reversed", gridcolor: "rgba(0,0,0,0)" }, margin: { l: 92, r: 10, t: 6, b: 30 } });
    const devsH = [...new Set(a.risk.map((r) => r.device_id))], dates = [...new Set(a.risk.map((r) => r.for_date))];
    const z = devsH.map((d) => dates.map((dt) => a.risk.find((r) => r.device_id === d && r.for_date === dt)?.risk_pct ?? null));
    plot("a-heat", [{ type: "heatmap", x: dates, y: devsH, z, zmin: 0, zmax: 100, colorscale: [[0, "#0f2a4a"], [0.3, "#1b64be"], [0.6, "#f18a59"], [1, "#dc3c3d"]], hovertemplate: "%{y}<br>%{x}: %{z:.1f}%<extra></extra>", colorbar: { thickness: 8, tickfont: { color: C.ink2 } } }],
      { hovermode: "closest", margin: { l: 92, r: 10, t: 6, b: 40 }, yaxis: { gridcolor: "rgba(0,0,0,0)", tickfont: { size: 9 } } });
  };
  $$("#a-site button").forEach((bt) => bt.addEventListener("click", () => { location.hash = `#/analytics/${bt.dataset.s}`; }));
  $("#a-days").addEventListener("change", load);
  await load();
}

// ---------------------------------------------------------------- Upload
async function viewUpload(v) {
  v.innerHTML = `
  <div class="grid g2">
    <div class="card"><h3>Завантажити CSV з телеметрією</h3>
      <div class="drop" id="drop"><div style="font-size:30px">⇪</div><b>Перетягніть CSV сюди</b> або натисніть, щоб обрати файл<div class="dim" style="margin-top:6px">до 25 МБ</div>
        <input type="file" id="file" accept=".csv" hidden></div>
      <div class="filters" style="margin-top:12px"><label class="muted">Схема:</label>
        <select id="u-kind"><option value="auto">Автовизначення</option><option value="string">Стрінги (DC, 1 Гц)</option><option value="inverter">Інвертори (15 хв)</option></select>
        <label class="muted">Модель парку:</label><select id="u-plant"><option value="1">Plant 1</option><option value="2">Plant 2</option></select></div>
    </div>
    <div class="card"><h3>Формати та приклади</h3>
      <div class="muted"><b style="color:${C.ink}">Стрінги:</b> <span class="mono">vdc1, vdc2, idc1, idc2, irr, pvt</span> — 1 рядок/с, ≥ 30 рядків</div>
      <div class="muted" style="margin-top:6px"><b style="color:${C.ink}">Інвертори:</b> <span class="mono">DATE_TIME, SOURCE_KEY, DC_POWER, AC_POWER, IRRADIATION, MODULE_TEMPERATURE, AMBIENT_TEMPERATURE</span></div>
      <h3 style="margin-top:14px">Приклади (реальні фрагменти датасету Lazzaretti)</h3>
      <div style="display:flex;flex-direction:column;gap:6px">
        <a href="/samples/string_faults_day12.csv" download>string_faults_day12.csv — фрагмент з несправностями</a>
        <a href="/samples/string_normal_day5.csv" download>string_normal_day5.csv — нормальна робота</a>
        <a href="/samples/string_mixed_day14_test.csv" download>string_mixed_day14_test.csv — тестовий день</a></div></div>
  </div>
  <div id="u-result" style="margin-top:16px"></div>
  <div class="card" style="margin-top:16px"><h3>Історія завантажень</h3><div id="u-hist"></div></div>`;
  const drop = $("#drop"), file = $("#file");
  drop.addEventListener("click", () => file.click());
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); if (e.dataTransfer.files[0]) send(e.dataTransfer.files[0]); });
  file.addEventListener("change", () => file.files[0] && send(file.files[0]));
  const hist = async () => {
    const u = await api("/uploads?limit=20");
    $("#u-hist").innerHTML = u.length ? `<table><thead><tr><th>#</th><th>Файл</th><th>Час</th><th>Рядків</th><th>Схема</th><th>Ризик</th></tr></thead><tbody>${u.map((x) => `<tr><td>${x.id}</td><td>${esc(x.filename)}</td><td class="mono">${esc(x.created_at)}</td><td>${x.rows}</td><td>${esc(x.schema)}</td><td>${badge(x.summary?.band, `${fmt(x.summary?.risk_pct)}%`)}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">Ще немає завантажень</div>`;
  };
  async function send(f) {
    const out = $("#u-result");
    out.innerHTML = `<div class="card empty"><span class="spinner"></span> Аналіз «${esc(f.name)}»…</div>`;
    const fd = new FormData(); fd.append("file", f);
    try {
      const r = await api(`/upload?kind=${$("#u-kind").value}&plant=${$("#u-plant").value}`, { method: "POST", body: fd });
      const s = r.summary;
      out.innerHTML = `<div class="grid g2"><div class="card"><h3>Результат аналізу <small>${esc(f.name)} · ${r.rows} рядків · схема «${esc(r.schema)}»</small></h3>
        <div class="gauge-wrap">${gaugeSVG(s.risk_pct, s.band)}<div>
          <div class="muted">Тип</div><div style="font-size:19px;font-weight:700;margin:4px 0 8px">${esc(s.fault_type_ua || FAULT_UA[s.fault_type] || s.fault_type)}</div>
          ${r.schema === "string" ? `<div class="muted">Вікон 30 с: ${r.windows} (денних ${r.windows_daylight}) · епізодів тривоги: <b style="color:${C.ink}">${s.alarm_episodes}</b></div>
          <div class="muted">Типи у вікнах: ${Object.entries(r.fault_type_counts || {}).map(([k, n]) => `${esc(FAULT_UA[k] || k)} ${n}`).join(" · ")}</div>` :
          `<div class="muted">Інверторів: ${r.inverters} · аномальних інтервалів: ${fmt(s.anomalous_interval_share * 100, 1)}%</div>`}</div></div>
        ${(s.recommendations || []).length ? `<h3 style="margin-top:12px">Рекомендації</h3><ul class="recs">${s.recommendations.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}</div>
        <div class="card"><h3>${r.schema === "string" ? "Ризик по вікнах 30 с" : "Інвертори з найвищим індексом аномалії"}</h3><div id="u-chart" class="chart"></div></div></div>`;
      if (r.schema === "string") {
        const sr = r.series.filter((p) => p.risk_pct !== null);
        plot("u-chart", [{ type: "bar", x: sr.map((p) => p.t_start_s / 60), y: sr.map((p) => p.risk_pct), marker: { color: sr.map((p) => C.band[p.band] || C.s2) }, hovertemplate: "хв %{x:.1f}: %{y:.1f}%<extra></extra>", name: "Ризик" }],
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
    <div class="card"><div style="display:flex;justify-content:space-between;align-items:center"><h3>Щоденні звіти</h3><button class="btn" id="gen">↻ Сформувати звіт за останній день</button></div>
      <table><thead><tr><th>Дата</th><th>Перевірено</th><th>Аномалій</th><th>Високий ризик</th></tr></thead><tbody>
      ${list.map((r) => `<tr class="click ${r.id === sel ? "sel" : ""}" onclick="location.hash='#/reports/${r.id}'"><td>${esc(r.report_date)}</td><td>${r.devices_checked}</td><td>${r.anomalies_detected}</td><td>${r.high_risk ? badge("high", r.high_risk) : badge("low", 0)}</td></tr>`).join("")}</tbody></table>
      <h3 style="margin-top:18px">Журнал запусків аналізу</h3>
      <table><thead><tr><th>#</th><th>Дата даних</th><th>Запуск</th><th>Тригер</th><th>Статус</th></tr></thead><tbody>
      ${runs.map((r) => `<tr><td>${r.id}</td><td>${esc(r.for_date)}</td><td class="mono">${esc(r.started_at)}</td><td>${esc(r.trigger)}</td><td>${r.status === "ok" ? badge("low", "ok") : badge("critical", r.status)}</td></tr>`).join("")}</tbody></table></div>
    <div class="card" id="rep"><div class="empty">Оберіть звіт</div></div>
  </div>`;
  $("#gen").addEventListener("click", async () => { try { const r = await api("/reports/generate", { method: "POST" }); toast(`Звіт за ${r.report_date} сформовано`); location.hash = `#/reports/${r.id}`; route(); } catch (e) { toast(e.message, true); } });
  if (!sel) return;
  const r = await api(`/reports/${sel}`);
  const p = r.payload;
  $("#rep").innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:10px"><div><div class="dim">Щоденний звіт</div><h3 style="font-size:20px;margin:4px 0">${esc(p.date)}</h3></div>
      <div class="no-print" style="display:flex;gap:8px"><a class="btn" href="/reports/${r.id}/markdown" target="_blank">Markdown</a><button class="btn" onclick="window.print()">Друк / PDF</button></div></div>
    <div class="grid" style="grid-template-columns:repeat(4,1fr);margin:12px 0">
      <div class="kpi"><div class="label">Перевірено</div><div class="value">${p.devices_checked}</div></div>
      <div class="kpi"><div class="label">Аномалій</div><div class="value">${p.anomalies_detected}</div></div>
      <div class="kpi"><div class="label">Епізодів (LAB)</div><div class="value">${p.fault_events_lab}</div></div>
      <div class="kpi"><div class="label">Високий ризик</div><div class="value" style="color:${p.high_risk_devices.length ? C.band.high : C.ink}">${p.high_risk_devices.length}</div></div></div>
    <h3>По майданчиках</h3><table><thead><tr><th>Майданчик</th><th>Пристроїв</th><th>Сер. ризик</th><th>Макс.</th><th>≥60%</th></tr></thead><tbody>
      ${Object.entries(p.by_site).map(([k, s]) => `<tr><td title="${esc(s.site_name)}">${esc(k)}</td><td>${s.devices_checked}</td><td>${fmt(s.mean_risk)}%</td><td>${fmt(s.max_risk)}%</td><td>${s.high_or_critical}</td></tr>`).join("")}</tbody></table>
    <h3 style="margin-top:14px">Обладнання з високим ризиком</h3>
    ${p.high_risk_devices.length ? `<table><thead><tr><th>Пристрій</th><th>Ризик</th><th>Тип</th></tr></thead><tbody>${p.high_risk_devices.map((h) => `<tr class="click" onclick="location.hash='#/prediction/${esc(h.device_id)}'"><td class="mono">${esc(h.device_id)}</td><td>${badge(h.band, `${fmt(h.risk_pct)}%`)}</td><td>${esc(FAULT_UA[h.fault_type] || h.fault_type)}</td></tr>`).join("")}</tbody></table>` : `<div class="muted">Немає</div>`}
    <h3 style="margin-top:14px">Рекомендації</h3><ul class="recs">${p.recommendations.map((x) => `<li><b class="mono">${esc(x.device_id)}</b>: ${esc(x.recommendation)}</li>`).join("") || "<li>Дій не потрібно</li>"}</ul>
    <div class="note">${esc(p.disclaimer)}</div>`;
}

// ---------------------------------------------------------------- boot
$("#run-btn").addEventListener("click", async (e) => {
  const b = e.currentTarget; b.disabled = true; const t = b.textContent; b.innerHTML = `<span class="spinner"></span> Аналіз…`;
  try {
    const r = await api("/pipeline/run", { method: "POST" });
    toast(r.status === "ok" ? `Оброблено ${r.for_date}: ${r.predictions} прогнозів, високий ризик — ${r.high_risk}` : r.message);
    state.devices = null;
    await refreshHeader(); await route();
  } catch (err) { toast(err.message, true); }
  b.textContent = t; await refreshHeader();
});
$("#burger").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
window.addEventListener("hashchange", route);
window.addEventListener("load", async () => { await refreshHeader(); route(); });
