"""SolarPredict AI — FastAPI application (REST API + static dashboard)."""
from __future__ import annotations

import asyncio
import datetime as dt
import io
import logging
import os
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Literal

import numpy as np
import pandas as pd
from fastapi import FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from ml.config import FAULT_LABELS_UA, RISK_BANDS, RISK_BANDS_UA, risk_band
from ml.features import RAW_COLUMNS
from ml.inference import (detect_schema, inverter_summary, model_info, models_available, score_inverters,
                          score_string_raw, summarize_string_scores)

from . import db, pipeline

log = logging.getLogger("solarpredict")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
FRONTEND = Path(__file__).resolve().parents[2] / "frontend"
MAX_UPLOAD_MB = 25
VERSION = "1.0.0"


# ------------------------------------------------------------------ scheduler
async def _daily_scheduler():
    """Runs the pipeline once a day at SOLAR_DAILY_AT (HH:MM, server local time).
    In the demo each run processes the *next* day of the replay calendar."""
    at = os.environ.get("SOLAR_DAILY_AT", "02:00")
    hh, mm = (int(x) for x in at.split(":"))
    while True:
        now = datetime.now()
        nxt = now.replace(hour=hh, minute=mm, second=0, microsecond=0)
        if nxt <= now:
            nxt += timedelta(days=1)
        await asyncio.sleep((nxt - now).total_seconds())
        try:
            res = await asyncio.to_thread(pipeline.run_day, None, "scheduler")
            log.info("scheduled run: %s", res)
        except Exception:  # noqa: BLE001
            log.exception("scheduled run failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    db.init_db()
    if os.environ.get("SOLAR_SEED", "1") == "1" and models_available():
        await asyncio.to_thread(pipeline.ensure_seeded, int(os.environ.get("SOLAR_SEED_DAYS", "14")))
    task = None
    if os.environ.get("SOLAR_SCHEDULER", "1") == "1":
        task = asyncio.create_task(_daily_scheduler())
    yield
    if task:
        task.cancel()


app = FastAPI(
    title="SolarPredict AI API",
    version=VERSION,
    description=(
        "AI-сервіс прогнозування ризику відмов обладнання сонячної електростанції.\n\n"
        "**Дані:** відкриті датасети (Lazzaretti et al. 2020 — реальні виміри з мітками штучно внесених "
        "несправностей; Kaggle Solar Power Generation Data — реальна телеметрія інверторів без міток). "
        "Це **не** телеметрія KNESS.\n\n"
        "**Ризик %** — оцінка моделі (LightGBM), а не каліброванa ймовірність майбутньої відмови."),
    lifespan=lifespan,
)


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    return JSONResponse(status_code=422, content={"error": "validation_error",
                                                  "message": "Некоректні вхідні дані",
                                                  "details": exc.errors()})


@app.exception_handler(ValueError)
async def value_error_handler(request: Request, exc: ValueError):
    return JSONResponse(status_code=400, content={"error": "bad_request", "message": str(exc)})


# ------------------------------------------------------------------ schemas
class PredictRequest(BaseModel):
    records: list[dict[str, Any]] = Field(..., min_length=1, max_length=200_000,
                                          description="Рядки телеметрії. Схема 'string': vdc1, vdc2, idc1, idc2, irr, pvt "
                                                      "(1 Гц, мінімум 30 рядків = одне 30-с вікно). Схема 'inverter': "
                                                      "DATE_TIME, SOURCE_KEY, DC_POWER, AC_POWER, IRRADIATION, "
                                                      "MODULE_TEMPERATURE, AMBIENT_TEMPERATURE")
    kind: Literal["auto", "string", "inverter"] = "auto"
    device_id: str | None = Field(None, max_length=64)
    plant: Literal[1, 2] = 1
    save: bool = True

    model_config = {"json_schema_extra": {"examples": [{
        "kind": "string", "device_id": "DEMO-ARRAY",
        "records": [{"vdc1": 270.1, "vdc2": 268.3, "idc1": 8.9, "idc2": 8.7, "irr": 950.0, "pvt": 45.0}] * 60}]}}


class RunRequest(BaseModel):
    date: dt.date | None = Field(None, description="Дата демо-календаря (2020-05-15..2020-06-17). Порожньо — наступний день")


class ReportRequest(BaseModel):
    date: dt.date | None = None


# ------------------------------------------------------------------ helpers
def _analyse(df: pd.DataFrame, kind: str, plant: int = 1) -> dict:
    schema = detect_schema(df.columns) if kind == "auto" else kind
    if schema == "string":
        missing = [c for c in RAW_COLUMNS if c not in df.columns]
        if missing:
            raise ValueError(f"Відсутні колонки: {missing}")
        if len(df) < 30:
            raise ValueError("Потрібно щонайменше 30 рядків (1 вікно 30 с при 1 Гц)")
        sc = score_string_raw(df)
        summ = summarize_string_scores(sc)
        summ.pop("peak_window_start_s", None)
        series = sc[["t_start_s", "risk_pct", "fault_type", "band", "alarm", "p_total", "irr"]].copy()
        series["p_total"] = series["p_total"] / 1000
        if len(series) > 600:
            series = series.iloc[:: int(np.ceil(len(series) / 600))]
        return {"schema": "string", "rows": int(len(df)), "windows": int(len(sc)),
                "windows_daylight": int(sc.risk_pct.notna().sum()),
                "summary": summ, "series": _records(series),
                "fault_type_counts": sc.loc[sc.risk_pct.notna(), "fault_type"].value_counts().to_dict()}
    if schema == "inverter":
        sc, di = score_inverters(df, plant=plant)
        invs = []
        for r in di.to_dict("records"):
            s = inverter_summary(r)
            invs.append({"inverter_id": r["inverter_id"], "date": str(r["date"]), **s,
                         "dc_kwh": round(float(r["dc_kwh"]), 1)})
        invs.sort(key=lambda x: -x["risk_pct"])
        top = invs[0] if invs else {"risk_pct": 0, "band": "low", "fault_type": "normal"}
        return {"schema": "inverter", "rows": int(len(df)), "inverters": len({i["inverter_id"] for i in invs}),
                "summary": {"risk_pct": top["risk_pct"], "band": top["band"], "fault_type": top["fault_type"],
                            "anomalous_interval_share": round(float(sc.loc[sc.daylight, "anomaly"].mean() or 0), 4)},
                "inverters_daily": invs[:500]}
    raise ValueError("Невідома схема CSV. Потрібні колонки vdc1,vdc2,idc1,idc2,irr,pvt (стрінги) або "
                     "DATE_TIME,SOURCE_KEY,DC_POWER,AC_POWER,IRRADIATION,MODULE_TEMPERATURE,AMBIENT_TEMPERATURE (інвертори)")


def _records(df: pd.DataFrame) -> list[dict]:
    return [{k: (None if isinstance(v, float) and np.isnan(v) else (bool(v) if isinstance(v, np.bool_) else v))
             for k, v in r.items()} for r in df.to_dict("records")]


def _store_adhoc(device_id: str, res: dict, source: str):
    s = res["summary"]
    with db.tx() as con:
        con.execute("INSERT INTO predictions(device_id,for_date,risk_pct,band,fault_type,score_kind,details,source,"
                    "model_version) VALUES (?,?,?,?,?,?,?,?,?)",
                    (device_id, date.today().isoformat(), float(s["risk_pct"]), s["band"], s.get("fault_type"),
                     "fault_risk" if res["schema"] == "string" else "anomaly_index", db.dumps(s), source, VERSION))


# ------------------------------------------------------------------ routes
@app.get("/health", tags=["system"])
def health():
    n = db.one("SELECT COUNT(*) n FROM devices")
    return {"status": "ok", "version": VERSION, "models_loaded": models_available(),
            "devices": n["n"] if n else 0, "processed_days": len(pipeline.processed_dates()),
            "time": datetime.now().isoformat(timespec="seconds")}


@app.get("/model", tags=["model"])
def get_model():
    if not models_available():
        raise HTTPException(503, "Моделі не навчені: запустіть python -m ml.train")
    info = model_info()
    info["risk_bands"] = [{"from": lo, "to": hi - 1 if hi > 100 else hi, "band": b, "label": RISK_BANDS_UA[b]}
                          for lo, hi, b in RISK_BANDS]
    return info


@app.get("/sites", tags=["devices"])
def sites():
    return [{"id": k, **v} for k, v in pipeline.SITES.items()]


@app.get("/devices", tags=["devices"])
def devices(site: str | None = None, type: str | None = None):
    latest = {p["device_id"]: p for p in pipeline.latest_predictions()}
    out = []
    q, params = "SELECT * FROM devices WHERE 1=1", []
    if site:
        q += " AND site=?"; params.append(site)
    if type:
        q += " AND type=?"; params.append(type)
    for d in db.rows(q + " ORDER BY site, id", params):
        p = latest.get(d["id"])
        d["latest"] = None if not p else {"for_date": p["for_date"], "risk_pct": p["risk_pct"], "band": p["band"],
                                          "fault_type": p["fault_type"], "score_kind": p["score_kind"]}
        d["status"] = ("no_telemetry" if not d["has_telemetry"] else
                       "telemetry_only" if d["type"] == "weather_station" else
                       "no_data" if not p else p["band"])
        out.append(d)
    return out


@app.get("/devices/{device_id}", tags=["devices"])
def device(device_id: str, days: int = Query(3, ge=1, le=34)):
    d = db.one("SELECT * FROM devices WHERE id=?", (device_id,))
    if not d:
        raise HTTPException(404, f"Пристрій {device_id} не знайдено")
    hist = db.rows("SELECT for_date, risk_pct, band, fault_type, score_kind, details FROM predictions "
                   "WHERE device_id=? AND source='daily_pipeline' ORDER BY for_date", (device_id,))
    last = db.one("SELECT MAX(ts) t FROM telemetry WHERE device_id=?", (device_id,))
    tel = []
    if last and last["t"]:
        since = (datetime.fromisoformat(last["t"]) - timedelta(days=days)).isoformat()
        tel = db.rows("SELECT ts, power_kw, voltage_v, current_a, temperature_c, ambient_c, irradiance, efficiency, "
                      "risk_pct, extra FROM telemetry WHERE device_id=? AND ts>? ORDER BY ts", (device_id, since))
    children = db.rows("SELECT id, name, type FROM devices WHERE parent_id=?", (device_id,))
    return {"device": d, "prediction_history": hist, "latest": hist[-1] if hist else None,
            "telemetry": tel, "children": children}


@app.get("/predictions", tags=["predictions"])
def predictions(device_id: str | None = None, for_date: str | None = None, source: str | None = None,
                min_risk: float = Query(0, ge=0, le=100), limit: int = Query(200, ge=1, le=5000)):
    q = ("SELECT p.*, d.name, d.type, d.site FROM predictions p LEFT JOIN devices d ON d.id=p.device_id "
         "WHERE p.risk_pct>=?")
    params: list = [min_risk]
    for col, val in (("p.device_id", device_id), ("p.for_date", for_date), ("p.source", source)):
        if val:
            q += f" AND {col}=?"; params.append(val)
    q += " ORDER BY p.for_date DESC, p.risk_pct DESC LIMIT ?"
    params.append(limit)
    return db.rows(q, params)


@app.post("/predict", tags=["predictions"])
def predict(req: PredictRequest):
    if not models_available():
        raise HTTPException(503, "Моделі не навчені")
    df = pd.DataFrame(req.records)
    res = _analyse(df, req.kind, req.plant)
    if req.save:
        _store_adhoc(req.device_id or "API", res, "api")
    return res


@app.post("/upload", tags=["predictions"])
async def upload(file: UploadFile = File(...), kind: Literal["auto", "string", "inverter"] = "auto",
                 plant: int = Query(1, ge=1, le=2), device_id: str | None = Query(None, max_length=64)):
    if not (file.filename or "").lower().endswith(".csv"):
        raise HTTPException(415, "Підтримуються лише CSV-файли")
    content = await file.read()
    if len(content) > MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(413, f"Файл більший за {MAX_UPLOAD_MB} МБ")
    try:
        df = pd.read_csv(io.BytesIO(content), sep=None, engine="python")
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, f"Не вдалося прочитати CSV: {e}") from e
    if df.empty:
        raise HTTPException(400, "CSV порожній")
    res = await asyncio.to_thread(_analyse, df, kind, plant)
    with db.tx() as con:
        cur = con.execute("INSERT INTO uploads(filename,rows,schema,summary) VALUES (?,?,?,?)",
                          (file.filename, len(df), res["schema"], db.dumps(res["summary"])))
        res["upload_id"] = cur.lastrowid
    _store_adhoc(device_id or f"UPLOAD-{res['upload_id']}", res, "upload")
    return res


