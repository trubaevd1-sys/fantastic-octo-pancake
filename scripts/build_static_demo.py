"""Build a static, server-less copy of the dashboard for online viewing.

The real service (FastAPI + SQLite + models) is run once in-process; every GET the UI needs is saved to
snap/*.json, and the three sample CSVs are analysed by the real POST /upload. The UI files are copied with
small static-mode edits and scripts/static_demo/demo.js answers fetch() calls from the snapshot.

    python scripts/build_static_demo.py            # -> dist/static-demo/
"""
from __future__ import annotations

import json
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "dist" / "static-demo"
REPO_URL = os.environ.get("SOLAR_REPO_URL", "https://github.com/trubaevd1-sys/fantastic-octo-pancake")
PLOTLY_CDN = "https://cdn.plot.ly/plotly-2.35.3.min.js"
SAMPLES = ["string_faults_day12.csv", "string_normal_day5.csv", "string_mixed_day14_test.csv"]


def key(path: str) -> str:
    return re.sub(r"[^A-Za-z0-9]+", "_", path.lstrip("/"))


def main() -> None:
    tmp = Path(tempfile.mkdtemp())
    os.environ.update(SOLAR_DB_PATH=str(tmp / "demo.db"), SOLAR_SCHEDULER="0", SOLAR_SEED_DAYS="14")
    sys.path.insert(0, str(ROOT))
    from fastapi.testclient import TestClient

    from backend.app.main import app

    if OUT.exists():
        shutil.rmtree(OUT)
    snap = OUT / "snap"
    snap.mkdir(parents=True)

    def save(name: str, body) -> None:
        (snap / f"{name}.json").write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")))

    with TestClient(app) as c:
        def get(path: str):
            r = c.get(path)
            r.raise_for_status()
            save(key(path), r.json())
            return r.json()

        for s in SAMPLES:  # real analysis of the sample files, recorded in the uploads history
            with open(ROOT / "data" / "samples" / s, "rb") as fh:
                r = c.post("/upload?kind=auto&plant=1", files={"file": (s, fh, "text/csv")})
            r.raise_for_status()
            save(f"upload_{key(s)}", r.json())

        for p in ["/health", "/summary", "/model", "/uploads?limit=20", "/reports", "/pipeline/runs?limit=10",
                  "/predictions?min_risk=30&source=daily_pipeline&limit=3000", "/events?limit=500"]:
            get(p)
        for d in get("/devices"):
            for days in (1, 2):
                get(f"/devices/{d['id']}?days={days}")
        for site in ("LAB", "P1", "P2"):
            for days in (3, 7, 14, 34):
                get(f"/analytics?site={site}&days={days}")
        for rep in c.get("/reports").json():
            get(f"/reports/{rep['id']}")

    # UI files with static-mode edits
    (OUT / "static").mkdir()
    shutil.copy(ROOT / "frontend" / "static" / "app.css", OUT / "static" / "app.css")
    shutil.copy(ROOT / "scripts" / "static_demo" / "demo.js", OUT / "static" / "demo.js")
    shutil.copytree(ROOT / "frontend" / "static" / "icons", OUT / "static" / "icons")
    shutil.copy(ROOT / "frontend" / "manifest.webmanifest", OUT / "manifest.webmanifest")
    shutil.copy(ROOT / "frontend" / "sw.js", OUT / "sw.js")  # installable app + offline copy of the snapshot
    js = (ROOT / "frontend" / "static" / "app.js").read_text()
    for s in SAMPLES:
        js = js.replace(f'<a href="/samples/{s}" download>', f'<a href="#" data-sample="{s}">▶ ')
    js = js.replace('<a class="btn" href="/reports/${r.id}/markdown" target="_blank">Markdown</a>', "")
    js = js.replace("Приклади (реальні фрагменти датасету Lazzaretti)",
                    "Приклади (реальні фрагменти датасету Lazzaretti) — натисніть, щоб проаналізувати")
    (OUT / "static" / "app.js").write_text(js)

    html = (ROOT / "frontend" / "index.html").read_text()
    html = html.replace('<link rel="stylesheet" href="/static/app.css">', '<link rel="stylesheet" href="static/app.css">')
    html = html.replace('<script src="/static/vendor/plotly.min.js" defer></script>', f'<script src="{PLOTLY_CDN}" defer></script>')
    html = html.replace('<script src="/static/app.js" defer></script>',
                        '<script src="static/demo.js"></script>\n  <script src="static/app.js" defer></script>')
    html = html.replace('</title>', '</title>\n  <meta name="claude:search" content="Онлайн-демо SolarPredict AI: панель моніторингу (працює і на телефоні, можна встановити як додаток) сонячної електростанції з оцінкою ризику несправностей обладнання. Можна переглянути стан станції, список обладнання, AI-прогноз із факторами, аналітику, приклади аналізу CSV і щоденні звіти. Дані — знімок відкритих датасетів.">', 1)
    html = html.replace('<a href="/docs" target="_blank" rel="noopener">API · Swagger ↗</a>',
                        f'<a href="{REPO_URL}" target="_blank" rel="noopener">Код на GitHub ↗</a>')
    html = html.replace("<b>Демо на відкритих даних.</b>",
                        "<b>Онлайн-демо: знімок даних без сервера.</b> Кнопки запуску аналізу та завантаження власних CSV "
                        "працюють у повній версії (запуск локально або Docker). <b>Демо на відкритих даних.</b>")
    (OUT / "index.html").write_text(html)

    n = len(list(snap.glob("*.json")))
    size = sum(f.stat().st_size for f in OUT.rglob("*") if f.is_file())
    print(f"static demo: {OUT}  ({n} snapshot files, {size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
