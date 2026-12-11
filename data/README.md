# data/

| Шлях | Що | Ліцензія | У git? |
|---|---|---|---|
| `raw/dataset_amb.mat`, `raw/dataset_elec.mat` | Lazzaretti et al. (2020): радіація, T модуля, мітка `f_nv`; V та I двох стрінгів | Apache-2.0 (`raw/LICENSE_lazzaretti_pv_fault_dataset.txt`) | так |
| `raw/kaggle_solar_power/*.csv` | Kaggle Solar Power Generation Data (4 файли) | не перевірено (див. Kaggle) | **ні** → `scripts/download_data.sh` |
| `samples/*.csv` | фрагменти Lazzaretti для демо завантаження (день 12 з несправностями, день 5 норма, тестовий день 14) | Apache-2.0 (похідні) | так |
| `processed/` | кеш вікон 30 с (parquet), створюється автоматично | — | ні |
| `solarpredict.db` | SQLite БД сервісу, створюється автоматично | — | ні |

Детальний опис колонок, кількостей і причин вибору: [../docs/DATASET.md](../docs/DATASET.md).