@app.get("/uploads", tags=["predictions"])
def uploads(limit: int = Query(50, ge=1, le=500)):
    return db.rows("SELECT * FROM uploads ORDER BY id DESC LIMIT ?", (limit,))


@app.get("/summary", tags=["analytics"])
def summary():
    preds = pipeline.latest_predictions()
    devs = db.rows("SELECT id, has_telemetry, type, site FROM devices")
    if not preds:
        return {"for_date": None, "devices_total": len(devs), "message": "Немає оброблених днів"}
    d = preds[0]["for_date"]
    risks = [p["risk_pct"] for p in preds]
    bands = {b: sum(p["band"] == b for p in preds) for _, _, b in RISK_BANDS}
    gen = db.rows("SELECT substr(ts,1,16) ts, d.site site, SUM(power_kw) kw FROM telemetry t JOIN devices d ON "
                  "d.id=t.device_id WHERE ts>=? AND ts<? AND d.type IN ('inverter','pv_array') "
                  "GROUP BY substr(ts,1,16), d.site ORDER BY ts", (d, (date.fromisoformat(d) + timedelta(days=1)).isoformat()))
    events = db.rows("SELECT * FROM events WHERE for_date=? ORDER BY start_ts", (d,))
    trend = db.rows("SELECT for_date, ROUND(AVG(risk_pct),1) mean_risk, SUM(risk_pct>=60) high, COUNT(*) n "
                    "FROM predictions WHERE source='daily_pipeline' GROUP BY for_date ORDER BY for_date")
    energy = db.rows("SELECT d.site site, ROUND(SUM(power_kw)*0.25,1) kwh FROM telemetry t JOIN devices d ON "
                     "d.id=t.device_id WHERE ts>=? AND ts<? AND d.type='inverter' GROUP BY d.site",
                     (d, (date.fromisoformat(d) + timedelta(days=1)).isoformat()))
    lab = db.one("SELECT ROUND(SUM(power_kw)*5/60,2) kwh FROM telemetry WHERE device_id='LAB-ARRAY-01' AND ts>=? AND ts<?",
                 (d, (date.fromisoformat(d) + timedelta(days=1)).isoformat()))
    health = "critical" if bands["critical"] else "warning" if bands["high"] else "attention" if bands["medium"] else "ok"
    return {
        "for_date": d, "devices_total": len(devs), "devices_monitored": sum(x["has_telemetry"] for x in devs),
        "devices_scored": len(preds), "mean_risk": round(float(np.mean(risks)), 1),
        "potential_faults": sum(r >= 60 for r in risks), "bands": bands, "station_health": health,
        "fault_events": len(events), "events": events,
        "top_risk": [{k: p[k] for k in ("device_id", "name", "site", "risk_pct", "band", "fault_type", "score_kind")}
                     for p in preds[:8]],
        "generation": gen, "risk_trend": trend,
        "energy_kwh": {**{e["site"]: e["kwh"] for e in energy}, "LAB": lab["kwh"] if lab else None},
        "processed_days": len(pipeline.processed_dates()),
        "next_date": (pipeline.next_date() or "").__str__(),
    }


