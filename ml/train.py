"""Train and compare fault-detection models on the Lazzaretti et al. (2020) PV fault dataset.

Run:  python -m ml.train            (all models, ~2-4 min on 4 CPU)
      python -m ml.train --fast     (skip LSTM/autoencoder)

Outputs
  models/fault_binary_lgbm.joblib, models/fault_type_lgbm.joblib, models/isolation_forest.joblib
  models/model_meta.json          (features, threshold, metrics, data provenance)
  reports/metrics.json            (full comparison table)
  reports/figures/1x_*.png        (ROC / PR / CM / importance / calibration)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import time
from datetime import datetime, timezone

import joblib
import lightgbm as lgb
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.calibration import calibration_curve
from sklearn.ensemble import IsolationForest, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (average_precision_score, brier_score_loss, confusion_matrix, f1_score,
                             precision_recall_curve, precision_score, recall_score, roc_auc_score,
                             roc_curve, classification_report)
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier

from . import plotstyle as ps
from .config import (DAYLIGHT_IRR_MIN, EQUIPMENT_FAULT_CLASSES, FAULT_LABELS, FIG_DIR, LAZZ_AMB,
                     MODELS_DIR, REPORTS_DIR, WINDOW_SECONDS)
from .data import lazzaretti_windows
from .features import FEATURES

ps.apply()
SEED = 42
TARGET_RECALL = 0.80


# ------------------------------------------------------------------ helpers
def load_splits():
    w = lazzaretti_windows()
    w = w[w["irr"] >= DAYLIGHT_IRR_MIN].copy()
    w = w.dropna(subset=FEATURES)
    w["y"] = w["label"].isin(EQUIPMENT_FAULT_CLASSES).astype(int)
    return {s: w[w.split == s].copy() for s in ("train", "val", "test")}


def pick_threshold(y, score, target=TARGET_RECALL):
    """Highest-F1 threshold among those reaching the recall target on validation.
    Falls back to the threshold that reaches the target recall if none does better."""
    p, r, t = precision_recall_curve(y, score)
    p, r = p[:-1], r[:-1]
    f1 = 2 * p * r / np.clip(p + r, 1e-9, None)
    ok = r >= target
    if ok.any():
        i = np.argmax(np.where(ok, f1, -1))
    else:
        i = np.argmax(r)
    return float(t[i])


def episodes(df):
    """Contiguous runs of equipment-fault windows (consecutive window index)."""
    idx = df.index.values
    yy = df["y"].values
    eps, cur = [], []
    for i, (ix, v) in enumerate(zip(idx, yy)):
        if v == 1 and (cur and ix == cur[-1] + 1 or not cur):
            cur.append(ix)
        elif v == 1:
            eps.append(cur); cur = [ix]
        else:
            if cur:
                eps.append(cur); cur = []
    if cur:
        eps.append(cur)
    return [e for e in eps if len(e) >= 2]  # >= 60 s


def event_metrics(df, pred):
    """Event-level recall: an episode is detected if >=1 of its windows is flagged.
    Also detection delay and false-alarm episodes per daylight hour on non-fault windows."""
    s = pd.Series(pred, index=df.index)
    eps = episodes(df)
    det, delays = 0, []
    for e in eps:
        hit = s.loc[e].values
        if hit.any():
            det += 1
            delays.append(int(np.argmax(hit)) * WINDOW_SECONDS)
    neg = df["y"].values == 0
    fa_runs = 0
    prev = False
    prev_ix = None
    for ix, p_, n_ in zip(df.index.values, pred, neg):
        flag = bool(p_ and n_)
        if flag and not (prev and prev_ix is not None and ix == prev_ix + 1):
            fa_runs += 1
        prev, prev_ix = flag, ix
    hours = neg.sum() * WINDOW_SECONDS / 3600
    return {
        "episodes": len(eps), "episodes_detected": det,
        "event_recall": det / max(len(eps), 1),
        "median_detection_delay_s": float(np.median(delays)) if delays else None,
        "false_alarm_episodes": int(fa_runs),
        "false_alarms_per_daylight_hour": float(fa_runs / max(hours, 1e-9)),
        "false_alarm_rate_on_shading": float(pred[(df["label"] == 4).values].mean()) if (df["label"] == 4).any() else None,
    }


def window_metrics(y, score, thr):
    pred = (score >= thr).astype(int)
    out = {
        "threshold": float(thr),
        "recall": float(recall_score(y, pred, zero_division=0)),
        "precision": float(precision_score(y, pred, zero_division=0)),
        "f1": float(f1_score(y, pred, zero_division=0)),
        "roc_auc": float(roc_auc_score(y, score)),
        "pr_auc": float(average_precision_score(y, score)),
        "confusion_matrix": confusion_matrix(y, pred).tolist(),  # [[TN, FP],[FN, TP]]
    }
    return out, pred


# ------------------------------------------------------------------ deep models (torch)
def _torch_models(splits, scaler, fast=False):
    if fast:
        return {}
    try:
        import torch
        import torch.nn as nn
    except ImportError:
        print("torch not installed -> skipping LSTM / Autoencoder")
        return {}
    torch.manual_seed(SEED)
    np.random.seed(SEED)
    res = {}
    Xtr = scaler.transform(splits["train"][FEATURES]).astype(np.float32)

    # ---- Autoencoder trained only on normal windows (label 0) -> reconstruction error
    norm = Xtr[splits["train"]["label"].values == 0]
    d = norm.shape[1]
    ae = nn.Sequential(nn.Linear(d, 24), nn.ReLU(), nn.Linear(24, 8), nn.ReLU(),
                       nn.Linear(8, 24), nn.ReLU(), nn.Linear(24, d))
    opt = torch.optim.Adam(ae.parameters(), lr=1e-3)
    X = torch.tensor(norm)
    for ep in range(60):
        perm = torch.randperm(len(X))
        for i in range(0, len(X), 256):
            b = X[perm[i:i + 256]]
            loss = ((ae(b) - b) ** 2).mean()
            opt.zero_grad(); loss.backward(); opt.step()
    ae.eval()

    def ae_score(df):
        with torch.no_grad():
            x = torch.tensor(scaler.transform(df[FEATURES]).astype(np.float32))
            return ((ae(x) - x) ** 2).mean(1).numpy()
    res["Autoencoder (unsupervised)"] = (ae_score, ae)

    # ---- LSTM over the last 10 windows (5 min) -> fault probability of the last window
    L = 10

    def seqs(df):
        x = scaler.transform(df[FEATURES]).astype(np.float32)
        # windows are contiguous within a day; pad the start by repeating the first row
        pad = np.repeat(x[:1], L - 1, axis=0)
        xp = np.vstack([pad, x])
        idx = np.arange(len(x))[:, None] + np.arange(L)[None, :]
        return xp[idx]

    class LSTMClf(nn.Module):
        def __init__(self):
            super().__init__()
            self.lstm = nn.LSTM(d, 32, batch_first=True)
            self.head = nn.Linear(32, 1)

        def forward(self, x):
            o, _ = self.lstm(x)
            return self.head(o[:, -1]).squeeze(-1)

    m = LSTMClf()
    Xs = torch.tensor(seqs(splits["train"]))
    ys = torch.tensor(splits["train"]["y"].values.astype(np.float32))
    pos_w = torch.tensor(float((ys == 0).sum()) / max(float((ys == 1).sum()), 1.0))
    lossf = nn.BCEWithLogitsLoss(pos_weight=pos_w)
    opt = torch.optim.Adam(m.parameters(), lr=2e-3)
    for ep in range(25):
        perm = torch.randperm(len(Xs))
        m.train()
        for i in range(0, len(Xs), 256):
            j = perm[i:i + 256]
            loss = lossf(m(Xs[j]), ys[j])
            opt.zero_grad(); loss.backward(); opt.step()
    m.eval()

    def lstm_score(df):
        with torch.no_grad():
            return torch.sigmoid(m(torch.tensor(seqs(df)))).numpy()
    res["LSTM (sequence, 5 min)"] = (lstm_score, m)
    return res


# ------------------------------------------------------------------ main
def main(fast=False):
    t0 = time.time()
    sp = load_splits()
    tr, va, te = sp["train"], sp["val"], sp["test"]
    Xtr, ytr = tr[FEATURES], tr["y"].values
    pos_w = (ytr == 0).sum() / max((ytr == 1).sum(), 1)
    print(f"train {len(tr)} (pos {ytr.sum()}), val {len(va)} (pos {va.y.sum()}), test {len(te)} (pos {te.y.sum()}),"
          f" imbalance 1:{pos_w:.1f}")

    scaler = StandardScaler().fit(Xtr)
    models = {
        "Logistic Regression": make_pipeline(StandardScaler(), LogisticRegression(
            max_iter=3000, class_weight="balanced", C=0.5)),
        "Random Forest": RandomForestClassifier(
            n_estimators=300, min_samples_leaf=3, class_weight="balanced_subsample", n_jobs=-1, random_state=SEED),
        "LightGBM": lgb.LGBMClassifier(
            n_estimators=400, learning_rate=0.03, num_leaves=15, min_child_samples=20, subsample=0.8,
            subsample_freq=1, colsample_bytree=0.8, reg_lambda=1.0, scale_pos_weight=pos_w,
            random_state=SEED, verbose=-1),
        "XGBoost": XGBClassifier(
            n_estimators=400, learning_rate=0.03, max_depth=4, subsample=0.8, colsample_bytree=0.8,
            scale_pos_weight=pos_w, eval_metric="aucpr", random_state=SEED, n_jobs=4),
    }
    scorers = {}
    for name, mdl in models.items():
        mdl.fit(Xtr, ytr)
        scorers[name] = (lambda df, m=mdl: m.predict_proba(df[FEATURES])[:, 1], mdl)

    iso = IsolationForest(n_estimators=300, contamination="auto", random_state=SEED)
    iso.fit(scaler.transform(tr.loc[tr.label == 0, FEATURES]))
    scorers["Isolation Forest (unsupervised)"] = (lambda df: -iso.score_samples(scaler.transform(df[FEATURES])), iso)
    scorers.update(_torch_models(sp, scaler, fast))

    results, test_scores = {}, {}
    for name, (fn, _) in scorers.items():
        s_val, s_te = fn(va), fn(te)
        thr = pick_threshold(va.y.values, s_val)
        val_m, _ = window_metrics(va.y.values, s_val, thr)
        te_m, pred = window_metrics(te.y.values, s_te, thr)
        te_m["events"] = event_metrics(te, pred)
        results[name] = {"val": val_m, "test": te_m}
        test_scores[name] = s_te
        print(f"{name:34s} val R={val_m['recall']:.3f} | TEST R={te_m['recall']:.3f} P={te_m['precision']:.3f} "
              f"F1={te_m['f1']:.3f} ROC={te_m['roc_auc']:.3f} PR={te_m['pr_auc']:.3f} "
              f"events {te_m['events']['episodes_detected']}/{te_m['events']['episodes']} "
              f"FA/h={te_m['events']['false_alarms_per_daylight_hour']:.2f}")

    # Model selection on VALIDATION PR-AUC (never on test), tie-break: interpretability/speed
    best = max(results, key=lambda n: results[n]["val"]["pr_auc"])
    tied = [n for n in results if results[n]["val"]["pr_auc"] >= results[best]["val"]["pr_auc"] - 0.01]
    print("best val PR-AUC:", best, "| within 0.01:", tied)
    # Rule: among models within 0.01 val PR-AUC of the best, prefer LightGBM (native per-prediction
    # SHAP explanations, small CPU model, no torch at serving time).
    assert "LightGBM" in tied, "LightGBM is not competitive on validation -- revisit deployment choice"

    # Deployed binary model = LightGBM (native SHAP contributions for explanations).
    lgbm = models["LightGBM"]
    thr = results["LightGBM"]["val"]["threshold"]

    # ---- calibration check of LightGBM risk score on test
    s_te = test_scores["LightGBM"]
    frac_pos, mean_pred = calibration_curve(te.y.values, s_te, n_bins=8, strategy="quantile")
    calib = {"brier_test": float(brier_score_loss(te.y.values, s_te)),
             "reliability_bins": [{"mean_predicted": float(a), "observed_fraction": float(b)}
                                  for a, b in zip(mean_pred, frac_pos)]}

    # ---- multiclass fault type model (5 classes incl. shading), LightGBM
    cls = lgb.LGBMClassifier(n_estimators=400, learning_rate=0.03, num_leaves=15, min_child_samples=10,
                             class_weight="balanced", subsample=0.8, subsample_freq=1,
                             colsample_bytree=0.8, random_state=SEED, verbose=-1)
    cls.fit(Xtr, tr["label"].values)
    yp = cls.predict(te[FEATURES])
    labels = list(FAULT_LABELS.keys())
    mc = {
        "macro_f1": float(f1_score(te.label, yp, average="macro")),
        "per_class": classification_report(te.label, yp, labels=labels,
                                           target_names=list(FAULT_LABELS.values()), output_dict=True, zero_division=0),
        "confusion_matrix": confusion_matrix(te.label, yp, labels=labels).tolist(),
        "labels": list(FAULT_LABELS.values()),
    }
    print("multiclass macro-F1 (test):", round(mc["macro_f1"], 3))

    # ---- early-warning experiment: can we predict a fault that starts in the next 5 min
    # from windows that are still normal? (honest check for precursors)
    def future_target(df, horizon=10):
        y = df["y"].values
        fut = np.zeros(len(y), dtype=int)
        idx = df.index.values
        pos = set(idx[y == 1])
        for k, ix in enumerate(idx):
            fut[k] = int(any((ix + h) in pos for h in range(1, horizon + 1)))
        return fut
    ew = {}
    tr_n, te_n = tr[tr.y == 0], te[te.y == 0]
    ytr_f, yte_f = future_target(tr)[tr.y.values == 0], future_target(te)[te.y.values == 0]
    if ytr_f.sum() > 5 and yte_f.sum() > 5:
        ewm = lgb.LGBMClassifier(n_estimators=200, learning_rate=0.03, num_leaves=15,
                                 scale_pos_weight=(ytr_f == 0).sum() / ytr_f.sum(), random_state=SEED, verbose=-1)
        ewm.fit(tr_n[FEATURES], ytr_f)
        s = ewm.predict_proba(te_n[FEATURES])[:, 1]
        ew = {"horizon_min": 5, "test_positives": int(yte_f.sum()), "roc_auc": float(roc_auc_score(yte_f, s)),
              "pr_auc": float(average_precision_score(yte_f, s)), "base_rate": float(yte_f.mean())}
        # Control 1: weather/time-of-day only (no electrical signal). If this scores similarly, the
        # "early warning" is explained by the experiment schedule (faults injected late morning), not precursors.
        wf = ["irr", "pvt", "irr_delta"]
        ewc = lgb.LGBMClassifier(n_estimators=200, learning_rate=0.03, num_leaves=15,
                                 scale_pos_weight=(ytr_f == 0).sum() / ytr_f.sum(), random_state=SEED, verbose=-1)
        ewc.fit(tr_n[wf], ytr_f)
        ew["control_weather_only_roc_auc"] = float(roc_auc_score(yte_f, ewc.predict_proba(te_n[wf])[:, 1]))
        # Control 2: drop windows within 15 min AFTER a previous fault (back-to-back injections leave a
        # recovery transient that trivially precedes the next injection).
        def recent_fault(df, back=30):
            idx = df.index.values; pos = set(idx[df["y"].values == 1])
            return np.array([any((ix - h) in pos for h in range(1, back + 1)) for ix in idx])
        keep = ~recent_fault(te)[te.y.values == 0]
        if yte_f[keep].sum() > 3:
            ew["excluding_post_fault_15min_roc_auc"] = float(roc_auc_score(yte_f[keep], s[keep]))
            ew["excluding_post_fault_15min_positives"] = int(yte_f[keep].sum())
        ew["interpretation"] = ("Faults in this dataset were injected manually on a schedule; there is no "
                                "physical degradation process before onset. Treat early-warning scores here as "
                                "NOT evidence of prognostic capability.")
    print("early-warning (5 min ahead) test:", ew)

    # ---- uncertainty: exact (Clopper-Pearson) 95% CI for event recall on test
    from scipy.stats import beta
    ev = results["LightGBM"]["test"]["events"]
    k, n = ev["episodes_detected"], ev["episodes"]
    ci = (float(beta.ppf(0.025, k, n - k + 1)) if k > 0 else 0.0, float(beta.ppf(0.975, k + 1, n - k)) if k < n else 1.0)
    results["LightGBM"]["test"]["events"]["event_recall_95ci"] = ci
    print("LightGBM event recall 95% CI:", ci)

    # ---- blocked leave-one-fault-day-out CV (train on all other days, threshold from train-OOF-free rule:
    # reuse the validation threshold) -> variability across days
    allw = pd.concat([tr, va, te])
    cv = []
    for d in sorted(allw.loc[allw.y == 1, "day"].unique()):
        trd, ted = allw[allw.day != d], allw[allw.day == d]
        mm = lgb.LGBMClassifier(n_estimators=400, learning_rate=0.03, num_leaves=15, min_child_samples=20,
                                subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_lambda=1.0,
                                scale_pos_weight=(trd.y == 0).sum() / (trd.y == 1).sum(), random_state=SEED, verbose=-1)
        mm.fit(trd[FEATURES], trd.y)
        sc = mm.predict_proba(ted[FEATURES])[:, 1]
        wm, pr = window_metrics(ted.y.values, sc, thr)
        em = event_metrics(ted, pr)
        cv.append({"day": int(d), "recall": wm["recall"], "precision": wm["precision"], "f1": wm["f1"],
                   "episodes": em["episodes"], "detected": em["episodes_detected"]})
    cvdf = pd.DataFrame(cv)
    print(cvdf.round(3).to_string(index=False))
    loo = {"folds": cv, "recall_mean": float(cvdf.recall.mean()), "recall_min": float(cvdf.recall.min()),
           "precision_mean": float(cvdf.precision.mean()), "precision_min": float(cvdf.precision.min()),
           "events_detected": int(cvdf.detected.sum()), "events_total": int(cvdf.episodes.sum())}

    # ---- feature-set ablation (documented decision: drop raw weather / absolute values)
    from .features import ALL_FEATURES
    abl = {}
    for name, F in {"all_35": ALL_FEATURES, "deployed_25": FEATURES}.items():
        mm = lgb.LGBMClassifier(n_estimators=400, learning_rate=0.03, num_leaves=15, min_child_samples=20,
                                subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_lambda=1.0,
                                scale_pos_weight=pos_w, random_state=SEED, verbose=-1).fit(tr[F], ytr)
        t_ = pick_threshold(va.y.values, mm.predict_proba(va[F])[:, 1])
        wm, pr = window_metrics(te.y.values, mm.predict_proba(te[F])[:, 1], t_)
        c_ = np.abs(mm.booster_.predict(te[F], pred_contrib=True)[:, :-1]).mean(0)
        abl[name] = {"recall": wm["recall"], "precision": wm["precision"], "f1": wm["f1"], "pr_auc": wm["pr_auc"],
                     "events": event_metrics(te, pr)["episodes_detected"],
                     "top5": [F[i] for i in np.argsort(-c_)[:5]]}
    print("ablation:", abl)

    # ---- explanations: mean |SHAP| (LightGBM pred_contrib) on test
    contrib = lgbm.booster_.predict(te[FEATURES], pred_contrib=True)[:, :-1]
    shap_imp = pd.Series(np.abs(contrib).mean(0), index=FEATURES).sort_values(ascending=False)

    # ---- save artefacts
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    joblib.dump(lgbm, MODELS_DIR / "fault_binary_lgbm.joblib")
    joblib.dump(cls, MODELS_DIR / "fault_type_lgbm.joblib")
    joblib.dump({"scaler": scaler, "iso": iso}, MODELS_DIR / "isolation_forest.joblib")
    for name in ("Autoencoder (unsupervised)", "LSTM (sequence, 5 min)"):
        if name in scorers:
            import torch
            torch.save(scorers[name][1].state_dict(), MODELS_DIR / ("autoencoder.pt" if "Auto" in name else "lstm.pt"))
    # isolation-forest score threshold (validation) and train-normal score distribution for scaling
    iso_tr = -iso.score_samples(scaler.transform(tr.loc[tr.label == 0, FEATURES]))
    data_hash = hashlib.sha256(LAZZ_AMB.read_bytes()[:2_000_000]).hexdigest()[:16]
    meta = {
        "version": "1.0.0",
        "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "dataset": "Lazzaretti et al. (2020) PV fault dataset, github.com/clayton-h-costa/pv_fault_dataset (Apache-2.0)",
        "data_hash_prefix": data_hash,
        "window_seconds": WINDOW_SECONDS, "daylight_irr_min": DAYLIGHT_IRR_MIN,
        "features": FEATURES,
        "binary_model": "LightGBM", "threshold": thr,
        "threshold_policy": f"max F1 on validation subject to recall >= {TARGET_RECALL}",
        "fault_type_labels": FAULT_LABELS,
        "iso_threshold": results["Isolation Forest (unsupervised)"]["val"]["threshold"],
        "iso_train_normal_p50_p99": [float(np.percentile(iso_tr, 50)), float(np.percentile(iso_tr, 99))],
        "test_metrics": results["LightGBM"]["test"],
        "calibration": calib,
        "risk_score_note": ("Displayed risk % = piecewise-linear monotone map of the LightGBM score with the "
                            "validation threshold anchored at 60 % (see ml/inference.score_to_risk). It ranks windows "
                            "by similarity to labelled equipment faults. NOT a calibrated probability of future failure."),
        "split": {"train_days": "0-12", "val_days": "13", "test_days": "14-15"},
    }
    (MODELS_DIR / "model_meta.json").write_text(json.dumps(meta, indent=2, default=str))
    report = {"binary": results, "best_by_val_pr_auc": best, "within_0.01_of_best": tied, "deployed": "LightGBM",
              "multiclass": mc, "early_warning": ew, "leave_one_day_out": loo, "feature_ablation": abl, "calibration_lgbm": calib,
              "shap_importance": shap_imp.round(4).to_dict(),
              "sizes": {k: {"windows": int(len(v)), "positives": int(v.y.sum())} for k, v in sp.items()},
              "runtime_s": round(time.time() - t0, 1)}
    REPORTS_DIR.mkdir(exist_ok=True)
    (REPORTS_DIR / "metrics.json").write_text(json.dumps(report, indent=2, default=str))

    _figures(te, test_scores, results, mc, shap_imp, frac_pos, mean_pred)
    print(f"done in {time.time() - t0:.0f}s")


def _figures(te, test_scores, results, mc, shap_imp, frac_pos, mean_pred):
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    names = list(test_scores)
    colors = ["#338ced", "#00a888", "#e76624", "#9887ef", "#d28e05", "#e24d8b", "#9fb0c8"]
    fig, axes = plt.subplots(1, 2, figsize=(12, 4.4))
    for n, c in zip(names, colors):
        fpr, tpr, _ = roc_curve(te.y, test_scores[n])
        axes[0].plot(fpr, tpr, color=c, label=f"{n} ({results[n]['test']['roc_auc']:.3f})")
        p, r, _ = precision_recall_curve(te.y, test_scores[n])
        axes[1].plot(r, p, color=c, label=f"{n} ({results[n]['test']['pr_auc']:.3f})")
    axes[0].plot([0, 1], [0, 1], ls="--", color=ps.GRID)
    axes[0].set_xlabel("False positive rate"); axes[0].set_ylabel("Recall"); axes[0].set_title("ROC — test days 14–15")
    axes[1].axvline(0.8, ls="--", color=ps.INK2, lw=1); axes[1].text(0.805, 0.05, "target recall 0.80", color=ps.INK2, fontsize=8)
    axes[1].set_xlabel("Recall"); axes[1].set_ylabel("Precision"); axes[1].set_title("Precision–Recall — test")
    axes[0].legend(fontsize=7.5, loc="lower right"); axes[1].legend(fontsize=7.5, loc="lower left")
    fig.tight_layout(); fig.savefig(FIG_DIR / "10_roc_pr_curves.png", dpi=150); plt.close(fig)

    # model comparison bars (recall / precision / F1 at the val-chosen threshold)
    fig, ax = plt.subplots(figsize=(11, 4))
    x = np.arange(len(names)); wdt = 0.26
    for k, (metric, c) in enumerate([("recall", "#00a888"), ("precision", "#338ced"), ("f1", "#e76624")]):
        vals = [results[n]["test"][metric] for n in names]
        ax.bar(x + (k - 1) * wdt, vals, wdt - 0.03, color=c, label=metric.capitalize())
    ax.axhline(0.8, ls="--", color=ps.INK2, lw=1)
    ax.set_xticks(x); ax.set_xticklabels([n.replace(" (", "\n(") for n in names], fontsize=8)
    ax.set_ylim(0, 1.05); ax.legend(ncol=3, loc="upper center", bbox_to_anchor=(0.5, 1.15))
    ax.set_title("Test metrics at validation-tuned threshold (dashed: 80% recall target)", pad=28)
    fig.tight_layout(); fig.savefig(FIG_DIR / "11_model_comparison.png", dpi=150); plt.close(fig)

    # confusion matrices: binary LightGBM + multiclass
    cmb = np.array(results["LightGBM"]["test"]["confusion_matrix"])
    cmm = np.array(mc["confusion_matrix"])
    fig, axes = plt.subplots(1, 2, figsize=(12, 4.6), gridspec_kw={"width_ratios": [1, 1.5]})
    for ax, cm, labels, title in [(axes[0], cmb, ["no fault", "equipment fault"], "LightGBM binary — test"),
                                  (axes[1], cmm, ["normal", "short circ.", "degradation", "open circ.", "shading"],
                                   "LightGBM fault type — test")]:
        norm = cm / cm.sum(1, keepdims=True)
        ax.imshow(norm, cmap="Blues", vmin=0, vmax=1)
        for i in range(cm.shape[0]):
            for j in range(cm.shape[1]):
                ax.text(j, i, f"{cm[i, j]}\n{norm[i, j]:.0%}", ha="center", va="center", fontsize=8,
                        color="white" if norm[i, j] > .5 else "#0b0b0b")
        ax.set_xticks(range(len(labels))); ax.set_xticklabels(labels, rotation=20)
        ax.set_yticks(range(len(labels))); ax.set_yticklabels(labels)
        ax.set_xlabel("Predicted"); ax.set_ylabel("Actual"); ax.set_title(title); ax.grid(False)
    fig.tight_layout(); fig.savefig(FIG_DIR / "12_confusion_matrices.png", dpi=150); plt.close(fig)

    top = shap_imp.head(12)[::-1]
    fig, ax = plt.subplots(figsize=(7.5, 4.6))
    ax.barh(top.index, top.values, color="#00a888", height=0.6)
    ax.set_xlabel("mean |SHAP contribution| (log-odds)"); ax.set_title("What drives the risk score (LightGBM, test)")
    ax.grid(axis="y", visible=False)
    fig.tight_layout(); fig.savefig(FIG_DIR / "13_feature_importance.png", dpi=150); plt.close(fig)

    fig, ax = plt.subplots(figsize=(5.2, 4.6))
    ax.plot([0, 1], [0, 1], ls="--", color=ps.GRID)
    ax.plot(mean_pred, frac_pos, marker="o", color="#338ced", ms=8)
    ax.set_xlabel("Mean risk score in bin"); ax.set_ylabel("Observed fault fraction")
    ax.set_title("Reliability of the risk score (test)")
    fig.tight_layout(); fig.savefig(FIG_DIR / "14_calibration.png", dpi=150); plt.close(fig)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--fast", action="store_true")
    main(**vars(ap.parse_args()))
