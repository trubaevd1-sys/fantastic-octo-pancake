#!/usr/bin/env bash
# Downloads the secondary dataset (Kaggle "Solar Power Generation Data", anikannal) from the copy kept in the
# CMU Auton Lab predictive-maintenance repository on GitHub (Kaggle itself requires a login).
# The primary dataset (Lazzaretti et al. 2020, Apache-2.0) is already in data/raw/.
set -euo pipefail
DIR="$(cd "$(dirname "$0")/.." && pwd)/data/raw/kaggle_solar_power"
BASE="https://raw.githubusercontent.com/autonlab/predictive-maintenance/d8d3ab6221944ddc1f15d902ae25bb6faa25c5f5/Solar%20Power%20Generation/Datasets"
mkdir -p "$DIR"
for f in Plant_1_Generation_Data Plant_1_Weather_Sensor_Data Plant_2_Generation_Data Plant_2_Weather_Sensor_Data; do
  if [ ! -s "$DIR/$f.csv" ]; then
    echo "downloading $f.csv"
    if command -v curl >/dev/null; then curl -fsSL --retry 3 -o "$DIR/$f.csv" "$BASE/$f.csv"; \
    else python3 -c "import sys,urllib.request; urllib.request.urlretrieve(sys.argv[1], sys.argv[2])" "$BASE/$f.csv" "$DIR/$f.csv"; fi
  fi
done
echo "Kaggle plant data in $DIR"
