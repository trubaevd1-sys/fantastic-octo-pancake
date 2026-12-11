"""Inverter-fleet anomaly model on the Kaggle "Solar Power Generation Data" (2 plants, 44 inverters).

The data has NO fault labels, so this is anomaly detection, not failure prediction:
  1. "Expected power" regression (LightGBM): weather (irradiation, module & ambient temperature,
     time of day) -> fleet-median DC power per inverter. Trained chronologically on the first 20 days.
  2. Per inverter and 15-min interval: performance ratio = actual DC / expected DC,
     peer ratio = actual DC / fleet median at the same timestamp, DC->AC efficiency.
  3. An interval is anomalous if (daylight) peer ratio < 0.80 or efficiency < 0.90 or zero output
     while the fleet produces. Missing telemetry is tracked separately (communication issue).
  4. Daily anomaly index (0-100) per inverter = heuristic combining anomaly share and deficit severity.
Sensitivity is checked with SYNTHETIC injected under-performance (clearly marked as synthetic).

Run:  python -m ml.plant_model
"""
from __future__ import annotations

import json

import joblib
import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.metrics import mean_absolute_error, r2_score

from .config import FIG_DIR, MODELS_DIR, REPORTS_DIR
from .data import load_kaggle_plant

W_FEATURES = ["IRRADIATION", "MODULE_TEMPERATURE", "AMBIENT_TEMPERATURE", "hour"]
DAYLIGHT_IRR = 0.10       # kW/m^2 in dataset units
PEER_RATIO_MIN = 0.80
EFF_MIN = 0.90
TRAIN_DAYS = 20


