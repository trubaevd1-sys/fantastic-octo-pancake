"""Daily processing pipeline: take one day of telemetry, score it, store predictions, write a report.

Demo calendar ("replay"): both open datasets are replayed on one calendar starting 2020-05-15.
  * Kaggle plants: real dates 2020-05-15 .. 2020-06-17 (as in the dataset).
  * Lazzaretti test plant: dataset day k (0..15) is mapped to 2020-05-15 + k days. The original
    files have NO absolute dates — the mapping exists only to show both sites on one timeline.
Nothing here is KNESS telemetry.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta

import numpy as np
import pandas as pd

from ml.config import FAULT_LABELS_UA, RISK_BANDS_UA, risk_band
from ml.data import kaggle_available, lazzaretti_windows, load_kaggle_plant
from ml.inference import (_load_string_models, inverter_summary, score_inverters, score_string_windows,
                          summarize_string_scores)

from . import db

log = logging.getLogger("solarpredict.pipeline")
DEMO_START = date(2020, 5, 15)
DEMO_END = date(2020, 6, 17)
LAZZ_DAYS = 16
SITES = {
    "LAB": {"name": "Тестова СЕС, 2 стрінги × 8 модулів, інвертор 5 кВт (Lazzaretti et al., 2020)",
            "source": "lazzaretti_2020", "labels": "real injected faults (labelled)"},
    "P1": {"name": "Plant 1, Індія — 22 інвертори (Kaggle Solar Power Generation Data)",
           "source": "kaggle_anikannal", "labels": "no fault labels"},
    "P2": {"name": "Plant 2, Індія — 22 інвертори (Kaggle Solar Power Generation Data)",
           "source": "kaggle_anikannal", "labels": "no fault labels"},
}


# ------------------------------------------------------------------ caches
_cache: dict = {}


def _lazz():
    if "lazz" not in _cache:
        _cache["lazz"] = lazzaretti_windows()
    return _cache["lazz"]


def _plant(p: int):
    key = f"plant{p}"
    if key not in _cache:
        _cache[key] = load_kaggle_plant(p)
    return _cache[key]


def _inv_map(p: int) -> dict:
    keys = sorted(_plant(p).inverter_id.unique())
    return {k: f"P{p}-INV-{i + 1:02d}" for i, k in enumerate(keys)}


# ------------------------------------------------------------------ registry
def register_devices():
    devs = [
        ("LAB-ARRAY-01", "PV-масив (2 стрінги)", "pv_array", "LAB", "lazzaretti_2020", 1, None,
         {"modules": 16, "module_model": "C6SU-330P", "strings": 2}),
        ("LAB-STR-1", "Стрінг 1 (8 модулів)", "pv_string", "LAB", "lazzaretti_2020", 1, "LAB-ARRAY-01", {}),
        ("LAB-STR-2", "Стрінг 2 (8 модулів)", "pv_string", "LAB", "lazzaretti_2020", 1, "LAB-ARRAY-01", {}),
        ("LAB-INV-01", "Інвертор 5 кВт (NHS Solar 5K-GDM1)", "inverter", "LAB", "lazzaretti_2020", 0, None,
         {"note": "Датасет містить лише DC-вхід (стрінги); AC-параметри інвертора відсутні"}),
        ("LAB-JB-01", "З'єднувальні комірки / роз'єми масиву", "junction_box", "LAB", "none", 0, "LAB-ARRAY-01",
         {"note": "Окремих датчиків немає; ризик опосередковано видно через деградацію/КЗ у стрінгах"}),
    ]
    if kaggle_available():
        for p in (1, 2):
            for key, dev_id in _inv_map(p).items():
                devs.append((dev_id, f"Інвертор {dev_id[-2:]} (Plant {p})", "inverter", f"P{p}", "kaggle_anikannal",
                             1, None, {"source_key": key}))
            devs.append((f"P{p}-WS-01", f"Метеостанція Plant {p}", "weather_station", f"P{p}", "kaggle_anikannal", 1,
                         None, {"params": ["IRRADIATION", "MODULE_TEMPERATURE", "AMBIENT_TEMPERATURE"]}))
            devs.append((f"P{p}-TR-01", f"Трансформатор Plant {p}", "transformer", f"P{p}", "none", 0, None,
                         {"note": "Телеметрії трансформатора немає у відкритих даних — див. docs/DATA_COLLECTION.md"}))
    with db.tx() as con:
        for d in devs:
            con.execute("INSERT OR REPLACE INTO devices(id,name,type,site,source,has_telemetry,parent_id,meta) "
                        "VALUES (?,?,?,?,?,?,?,?)", (*d[:7], db.dumps(d[7])))
    return len(devs)


# ------------------------------------------------------------------ per-site processing
def _ts(day: date, seconds: float) -> str:
    return (datetime.combine(day, datetime.min.time()) + timedelta(seconds=float(seconds))).isoformat(timespec="seconds")


def _process_lab(day: date, run_id: int, con) -> int:
    k = (day - DEMO_START).days
    if not (0 <= k < LAZZ_DAYS):
        return 0
    w = _lazz()
    wd = w[w.day == k]
    if wd.empty:
        return 0
    sc = score_string_windows(wd)
    sc["sec"] = sc["t_start_s"] - k * 86400
    summ = summarize_string_scores(sc)
    mv = _load_string_models()["meta"]["version"]
    # telemetry: 5-minute aggregates
    sc["bucket"] = (sc["sec"] // 300) * 300
    g = sc.groupby("bucket").agg(p1=("p1", "mean"), p2=("p2", "mean"), v1=("vdc1", "mean"), v2=("vdc2", "mean"),
                                 i1=("idc1", "mean"), i2=("idc2", "mean"), irr=("irr", "mean"), pvt=("pvt", "mean"),
                                 risk=("risk_pct", "max"))
    tel = []
    for b, r in g.iterrows():
        ts = _ts(day, b)
        risk = None if np.isnan(r.risk) else float(r.risk)
        tel.append(("LAB-ARRAY-01", ts, (r.p1 + r.p2) / 1000, (r.v1 + r.v2) / 2, r.i1 + r.i2, r.pvt, None, r.irr, None, risk))
        tel.append(("LAB-STR-1", ts, r.p1 / 1000, r.v1, r.i1, r.pvt, None, r.irr, None, None))
        tel.append(("LAB-STR-2", ts, r.p2 / 1000, r.v2, r.i2, r.pvt, None, r.irr, None, None))
    con.executemany("INSERT OR REPLACE INTO telemetry(device_id,ts,power_kw,voltage_v,current_a,temperature_c,"
                    "ambient_c,irradiance,efficiency,risk_pct) VALUES (?,?,?,?,?,?,?,?,?,?)", tel)
    # events: contiguous alarm windows
    day_sc = sc[sc.risk_pct.notna()].reset_index(drop=True)
    al = day_sc["alarm"].values
    i = 0
    n_ev = 0
    while i < len(al):
        if al[i]:
            j = i
            while j + 1 < len(al) and al[j + 1]:
                j += 1
            seg = day_sc.iloc[i:j + 1]
            ft = seg["fault_type"].mode().iloc[0]
            con.execute("INSERT INTO events(device_id,for_date,start_ts,end_ts,fault_type,peak_risk,windows,run_id) "
                        "VALUES (?,?,?,?,?,?,?,?)",
                        ("LAB-ARRAY-01", day.isoformat(), _ts(day, seg.sec.iloc[0]), _ts(day, seg.sec.iloc[-1] + 30),
                         ft, float(seg.risk_pct.max()), int(len(seg)), run_id))
            n_ev += 1
            i = j + 1
        else:
            i += 1
    summ["peak_ts"] = _ts(day, summ.pop("peak_window_start_s") - k * 86400)
    summ["events"] = n_ev
    preds = [("LAB-ARRAY-01", summ)]
    for s in ("STR-1", "STR-2"):
        affected = summ.get("affected_string") == s
        ss = dict(summ) if affected else {
            "risk_pct": 0.0, "band": "low", "band_ua": RISK_BANDS_UA["low"],
            "fault_type": "shading" if summ["fault_type"] == "shading" else "normal",
            "fault_type_ua": FAULT_LABELS_UA["shading" if summ["fault_type"] == "shading" else "normal"],
            "factors": [], "recommendations": ["Дій не потрібно; продовжувати моніторинг"]}
        preds.append((f"LAB-{s}", ss))
    for dev, s in preds:
        con.execute("INSERT INTO predictions(device_id,for_date,run_id,risk_pct,band,fault_type,score_kind,details,"
                    "source,model_version) VALUES (?,?,?,?,?,?,?,?,?,?)",
                    (dev, day.isoformat(), run_id, s["risk_pct"], s["band"], s["fault_type"], "fault_risk",
                     db.dumps(s), "daily_pipeline", mv))
    return len(preds)


def _process_plant(p: int, day: date, run_id: int, con) -> int:
    if not kaggle_available():
        return 0
    df = _plant(p)
    dd = df[df.DATE_TIME.dt.date == day]
    if dd.empty:
        return 0
    sc, di = score_inverters(dd.rename(columns={"inverter_id": "SOURCE_KEY"}), plant=p)
    imap = _inv_map(p)
    expected = dd.DATE_TIME.nunique()
    tel = []
    for r in sc.itertuples(index=False):
        tel.append((imap[r.inverter_id], r.DATE_TIME.isoformat(timespec="seconds"), r.DC_POWER, None, None,
                    r.MODULE_TEMPERATURE, r.AMBIENT_TEMPERATURE, r.IRRADIATION,
                    None if np.isnan(r.efficiency) else float(r.efficiency),
                    None if np.isnan(r.deficit) else round(float(r.deficit) * 100, 1),
                    db.dumps({"ac_kw": r.AC_POWER, "peer_ratio": None if np.isnan(r.peer_ratio) else round(float(r.peer_ratio), 3),
                              "anomaly": bool(r.anomaly), "anomaly_type": r.anomaly_type})))
    ws = dd.groupby("DATE_TIME").first().reset_index()
    for r in ws.itertuples(index=False):
        tel.append((f"P{p}-WS-01", r.DATE_TIME.isoformat(timespec="seconds"), None, None, None, r.MODULE_TEMPERATURE,
                    r.AMBIENT_TEMPERATURE, r.IRRADIATION, None, None, None))
    con.executemany("INSERT OR REPLACE INTO telemetry(device_id,ts,power_kw,voltage_v,current_a,temperature_c,"
                    "ambient_c,irradiance,efficiency,risk_pct,extra) VALUES (?,?,?,?,?,?,?,?,?,?,?)", tel)
    n = 0
    seen = set()
    for r in di.to_dict("records"):
        dev = imap[r["inverter_id"]]
        seen.add(dev)
        s = inverter_summary(r)
        s["dc_kwh"] = round(float(r["dc_kwh"]), 1)
        s["anomalous_intervals"] = int(r["anomalous"])
        s["daylight_intervals"] = int(r["daylight_intervals"])
        s["missing_share"] = round(float(r["missing_share"]), 3)
        if s["missing_share"] > 0.3 and s["fault_type"] == "normal":
            s["fault_type"], s["fault_type_ua"] = "missing_telemetry", "Відсутня телеметрія"
        con.execute("INSERT INTO predictions(device_id,for_date,run_id,risk_pct,band,fault_type,score_kind,details,"
                    "source,model_version) VALUES (?,?,?,?,?,?,?,?,?,?)",
                    (dev, day.isoformat(), run_id, s["risk_pct"], s["band"], s["fault_type"], "anomaly_index",
                     db.dumps(s), "daily_pipeline", "plant-1.0.0"))
        n += 1
    # inverters with no data at all that day -> communication issue (heuristic score 60 = "high": needs a check)
    for key, dev in imap.items():
        if dev not in seen:
            s = {"risk_pct": 60.0, "band": "high", "band_ua": RISK_BANDS_UA["high"], "fault_type": "missing_telemetry",
                 "fault_type_ua": "Відсутня телеметрія за день", "missing_share": 1.0,
                 "factors": [{"feature": "missing_share", "label": "Частка відсутніх даних", "value": 1.0}],
                 "recommendations": ["Перевірити зв'язок / логер даних та стан інвертора (дані не надходять)"]}
            con.execute("INSERT INTO predictions(device_id,for_date,run_id,risk_pct,band,fault_type,score_kind,details,"
                        "source,model_version) VALUES (?,?,?,?,?,?,?,?,?,?)",
                        (dev, day.isoformat(), run_id, 60.0, "high", "missing_telemetry", "anomaly_index",
                         db.dumps(s), "daily_pipeline", "plant-1.0.0"))
            n += 1
    return n


# ------------------------------------------------------------------ public API
def processed_dates() -> list[str]:
    return [r["for_date"] for r in db.rows("SELECT DISTINCT for_date FROM runs WHERE status='ok' ORDER BY for_date")]


def next_date() -> date | None:
    done = processed_dates()
    d = DEMO_START if not done else date.fromisoformat(done[-1]) + timedelta(days=1)
    return d if d <= DEMO_END else None


def run_day(day: date | None = None, trigger: str = "manual") -> dict:
    day = day or next_date()
    if day is None:
        return {"status": "noop", "message": "Усі дні демонстраційного періоду вже оброблено"}
    if not (DEMO_START <= day <= DEMO_END):
        raise ValueError(f"Дата поза демонстраційним періодом {DEMO_START}..{DEMO_END}")
    started = datetime.now().isoformat(timespec="seconds")
    with db.tx() as con:
        cur = con.execute("INSERT INTO runs(for_date,started_at,status,trigger) VALUES (?,?,?,?)",
                          (day.isoformat(), started, "running", trigger))
        run_id = cur.lastrowid
    try:
        with db.tx() as con:
            # idempotent re-run: replace previous results for that date
            con.execute("DELETE FROM predictions WHERE for_date=? AND source='daily_pipeline'", (day.isoformat(),))
            con.execute("DELETE FROM events WHERE for_date=?", (day.isoformat(),))
            n = _process_lab(day, run_id, con)
            n += _process_plant(1, day, run_id, con)
            n += _process_plant(2, day, run_id, con)
        report = generate_report(day)
        with db.tx() as con:
            con.execute("UPDATE runs SET finished_at=?, status='ok', n_predictions=?, n_devices=?, message=? WHERE id=?",
                        (datetime.now().isoformat(timespec="seconds"), n, n, "ok", run_id))
        return {"status": "ok", "run_id": run_id, "for_date": day.isoformat(), "predictions": n,
                "report_id": report["id"], "high_risk": len(report["payload"]["high_risk_devices"])}
    except Exception as e:  # keep failure visible in history
        log.exception("run failed")
        with db.tx() as con:
            con.execute("UPDATE runs SET finished_at=?, status='error', message=? WHERE id=?",
                        (datetime.now().isoformat(timespec="seconds"), str(e)[:500], run_id))
        raise


def latest_predictions(for_date: str | None = None) -> list[dict]:
    if for_date is None:
        r = db.one("SELECT MAX(for_date) d FROM predictions WHERE source='daily_pipeline'")
        for_date = r["d"] if r else None
    if not for_date:
        return []
    return db.rows("SELECT p.*, d.name, d.type, d.site FROM predictions p JOIN devices d ON d.id=p.device_id "
                   "WHERE p.for_date=? AND p.source='daily_pipeline' ORDER BY p.risk_pct DESC", (for_date,))


def generate_report(day: date) -> dict:
    ds = day.isoformat()
    preds = latest_predictions(ds)
    events = db.rows("SELECT * FROM events WHERE for_date=? ORDER BY start_ts", (ds,))
    devices = db.rows("SELECT * FROM devices")
    high = [p for p in preds if p["risk_pct"] >= 60]
    anomalies = [p for p in preds if p["fault_type"] not in ("normal", "shading") and p["risk_pct"] >= 30]
    recs = []
    for p in high[:10]:
        for r in (p["details"] or {}).get("recommendations", [])[:2]:
            recs.append({"device_id": p["device_id"], "recommendation": r})
    by_site = {}
    for s in SITES:
        sp = [p for p in preds if p["site"] == s]
        if sp:
            by_site[s] = {"site_name": SITES[s]["name"], "devices_checked": len(sp),
                          "mean_risk": round(float(np.mean([p["risk_pct"] for p in sp])), 1),
                          "max_risk": round(float(max(p["risk_pct"] for p in sp)), 1),
                          "high_or_critical": sum(p["risk_pct"] >= 60 for p in sp)}
    payload = {
        "date": ds,
        "devices_total": len(devices),
        "devices_with_telemetry": sum(d["has_telemetry"] for d in devices),
        "devices_checked": len(preds),
        "anomalies_detected": len(anomalies),
        "fault_events_lab": len(events),
        "events": [{k: e[k] for k in ("device_id", "start_ts", "end_ts", "fault_type", "peak_risk", "windows")} for e in events],
        "high_risk_devices": [{"device_id": p["device_id"], "name": p["name"], "site": p["site"],
                               "risk_pct": p["risk_pct"], "band": p["band"], "fault_type": p["fault_type"],
                               "score_kind": p["score_kind"]} for p in high],
        "by_site": by_site,
        "recommendations": recs,
        "disclaimer": ("Демонстрація на відкритих датасетах (Lazzaretti et al. 2020; Kaggle Solar Power Generation "
                       "Data). Це не телеметрія KNESS. Ризик % — оцінка моделі, а не каліброванa ймовірність відмови."),
    }
    with db.tx() as con:
        con.execute("INSERT INTO reports(report_date,payload) VALUES (?,?) ON CONFLICT(report_date) DO UPDATE SET "
                    "payload=excluded.payload, created_at=datetime('now')", (ds, db.dumps(payload)))
    return db.one("SELECT * FROM reports WHERE report_date=?", (ds,))


def ensure_seeded(days: int = 14):
    db.init_db()
    if not db.one("SELECT id FROM devices LIMIT 1"):
        register_devices()
    if not processed_dates():
        for i in range(days):
            run_day(DEMO_START + timedelta(days=i), trigger="seed")


def risk_band_of(v: float) -> str:
    return risk_band(v)
