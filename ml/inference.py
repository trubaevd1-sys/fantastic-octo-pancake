"""Inference API used by the backend: string-level fault risk + inverter-level anomaly index."""
from __future__ import annotations

import json
from functools import lru_cache

import joblib
import numpy as np
import pandas as pd

from .config import (DAYLIGHT_IRR_MIN, FAULT_LABELS, FAULT_LABELS_UA, MODELS_DIR, RISK_BANDS_UA, risk_band)
from .features import FEATURE_DESCRIPTIONS_UA, FEATURES, RAW_COLUMNS, build_features_from_raw

RECOMMENDATIONS_UA = {
    "short_circuit": [
        "Перевірити ізоляцію та роз'єми між модулями стрінга з нижчою напругою",
        "Виміряти Voc кожного модуля стрінга, знайти модуль(і) з нульовою напругою",
        "Огляд кабельних трас на механічні пошкодження; тепловізійна зйомка",
    ],
    "degradation": [
        "Перевірити затяжку та окиснення MC4-роз'ємів і з'єднувальних коробок (junction box)",
        "Виміряти опір з'єднань між модулями; тепловізором шукати гарячі точки",
        "Порівняти I-V криві стрінгів; запланувати заміну пошкодженого з'єднання",
    ],
    "open_circuit": [
        "Перевірити стан автоматичного вимикача / запобіжника стрінга",
        "Перевірити цілісність кабелю та роз'ємів, наявність дуги",
        "До усунення — контролювати втрату генерації (≈50% масиву)",
    ],
    "shading": [
        "Ймовірно затінення (не відмова): перевірити рослинність, забруднення, нові об'єкти",
        "Якщо повторюється в той самий час — запланувати очищення/обрізку",
    ],
    "normal": ["Дій не потрібно; продовжувати моніторинг"],
}

INVERTER_RECOMMENDATIONS_UA = {
    "zero_output": ["Перевірити стан інвертора (аварійні коди, відключення від мережі)",
                    "Перевірити DC-вимикачі та запобіжники на вході інвертора"],
    "under_performance": ["Порівняти генерацію стрінгів інвертора; перевірити забруднення/затінення",
                          "Перевірити MPPT-режим і температуру інвертора"],
    "low_conversion_efficiency": ["Перевірити охолодження та температуру інвертора",
                                  "Звернутися до сервісу виробника щодо ККД перетворення"],
    "missing_telemetry": ["Перевірити зв'язок / логер даних (дані не надходять)"],
    "": ["Дій не потрібно; продовжувати моніторинг"],
}


@lru_cache(maxsize=1)
def _load_string_models():
    meta = json.loads((MODELS_DIR / "model_meta.json").read_text())
    return {
        "binary": joblib.load(MODELS_DIR / "fault_binary_lgbm.joblib"),
        "type": joblib.load(MODELS_DIR / "fault_type_lgbm.joblib"),
        "iso": joblib.load(MODELS_DIR / "isolation_forest.joblib"),
        "meta": meta,
    }


def score_to_risk(score, thr: float):
    """Monotone piecewise-linear map of the model score (0..1) to the displayed risk index (0..100 %),
    anchored so that the validation-tuned alarm threshold lands exactly at 60 % (start of the 'high' band):
        score 0 -> 0 %,  score thr -> 60 %,  score 1 -> 100 %.
    Ranking and alarms are unchanged; this is NOT a probability calibration."""
    s = np.clip(np.asarray(score, dtype=float), 0, 1)
    return np.where(s < thr, s / thr * 60.0, 60.0 + (s - thr) / (1 - thr) * 40.0)


def models_available() -> bool:
    return (MODELS_DIR / "fault_binary_lgbm.joblib").exists() and (MODELS_DIR / "model_meta.json").exists()


def model_info() -> dict:
    m = _load_string_models()["meta"]
    info = {k: m[k] for k in ("version", "trained_at", "dataset", "binary_model", "threshold", "threshold_policy",
                              "window_seconds", "split", "test_metrics", "calibration")}
    info["alarm_risk_pct"] = 60.0
    info["risk_score_note"] = (
        "Ризик % — монотонне перетворення оцінки LightGBM: поріг тривоги, підібраний на валідації "
        f"(score {m['threshold']:.3f}), відповідає 60 % (початок рівня «Високий»). Це індекс ризику для "
        "ранжування та тривог, а не каліброванa ймовірність майбутньої відмови.")
    return info


