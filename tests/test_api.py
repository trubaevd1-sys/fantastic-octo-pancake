import sqlite3

import pandas as pd
import pytest

from ml.data import kaggle_available


def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200
    d = r.json()
    assert d["status"] == "ok" and d["models_loaded"] and d["processed_days"] == 3


def test_openapi_and_frontend(client):
    assert client.get("/docs").status_code == 200
    paths = client.get("/openapi.json").json()["paths"]
    for p in ["/health", "/devices", "/predictions", "/predict", "/upload", "/analytics", "/reports", "/reports/generate"]:
        assert p in paths
    assert "SolarPredict" in client.get("/").text


def test_devices(client):
    devs = client.get("/devices").json()
    ids = {d["id"] for d in devs}
    assert {"LAB-ARRAY-01", "LAB-STR-1", "LAB-STR-2"} <= ids
    types = {d["type"] for d in devs}
    assert {"pv_array", "pv_string", "inverter", "junction_box"} <= types
    d = client.get("/devices/LAB-ARRAY-01").json()
    assert d["telemetry"] and d["prediction_history"]
    assert client.get("/devices/NOPE").status_code == 404


def test_predict_valid_and_invalid(client):
    rec = [{"vdc1": 270, "vdc2": 268, "idc1": 8.9, "idc2": 8.7, "irr": 950, "pvt": 45}] * 60
    r = client.post("/predict", json={"kind": "string", "records": rec, "device_id": "T-1"})
    assert r.status_code == 200
    s = r.json()["summary"]
    assert 0 <= s["risk_pct"] <= 100 and s["band"] in {"low", "medium", "high", "critical"}
    assert client.post("/predict", json={"records": []}).status_code == 422
    assert client.post("/predict", json={"records": [{"x": 1}]}).status_code == 400
    assert client.post("/predict", json={"kind": "string", "records": rec[:10]}).status_code == 400
    assert client.post("/predict", json={"kind": "bogus", "records": rec}).status_code == 422


def test_upload_string_csv(client, samples):
    with open(samples / "string_faults_day12.csv", "rb") as f:
        r = client.post("/upload", files={"file": ("faults.csv", f, "text/csv")})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["schema"] == "string" and d["summary"]["risk_pct"] >= 80 and d["upload_id"] >= 1
    assert client.get("/uploads").json()[0]["filename"] == "faults.csv"


@pytest.mark.skipif(not kaggle_available(), reason="Kaggle data not downloaded")
def test_upload_inverter_csv(client, tmp_path):
    from ml.config import KAGGLE_DIR
    g = pd.read_csv(KAGGLE_DIR / "Plant_2_Generation_Data.csv")
    w = pd.read_csv(KAGGLE_DIR / "Plant_2_Weather_Sensor_Data.csv")
    m = g.merge(w[["DATE_TIME", "AMBIENT_TEMPERATURE", "MODULE_TEMPERATURE", "IRRADIATION"]], on="DATE_TIME")
    p = tmp_path / "inv.csv"
    m[m.DATE_TIME.str.startswith("2020-06-07")].to_csv(p, index=False)
    with open(p, "rb") as f:
        r = client.post("/upload?plant=2", files={"file": ("inv.csv", f, "text/csv")})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["schema"] == "inverter" and d["inverters"] == 22


def test_upload_rejects_bad_files(client):
    assert client.post("/upload", files={"file": ("x.txt", b"a,b\n1,2", "text/plain")}).status_code == 415
    assert client.post("/upload", files={"file": ("x.csv", b"a,b\n1,2", "text/csv")}).status_code == 400
    assert client.post("/upload?plant=5", files={"file": ("x.csv", b"a,b\n1,2", "text/csv")}).status_code == 422


def test_pipeline_run_persists_to_db(client):
    con = sqlite3.connect(client.db_path)
    before = con.execute("SELECT COUNT(*) FROM predictions WHERE source='daily_pipeline'").fetchone()[0]
    r = client.post("/pipeline/run")
    assert r.status_code == 200 and r.json()["status"] == "ok"
    day = r.json()["for_date"]
    after = con.execute("SELECT COUNT(*) FROM predictions WHERE source='daily_pipeline'").fetchone()[0]
    assert after > before
    assert con.execute("SELECT status FROM runs ORDER BY id DESC LIMIT 1").fetchone()[0] == "ok"
    assert con.execute("SELECT COUNT(*) FROM reports WHERE report_date=?", (day,)).fetchone()[0] == 1
    # idempotent re-run of the same date does not duplicate predictions
    client.post("/pipeline/run", json={"date": day})
    again = con.execute("SELECT COUNT(*) FROM predictions WHERE source='daily_pipeline'").fetchone()[0]
    assert again == after
    assert client.post("/pipeline/run", json={"date": "2030-01-01"}).status_code == 400


def test_fault_day_produces_events(client):
    r = client.post("/pipeline/run", json={"date": "2020-05-27"})   # dataset day 12: injected faults
    assert r.status_code == 200
    ev = client.get("/events", params={"for_date": "2020-05-27"}).json()
    types = {e["fault_type"] for e in ev}
    assert {"short_circuit", "degradation", "open_circuit"} <= types
    p = client.get("/predictions", params={"device_id": "LAB-ARRAY-01", "for_date": "2020-05-27"}).json()
    assert p and p[0]["band"] == "critical"


def test_reports_and_analytics(client):
    reps = client.get("/reports").json()
    assert reps
    g = client.post("/reports/generate").json()
    assert g["payload"]["devices_checked"] > 0 and "disclaimer" in g["payload"]
    md = client.get(f"/reports/{g['id']}/markdown").text
    assert md.startswith("# SolarPredict AI")
    assert client.get("/reports/99999").status_code == 404
    a = client.get("/analytics", params={"site": "LAB", "days": 7}).json()
    assert a["telemetry"] and a["risk"]
    assert client.get("/analytics", params={"site": "XX"}).status_code == 422
    s = client.get("/summary").json()
    assert s["devices_total"] >= 5 and "bands" in s
    assert client.get("/risk-bands", params={"score": 85}).json()["band"] == "critical"
    assert client.get("/model").json()["alarm_risk_pct"] == 60.0


def test_pwa_manifest_and_service_worker(client):
    m = client.get("/manifest.webmanifest")
    assert m.status_code == 200 and "manifest" in m.headers["content-type"]
    body = m.json()
    assert body["display"] == "standalone"
    for icon in body["icons"]:  # every icon the manifest names is actually served
        assert client.get("/" + icon["src"]).status_code == 200
    sw = client.get("/sw.js")
    assert sw.status_code == 200 and "javascript" in sw.headers["content-type"]
    assert "fetch" in sw.text