@app.get("/analytics", tags=["analytics"])
def analytics(site: str = Query("LAB", pattern="^(LAB|P1|P2)$"), days: int = Query(7, ge=1, le=34)):
    last = db.one("SELECT MAX(for_date) d FROM predictions WHERE source='daily_pipeline'")
    if not last or not last["d"]:
        return {"site": site, "message": "Немає даних"}
    end = date.fromisoformat(last["d"]) + timedelta(days=1)
    start = end - timedelta(days=days)
    if site == "LAB":
        ts = db.rows("SELECT ts, device_id, power_kw, voltage_v, current_a, temperature_c, irradiance, risk_pct FROM "
                     "telemetry WHERE device_id IN ('LAB-ARRAY-01','LAB-STR-1','LAB-STR-2') AND ts>=? AND ts<? "
                     "ORDER BY ts", (start.isoformat(), end.isoformat()))
    else:
        ts = db.rows("SELECT substr(t.ts,1,13)||':00:00' ts, t.device_id, AVG(t.power_kw) power_kw, AVG(t.temperature_c) "
                     "temperature_c, AVG(t.ambient_c) ambient_c, AVG(t.irradiance) irradiance, AVG(t.efficiency) efficiency, "
                     "MAX(t.risk_pct) risk_pct FROM telemetry t JOIN devices d ON d.id=t.device_id "
                     "WHERE d.site=? AND d.type='inverter' AND t.ts>=? AND t.ts<? GROUP BY substr(t.ts,1,13), t.device_id "
                     "ORDER BY ts", (site, start.isoformat(), end.isoformat()))
    risk = db.rows("SELECT p.for_date, p.device_id, p.risk_pct, p.fault_type FROM predictions p JOIN devices d ON "
                   "d.id=p.device_id WHERE d.site=? AND p.source='daily_pipeline' AND p.for_date>=? ORDER BY p.for_date",
                   (site, start.isoformat()))
    events = db.rows("SELECT e.* FROM events e JOIN devices d ON d.id=e.device_id WHERE d.site=? AND e.for_date>=? "
                     "ORDER BY start_ts", (site, start.isoformat()))
    comp = db.rows("SELECT p.device_id, ROUND(AVG(p.risk_pct),1) mean_risk, ROUND(MAX(p.risk_pct),1) max_risk, "
                   "SUM(p.risk_pct>=60) high_days FROM predictions p JOIN devices d ON d.id=p.device_id WHERE d.site=? "
                   "AND p.source='daily_pipeline' AND p.for_date>=? GROUP BY p.device_id ORDER BY mean_risk DESC",
                   (site, start.isoformat()))
    anomalies = db.rows("SELECT p.for_date, COUNT(*) n FROM predictions p JOIN devices d ON d.id=p.device_id WHERE "
                        "d.site=? AND p.source='daily_pipeline' AND p.fault_type NOT IN ('normal','shading') AND "
                        "p.risk_pct>=30 GROUP BY p.for_date ORDER BY p.for_date", (site,))
    return {"site": site, "from": start.isoformat(), "to": end.isoformat(), "telemetry": ts, "risk": risk,
            "events": events, "comparison": comp, "anomaly_history": anomalies}


