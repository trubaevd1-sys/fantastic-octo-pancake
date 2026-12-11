"""The API image installs only requirements.txt: runtime modules must not import training-only packages."""
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

BLOCK = """
import sys
class _Block:
    def find_spec(self, name, path=None, target=None):
        if name.split('.')[0] in {'matplotlib', 'torch', 'xgboost', 'seaborn'}:
            raise ImportError('training-only package imported at runtime: ' + name)
sys.meta_path.insert(0, _Block())
import ml.inference, ml.plant_model, backend.app.pipeline, backend.app.main
print('ok')
"""


def test_runtime_imports_without_training_packages():
    r = subprocess.run([sys.executable, "-c", BLOCK], cwd=ROOT, capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stderr[-2000:]
    assert "ok" in r.stdout