def _affected_string(row) -> str:
    r1 = row["idc1"] * row["vdc1"]
    r2 = row["idc2"] * row["vdc2"]
    return "STR-1" if r1 < r2 else "STR-2"


def score_string_windows(feat: pd.DataFrame, top_k: int = 3) -> pd.DataFrame:
    """Score windowed features. Night windows (irr < threshold) get risk NaN / status 'night'."""
    M = _load_string_models()
    out = feat.copy()
    day = out["irr"] >= DAYLIGHT_IRR_MIN
    X = out.loc[day, FEATURES].fillna(0.0)
    out["risk_pct"] = np.nan
    out["fault_type"] = "night"
    out["anomaly_score"] = np.nan
    out["factors"] = None
    if len(X):
        raw = M["binary"].predict_proba(X)[:, 1]
        risk = score_to_risk(raw, M["meta"]["threshold"])
        out.loc[day, "model_score"] = np.round(raw, 5)
        probs = M["type"].predict_proba(X)
        classes = list(M["type"].classes_)
        ftype = [FAULT_LABELS[int(classes[i])] for i in probs.argmax(1)]
        iso = M["iso"]
        a = -iso["iso"].score_samples(iso["scaler"].transform(X))
        p50, p99 = M["meta"]["iso_train_normal_p50_p99"]
        anom = np.clip((a - p50) / max(p99 - p50, 1e-6), 0, 3) / 3 * 100
        contrib = M["binary"].booster_.predict(X, pred_contrib=True)[:, :-1]
        factors = []
        for c_row, x_row in zip(contrib, X.itertuples(index=False)):
            idx = np.argsort(-c_row)[:top_k]
            factors.append([{"feature": FEATURES[i], "label": FEATURE_DESCRIPTIONS_UA.get(FEATURES[i], FEATURES[i]),
                             "value": round(float(getattr(x_row, FEATURES[i])), 3),
                             "contribution": round(float(c_row[i]), 3)} for i in idx if c_row[i] > 0])
        out.loc[day, "risk_pct"] = np.round(risk, 1)
        out.loc[day, "fault_type"] = ftype
        out.loc[day, "anomaly_score"] = np.round(anom, 1)
        for c, k in enumerate(classes):
            out.loc[day, f"p_{FAULT_LABELS[int(k)]}"] = np.round(probs[:, c], 4)
        out.loc[day, "factors"] = pd.Series(factors, index=X.index)
    out["alarm"] = out["risk_pct"] >= 60.0   # == model_score >= validation threshold
    # if the binary model says "no equipment fault", report type as normal/shading only
    m = day & ~out["alarm"] & out["fault_type"].isin(["short_circuit", "degradation", "open_circuit"])
    out.loc[m, "fault_type"] = "normal"
    out["affected_string"] = out.apply(_affected_string, axis=1)
    out["band"] = out["risk_pct"].apply(lambda v: risk_band(v) if pd.notna(v) else "n/a")
    return out


def score_string_raw(raw: pd.DataFrame) -> pd.DataFrame:
    return score_string_windows(build_features_from_raw(raw))