@app.get("/events", tags=["analytics"])
def events(for_date: str | None = None, limit: int = Query(200, ge=1, le=2000)):
    if for_date:
        return db.rows("SELECT * FROM events WHERE for_date=? ORDER BY start_ts", (for_date,))
    return db.rows("SELECT * FROM events ORDER BY start_ts DESC LIMIT ?", (limit,))


@app.get("/reports", tags=["reports"])
def reports():
    rs = db.rows("SELECT id, report_date, created_at, payload FROM reports ORDER BY report_date DESC")
    return [{"id": r["id"], "report_date": r["report_date"], "created_at": r["created_at"],
             "devices_checked": r["payload"]["devices_checked"], "anomalies_detected": r["payload"]["anomalies_detected"],
             "high_risk": len(r["payload"]["high_risk_devices"])} for r in rs]


@app.get("/reports/{report_id}", tags=["reports"])
def report(report_id: int):
    r = db.one("SELECT * FROM reports WHERE id=?", (report_id,))
    if not r:
        raise HTTPException(404, "Звіт не знайдено")
    return r


@app.get("/reports/{report_id}/markdown", tags=["reports"], response_class=PlainTextResponse)
def report_md(report_id: int):
    r = report(report_id)
    p = r["payload"]
    lines = [f"# SolarPredict AI — щоденний звіт за {p['date']}", "",
             f"- Перевірено пристроїв: **{p['devices_checked']}** (усього в реєстрі {p['devices_total']}, з телеметрією {p['devices_with_telemetry']})",
             f"- Виявлено аномалій: **{p['anomalies_detected']}**",
             f"- Епізодів несправностей (тестова СЕС): **{p['fault_events_lab']}**",
             f"- Обладнання з високим/критичним ризиком: **{len(p['high_risk_devices'])}**", "",
             "## Обладнання з високим ризиком", "", "| Пристрій | Майданчик | Ризик, % | Тип | Вид оцінки |", "|---|---|---|---|---|"]
    for h in p["high_risk_devices"]:
        lines.append(f"| {h['device_id']} | {h['site']} | {h['risk_pct']} | {FAULT_LABELS_UA.get(h['fault_type'], h['fault_type'])} | {h['score_kind']} |")
    lines += ["", "## Рекомендації", ""] + [f"- **{x['device_id']}**: {x['recommendation']}" for x in p["recommendations"]]
    lines += ["", f"> {p['disclaimer']}"]
    return "\n".join(lines)


