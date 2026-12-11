import json

import numpy as np
import pandas as pd
import pytest

from ml.config import MODELS_DIR, REPORTS_DIR
from ml.inference import models_available, score_string_raw, score_to_risk, summarize_string_scores

pytestmark = pytest.mark.skipif(not models_available(), reason="models not trained")


def test_score_to_risk_monotone_and_anchored():
    thr = 0.09
    s = np.linspace(0, 1, 101)
    r = score_to_risk(s, thr)
    assert np.all(np.diff(r) >= 0)
    assert score_to_risk(0, thr) == 0 and score_to_risk(1, thr) == pytest.approx(100)
    assert score_to_risk(thr, thr) == pytest.approx(60)


def test_normal_sample_low_risk(samples):
    sc = score_string_raw(pd.read_csv(samples / "string_normal_day5.csv"))
    s = summarize_string_scores(sc)
    assert s["risk_pct"] < 30 and s["alarm_episodes"] == 0


def test_fault_sample_high_risk(samples):
    sc = score_string_raw(pd.read_csv(samples / "string_faults_day12.csv"))
    s = summarize_string_scores(sc)
    assert s["risk_pct"] >= 80 and s["alarm_episodes"] >= 2
    assert set(sc.loc[sc.alarm, "fault_type"]) & {"short_circuit", "degradation", "open_circuit"}
    assert s["factors"] and s["recommendations"]


def test_synthetic_open_circuit_detected():
    """Physics sanity check (synthetic): zeroing one string should raise an alarm."""
    rng = np.random.default_rng(1)
    n = 1200
    df = pd.DataFrame({"vdc1": 268 + rng.normal(0, 1, n), "vdc2": 266 + rng.normal(0, 1, n),
                       "idc1": 8.8 + rng.normal(0, .05, n), "idc2": 8.7 + rng.normal(0, .05, n),
                       "irr": 940 + rng.normal(0, 3, n), "pvt": 47 + rng.normal(0, .1, n)})
    df.loc[600:, ["vdc2", "idc2"]] = [0.5, 0.01]
    sc = score_string_raw(df)
    assert sc.iloc[25:]["alarm"].mean() > 0.8


def test_saved_metrics_meet_target():
    m = json.loads((REPORTS_DIR / "metrics.json").read_text())
    t = m["binary"]["LightGBM"]["test"]
    assert t["recall"] >= 0.80 and t["events"]["event_recall"] >= 0.80
    meta = json.loads((MODELS_DIR / "model_meta.json").read_text())
    assert 0 < meta["threshold"] < 1 and len(meta["features"]) > 10