def summarize_string_scores(scored: pd.DataFrame) -> dict:
    """Device-level summary: persistent risk (two consecutive windows) + alarm episodes."""
    day = scored[scored["risk_pct"].notna()]
    if day.empty:
        return {"risk_pct": 0.0, "band": "low", "fault_type": "normal", "alarm_episodes": 0,
                "windows_scored": 0, "message": "Немає денних даних (радіація < 50 Вт/м²)"}
    r = day["risk_pct"].values
    persistent = np.minimum(r, np.r_[r[:1], r[:-1]])  # min of current and previous window
    i = int(np.argmax(persistent))
    peak = day.iloc[i]
    alarms = day["alarm"].values.astype(int)
    starts = int(((alarms[1:] == 1) & (alarms[:-1] == 0)).sum() + (alarms[0] == 1))
    ft = peak["fault_type"] if peak["alarm"] else ("shading" if (day["fault_type"] == "shading").mean() > 0.2 else "normal")
    risk = float(persistent[i])
    types = day.loc[day["alarm"], "fault_type"].value_counts().to_dict()
    return {
        "risk_pct": round(risk, 1), "band": risk_band(risk), "band_ua": RISK_BANDS_UA[risk_band(risk)],
        "fault_type": ft, "fault_type_ua": FAULT_LABELS_UA.get(ft, ft),
        "affected_string": peak["affected_string"] if peak["alarm"] else None,
        "alarm_episodes": starts, "alarm_windows": int(alarms.sum()), "windows_scored": int(len(day)),
        "alarm_types": types, "shading_share": round(float((day["fault_type"] == "shading").mean()), 3),
        # factors are only meaningful when the score is elevated
        "factors": (peak["factors"] or []) if risk >= 30 else [],
        "recommendations": RECOMMENDATIONS_UA.get(ft, RECOMMENDATIONS_UA["normal"]),
        "peak_window_start_s": float(peak.get("t_start_s", 0)),
    }


# ----------------------------------------------------------------- inverter fleet
@lru_cache(maxsize=4)
def _plant_model(plant: int):
    p = MODELS_DIR / f"plant{plant}_expected_power.joblib"
    return joblib.load(p) if p.exists() else None


INVERTER_COLUMNS = ["DATE_TIME", "SOURCE_KEY", "DC_POWER", "AC_POWER", "AMBIENT_TEMPERATURE",
                    "MODULE_TEMPERATURE", "IRRADIATION"]


def score_inverters(df: pd.DataFrame, plant: int = 1):
    from .plant_model import daily_index, score_intervals
    model = _plant_model(plant) or _plant_model(1)
    if model is None:
        raise RuntimeError("Plant expected-power model not trained (run python -m ml.plant_model)")
    d = df.rename(columns={"SOURCE_KEY": "inverter_id"}).copy()
    for c in ["DC_POWER", "AC_POWER", "AMBIENT_TEMPERATURE", "MODULE_TEMPERATURE", "IRRADIATION"]:
        d[c] = pd.to_numeric(d[c], errors="coerce")
    d = d.dropna(subset=["DC_POWER", "AC_POWER", "IRRADIATION", "MODULE_TEMPERATURE", "AMBIENT_TEMPERATURE"])
    sc = score_intervals(d, model)
    di = daily_index(sc)
    return sc, di


def inverter_summary(row: dict) -> dict:
    t = row.get("main_type") or ""
    if row.get("missing_share", 0) > 0.5 and not t:
        t = "missing_telemetry"
    idx = float(row.get("anomaly_index", 0) or 0)
    factors = [
        {"feature": "peer_ratio", "label": "Генерація відносно сусідніх інверторів",
         "value": round(1 - float(row.get("mean_deficit", 0) or 0), 3)},
        {"feature": "efficiency", "label": "ККД перетворення DC→AC", "value": round(float(row.get("efficiency") or 0), 3)},
        {"feature": "missing_share", "label": "Частка відсутніх даних", "value": round(float(row.get("missing_share", 0)), 3)},
    ]
    return {"risk_pct": round(idx, 1), "band": risk_band(idx), "band_ua": RISK_BANDS_UA[risk_band(idx)],
            "fault_type": t or "normal",
            "fault_type_ua": {"zero_output": "Нульова генерація в світлий час", "under_performance": "Недовиробіток",
                              "low_conversion_efficiency": "Низький ККД інвертора",
                              "missing_telemetry": "Відсутня телеметрія", "normal": "Норма"}.get(t or "normal"),
            "factors": factors, "recommendations": INVERTER_RECOMMENDATIONS_UA.get(t, INVERTER_RECOMMENDATIONS_UA[""])}


def detect_schema(columns) -> str:
    cols = set(columns)
    if set(RAW_COLUMNS) <= cols:
        return "string"
    if {"DC_POWER", "AC_POWER", "IRRADIATION"} <= cols and ("SOURCE_KEY" in cols or "inverter_id" in cols):
        return "inverter"
    return "unknown"