@app.post("/reports/generate", tags=["reports"])
def generate(req: ReportRequest | None = None):
    d = req.date if req and req.date else None
    if d is None:
        last = db.one("SELECT MAX(for_date) d FROM predictions WHERE source='daily_pipeline'")
        if not last or not last["d"]:
            raise HTTPException(409, "Немає оброблених днів — спершу запустіть аналіз")
        d = date.fromisoformat(last["d"])
    if not db.one("SELECT 1 x FROM predictions WHERE for_date=? AND source='daily_pipeline'", (d.isoformat(),)):
        raise HTTPException(404, f"За {d} немає прогнозів — спершу запустіть аналіз цього дня")
    return pipeline.generate_report(d)


@app.post("/pipeline/run", tags=["pipeline"])
def run_pipeline(req: RunRequest | None = None):
    """Ручний запуск щоденного аналізу (для демонстрації). Обробляє наступний день демо-календаря або вказану дату."""
    if not models_available():
        raise HTTPException(503, "Моделі не навчені")
    return pipeline.run_day(req.date if req else None, trigger="manual")


@app.get("/pipeline/runs", tags=["pipeline"])
def runs(limit: int = Query(50, ge=1, le=500)):
    return db.rows("SELECT * FROM runs ORDER BY id DESC LIMIT ?", (limit,))


