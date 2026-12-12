ARG BASE_IMAGE=python:3.13-slim
FROM ${BASE_IMAGE}

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    SOLAR_DB_PATH=/app/data/db/solarpredict.db SOLAR_SCHEDULER=1 SOLAR_DAILY_AT=02:00 SOLAR_SEED_DAYS=14
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY ml ./ml
COPY backend ./backend
COPY frontend ./frontend
COPY models ./models
COPY scripts ./scripts
COPY data/raw/dataset_amb.mat data/raw/dataset_elec.mat data/raw/LICENSE_lazzaretti_pv_fault_dataset.txt ./data/raw/
COPY data/samples ./data/samples
# Secondary dataset: fetched at build time (if the network is unavailable the app runs with the test plant only)
RUN ./scripts/download_data.sh || echo "WARNING: Kaggle plant data not downloaded"
# Pre-compute the windowed feature cache so the first start is fast
RUN python -c "from ml.data import lazzaretti_windows; lazzaretti_windows()"
EXPOSE 8000
# Hosting platforms (Render, Koyeb, Hugging Face…) pass the port in $PORT; locally it is 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD python -c "import os,urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://localhost:%s/health' % os.environ.get('PORT','8000'),timeout=4).status==200 else 1)"
CMD ["sh", "-c", "exec uvicorn backend.app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
