"""Exploratory data analysis for both datasets. Writes figures + reports/eda_stats.json.

Run:  python -m ml.eda
"""
from __future__ import annotations

import json

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

from . import plotstyle as ps
from .config import FAULT_LABELS, FIG_DIR, REPORTS_DIR
from .data import kaggle_available, lazzaretti_windows, load_kaggle_plant, load_lazzaretti_raw

ps.apply()


def _save(fig, name):
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    fig.tight_layout()
    fig.savefig(FIG_DIR / name, dpi=150)
    plt.close(fig)


def eda_lazzaretti(stats: dict):
    raw = load_lazzaretti_raw()
    cols = ["vdc1", "vdc2", "idc1", "idc2", "irr", "pvt"]
    s = {
        "rows_raw": int(len(raw)),
        "columns_raw": ["vdc1", "vdc2", "idc1", "idc2", "irr", "pvt", "f_nv"],
        "n_measured_features": len(cols),
        "missing_values": int(raw[cols].isna().sum().sum()),
        "duplicate_rows_full": int(raw[cols + ["f_nv"]].duplicated().sum()),
        "days": int(raw["day"].nunique()),
        "label_counts_samples": {FAULT_LABELS[k]: int(v) for k, v in raw["f_nv"].value_counts().sort_index().items()},
        "describe": raw[cols].describe().round(3).to_dict(),
    }
    # Note: duplicated rows at 1 Hz are mostly identical night-time readings (sensor quantisation),
    # not data-entry duplicates, so they are kept (removing them would break the time axis).
    # physically impossible values
    s["negative_current_samples"] = int(((raw.idc1 < 0) | (raw.idc2 < 0)).sum())
    s["negative_irr_samples"] = int((raw.irr < 0).sum())

    # Fault episodes (contiguous runs >= 60 s)
    y = raw["f_nv"].values
    ch = np.r_[0, np.flatnonzero(np.diff(y)) + 1]
    ln = np.diff(np.r_[ch, len(y)])
    runs = pd.DataFrame({"label": y[ch], "start": ch, "n": ln})
    ep = runs[(runs.label.isin([1, 2, 3])) & (runs.n >= 60)]
    s["fault_episodes_ge_60s"] = {FAULT_LABELS[k]: int(v) for k, v in ep.label.value_counts().sort_index().items()}
    s["fault_episode_median_duration_s"] = float(ep.n.median())

    w = lazzaretti_windows()
    d = w[w.irr >= 50]
    s["windows_total"] = int(len(w))
    s["windows_daylight"] = int(len(d))
    s["window_label_counts_daylight_by_split"] = (
        d.groupby(["split", "label"]).size().unstack(fill_value=0)
        .rename(columns=FAULT_LABELS).to_dict(orient="index"))
    stats["lazzaretti"] = s

    # --- Fig 1: class balance (daylight windows)
    cnt = d["label"].map(FAULT_LABELS).value_counts().reindex(list(FAULT_LABELS.values()))
    fig, ax = plt.subplots(figsize=(7, 3.4))
    bars = ax.barh(cnt.index[::-1], cnt.values[::-1],
                   color=[ps.CLASS_COLORS[k] for k in cnt.index[::-1]], height=0.6)
    for b, v in zip(bars, cnt.values[::-1]):
        ax.text(b.get_width() + 80, b.get_y() + b.get_height() / 2, f"{v:,}", va="center", color=ps.INK2)
    ax.set_xlabel("30-s daylight windows")
    ax.set_title("Class balance: equipment faults are rare (4.2%)")
    ax.grid(axis="y", visible=False)
    _save(fig, "01_class_balance.png")

    # --- Fig 2: telemetry of a fault day (day 12, 09:30-12:00 relative)
    day = 12
    seg = raw[(raw.day == day)]
    seg = seg.iloc[int(9.6 * 3600):int(11.6 * 3600)]
    t = (seg.t_s - day * 86400) / 3600
    fig, axes = plt.subplots(3, 1, figsize=(10, 6.6), sharex=True)
    lab = seg.f_nv.values
    for ax in axes:
        for k in (1, 2, 3, 4):
            m = lab == k
            if m.any():
                ax.fill_between(t, 0, 1, where=m, transform=ax.get_xaxis_transform(),
                                color=ps.CLASS_COLORS[FAULT_LABELS[k]], alpha=0.18, linewidth=0)
    axes[0].plot(t, seg.idc1.rolling(10).mean(), color=ps.SERIES[0], label="String 1")
    axes[0].plot(t, seg.idc2.rolling(10).mean(), color=ps.SERIES[1], label="String 2")
    axes[0].set_ylabel("Current, A"); axes[0].legend(loc="lower left", ncol=2)
    axes[1].plot(t, seg.vdc1.rolling(10).mean(), color=ps.SERIES[0], label="String 1")
    axes[1].plot(t, seg.vdc2.rolling(10).mean(), color=ps.SERIES[1], label="String 2")
    axes[1].set_ylabel("Voltage, V")
    axes[2].plot(t, seg.irr.rolling(10).mean(), color=ps.SERIES[2])
    axes[2].set_ylabel("Irradiance, W/m²"); axes[2].set_xlabel(f"Hours since start of day {day} (relative time)")
    axes[0].set_title("Real telemetry around injected faults — shaded: blue SC, orange degradation, violet open circuit, yellow shading")
    _save(fig, "02_fault_day_telemetry.png")

    # --- Fig 3: correlation matrix of key features
    keys = ["irr", "pvt", "vdc1", "vdc2", "idc1", "idc2", "p_total", "p_per_irr",
            "v_imbalance", "i_imbalance", "min_i_ratio", "min_v_ratio", "i_cv", "v_tcorr"]
    corr = d[keys + ["label"]].assign(equipment_fault=d.label.isin([1, 2, 3]).astype(int)).drop(columns="label").corr()
    s["corr_with_equipment_fault"] = corr["equipment_fault"].drop("equipment_fault").round(3).to_dict()
    fig, ax = plt.subplots(figsize=(8.5, 7))
    im = ax.imshow(corr.values, cmap="RdBu_r", vmin=-1, vmax=1)
    ax.set_xticks(range(len(corr))); ax.set_xticklabels(corr.columns, rotation=60, ha="right")
    ax.set_yticks(range(len(corr))); ax.set_yticklabels(corr.columns)
    ax.grid(False)
    for i in range(len(corr)):
        for j in range(len(corr)):
            v = corr.values[i, j]
            if abs(v) >= 0.5 and i != j:
                ax.text(j, i, f"{v:.1f}", ha="center", va="center", fontsize=7, color="#0b0b0b" if abs(v) < .8 else "white")
    fig.colorbar(im, ax=ax, fraction=0.04)
    ax.set_title("Correlation matrix (daylight windows)")
    _save(fig, "03_correlation_matrix.png")

    # --- Fig 4: discriminative features by class (small multiples)
    feats = [("min_i_ratio", "min(I1,I2)/max(I1,I2)"), ("min_v_ratio", "min(V1,V2)/max(V1,V2)"),
             ("p_per_irr", "Power per kW/m², W"), ("v_tcorr", "Temp-corrected voltage, V")]
    fig, axes = plt.subplots(1, 4, figsize=(13, 3.6))
    order = list(FAULT_LABELS.keys())
    for ax, (f, title) in zip(axes, feats):
        data = [d.loc[d.label == k, f].dropna().clip(*d[f].quantile([.005, .995])) for k in order]
        bp = ax.boxplot(data, vert=True, patch_artist=True, widths=0.6, showfliers=False,
                        medianprops=dict(color=ps.INK))
        for patch, k in zip(bp["boxes"], order):
            patch.set_facecolor(ps.CLASS_COLORS[FAULT_LABELS[k]]); patch.set_edgecolor(ps.SURFACE)
        for el in ["whiskers", "caps"]:
            for l in bp[el]:
                l.set_color(ps.INK2)
        ax.set_xticks(range(1, 6)); ax.set_xticklabels(["N", "SC", "DEG", "OC", "SH"])
        ax.set_title(title, fontsize=10)
    fig.suptitle("Signals that separate fault types (N normal, SC short circuit, DEG degradation, OC open circuit, SH shading)",
                 color=ps.INK, fontsize=11)
    _save(fig, "04_features_by_class.png")

    # --- Fig 5: power vs irradiance (3 groups only, small multiples)
    groups = [("Normal", d.label == 0, ps.CLASS_COLORS["normal"]),
              ("Equipment fault (SC/DEG/OC)", d.label.isin([1, 2, 3]), ps.CRITICAL),
              ("Shading", d.label == 4, ps.CLASS_COLORS["shading"])]
    fig, axes = plt.subplots(1, 3, figsize=(12, 3.6), sharex=True, sharey=True)
    for ax, (name, m, c) in zip(axes, groups):
        ax.scatter(d.loc[~m, "irr"], d.loc[~m, "p_total"] / 1000, s=2, color=ps.GRID, alpha=0.5)
        ax.scatter(d.loc[m, "irr"], d.loc[m, "p_total"] / 1000, s=3, color=c, alpha=0.6)
        ax.set_title(name, fontsize=10); ax.set_xlabel("Irradiance, W/m²")
    axes[0].set_ylabel("DC power, kW")
    fig.suptitle("Expected vs actual: faults drop below the irradiance→power line", color=ps.INK, fontsize=11)
    _save(fig, "05_power_vs_irradiance.png")

    # --- Fig 6: daily energy-proxy and shading share over 16 days
    daily = w.groupby("day").agg(energy_kwh=("p_total", lambda x: x.sum() * 30 / 3600 / 1000),
                                 irr_max=("irr", "max"))
    fig, ax = plt.subplots(figsize=(9, 3.2))
    ax.bar(daily.index, daily.energy_kwh, color=ps.SERIES[0], width=0.7)
    ax.set_xlabel("Day index"); ax.set_ylabel("DC energy, kWh")
    ax.set_title("Daily DC energy of the 2-string test plant (fault injections on days 8–15)")
    _save(fig, "06_daily_energy.png")
    s["daily_energy_kwh"] = daily.energy_kwh.round(2).to_dict()


