/* Builds presentation/SolarPredict_AI_DemoDay.pptx (15 slides, Ukrainian).
   Run from repo root:  NODE_PATH=<dir with pptxgenjs, react-icons, react, react-dom, sharp> node presentation/build_deck.js
   Speaker notes are taken from presentation/SPEECH.md. */
const path = require("path");
const fs = require("fs");
const pptxgen = require("pptxgenjs");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const sharp = require("sharp");
const fa = require("react-icons/fa6");

const ROOT = path.resolve(__dirname, "..");
const IMG = path.join(__dirname, "img");
const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, "deck_data.json"), "utf8"));
const OUT = path.join(__dirname, "SolarPredict_AI_DemoDay.pptx");

const THEME = {
  name: "SolarPredict Dark",
  headFontFace: "Calibri",
  bodyFontFace: "Calibri",
  colors: {
    dk1: "0A1222", lt1: "FFFFFF", dk2: "14223B", lt2: "9FB0C8",
    accent1: "00D4B4", accent2: "22C55E", accent3: "338CED", accent4: "E76624", accent5: "9887EF", accent6: "DC3C3D",
    hlink: "00D4B4", folHlink: "9887EF",
  },
};
const HEX = THEME.colors;
const MUTED = "6F819C";
const PLACE = "FBB315"; // colour of "fill in" placeholders (team must replace)

