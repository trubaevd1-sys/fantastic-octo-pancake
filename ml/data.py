"""Loading and cleaning of the two open datasets used by SolarPredict AI."""
from __future__ import annotations

import numpy as np
import pandas as pd
import scipy.io as sio

from .config import (DATA_PROCESSED, KAGGLE_DIR, LAZZ_AMB, LAZZ_ELEC, SPLIT_DAYS)
from .features import build_features_from_raw


def load_lazzaretti_raw() -> pd.DataFrame:
    """Raw ~1 Hz string-level samples with fault label `f_nv` (Lazzaretti et al., 2020)."""
    amb = sio.loadmat(LAZZ_AMB)
    elec = sio.loadmat(LAZZ_ELEC)
    cols = {k: np.ravel(v) for k, v in {**amb, **elec}.items() if not k.startswith("__")}
    df = pd.DataFrame(cols)[["vdc1", "vdc2", "idc1", "idc2", "irr", "pvt", "f_nv"]]
    df["f_nv"] = df["f_nv"].astype(int)
    df["t_s"] = np.arange(len(df))           # assumption: 1 sample = 1 s
    df["day"] = (df["t_s"] // 86400).astype(int)
    return df


def lazzaretti_windows(cache: bool = True) -> pd.DataFrame:
    path = DATA_PROCESSED / "lazzaretti_windows.parquet"
    if cache and path.exists():
        return pd.read_parquet(path)
    raw = load_lazzaretti_raw()
    w = build_features_from_raw(raw, label_col="f_nv")
    w["day"] = (w["t_start_s"] // 86400).astype(int)
    w["split"] = "train"
    for name, days in SPLIT_DAYS.items():
        w.loc[w["day"].isin(list(days)), "split"] = name
    DATA_PROCESSED.mkdir(parents=True, exist_ok=True)
    w.to_parquet(path, index=False)
    return w


# ---------------------------------------------------------------- Kaggle plant data
def load_kaggle_plant(plant: int) -> pd.DataFrame:
    """Merge inverter generation + plant weather for one plant; 15-min resolution.

    Cleaning steps (documented in reports/ANALYSIS_REPORT.md):
      * parse two different date formats (Plant 1 uses dd-mm-YYYY HH:MM);
      * drop exact duplicates;
      * Plant 1 DC_POWER is ~10x AC_POWER in the raw file (known unit issue, DC/AC ratio ~ 10);
        we rescale Plant 1 DC_POWER by 1/10 and record that assumption;
      * inner-join weather on timestamp (inverter rows without weather are dropped).
    Units: DC_POWER / AC_POWER are treated as kW, as documented on the Kaggle data card (not independently
    verified; ~1.4 MW peak per inverter is consistent with central inverters of a utility-scale plant).
    """
    gen = pd.read_csv(KAGGLE_DIR / f"Plant_{plant}_Generation_Data.csv")
    wea = pd.read_csv(KAGGLE_DIR / f"Plant_{plant}_Weather_Sensor_Data.csv")
    gen["DATE_TIME"] = pd.to_datetime(gen["DATE_TIME"], dayfirst=(plant == 1), format="mixed")
    wea["DATE_TIME"] = pd.to_datetime(wea["DATE_TIME"], format="mixed")
    gen = gen.drop_duplicates()
    wea = wea.drop_duplicates(subset=["DATE_TIME"])
    if plant == 1:
        gen["DC_POWER"] = gen["DC_POWER"] / 10.0
    df = gen.merge(wea[["DATE_TIME", "AMBIENT_TEMPERATURE", "MODULE_TEMPERATURE", "IRRADIATION"]],
                   on="DATE_TIME", how="inner")
    df = df.rename(columns={"SOURCE_KEY": "inverter_id"})
    df["plant"] = plant
    return df.sort_values(["DATE_TIME", "inverter_id"]).reset_index(drop=True)


def kaggle_available() -> bool:
    return (KAGGLE_DIR / "Plant_1_Generation_Data.csv").exists()