def eda_kaggle(stats: dict):
    if not kaggle_available():
        stats["kaggle"] = "not downloaded"
        return
    out = {}
    frames = []
    for p in (1, 2):
        df = load_kaggle_plant(p)
        frames.append(df)
        day = df[df.IRRADIATION > 0.1]
        ratio_raw = None
        out[f"plant_{p}"] = {
            "rows_after_merge": int(len(df)),
            "inverters": int(df.inverter_id.nunique()),
            "period": [str(df.DATE_TIME.min()), str(df.DATE_TIME.max())],
            "timestamps": int(df.DATE_TIME.nunique()),
            "expected_rows_if_complete": int(df.DATE_TIME.nunique() * df.inverter_id.nunique()),
            "missing_inverter_intervals": int(df.DATE_TIME.nunique() * df.inverter_id.nunique() - len(df)),
            "median_ac_dc_efficiency_daylight": float((day.AC_POWER / day.DC_POWER.replace(0, np.nan)).median()),
            "zero_output_daylight_rows": int((day.DC_POWER <= 0).sum()),
        }
    raw1 = pd.read_csv(__import__("ml.config", fromlist=["KAGGLE_DIR"]).KAGGLE_DIR / "Plant_1_Generation_Data.csv")
    m = raw1.DC_POWER > 100
    out["plant_1_raw_dc_to_ac_ratio_median"] = float((raw1.DC_POWER[m] / raw1.AC_POWER[m]).median())
    stats["kaggle"] = out

    df = pd.concat(frames)
    # Fig 7: per-inverter daily yield heatmap normalized by plant median (plant 2, the more irregular)
    for p in (1, 2):
        dp = df[df.plant == p].copy()
        dp["date"] = dp.DATE_TIME.dt.date
        e = dp.groupby(["inverter_id", "date"]).DC_POWER.sum() * 0.25  # kWh (power in kW)
        mat = e.unstack()
        mat = mat / mat.median(axis=0)
        fig, ax = plt.subplots(figsize=(11, 5))
        im = ax.imshow(mat.values, aspect="auto", cmap="Blues_r", vmin=0, vmax=1.2)
        ax.set_yticks(range(len(mat))); ax.set_yticklabels([s[:6] for s in mat.index], fontsize=7)
        ax.set_xticks(range(0, mat.shape[1], 3)); ax.set_xticklabels([str(c)[5:] for c in mat.columns[::3]], rotation=45)
        ax.grid(False)
        fig.colorbar(im, ax=ax, fraction=0.03, label="DC energy / plant median")
        ax.set_title(f"Plant {p}: daily DC energy per inverter vs plant median (dark = under-performing, black gaps = missing telemetry)", fontsize=10)
        _save(fig, f"07_plant{p}_inverter_heatmap.png")

    # Fig 8: DC power vs irradiation, plant 2 — shows the low-yield cluster
    dp = df[(df.plant == 2) & (df.IRRADIATION > 0.05)]
    fig, ax = plt.subplots(figsize=(7, 4))
    ax.scatter(dp.IRRADIATION, dp.DC_POWER / 1000, s=2, color=ps.SERIES[0], alpha=0.35)
    ax.set_xlabel("Irradiation (dataset units, kW/m²)"); ax.set_ylabel("DC power per inverter, MW (card: kW)")
    ax.set_title("Plant 2: a second, low-yield cluster = candidate anomalies")
    _save(fig, "08_plant2_dc_vs_irradiation.png")

    # Fig 9: typical day: irradiation, temps, power (plant 1)
    dp = df[df.plant == 1]
    prof = dp.groupby(dp.DATE_TIME.dt.hour + dp.DATE_TIME.dt.minute / 60).agg(
        dc=("DC_POWER", "mean"), irr=("IRRADIATION", "mean"), mt=("MODULE_TEMPERATURE", "mean"),
        at=("AMBIENT_TEMPERATURE", "mean"))
    fig, axes = plt.subplots(1, 2, figsize=(11, 3.4))
    axes[0].plot(prof.index, prof.dc, color=ps.SERIES[0]); axes[0].set_title("Mean DC power per inverter, kW")
    axes[1].plot(prof.index, prof.mt, color=ps.SERIES[2], label="Module")
    axes[1].plot(prof.index, prof["at"], color=ps.SERIES[1], label="Ambient")
    axes[1].legend(); axes[1].set_title("Mean temperature, °C")
    for a in axes:
        a.set_xlabel("Hour of day")
    _save(fig, "09_plant1_daily_profile.png")


def main():
    stats: dict = {}
    eda_lazzaretti(stats)
    eda_kaggle(stats)
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    (REPORTS_DIR / "eda_stats.json").write_text(json.dumps(stats, indent=2, default=str))
    print(json.dumps({k: (v if k != "lazzaretti" else {kk: vv for kk, vv in v.items() if kk != "describe"})
                      for k, v in stats.items()}, indent=1, default=str)[:6000])


if __name__ == "__main__":
    main()