// ------------------------------------------------------------ speaker notes from SPEECH.md
function notesFromSpeech() {
  const md = fs.readFileSync(path.join(__dirname, "SPEECH.md"), "utf8");
  const parts = md.split(/^### Слайд (\d+)[^\n]*\n/m);
  const notes = {};
  for (let i = 1; i < parts.length; i += 2) {
    notes[Number(parts[i])] = parts[i + 1].replace(/\n---\s*$/m, "").replace(/\*\*/g, "").replace(/\*/g, "").trim();
  }
  return notes;
}
const NOTES = notesFromSpeech();

async function icon(name, color = "#00D4B4", size = 256) {
  const svg = renderToStaticMarkup(React.createElement(fa[name], { color, size: String(size) }));
  const buf = await sharp(Buffer.from(svg)).png().toBuffer();
  return "image/png;base64," + buf.toString("base64");
}

(async () => {
  const pres = new pptxgen();
  pres.layout = "LAYOUT_WIDE"; // 13.333 x 7.5
  pres.title = "SolarPredict AI — INTITA Demo Day";
  pres.author = "SolarPredict AI team";
  pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
  const C = pres.SchemeColor;

  // ---------------------------------------------------------- layouts
  pres.defineSlideMaster({
    title: "SP_TITLE",
    background: { color: HEX.dk1 },
    objects: [
      { placeholder: { options: { name: "title", type: "title", x: 0.7, y: 2.1, w: 7.2, h: 1.3, fontSize: 54, bold: true, color: C.background1, valign: "bottom", margin: 0 }, text: "" } },
      { placeholder: { options: { name: "body", type: "body", x: 0.7, y: 3.5, w: 6.6, h: 1.0, fontSize: 20, color: C.background2, valign: "top", margin: 0 }, text: "" } },
    ],
  });
  pres.defineSlideMaster({
    title: "SP_CONTENT",
    background: { color: HEX.dk1 },
    margin: [0.5, 0.6, 0.6, 0.6],
    objects: [
      { placeholder: { options: { name: "title", type: "title", x: 0.6, y: 0.35, w: 12.1, h: 0.85, fontSize: 34, bold: true, color: C.background1, valign: "middle", margin: 0 }, text: "" } },
      { text: { text: "SolarPredict AI · INTITA Demo Day · KNESS", options: { x: 0.6, y: 7.05, w: 6, h: 0.3, fontSize: 10, color: MUTED, margin: 0 } } },
    ],
    slideNumber: { x: 12.2, y: 7.02, w: 0.5, h: 0.3, fontSize: 10, color: MUTED, align: "right" },
  });

  // ---------------------------------------------------------- helpers
  const card = (s, x, y, w, h, name, fill = HEX.dk2) =>
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.12, fill: { color: fill }, line: { color: "243352", width: 0.75 }, objectName: name });
  const txt = (s, text, o) => s.addText(text, Object.assign({ isTextBox: true, margin: 0, fontSize: 14, color: C.background1, valign: "top" }, o));
  async function iconCircle(s, name, x, y, d = 0.7, color = "#00D4B4", ring = "0F2A3A") {
    s.addShape(pres.shapes.OVAL, { x, y, w: d, h: d, fill: { color: ring }, line: { color: ring }, objectName: `circle-${name}` });
    s.addImage({ data: await icon(name, color), x: x + d * 0.24, y: y + d * 0.24, w: d * 0.52, h: d * 0.52, objectName: `icon-${name}` });
  }
  const stat = (s, x, y, w, value, label, color = HEX.accent1, vs = 48) => {
    txt(s, value, { x, y, w, h: 0.85, fontSize: vs, bold: true, color, valign: "bottom", objectName: `stat-${label}` });
    txt(s, label, { x, y: y + 0.9, w, h: 0.6, fontSize: 13, color: C.background2 });
  };
  const placeholderText = (s, text, o) => txt(s, text, Object.assign({ color: PLACE, italic: true, fontSize: 14 }, o));
  const addContent = (sec, title, n) => {
    const s = pres.addSlide({ masterName: "SP_CONTENT", sectionTitle: sec });
    s.addText(title, { placeholder: "title" });
    if (NOTES[n]) s.addNotes(NOTES[n]);
    return s;
  };
  const shot = (s, file, x, y, w, name) => {
    const h = w / (2880 / 1720);
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: x - 0.04, y: y - 0.04, w: w + 0.08, h: h + 0.08, rectRadius: 0.06, fill: { color: "243352" }, line: { color: "2E4470" }, objectName: `frame-${name}` });
    s.addImage({ path: path.join(IMG, file), x, y, w, h, altText: name, objectName: name });
    return h;
  };
  const chartText = { catAxisLabelFontFace: "+mn-lt", valAxisLabelFontFace: "+mn-lt", dataLabelFontFace: "+mn-lt", legendFontFace: "+mn-lt", titleFontFace: "+mn-lt" };

  // ========================================================== 1. Title
  pres.addSection({ title: "Продукт" });
  let s = pres.addSlide({ masterName: "SP_TITLE", sectionTitle: "Продукт" });
  s.addNotes(NOTES[1]);
  s.addImage({ data: await icon("FaSolarPanel", "#00D4B4"), x: 0.7, y: 1.2, w: 0.75, h: 0.75, objectName: "logo" });
  s.addText("SolarPredict AI", { placeholder: "title" });
  s.addText("AI-прогноз ризику відмов обладнання сонячних електростанцій", { placeholder: "body" });
  txt(s, "INTITA Demo Day · технічне завдання KNESS", { x: 0.7, y: 4.65, w: 6.5, h: 0.4, fontSize: 16, color: C.accent1, bold: true });
  txt(s, "Команда", { x: 0.7, y: 5.45, w: 3, h: 0.35, fontSize: 13, color: MUTED });
  placeholderText(s, "[Ім'я — роль] · [Ім'я — роль] · [Ім'я — роль] · [Ім'я — роль]", { x: 0.7, y: 5.8, w: 6.8, h: 0.4, fontSize: 15 });
  shot(s, "v_dashboard.png", 7.75, 1.55, 5.1, "Скриншот Dashboard");
  txt(s, "Живий сервіс: FastAPI · LightGBM · SQLite · Docker", { x: 7.75, y: 4.75, w: 5.1, h: 0.35, fontSize: 12, color: MUTED, align: "center" });

  // ========================================================== 2. Problem
  s = addContent("Продукт", "Несправності шукають дорого, рідко і пізно", 2);
  const probs = [
    ["FaMoneyBillWave", "Дорого", "Дрони, тепловізори, виїзди бригад — на кожну перевірку"],
    ["FaCalendarDays", "Рідко", "Огляд — це знімок стану в один день. Між оглядами станція «невидима»"],
    ["FaHourglassHalf", "Пізно", "Про поломку дізнаються, коли генерація вже втрачена"],
  ];
  for (let i = 0; i < 3; i++) {
    const x = 0.6 + i * 2.75;
    card(s, x, 1.55, 2.5, 3.6, `problem-card-${i}`);
    await iconCircle(s, probs[i][0], x + 0.3, 1.85, 0.8, "#E76624", "3A2418");
    txt(s, probs[i][1], { x: x + 0.3, y: 2.85, w: 2.0, h: 0.5, fontSize: 24, bold: true });
    txt(s, probs[i][2], { x: x + 0.3, y: 3.4, w: 2.0, h: 1.6, fontSize: 14, color: C.background2 });
  }
  card(s, 8.95, 1.55, 3.8, 3.6, "fact-card", "1A1F33");
  txt(s, "Факт з відкритих даних", { x: 9.25, y: 1.8, w: 3.3, h: 0.35, fontSize: 13, color: MUTED });
  txt(s, "4 з 22", { x: 9.25, y: 2.2, w: 3.3, h: 1.0, fontSize: 60, bold: true, color: C.accent4 });
  txt(s, "інверторів Plant 2 не передавали даних 8 днів поспіль (21–28.05.2020)", { x: 9.25, y: 3.3, w: 3.3, h: 1.0, fontSize: 15 });
  txt(s, "Kaggle «Solar Power Generation Data»", { x: 9.25, y: 4.55, w: 3.3, h: 0.35, fontSize: 11, color: MUTED });
  txt(s, "Телеметрія вже є на кожній станції — її просто ніхто не читає щохвилини", { x: 0.6, y: 5.6, w: 12.1, h: 0.6, fontSize: 20, bold: true, color: C.accent1 });

  // ========================================================== 3. Solution
  s = addContent("Продукт", "Рішення: телеметрія → AI → що перевірити", 3);
  const sol = [
    ["FaWaveSquare", "Телеметрія", "Напруга, струм, потужність, радіація, температура"],
    ["FaBrain", "AI-оцінка", "Ризик у % для кожного пристрою кожні 30 с"],
    ["FaTriangleExclamation", "Тип несправності", "КЗ, деградація з'єднання, обрив, затінення"],
    ["FaListCheck", "Що робити", "Фактори впливу та рекомендації для перевірки"],
  ];
  for (let i = 0; i < 4; i++) {
    const y = 1.5 + i * 1.3;
    await iconCircle(s, sol[i][0], 0.6, y, 0.8);
    txt(s, sol[i][1], { x: 1.6, y: y + 0.02, w: 4.3, h: 0.4, fontSize: 20, bold: true });
    txt(s, sol[i][2], { x: 1.6, y: y + 0.45, w: 4.3, h: 0.5, fontSize: 14, color: C.background2 });
  }
  shot(s, "v_prediction.png", 6.3, 1.5, 6.45, "Скриншот AI Prediction");
  txt(s, "Сторінка AI Prediction: 100% · критичний · деградація з'єднання · стрінг 2", { x: 6.3, y: 5.5, w: 6.45, h: 0.35, fontSize: 12, color: MUTED, align: "center" });

  // ========================================================== 4. How it works
  pres.addSection({ title: "Технологія" });
  s = addContent("Технологія", "Як працює технологія", 4);
  const steps = [
    ["FaFileCsv", "1. Дані", "CSV · API · SCADA\nстрінги 1 Гц, інвертори 15 хв"],
    ["FaGears", "2. Ознаки", "вікна 30 с, дисбаланс V/I,\nпотужність / радіація, V з T-поправкою"],
    ["FaBrain", "3. Моделі", "LightGBM: ризик і тип\nIsolation Forest · peer-порівняння"],
    ["FaDatabase", "4. Результат", "БД щодня, Dashboard,\nзвіт, рекомендації"],
  ];
  for (let i = 0; i < 4; i++) {
    const x = 0.6 + i * 3.15;
    card(s, x, 1.7, 2.75, 3.0, `step-${i}`);
    await iconCircle(s, steps[i][0], x + 0.3, 1.95, 0.8);
    txt(s, steps[i][1], { x: x + 0.3, y: 2.95, w: 2.2, h: 0.45, fontSize: 20, bold: true });
    txt(s, steps[i][2], { x: x + 0.3, y: 3.45, w: 2.3, h: 1.1, fontSize: 13, color: C.background2 });
    if (i < 3) s.addShape(pres.shapes.RIGHT_ARROW, { x: x + 2.8, y: 3.0, w: 0.3, h: 0.4, fill: { color: HEX.accent1 }, line: { color: HEX.accent1 }, objectName: `arrow-${i}` });
  }
  card(s, 0.6, 5.1, 12.1, 1.5, "daily-card", "10283A");
  await iconCircle(s, "FaClock", 0.9, 5.45, 0.8, "#22C55E", "0F3328");
  txt(s, "Щоденний конвеєр", { x: 2.0, y: 5.35, w: 4, h: 0.4, fontSize: 18, bold: true });
  txt(s, "Автоматично щодня о 02:00 або кнопкою «Запустити аналіз»: обробка дня → прогнози → епізоди → звіт → історія ризиків. Повторний запуск того самого дня не дублює дані.", { x: 2.0, y: 5.8, w: 10.4, h: 0.7, fontSize: 14, color: C.background2 });

  // ========================================================== 5. Dataset
  s = addContent("Технологія", "Реальні дані з позначеними несправностями", 5);
  card(s, 0.6, 1.45, 4.3, 2.55, "ds1");
  txt(s, "Основний · Lazzaretti et al., Sensors 2020", { x: 0.85, y: 1.6, w: 3.9, h: 0.35, fontSize: 13, color: C.accent1, bold: true });
  stat(s, 0.85, 1.9, 1.9, "1,37 млн", "вимірів ~1 Гц, 16 днів", HEX.lt1, 30);
  stat(s, 2.85, 1.9, 1.9, "34", "епізоди несправностей", HEX.accent1, 30);
  txt(s, "КЗ · деградація · обрив (внесені) + затінення · Apache-2.0", { x: 0.85, y: 3.45, w: 3.9, h: 0.45, fontSize: 12, color: C.background2 });
  card(s, 0.6, 4.2, 4.3, 2.4, "ds2");
  txt(s, "Додатковий · Kaggle Solar Power Generation", { x: 0.85, y: 4.35, w: 3.9, h: 0.35, fontSize: 13, color: C.accent3, bold: true });
  stat(s, 0.85, 4.65, 1.9, "44", "інвертори, 2 СЕС", HEX.lt1, 30);
  stat(s, 2.85, 4.65, 1.9, "34 дні", "крок 15 хв, без міток", HEX.accent3, 30);
  txt(s, "Порівняли 6 відкритих датасетів → docs/DATASET.md", { x: 0.85, y: 6.15, w: 3.9, h: 0.35, fontSize: 12, color: C.background2 });
  // native line chart: string voltages around injected faults (day 12)
  s.addChart(pres.charts.LINE, [
    { name: "Стрінг 1, В", labels: DATA.labels, values: DATA.v1 },
    { name: "Стрінг 2, В", labels: DATA.labels, values: DATA.v2 },
  ], Object.assign({
    x: 5.2, y: 1.45, w: 7.5, h: 4.6, objectName: "chart-voltages",
    showTitle: true, title: "Реальна телеметрія: напруга стрінгів під час 6 внесених несправностей", titleFontSize: 14, titleColor: HEX.lt1,
    chartColors: [HEX.accent3, HEX.accent1], lineSize: 2, lineDataSymbol: "none",
    catAxisLabelColor: HEX.lt2, valAxisLabelColor: HEX.lt2, catAxisLabelFontSize: 10, valAxisLabelFontSize: 10,
    catAxisLabelFrequency: 20, valAxisMinVal: 0, valAxisMaxVal: 320,
    valGridLine: { color: "243352", size: 0.5 }, catGridLine: { style: "none" },
    showLegend: true, legendPos: "b", legendColor: HEX.lt2, legendFontSize: 11,
  }, chartText));
  txt(s, "Обрив → напруга стрінга 2 ≈ 0 В · КЗ → ≈200 В · деградація → ≈235 В (день 12, відносний час)", { x: 5.2, y: 6.15, w: 7.5, h: 0.4, fontSize: 12, color: MUTED });

  // ========================================================== 6. ML & architecture
  s = addContent("Технологія", "7 моделей, чесна часова валідація", 6);
  const names = { "Logistic Regression": "Logistic Regression", "Random Forest": "Random Forest", "LightGBM": "LightGBM ✔", "XGBoost": "XGBoost", "Isolation Forest (unsupervised)": "Isolation Forest*", "Autoencoder (unsupervised)": "Autoencoder*", "LSTM (sequence, 5 min)": "LSTM" };
  const keys = Object.keys(DATA.models);
  s.addChart(pres.charts.BAR, [{ name: "F1 (тест)", labels: keys.map((k) => names[k]), values: keys.map((k) => DATA.models[k].f1) }], Object.assign({
    x: 0.6, y: 1.45, w: 6.6, h: 4.7, barDir: "bar", objectName: "chart-f1",
    showTitle: true, title: "F1 на тестових днях (* — без міток)", titleFontSize: 14, titleColor: HEX.lt1,
    chartColors: [HEX.accent1], showValue: true, dataLabelPosition: "outEnd", dataLabelColor: HEX.lt1, dataLabelFontSize: 11, dataLabelFormatCode: "0.00",
    catAxisLabelColor: HEX.lt2, valAxisLabelColor: HEX.lt2, catAxisLabelFontSize: 12, valAxisLabelFontSize: 10,
    valAxisMinVal: 0, valAxisMaxVal: 1.1, valAxisHidden: true, catAxisOrientation: "maxMin",
    valGridLine: { style: "none" }, catGridLine: { style: "none" }, showLegend: false, barGapWidthPct: 60,
  }, chartText));
  const arch = [
    ["FaClockRotateLeft", "Без витоку даних", "train дні 0–12 · val 13 · test 14–15"],
    ["FaScaleBalanced", "Дисбаланс 1 : 37", "ваги класів, поріг з валідації (Recall ≥ 80%)"],
    ["FaMagnifyingGlass", "Пояснення", "SHAP-фактори для кожного прогнозу"],
    ["FaDocker", "Сервіс", "FastAPI · SQLite · Plotly · Docker"],
  ];
  for (let i = 0; i < 4; i++) {
    const y = 1.5 + i * 1.18;
    await iconCircle(s, arch[i][0], 7.6, y, 0.7);
    txt(s, arch[i][1], { x: 8.5, y: y, w: 4.2, h: 0.38, fontSize: 18, bold: true });
    txt(s, arch[i][2], { x: 8.5, y: y + 0.4, w: 4.2, h: 0.4, fontSize: 13, color: C.background2 });
  }
  txt(s, "Найкращі моделі рівні (Δ PR-AUC < 0,01) → обрано LightGBM: пояснюваний, швидкий, без GPU", { x: 0.6, y: 6.3, w: 12.1, h: 0.45, fontSize: 15, bold: true, color: C.accent1 });

  // ========================================================== 7. Demo
  pres.addSection({ title: "Результати" });
  s = addContent("Результати", "Демонстрація продукту", 7);
  shot(s, "v_dashboard.png", 0.6, 1.4, 7.6, "Скриншот Dashboard (демо)");
  shot(s, "v_upload.png", 8.55, 1.4, 4.15, "Скриншот завантаження CSV");
  shot(s, "v_analytics_p2.png", 8.55, 4.05, 4.15, "Скриншот аналітики Plant 2");
  const demo = ["Dashboard: стан станції", "AI Prediction: ризик, тип, фактори", "CSV → аналіз за 1–2 с", "Щоденний аналіз → звіт"];
  for (let i = 0; i < 4; i++) {
    const x = 0.6 + i * 1.95;
    s.addShape(pres.shapes.OVAL, { x, y: 6.15, w: 0.42, h: 0.42, fill: { color: HEX.accent1 }, line: { color: HEX.accent1 }, objectName: `demo-num-${i}` });
    txt(s, String(i + 1), { x, y: 6.15, w: 0.42, h: 0.42, fontSize: 14, bold: true, color: C.text1, align: "center", valign: "middle" });
    txt(s, demo[i], { x: x + 0.5, y: 6.1, w: 1.4, h: 0.55, fontSize: 11, color: C.background2, valign: "middle" });
  }

  // ========================================================== 8. Results
  s = addContent("Результати", "Ціль ТЗ «8 з 10» — виявлено 12 з 12", 8);
  stat(s, 0.6, 1.4, 2.9, "99,1%", "Recall (вікна 30 с)", HEX.accent1, 54);
  stat(s, 3.5, 1.4, 2.9, "12 / 12", "епізодів на тестових днях", HEX.accent2, 54);
  stat(s, 0.6, 3.0, 2.9, "94,3%", "Precision", HEX.lt1, 44);
  stat(s, 3.5, 3.0, 2.9, "32 / 32", "leave-one-day-out", HEX.lt1, 44);
  card(s, 0.6, 4.65, 5.8, 1.95, "honest-card", "2A1E14");
  await iconCircle(s, "FaCircleInfo", 0.85, 4.9, 0.6, "#FBB315", "3A2E12");
  txt(s, "Чесно", { x: 1.6, y: 4.92, w: 4.5, h: 0.4, fontSize: 18, bold: true, color: "FBB315" });
  txt(s, "95% ДІ для епізодів: 74–100% (тест — лише 12 епізодів). Це виявлення в момент появи, а не прогноз «за тиждень»: тест на раннє попередження дав той самий результат лише за погодою (AUC 0,90).", { x: 1.6, y: 5.35, w: 4.6, h: 1.2, fontSize: 13 });
  s.addChart(pres.charts.BAR, [{ name: "Recall", labels: DATA.loo.map((f) => `День ${f[0]}`), values: DATA.loo.map((f) => f[1]) }], Object.assign({
    x: 6.8, y: 1.45, w: 5.9, h: 5.1, barDir: "col", objectName: "chart-loo",
    showTitle: true, title: "Recall по днях з несправностями (кожен день — окремий тест)", titleFontSize: 14, titleColor: HEX.lt1,
    chartColors: [HEX.accent2], showValue: true, dataLabelPosition: "outEnd", dataLabelColor: HEX.lt1, dataLabelFontSize: 11, dataLabelFormatCode: "0%",
    catAxisLabelColor: HEX.lt2, valAxisLabelColor: HEX.lt2, catAxisLabelFontSize: 11, valAxisLabelFontSize: 10, valAxisLabelFormatCode: "0%",
    valAxisMinVal: 0, valAxisMaxVal: 1.1, valGridLine: { color: "243352", size: 0.5 }, catGridLine: { style: "none" }, showLegend: false, barGapWidthPct: 70,
  }, chartText));

  // ========================================================== 9. Users & marketing
  pres.addSection({ title: "Команда" });
  s = addContent("Команда", "Користувачі: чесно про перший крок", 9);
  card(s, 0.6, 1.45, 3.9, 4.9, "users-now");
  await iconCircle(s, "FaUsers", 0.9, 1.7, 0.75);
  txt(s, "Реальні користувачі", { x: 0.9, y: 2.6, w: 3.4, h: 0.4, fontSize: 18, bold: true });
  placeholderText(s, "[Скільки людей протестували? Яка реакція? Перші відгуки?]\n\nЯкщо нікого — так і скажіть: «Реальних користувачів поки немає»", { x: 0.9, y: 3.1, w: 3.35, h: 3.0 });
  card(s, 4.7, 1.45, 3.9, 4.9, "users-hyp");
  await iconCircle(s, "FaLightbulb", 5.0, 1.7, 0.75);
  txt(s, "Гіпотези", { x: 5.0, y: 2.6, w: 3.4, h: 0.4, fontSize: 18, bold: true });
  txt(s, [
    { text: "Користувач — інженер O&M і диспетчер СЕС", options: { bullet: true, breakLine: true } },
    { text: "Цінність — короткий список «що перевірити сьогодні»", options: { bullet: true, breakLine: true } },
    { text: "Бар'єр — хибні тривоги: потрібна межа «тривог на день»", options: { bullet: true } },
  ], { x: 5.0, y: 3.1, w: 3.4, h: 3.0, fontSize: 14, color: C.background2, paraSpaceAfter: 8 });
  card(s, 8.8, 1.45, 3.9, 4.9, "users-plan");
  await iconCircle(s, "FaRoute", 9.1, 1.7, 0.75);
  txt(s, "Як залучимо перших", { x: 9.1, y: 2.6, w: 3.4, h: 0.4, fontSize: 18, bold: true });
  txt(s, [
    { text: "Пілот на тестовому об'єкті KNESS", options: { bullet: true, breakLine: true } },
    { text: "5 інтерв'ю з інженерами експлуатації", options: { bullet: true, breakLine: true } },
    { text: "Демо на їхньому CSV-експорті зі SCADA", options: { bullet: true } },
  ], { x: 9.1, y: 3.1, w: 3.4, h: 2.0, fontSize: 14, color: C.background2, paraSpaceAfter: 8 });
  placeholderText(s, "[Що спрацювало / що ні?]", { x: 9.1, y: 5.4, w: 3.4, h: 0.6 });

  // ========================================================== 10. Team growth
  s = addContent("Команда", "Як команда зросла", 10);
  card(s, 0.6, 1.45, 5.95, 5.2, "hard");
  await iconCircle(s, "FaCode", 0.9, 1.7, 0.75);
  txt(s, "Hard Skills", { x: 1.85, y: 1.85, w: 4, h: 0.45, fontSize: 22, bold: true });
  const hard = ["Python, pandas: 1,37 млн рядків реальної телеметрії", "ML: LightGBM, XGBoost, RF, Isolation Forest, LSTM, автоенкодер (PyTorch)", "Часова валідація, дисбаланс класів, поріг, SHAP", "FastAPI + SQLite + REST API зі Swagger", "Frontend: JS + Plotly, адаптивний темний UI", "pytest, Playwright, Docker"];
  txt(s, hard.map((t, i) => ({ text: t, options: { bullet: true, breakLine: i < hard.length - 1 } })), { x: 0.9, y: 2.65, w: 5.4, h: 3.8, fontSize: 14, color: C.background2, paraSpaceAfter: 6 });
  card(s, 6.75, 1.45, 5.95, 5.2, "soft");
  await iconCircle(s, "FaComments", 7.05, 1.7, 0.75);
  txt(s, "Soft Skills", { x: 8.0, y: 1.85, w: 4, h: 0.45, fontSize: 22, bold: true });
  const soft = [["Комунікація", "[як домовлялися, де синхронізувались]"], ["Планування", "[спринти / дедлайни / що різали]"], ["Відповідальність", "[хто за що відповідав]"], ["Рішення", "[як обирали модель і датасет]"]];
  for (let i = 0; i < 4; i++) {
    txt(s, soft[i][0], { x: 7.05, y: 2.7 + i * 0.95, w: 5.3, h: 0.35, fontSize: 16, bold: true });
    placeholderText(s, soft[i][1], { x: 7.05, y: 3.05 + i * 0.95, w: 5.3, h: 0.4, fontSize: 13 });
  }

  // ========================================================== 11. Mentor
  s = addContent("Команда", "Роль ментора — чесно", 11);
  const mentor = [["FaSignsPost", "Які рішення підказав"], ["FaShieldHalved", "Від яких помилок застеріг"], ["FaHandshake", "Який формат був корисним"], ["FaPuzzlePiece", "Чого не вистачало"]];
  for (let i = 0; i < 4; i++) {
    const x = 0.6 + (i % 2) * 6.15, y = 1.5 + Math.floor(i / 2) * 2.6;
    card(s, x, y, 5.95, 2.35, `mentor-${i}`);
    await iconCircle(s, mentor[i][0], x + 0.3, y + 0.3, 0.75);
    txt(s, mentor[i][1], { x: x + 1.25, y: y + 0.42, w: 4.4, h: 0.45, fontSize: 19, bold: true });
    placeholderText(s, "[Заповнити командою: конкретний приклад. Якщо взаємодії не було — так і написати]", { x: x + 1.25, y: y + 1.0, w: 4.4, h: 1.1, fontSize: 13 });
  }

  // ========================================================== 12. Fails
  s = addContent("Команда", "Факапи: три уроки з розробки", 12);
  const fails = [
    ["Дали моделі сиру погоду", "Модель вивчила «поломки бувають сонячного ранку» — розклад експерименту", "Дивитися на SHAP з першого дня; абляція ознак"],
    ["Повірили в «прогноз за 5 хв» (AUC 0,93)", "Контроль: лише погода дає 0,90 — передвісників немає", "Спершу контрольний експеримент, потім заяви"],
    ["Не звірили одиниці потужності", "Станція на мегавати виглядала як дачна (кВт ↔ Вт)", "Звіряти одиниці з карткою датасету до аналізу"],
  ];
  const heads = ["Зробили так", "Що сталося", "Як треба було"];
  const hc = [HEX.lt2, "E76624", HEX.accent2];
  for (let j = 0; j < 3; j++) txt(s, heads[j], { x: 0.9 + j * 4.0, y: 1.45, w: 3.6, h: 0.4, fontSize: 15, bold: true, color: hc[j] });
  for (let i = 0; i < 3; i++) {
    const y = 1.95 + i * 1.5;
    card(s, 0.6, y, 12.1, 1.3, `fail-${i}`);
    for (let j = 0; j < 3; j++) {
      txt(s, fails[i][j], { x: 0.9 + j * 4.0, y: y + 0.2, w: 3.6, h: 0.95, fontSize: 14, color: j === 0 ? HEX.lt1 : C.background2, bold: j === 0, valign: "middle" });
      if (j < 2) s.addShape(pres.shapes.RIGHT_ARROW, { x: 4.55 + j * 4.0, y: y + 0.5, w: 0.25, h: 0.3, fill: { color: "2E4470" }, line: { color: "2E4470" }, objectName: `fail-arrow-${i}-${j}` });
    }
  }
  placeholderText(s, "Приклади з реальної розробки цього проєкту — команді підтвердити або замінити власними історіями", { x: 0.6, y: 6.5, w: 12.1, h: 0.4, fontSize: 12 });

  // ========================================================== 13. Personal wins
  s = addContent("Команда", "Чим пишаємось: особисті перемоги", 13);
  for (let i = 0; i < 4; i++) {
    const x = 0.6 + i * 3.075;
    card(s, x, 1.5, 2.85, 4.9, `quote-${i}`);
    s.addImage({ data: await icon("FaQuoteLeft", "#00D4B4"), x: x + 0.3, y: 1.8, w: 0.5, h: 0.5, objectName: `quote-icon-${i}` });
    placeholderText(s, "[«Я вперше…» — цитата учасника]", { x: x + 0.3, y: 2.55, w: 2.3, h: 2.6, fontSize: 16 });
    placeholderText(s, "[Ім'я, роль]", { x: x + 0.3, y: 5.6, w: 2.3, h: 0.45, fontSize: 13, italic: false });
  }

  // ========================================================== 14. Team achievements
  s = addContent("Команда", "Чим пишаємось: командні досягнення", 14);
  const ach = [
    ["FaTrophy", "Вперше разом", "Повний шлях: датасет → модель → API → інтерфейс → тести → Docker", false],
    ["FaStar", "Найкращий момент", "[Ваш момент: коли запрацювало / коли знайшли помилку…]", true],
    ["FaMessage", "Що сказали б собі на старті", "«Спершу перевір дані й одиниці, потім будуй модель»", false],
  ];
  for (let i = 0; i < 3; i++) {
    const x = 0.6 + i * 4.1;
    card(s, x, 1.5, 3.85, 3.9, `ach-${i}`);
    await iconCircle(s, ach[i][0], x + 0.3, 1.8, 0.8, "#22C55E", "0F3328");
    txt(s, ach[i][1], { x: x + 0.3, y: 2.85, w: 3.3, h: 0.5, fontSize: 19, bold: true });
    (ach[i][3] ? placeholderText : txt)(s, ach[i][2], { x: x + 0.3, y: 3.4, w: 3.3, h: 1.8, fontSize: 15, color: ach[i][3] ? PLACE : C.background2 });
  }
  const nums = [["7", "моделей порівняно"], ["21", "автотест (pytest) + UI-смоук"], ["6", "сторінок сервісу"], ["53", "пристрої в реєстрі"]];
  for (let i = 0; i < 4; i++) stat(s, 0.6 + i * 3.1, 5.45, 2.8, nums[i][0], nums[i][1], HEX.accent1, 32);

  // ========================================================== 15. Plans
  s = addContent("Команда", "Плани", 15);
  const plans = [
    ["FaFlask", "Доробити", "Пілот на телеметрії KNESS · автентифікація API · PostgreSQL"],
    ["FaMicrochip", "Наступна функція", "Коди помилок інверторів і температура трансформаторів"],
    ["FaChartLine", "Справжній прогноз", "3–6 міс. даних + журнал ремонтів → «відмова за N днів»"],
    ["FaUserTie", "Перші користувачі", "Інженери O&M KNESS · 5 інтерв'ю · демо на їхньому CSV"],
    ["FaClipboardCheck", "План тестування", "Тривоги сервісу vs журнал виїздів · хибні тривоги / тиждень"],
    ["FaRocket", "Цілі команди", "[Ваші цілі після Demo Day]"],
  ];
  for (let i = 0; i < 6; i++) {
    const x = 0.6 + (i % 3) * 4.1, y = 1.45 + Math.floor(i / 3) * 2.25;
    card(s, x, y, 3.85, 2.0, `plan-${i}`);
    await iconCircle(s, plans[i][0], x + 0.25, y + 0.25, 0.65);
    txt(s, plans[i][1], { x: x + 1.05, y: y + 0.32, w: 2.6, h: 0.45, fontSize: 17, bold: true });
    (plans[i][2].startsWith("[") ? placeholderText : txt)(s, plans[i][2], { x: x + 0.25, y: y + 1.0, w: 3.4, h: 0.9, fontSize: 13, color: plans[i][2].startsWith("[") ? PLACE : C.background2 });
  }
  txt(s, "Щоб жодна сонячна година не пропадала через поломку, яку можна було помітити вчасно", { x: 0.6, y: 6.15, w: 12.1, h: 0.5, fontSize: 19, bold: true, italic: true, color: C.accent1 });

  await pres.writeFile({ fileName: OUT });
  // Optional: write THEME colours into the deck's theme part (pptxgenjs cannot). Needs the pptx skill helper.
  if (process.env.PPTX_SKILL) {
    const { applyTheme } = require(process.env.PPTX_SKILL + "/scripts/apply_theme.js");
    await applyTheme(OUT, THEME);
  }
  console.log("written", OUT);
})();