@app.get("/risk-bands", tags=["model"])
def bands(score: float | None = Query(None, ge=0, le=100)):
    if score is not None:
        b = risk_band(score)
        return {"score": score, "band": b, "label": RISK_BANDS_UA[b]}
    return [{"from": lo, "to": min(hi, 100), "band": b, "label": RISK_BANDS_UA[b]} for lo, hi, b in RISK_BANDS]


# ------------------------------------------------------------------ frontend
if (FRONTEND / "static").exists():
    app.mount("/static", StaticFiles(directory=FRONTEND / "static"), name="static")


SAMPLES = Path(__file__).resolve().parents[2] / "data" / "samples"


@app.get("/samples/{name}", include_in_schema=False)
def sample(name: str):
    f = (SAMPLES / name).resolve()
    if f.parent != SAMPLES.resolve() or not f.exists() or f.suffix != ".csv":
        raise HTTPException(404, "Файл не знайдено")
    return FileResponse(f, media_type="text/csv", filename=name)


@app.get("/manifest.webmanifest", include_in_schema=False)
def manifest():
    return FileResponse(FRONTEND / "manifest.webmanifest", media_type="application/manifest+json")


@app.get("/sw.js", include_in_schema=False)
def service_worker():
    # served from the root so the worker's scope covers the whole app
    return FileResponse(FRONTEND / "sw.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(FRONTEND / "index.html")
