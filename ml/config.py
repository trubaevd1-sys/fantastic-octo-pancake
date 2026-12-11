"""Central paths and constants shared by ML scripts and the backend."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_RAW = ROOT / "data" / "raw"
DATA_PROCESSED = ROOT / "data" / "processed"
MODELS_DIR = ROOT / "models"
REPORTS_DIR = ROOT / "reports"
FIG_DIR = REPORTS_DIR / "figures"

LAZZ_AMB = DATA_RAW / "dataset_amb.mat"
LAZZ_ELEC = DATA_RAW / "dataset_elec.mat"
KAGGLE_DIR = DATA_RAW / "kaggle_solar_power"

# Lazzaretti et al. (2020) dataset: the README states 16 days of operation; 1,373,798 samples
# over 16 days => ~1 sample / second. We treat the sample index as seconds since start (an
# explicit assumption: the .mat files contain no absolute timestamps).
SAMPLES_PER_SECOND = 1.0
WINDOW_SECONDS = 30            # aggregation window for features
DAYLIGHT_IRR_MIN = 50.0        # W/m^2; windows below this are not scored (night / dawn)

FAULT_LABELS = {
    0: "normal",
    1: "short_circuit",
    2: "degradation",
    3: "open_circuit",
    4: "shading",
}
FAULT_LABELS_UA = {
    "normal": "Норма",
    "short_circuit": "Коротке замикання між модулями",
    "degradation": "Деградація / зростання опору з'єднання",
    "open_circuit": "Обрив ланцюга стрінга",
    "shading": "Затінення (не відмова обладнання)",
}
EQUIPMENT_FAULT_CLASSES = (1, 2, 3)   # artificially introduced electrical faults
# 4 (shading) is natural shade from nearby buildings: an operational anomaly, NOT an equipment fault.

# Chronological split by day index (0..15)
SPLIT_DAYS = {"train": range(0, 13), "val": range(13, 14), "test": range(14, 16)}

# Preliminary interpretation bands for the risk score (percent). See docs/MODEL_CARD.md.
RISK_BANDS = [(0, 30, "low"), (30, 60, "medium"), (60, 80, "high"), (80, 101, "critical")]
RISK_BANDS_UA = {"low": "Низький", "medium": "Середній", "high": "Високий", "critical": "Критичний"}


def risk_band(score_pct: float) -> str:
    for lo, hi, name in RISK_BANDS:
        if lo <= score_pct < hi:
            return name
    return "critical"
