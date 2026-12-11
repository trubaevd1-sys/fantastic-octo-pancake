# Архітектура SolarPredict AI

```mermaid
flowchart TB
  subgraph Data[Дані]
    L[Lazzaretti 2020 .mat<br/>стрінги ~1 Гц + мітки]
    K[Kaggle CSV<br/>44 інвертори, 15 хв]
    U[CSV користувача / API]
  end
  subgraph ML[ml/ — Python]
    F[features.py<br/>вікна 30 с, каузальні ознаки]
    T[train.py<br/>7 моделей, часовий поділ,<br/>поріг на валідації]
    PM[plant_model.py<br/>очікувана потужність + peer ratio]
    I[inference.py<br/>ризик %, тип, SHAP-фактори,<br/>рекомендації]
  end
  subgraph BE[backend/ — FastAPI]
    API[REST API + Swagger /docs]
    PL[pipeline.py<br/>щоденний конвеєр]
    SCH[планувальник<br/>щодня о SOLAR_DAILY_AT]
    DB[(SQLite<br/>devices · telemetry · predictions<br/>events · runs · reports · uploads)]
  end
  FE[frontend/ — SPA<br/>Dashboard · Обладнання · AI Prediction<br/>Аналітика · Завантаження · Звіти]
  L --> F --> T --> M[(models/)]
  K --> PM --> M
  M --> I
  U --> API --> I
  SCH --> PL --> I
  PL --> DB
  API <--> DB
  FE <--> API
```

## Компоненти

| Шар | Технології | Відповідальність |
|---|---|---|
| ML | pandas, NumPy, scikit-learn, LightGBM, XGBoost, PyTorch (лише експерименти), matplotlib | дані, ознаки, навчання, оцінка, інференс |
| Backend | FastAPI, uvicorn, sqlite3 | API, валідація, конвеєр, планувальник, звіти |
| Frontend | HTML/CSS/vanilla JS, Plotly.js (локально, без CDN) | 6 сторінок, адаптивний темний інтерфейс |
| DevOps | Docker, docker-compose, pytest, Playwright | контейнер, тести, UI-smoke-тест |

**Чому так.** Один процес і один контейнер дають мінімум точок відмови на демо: frontend віддається тим самим FastAPI. SQLite не потребує сервера, а схема переноситься на PostgreSQL без змін у коді запитів. Vanilla JS не потребує збирання. Plotly вбудований у репозиторій, тому демо працює без інтернету.

## Щоденний конвеєр (`backend/app/pipeline.py`)

1. Обирається наступний необроблений день демо-календаря (або дата з `POST /pipeline/run`).
2. **Тестова СЕС:** вікна дня → `score_string_windows` → ризик кожного вікна → епізоди тривоги (`events`) → підсумок пристрою (`predictions`) → 5-хвилинні агрегати (`telemetry`).
3. **Plant 1/2:** інтервали дня → очікувана потужність, peer ratio, ККД → денний індекс аномалії на інвертор. Інвертор без даних отримує 60 («перевірити зв'язок»).
4. Формується щоденний звіт (`reports`), а в журнал (`runs`) записується статус. Повторний запуск того самого дня **ідемпотентний**.
5. Автоматичний запуск — фонова задача FastAPI (`SOLAR_SCHEDULER=1`, час `SOLAR_DAILY_AT`). Ручний — кнопка «Запустити щоденний аналіз» або `POST /pipeline/run`.

**Демо-календар.** Обидва датасети відтворюються на одному календарі з 2020-05-15. Kaggle має справжні дати. День k датасету Lazzaretti відображається на 2020-05-15 + k, бо в оригіналі абсолютних дат немає. При першому старті обробляються 14 днів (`SOLAR_SEED_DAYS`), щоб була історія. Кожен наступний запуск додає один день.

## Схема БД

| Таблиця | Ключові поля |
|---|---|
| devices | id, name, type (pv_array / pv_string / inverter / transformer / junction_box / weather_station), site, has_telemetry, parent_id, meta |
| telemetry | device_id, ts, power_kw, voltage_v, current_a, temperature_c, ambient_c, irradiance, efficiency, risk_pct, extra |
| predictions | device_id, for_date, run_id, risk_pct, band, fault_type, score_kind (fault_risk / anomaly_index), details (фактори, рекомендації), source (daily_pipeline / api / upload), model_version |
| events | device_id, for_date, start_ts, end_ts, fault_type, peak_risk, windows |
| runs | for_date, started_at, finished_at, status, trigger (seed / manual / scheduler) |
| reports | report_date (unique), payload (JSON) |
| uploads | filename, rows, schema, summary |
