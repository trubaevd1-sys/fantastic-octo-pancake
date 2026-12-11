import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


@pytest.fixture(scope="session")
def client(tmp_path_factory):
    db = tmp_path_factory.mktemp("db") / "test.db"
    os.environ["SOLAR_DB_PATH"] = str(db)
    os.environ["SOLAR_SCHEDULER"] = "0"
    os.environ["SOLAR_SEED_DAYS"] = "3"
    import importlib

    import backend.app.db as dbmod
    importlib.reload(dbmod)
    import backend.app.pipeline as pl
    importlib.reload(pl)
    import backend.app.main as main
    importlib.reload(main)
    from fastapi.testclient import TestClient
    with TestClient(main.app) as c:
        c.db_path = db
        yield c


@pytest.fixture(scope="session")
def samples():
    return ROOT / "data" / "samples"
