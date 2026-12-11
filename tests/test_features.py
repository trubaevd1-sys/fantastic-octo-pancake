import numpy as np
import pandas as pd
import pytest

from ml.features import FEATURES, RAW_COLUMNS, build_features_from_raw, window_aggregate
from ml.inference import detect_schema


def _raw(n=600, seed=0):
    rng = np.random.default_rng(seed)
    return pd.DataFrame({"vdc1": 270 + rng.normal(0, 1, n), "vdc2": 268 + rng.normal(0, 1, n),
                         "idc1": 8.9 + rng.normal(0, .05, n), "idc2": 8.8 + rng.normal(0, .05, n),
                         "irr": 950 + rng.normal(0, 3, n), "pvt": 45 + rng.normal(0, .1, n)})


def test_window_count_and_columns():
    f = build_features_from_raw(_raw(600))
    assert len(f) == 20  # 600 s / 30 s
    for c in FEATURES:
        assert c in f.columns


def test_features_are_causal():
    """Changing FUTURE samples must not change features of earlier windows (no leakage)."""
    a = _raw(900)
    b = a.copy()
    b.loc[600:, ["idc2", "vdc2"]] = 0.0           # open-circuit in the future
    fa, fb = build_features_from_raw(a), build_features_from_raw(b)
    pd.testing.assert_frame_equal(fa.iloc[:20][FEATURES], fb.iloc[:20][FEATURES])
    assert not np.allclose(fa.iloc[20:][["min_i_ratio"]], fb.iloc[20:][["min_i_ratio"]])


def test_missing_columns_raise():
    with pytest.raises(ValueError):
        build_features_from_raw(_raw().drop(columns=["irr"]))


def test_label_majority_window():
    r = _raw(60)
    r["f_nv"] = [0] * 40 + [3] * 20
    w = window_aggregate(r, label_col="f_nv")
    assert list(w["label"]) == [0, 3] and w["label_purity"].iloc[1] == pytest.approx(20 / 30)


def test_detect_schema():
    assert detect_schema(RAW_COLUMNS) == "string"
    assert detect_schema(["DATE_TIME", "SOURCE_KEY", "DC_POWER", "AC_POWER", "IRRADIATION"]) == "inverter"
    assert detect_schema(["a", "b"]) == "unknown"
