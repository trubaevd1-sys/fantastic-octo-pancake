"""SQLite persistence (stdlib sqlite3; one file, no server)."""
from __future__ import annotations

import json
import os
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DB_PATH = Path(os.environ.get("SOLAR_DB_PATH", ROOT / "data" / "solarpredict.db"))
_lock = threading.RLock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, site TEXT NOT NULL,
    source TEXT NOT NULL, has_telemetry INTEGER NOT NULL DEFAULT 1, parent_id TEXT, meta TEXT
);
CREATE TABLE IF NOT EXISTS telemetry (
    device_id TEXT NOT NULL, ts TEXT NOT NULL, power_kw REAL, voltage_v REAL, current_a REAL,
    temperature_c REAL, ambient_c REAL, irradiance REAL, efficiency REAL, risk_pct REAL, extra TEXT,
    PRIMARY KEY (device_id, ts)
);
CREATE TABLE IF NOT EXISTS predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, device_id TEXT NOT NULL, for_date TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), run_id INTEGER, risk_pct REAL NOT NULL,
    band TEXT NOT NULL, fault_type TEXT, score_kind TEXT NOT NULL, details TEXT, source TEXT NOT NULL,
    model_version TEXT
);
CREATE INDEX IF NOT EXISTS ix_pred_dev ON predictions(device_id, for_date);
CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, device_id TEXT NOT NULL, for_date TEXT NOT NULL,
    start_ts TEXT, end_ts TEXT, fault_type TEXT, peak_risk REAL, windows INTEGER, run_id INTEGER
);
CREATE TABLE IF NOT EXISTS runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, for_date TEXT NOT NULL, started_at TEXT NOT NULL,
    finished_at TEXT, status TEXT NOT NULL, trigger TEXT NOT NULL, n_devices INTEGER, n_predictions INTEGER,
    message TEXT
);
CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT, report_date TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS uploads (
    id INTEGER PRIMARY KEY AUTOINCREMENT, filename TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
    rows INTEGER, schema TEXT, summary TEXT
);
"""


def connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_PATH, check_same_thread=False, timeout=30)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    return con


@contextmanager
def tx():
    with _lock:
        con = connect()
        try:
            yield con
            con.commit()
        except Exception:
            con.rollback()
            raise
        finally:
            con.close()


def init_db():
    with tx() as con:
        con.executescript(SCHEMA)


def rows(sql: str, params=()) -> list[dict]:
    with tx() as con:
        return [_decode(dict(r)) for r in con.execute(sql, params).fetchall()]


def one(sql: str, params=()) -> dict | None:
    r = rows(sql, params)
    return r[0] if r else None


def _decode(d: dict) -> dict:
    for k in ("meta", "details", "payload", "summary", "extra"):
        if k in d and isinstance(d[k], str):
            try:
                d[k] = json.loads(d[k])
            except ValueError:
                pass
    return d


def dumps(o) -> str:
    return json.dumps(o, ensure_ascii=False, default=_default)


def _default(o):
    try:
        import numpy as np
        if isinstance(o, (np.integer,)):
            return int(o)
        if isinstance(o, (np.floating,)):
            return None if np.isnan(o) else float(o)
        if isinstance(o, np.bool_):
            return bool(o)
    except ImportError:
        pass
    return str(o)