def add_time(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    df["DATE_TIME"] = pd.to_datetime(df["DATE_TIME"])
    df["hour"] = df.DATE_TIME.dt.hour + df.DATE_TIME.dt.minute / 60
    df["date"] = df.DATE_TIME.dt.date
    return df


def fit_expected_power(df: pd.DataFrame):
    med = df.groupby("DATE_TIME").agg(dc_med=("DC_POWER", "median"), **{c: (c, "first") for c in W_FEATURES})
    med = med.reset_index()
    cut = med.DATE_TIME.min() + pd.Timedelta(days=TRAIN_DAYS)
    tr, te = med[med.DATE_TIME < cut], med[med.DATE_TIME >= cut]
    m = lgb.LGBMRegressor(n_estimators=300, learning_rate=0.05, num_leaves=15, random_state=42, verbose=-1)
    m.fit(tr[W_FEATURES], tr.dc_med)
    pred = np.clip(m.predict(te[W_FEATURES]), 0, None)
    day = te.IRRADIATION > DAYLIGHT_IRR
    metr = {"train_until": str(cut), "test_mae_kw": float(mean_absolute_error(te.dc_med[day], pred[day])),
            "test_r2": float(r2_score(te.dc_med[day], pred[day])),
            "test_mape_daylight": float(np.mean(np.abs(te.dc_med[day] - pred[day]) / np.clip(te.dc_med[day], 1, None)))}
    return m, metr


def score_intervals(df: pd.DataFrame, model) -> pd.DataFrame:
    """Per inverter x interval anomaly flags. Works for any frame with the Kaggle schema."""
    df = add_time(df)
    df["expected_dc"] = np.clip(model.predict(df[W_FEATURES]), 0, None)
    fleet = df.groupby("DATE_TIME").DC_POWER.transform("median")
    df["fleet_median_dc"] = fleet
    daylight = (df.IRRADIATION > DAYLIGHT_IRR) & (df.expected_dc > 50)
    df["daylight"] = daylight
    df["perf_ratio"] = np.where(daylight, df.DC_POWER / np.clip(df.expected_dc, 1, None), np.nan)
    df["peer_ratio"] = np.where(daylight & (fleet > 50), df.DC_POWER / np.clip(fleet, 1, None), np.nan)
    df["efficiency"] = np.where(daylight & (df.DC_POWER > 50), df.AC_POWER / np.clip(df.DC_POWER, 1, None), np.nan)
    zero = daylight & (df.DC_POWER <= 1) & (fleet > 200)
    low = df.peer_ratio < PEER_RATIO_MIN
    eff = df.efficiency < EFF_MIN
    df["anomaly"] = (zero | low | eff) & daylight
    df["anomaly_type"] = np.select([zero, eff & ~zero, low & ~zero], ["zero_output", "low_conversion_efficiency",
                                                                       "under_performance"], default="")
    df["deficit"] = np.where(daylight, np.clip(1 - df.peer_ratio.fillna(1), 0, 1), np.nan)
    return df


def daily_index(scored: pd.DataFrame, expected_intervals: int | None = None) -> pd.DataFrame:
    g = scored[scored.daylight].groupby(["inverter_id", "date"])
    d = g.agg(daylight_intervals=("anomaly", "size"), anomalous=("anomaly", "sum"),
              mean_deficit=("deficit", "mean"), dc_kwh=("DC_POWER", lambda x: x.sum() * 0.25),
              efficiency=("efficiency", "median"), perf_ratio=("perf_ratio", "median"),
              main_type=("anomaly_type", lambda x: x[x != ""].mode().iloc[0] if (x != "").any() else ""))
    d = d.reset_index()
    if expected_intervals is None:
        expected_intervals = int(scored[scored.daylight].groupby("date").DATE_TIME.nunique().median())
    d["missing_share"] = np.clip(1 - d.daylight_intervals / max(expected_intervals, 1), 0, 1)
    share = d.anomalous / d.daylight_intervals.clip(lower=1)
    d["anomaly_index"] = (100 * (0.6 * share + 0.4 * np.clip(d.mean_deficit / 0.5, 0, 1))).round(1)
    return d


def main():
    # plotting deps are training-only (requirements-ml.txt); the API imports this module without them
    import matplotlib.pyplot as plt

    from . import plotstyle as ps

    ps.apply()
    out = {}
    for p in (1, 2):
        df = add_time(load_kaggle_plant(p))
        model, metr = fit_expected_power(df)
        sc = score_intervals(df, model)
        di = daily_index(sc)
        # --- SYNTHETIC sensitivity test (clearly synthetic): pick the inverter with the best median
        # peer ratio, scale its DC/AC power by a factor on test days, check detection rate.
        cut = df.DATE_TIME.min() + pd.Timedelta(days=TRAIN_DAYS)
        healthy = sc[sc.DATE_TIME >= cut].groupby("inverter_id").peer_ratio.median().idxmax()
        sens = {}
        for factor in (0.9, 0.8, 0.7, 0.5):
            inj = df.copy()
            m = (inj.inverter_id == healthy) & (inj.DATE_TIME >= cut)
            inj.loc[m, ["DC_POWER", "AC_POWER"]] *= factor
            s2 = score_intervals(inj, model)
            sel = s2[(s2.inverter_id == healthy) & (s2.DATE_TIME >= cut) & s2.daylight]
            d2 = daily_index(s2)
            d2 = d2[(d2.inverter_id == healthy) & (pd.to_datetime(d2.date) >= cut.normalize())]
            sens[f"x{factor}"] = {"interval_detection_rate": float(sel.anomaly.mean()),
                                  "median_daily_index": float(d2.anomaly_index.median())}
        base = di[pd.to_datetime(di.date) >= cut.normalize()]
        out[f"plant_{p}"] = {
            "expected_power_model": metr,
            "inverters": int(df.inverter_id.nunique()),
            "daylight_intervals_scored": int(sc.daylight.sum()),
            "anomalous_interval_share": float(sc.loc[sc.daylight, "anomaly"].mean()),
            "anomaly_types": sc.loc[sc.anomaly, "anomaly_type"].value_counts().to_dict(),
            "inverter_days_index_ge_60": int((di.anomaly_index >= 60).sum()),
            "inverter_days_total": int(len(di)),
            "top_inverters_by_mean_index": di.groupby("inverter_id").anomaly_index.mean().sort_values(ascending=False).head(5).round(1).to_dict(),
            "synthetic_sensitivity_test": {"inverter": healthy, "baseline_median_daily_index_test": float(
                base[base.inverter_id == healthy].anomaly_index.median()), **sens},
        }
        joblib.dump(model, MODELS_DIR / f"plant{p}_expected_power.joblib")
        print(f"plant {p}:", json.dumps(out[f'plant_{p}'], indent=1, default=str)[:1500])

        if p == 2:
            top = di.groupby("inverter_id").anomaly_index.mean().sort_values(ascending=False)
            fig, ax = plt.subplots(figsize=(11, 3.8))
            for inv, c in zip(top.index[:3], ps.SERIES):
                s = di[di.inverter_id == inv]
                ax.plot(pd.to_datetime(s.date), s.anomaly_index, color=c, marker="o", ms=4, label=inv[:6])
            med = di.groupby("date").anomaly_index.median()
            ax.plot(pd.to_datetime(med.index), med.values, color=ps.INK2, ls="--", label="fleet median")
            ax.set_ylabel("Daily anomaly index (0–100)"); ax.legend(ncol=4)
            ax.set_title("Plant 2: three most anomalous inverters vs fleet (no ground-truth fault labels)")
            fig.tight_layout(); fig.savefig(FIG_DIR / "15_plant2_anomaly_index.png", dpi=150); plt.close(fig)
    (REPORTS_DIR / "plant_metrics.json").write_text(json.dumps(out, indent=2, default=str))


if __name__ == "__main__":
    main()
