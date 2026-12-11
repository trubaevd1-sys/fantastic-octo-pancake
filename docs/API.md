# API

Інтерактивна документація Swagger: **http://localhost:8000/docs** (ReDoc: `/redoc`, схема: `/openapi.json`).

Помилки повертаються у форматі `{"error": "...", "message": "...", "details": [...]}`:
* 400 — некоректні дані (невідома схема CSV, замало рядків, дата поза періодом);
* 404 — не знайдено;
* 413 — файл завеликий;
* 415 — не CSV;
* 422 — помилка валідації;
* 503 — моделі не навчені.

| Метод | Шлях | Опис |
|---|---|---|
| GET | `/health` | Стан сервісу, чи завантажені моделі, кількість пристроїв і оброблених днів |
| GET | `/model` | Модель, поріг, тестові метрики, калібрування, рівні ризику |
| GET | `/devices?site=&type=` | Реєстр обладнання з останнім ризиком і статусом |
| GET | `/devices/{id}?days=3` | Пристрій: телеметрія, історія прогнозів, складові |
| GET | `/predictions?device_id=&for_date=&source=&min_risk=&limit=` | Збережені прогнози |
| POST | `/predict` | Прогноз за JSON-телеметрією (схеми `string` / `inverter`) |
| POST | `/upload?kind=auto&plant=1&device_id=` | Завантаження CSV (multipart, поле `file`, ≤ 25 МБ) → аналіз + запис у БД |
| GET | `/uploads` | Історія завантажень |
| GET | `/summary` | Дані для Dashboard (останній день) |
| GET | `/analytics?site=LAB\|P1\|P2&days=7` | Часові ряди, аномалії, порівняння, динаміка ризику |
| GET | `/events?for_date=` | Епізоди несправностей (тестова СЕС) |
| GET | `/reports` | Список щоденних звітів |
| GET | `/reports/{id}` · `/reports/{id}/markdown` | Звіт у JSON / Markdown |
| POST | `/reports/generate` `{"date": "2020-05-27"}` | Сформувати або оновити звіт за день |
| POST | `/pipeline/run` `{"date": null}` | Ручний запуск щоденного аналізу (наступний день або вказана дата) |
| GET | `/pipeline/runs` | Журнал запусків |
| GET | `/risk-bands?score=85` | Рівень ризику для значення |

## Приклади

```bash
curl -s localhost:8000/health
```

```bash
curl -s -F "file=@data/samples/string_faults_day12.csv" "localhost:8000/upload"
```

```bash
curl -s -X POST localhost:8000/pipeline/run -H 'content-type: application/json' -d '{"date":"2020-05-27"}'
```

```bash
python -c "import json;print(json.dumps({'kind':'string','device_id':'DEMO','records':[{'vdc1':270,'vdc2':268,'idc1':8.9,'idc2':8.7,'irr':950,'pvt':45}]*60}))" | curl -s -X POST localhost:8000/predict -H 'content-type: application/json' -d @-
```

Фрагмент відповіді `/predict` (схема `string`):

```json
{"schema": "string", "rows": 60, "windows": 2, "windows_daylight": 2,
 "summary": {"risk_pct": 0.0, "band": "low", "fault_type": "normal", "alarm_episodes": 0,
             "factors": [], "recommendations": ["Дій не потрібно; продовжувати моніторинг"]},
 "series": [{"t_start_s": 0, "risk_pct": 0.0, "fault_type": "normal", "band": "low", "alarm": false}]}
```

**Схеми CSV.**
* **string** — `vdc1, vdc2, idc1, idc2, irr, pvt`: 1 рядок на секунду, щонайменше 30 рядків.
* **inverter** — `DATE_TIME, SOURCE_KEY, DC_POWER, AC_POWER, IRRADIATION, MODULE_TEMPERATURE, AMBIENT_TEMPERATURE`: крок 15 хв, як у Kaggle.
