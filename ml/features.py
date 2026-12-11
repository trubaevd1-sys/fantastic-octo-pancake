"""Feature engineering for string-level DC telemetry (vdc1, vdc2, idc1, idc2, irr, pvt).

All rolling features are *causal* (they only look at the current and past windows), so the
same code can be used for offline training and for online inference without leakage.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .config import DAYLIGHT_IRR_MIN, WINDOW_SECONDS, SAMPLES_PER_SECOND

RAW_COLUMNS = ["vdc1", "vdc2", "idc1", "idc2", "irr", "pvt"]
EPS = 1e-6


def window_aggregate(raw: pd.DataFrame, window_seconds: int = WINDOW_SECONDS,
                     label_col: str | None = None) -> pd.DataFrame:
    """Aggregate 1 Hz samples into fixed windows. Returns one row per window."""
    n = int(window_seconds * SAMPLES_PER_SECOND)
    df = raw.copy()
    df["p1"] = df["vdc1"] * df["idc1"]
    df["p2"] = df["vdc2"] * df["idc2"]
    df["win"] = np.arange(len(df)) // n
    agg = {c: ["mean"] for c in ["irr", "pvt", "p1", "p2"]}
    for c in ["vdc1", "vdc2", "idc1", "idc2"]:
        agg[c] = ["mean", "std", "min", "max"]
    g = df.groupby("win")
    out = g.agg(agg)
    out.columns = [f"{a}_{b}" if b != "mean" else a for a, b in out.columns]
    out["n_samples"] = g.size()
    if label_col is not None:
        lab = g[label_col].agg(lambda s: s.value_counts().idxmax())
        purity = g[label_col].agg(lambda s: s.value_counts(normalize=True).iloc[0])
        out["label"] = lab.astype(int)
        out["label_purity"] = purity
    out["t_start_s"] = out.index * window_seconds
    return out.reset_index(drop=True)


def add_features(w: pd.DataFrame) -> pd.DataFrame:
    """Physics-informed + causal temporal features on windowed data."""
    f = w.copy()
    g = np.clip(f["irr"], EPS, None) / 1000.0  # kW/m^2
    f["p_total"] = f["p1"] + f["p2"]
    f["p_per_irr"] = f["p_total"] / g            # W per (kW/m^2): performance proxy
    f["i1_per_irr"] = f["idc1"] / g
    f["i2_per_irr"] = f["idc2"] / g
    vm = (f["vdc1"] + f["vdc2"]) / 2 + EPS
    im = (f["idc1"] + f["idc2"]) / 2 + EPS
    pm = (f["p1"] + f["p2"]) / 2 + EPS
    f["v_imbalance"] = (f["vdc1"] - f["vdc2"]) / vm
    f["i_imbalance"] = (f["idc1"] - f["idc2"]) / im
    f["p_imbalance"] = (f["p1"] - f["p2"]) / pm
    f["abs_v_imb"] = f["v_imbalance"].abs()
    f["abs_i_imb"] = f["i_imbalance"].abs()
    f["min_i_ratio"] = np.minimum(f["idc1"], f["idc2"]) / (np.maximum(f["idc1"], f["idc2"]) + EPS)
    f["min_v_ratio"] = np.minimum(f["vdc1"], f["vdc2"]) / (np.maximum(f["vdc1"], f["vdc2"]) + EPS)
    f["i_cv"] = (f["idc1_std"] + f["idc2_std"]) / (2 * im)
    f["v_cv"] = (f["vdc1_std"] + f["vdc2_std"]) / (2 * vm)
    # temperature-corrected mean voltage (crystalline Si, ~ -0.31 %/K) — rough physics prior
    f["v_tcorr"] = vm / (1 - 0.0031 * (f["pvt"] - 25))
    # causal rolling context (last 10 windows = 5 min) and deltas
    for c in ["p_per_irr", "abs_i_imb", "abs_v_imb", "v_tcorr"]:
        roll = f[c].shift(1).rolling(10, min_periods=1).mean().fillna(f[c])  # first window: no history
        f[f"{c}_roll5m"] = roll
        f[f"{c}_delta"] = f[c] - roll
    f["irr_delta"] = f["irr"] - f["irr"].shift(1)
    f = f.replace([np.inf, -np.inf], np.nan)
    return f


ALL_FEATURES = [
    "irr", "pvt", "vdc1", "vdc2", "idc1", "idc2", "p1", "p2", "p_total",
    "vdc1_std", "vdc2_std", "idc1_std", "idc2_std",
    "p_per_irr", "i1_per_irr", "i2_per_irr",
    "v_imbalance", "i_imbalance", "p_imbalance", "abs_v_imb", "abs_i_imb",
    "min_i_ratio", "min_v_ratio", "i_cv", "v_cv", "v_tcorr",
    "p_per_irr_roll5m", "p_per_irr_delta", "abs_i_imb_roll5m", "abs_i_imb_delta",
    "abs_v_imb_roll5m", "abs_v_imb_delta", "v_tcorr_roll5m", "v_tcorr_delta", "irr_delta",
]
# Deployed feature set: raw weather (irr, pvt) and absolute current/power are EXCLUDED. In this dataset
# faults were injected at high irradiance, so raw weather is a shortcut ("fault ~ sunny late morning")
# that would not transfer to another plant. An ablation (reports/metrics.json -> feature_ablation)
# showed no loss in test recall/precision without them, and explanations became physically meaningful.
_EXCLUDED = {"irr", "pvt", "irr_delta", "p1", "p2", "p_total", "idc1", "idc2", "vdc1", "vdc2"}
FEATURES = [f for f in ALL_FEATURES if f not in _EXCLUDED]

FEATURE_DESCRIPTIONS_UA = {
    "irr": "Сонячна радіація", "pvt": "Температура модуля",
    "vdc1": "Напруга стрінга 1", "vdc2": "Напруга стрінга 2",
    "idc1": "Струм стрінга 1", "idc2": "Струм стрінга 2",
    "p1": "Потужність стрінга 1", "p2": "Потужність стрінга 2", "p_total": "Сумарна DC-потужність",
    "vdc1_std": "Коливання напруги стрінга 1", "vdc2_std": "Коливання напруги стрінга 2",
    "idc1_std": "Коливання струму стрінга 1", "idc2_std": "Коливання струму стрінга 2",
    "p_per_irr": "Потужність на одиницю радіації (ефективність)",
    "i1_per_irr": "Струм стрінга 1 / радіація", "i2_per_irr": "Струм стрінга 2 / радіація",
    "v_imbalance": "Дисбаланс напруг між стрінгами", "i_imbalance": "Дисбаланс струмів між стрінгами",
    "p_imbalance": "Дисбаланс потужностей", "abs_v_imb": "|Дисбаланс напруг|", "abs_i_imb": "|Дисбаланс струмів|",
    "min_i_ratio": "Відношення меншого струму до більшого", "min_v_ratio": "Відношення меншої напруги до більшої",
    "i_cv": "Нестабільність струму", "v_cv": "Нестабільність напруги", "v_tcorr": "Напруга з поправкою на температуру",
    "p_per_irr_roll5m": "Ефективність (середнє за 5 хв)", "p_per_irr_delta": "Раптова зміна ефективності",
    "abs_i_imb_roll5m": "Дисбаланс струмів (5 хв)", "abs_i_imb_delta": "Раптова зміна дисбалансу струмів",
    "abs_v_imb_roll5m": "Дисбаланс напруг (5 хв)", "abs_v_imb_delta": "Раптова зміна дисбалансу напруг",
    "v_tcorr_roll5m": "Напруга з T-поправкою (5 хв)", "v_tcorr_delta": "Раптова зміна напруги",
    "irr_delta": "Зміна радіації",
}


def daylight_mask(f: pd.DataFrame) -> pd.Series:
    return f["irr"] >= DAYLIGHT_IRR_MIN


def build_features_from_raw(raw: pd.DataFrame, label_col: str | None = None) -> pd.DataFrame:
    missing = [c for c in RAW_COLUMNS if c not in raw.columns]
    if missing:
        raise ValueError(f"Missing required columns: {missing}")
    raw = raw[RAW_COLUMNS + ([label_col] if label_col else [])].copy()
    raw[RAW_COLUMNS] = raw[RAW_COLUMNS].apply(pd.to_numeric, errors="coerce")
    raw[RAW_COLUMNS] = raw[RAW_COLUMNS].interpolate(limit=5).ffill().bfill()
    w = window_aggregate(raw, label_col=label_col)
    return add_features(w)
