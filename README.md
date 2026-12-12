# ☀️ SolarPredict AI

**AI-сервіс виявлення та прогнозування ризику відмов обладнання сонячних електростанцій.**
Хакатон INTITA Demo Day · технічне завдання партнера KNESS.

**🚀 Повна версія (Render, безкоштовний план):** https://solarpredict-ai.onrender.com — працюють щоденний аналіз, завантаження CSV і Swagger `/docs`; після простою перше відкриття ~1 хв.

**🌐 Онлайн-демо (GitHub Pages):** https://trubaevd1-sys.github.io/fantastic-octo-pancake/ — знімок даних без сервера; повна версія з щоденним аналізом і завантаженням власних CSV запускається локально (нижче). · **Посібник для початківців:** [docs/USER_GUIDE.md](docs/USER_GUIDE.md)

Сервіс приймає телеметрію СЕС і виявляє аномальну роботу. Для кожного пристрою він оцінює ризик несправності у відсотках, називає ймовірний тип, пояснює фактори та дає рекомендації для перевірки. Результати щодня зберігаються в базі, з них формуються звіти.

> **Чесно про дані.** Демонстрація працює на **відкритих датасетах**, а не на телеметрії KNESS:
> (1) реальні виміри grid-tie СЕС із мітками **штучно внесених** несправностей (Lazzaretti et al., 2020, Apache-2.0);
> (2) реальна телеметрія 44 інверторів двох СЕС **без міток відмов** (Kaggle).
> «Ризик, %» — індекс моделі, а **не** каліброванa ймовірність відмови. Подробиці: [docs/DATASET.md](docs/DATASET.md), [docs/MODEL_CARD.md](docs/MODEL_CARD.md).

![Dashboard](docs/img/dashboard.png)

## Ключові результати (тестові дні, яких модель не бачила)

| Метрика | Значення |
|---|---|
| Recall (вікна 30 с з несправністю) | **99,1%** |
| Виявлено епізодів відмов | **12 з 12** (95% ДІ 73,5–100%); leave-one-day-out: **32 з 32** |
| Precision · F1 | 94,3% · 0,967 |
| ROC-AUC · PR-AUC | 1,000 · 0,997 |
| Тип несправності (5 класів) | macro-F1 0,975 |
| Хибні тривоги | 0,89 / год світлового дня |

Ціль ТЗ «виявляти ≥ 8 з 10 відмов» **досягнута для виявлення несправностей** на відкритому датасеті.
**Прогноз майбутніх відмов цим датасетом не доведено**: аналіз показав, що «раннє попередження» пояснюється розкладом експерименту (розділ 5 [аналітичного звіту](reports/ANALYSIS_REPORT.md)). План переходу до прогнозу на даних KNESS — у [model card](docs/MODEL_CARD.md).

## Можливості

Інтерфейс — світла «диспетчерська» тема з помаранчевим акцентом за макетом команди (HelioPulse): біле бічне меню, KPI-картки, бейджі ризику з кольоровою позначкою, мнемосхема станції, фото СЕС на фоні, нижнє меню на телефоні.

| Сторінка | Що показує |
|---|---|
| **Головна панель** | стан станції, KPI, **однолінійна мнемосхема** (метеостанція → інвертори → трансформатор → генерація; для тестової СЕС — стрінги → масив → комірки → інвертор), графік генерації, **«Мій план на сьогодні»** з галочками, обрані пристрої, контроль вузлів, розподіл і динаміка ризику, епізоди |
| **Моніторинг обладнання** | 53 пристрої: фільтр-кнопки за типом, пошук, ★ обрані, **експорт CSV**; картка пристрою з телеметрією, історією ризику та **особистою нотаткою** |
| **Прогноз відмов** | ризик %, тип, уражений стрінг, SHAP-фактори, рекомендації, ризик протягом дня, **рейтинг усіх пристроїв (0–100%)**, історія прогнозів, якість моделі |
| **Аналітика** | генерація, температура, напруга, струм, ККД, історія аномалій, порівняння обладнання, теплова карта ризику |
| **Історія попереджень** | журнал усіх підвищених ризиків з фільтрами, **статусом перевірки** (Нове / В роботі / Перевірено / Хибна тривога) і **експортом CSV** |
| **Завантаження даних** | drag-and-drop CSV (стрінги або інвертори) → аналіз → запис у БД |
| **Звіти** | щоденні звіти, журнал запусків, експорт у Markdown, друк у PDF |
| **Кабінет користувача** | профіль (ім'я, роль, «мій майданчик»), **особистий поріг уваги**, обрані, нотатки, статистика опрацювання, **фото своєї СЕС на фоні** і прозорість підкладки, експорт/імпорт/скидання кабінету |

Для легкого користування: **пошук** пристроїв і розділів (<kbd>Ctrl</kbd>+<kbd>K</kbd> або <kbd>/</kbd>), гарячі клавіші <kbd>1</kbd>–<kbd>8</kbd>, **довідка для новачків** (<kbd>?</kbd>, відкривається сама при першому візиті), адаптивний дизайн.

**Мобільна версія (PWA):** сайт встановлюється на телефон як додаток («Встановити додаток» / «На екран „Додому“»): власна іконка, повноекранний режим, офлайн-доступ до останніх переглянутих даних (service worker `frontend/sw.js`, маніфест `frontend/manifest.webmanifest`). На телефоні є нижнє меню з розділом «Ще», швидкі кнопки на головній, таблиці у вигляді карток і картка пристрою, що виїжджає знизу. Графіки на телефоні не перехоплюють прокручування. Перевірено в емуляції iPhone 13 і Pixel 7: усі 8 розділів відкриваються без горизонтальної прокрутки, офлайн-перезавантаження працює, Chrome не повідомляє помилок встановлення.

> Кабінет зберігається **в браузері користувача** (localStorage), без пароля й сервера. Вхід з паролем і спільні командні акаунти потребують серверної авторизації — це в плані розвитку.

Щоденний конвеєр запускається автоматично (планувальник) і вручну (кнопка «Запустити щоденний аналіз» / `POST /pipeline/run`).

## Швидкий старт

### Локально (Python 3.13)

```bash
git clone https://github.com/<your-account>/solarpredict-ai.git
```

```bash
cd solarpredict-ai
```

```bash
pip install -r requirements.txt
```

```bash
./scripts/download_data.sh
```

```bash
python -m uvicorn backend.app.main:app --port 8000
```

Відкрийте http://localhost:8000 (інтерфейс) і http://localhost:8000/docs (Swagger).
На першому старті сервіс обробляє 14 днів даних (≈10 с). Без Kaggle-даних (скрипт `download_data.sh` не запускався) працює лише тестова СЕС.

### Docker

```bash
docker compose up --build
```

Якщо Docker Hub обмежує частоту запитів, базовий образ можна взяти з іншого реєстру:

```bash
docker build --build-arg BASE_IMAGE=<mirror>/python:3.13-slim -t solarpredict-ai:1.0.0 .
```

Що перевірено: образ зібрано і запущено — `/health` = ok, 53 пристрої, 14 днів оброблено, `/pipeline/run`, `/reports/generate`, `/upload`, Swagger, Docker HEALTHCHECK = healthy. Обмеження середовища розробки: apt-дзеркало Debian було недоступне, тому перевірку робили з варіантом Dockerfile без кроку `apt-get` (бібліотеку `libgomp1` змонтували з хоста). Сам `apt-get install libgomp1` у звичайному середовищі з інтернетом не перевірявся.

### Перенавчання моделей (опційно)

```bash
pip install -r requirements-ml.txt
```

```bash
python -m ml.eda && python -m ml.train && python -m ml.plant_model
```

Повний цикл триває ≈1 хв на 4 CPU. Результати: `models/`, `reports/metrics.json`, `reports/figures/`.

### Тести

```bash
pip install -r requirements-dev.txt && python -m pytest -q
```

UI smoke-тест (Playwright, сервер має бути запущений):

```bash
node tests/e2e/ui_smoke.js docs/img 2
```

### Безкоштовний хостинг
Повну версію можна розмістити безкоштовно на Render (файл `render.yaml` уже в репозиторії): інструкція в [docs/DEPLOY.md](docs/DEPLOY.md).

## Структура

```
solarpredict-ai/
├── backend/app/       FastAPI: main.py (API), pipeline.py (щоденний конвеєр), db.py (SQLite)
├── frontend/          SPA: index.html, static/app.js, static/app.css, vendor/plotly.min.js
├── ml/                дані, ознаки, EDA, навчання, модель парку, інференс
├── data/raw/          Lazzaretti .mat (Apache-2.0); kaggle_solar_power/ ← download_data.sh
├── data/samples/      приклади CSV для демо
├── notebooks/         01_eda_and_models.ipynb (виконаний)
├── models/            навчені моделі + model_meta.json
├── reports/           ANALYSIS_REPORT.md, metrics.json, figures/
├── tests/             pytest (API, модель, ознаки, БД) + e2e/ui_smoke.js
├── docs/              DATASET, MODEL_CARD, ARCHITECTURE, DATA_COLLECTION, API, DEMO_GUIDE, JURY_QA, img/
├── presentation/      SolarPredict_AI_DemoDay.pptx, SPEECH.md, build_deck.js (pptxgenjs)
├── scripts/           download_data.sh
├── Dockerfile · docker-compose.yml · requirements*.txt · LICENSE
```

## Документація

* [Датасети: порівняння та вибір](docs/DATASET.md)
* [Аналітичний звіт (EDA + моделі + обмеження)](reports/ANALYSIS_REPORT.md)
* [Model card](docs/MODEL_CARD.md) · [Архітектура](docs/ARCHITECTURE.md) · [API](docs/API.md)
* [Архітектура збору відсутніх параметрів (інвертор AC, трансформатор, метео)](docs/DATA_COLLECTION.md)
* [Інструкція демонстрації журі](docs/DEMO_GUIDE.md) · [Запитання журі та відповіді](docs/JURY_QA.md)
* **[Посібник для початківців: що робить сервіс і як ним користуватися](docs/USER_GUIDE.md)**
* Статичне онлайн-демо (знімок даних, без сервера): `python scripts/build_static_demo.py` → `dist/static-demo/`
* [Презентація](presentation/SolarPredict_AI_DemoDay.pptx) · [Текст виступу](presentation/SPEECH.md)
* Перезбірка презентації: `npm i pptxgenjs react react-dom react-icons sharp && node presentation/build_deck.js`

## Скриншоти

🎬 **Демо-відео (30 с):** [docs/video/solarpredict_demo_30s.mp4](docs/video/solarpredict_demo_30s.mp4)

| Прогноз відмов | Моніторинг обладнання |
|---|---|
| ![](docs/img/prediction_LAB-ARRAY-01.png) | ![](docs/img/equipment.png) |
| **Історія попереджень** | **Кабінет користувача** |
| ![](docs/img/history.png) | ![](docs/img/cabinet.png) |
| **Аналітика (Plant 2)** | **Завантаження CSV** |
| ![](docs/img/analytics_P2.png) | ![](docs/img/upload_result.png) |

**На телефоні** (iPhone 13, емуляція):

| Головна | Обладнання (картки) | Картка пристрою | Меню «Ще» |
|---|---|---|---|
| ![](docs/img/mobile/dashboard.png) | ![](docs/img/mobile/equipment.png) | ![](docs/img/mobile/device-sheet.png) | ![](docs/img/mobile/more.png) |

## Джерела даних

* Lazzaretti A. E., da Costa C. H., et al. *A Monitoring System for Online Fault Detection and Classification in Photovoltaic Plants.* Sensors 2020, 20(17), 4688. Дані: https://github.com/clayton-h-costa/pv_fault_dataset (Apache-2.0).
* Kaggle «Solar Power Generation Data» (anikannal): https://www.kaggle.com/datasets/anikannal/solar-power-generation-data. Копія, з якої завантажується: https://github.com/autonlab/predictive-maintenance. Ліцензію перевірте на сторінці Kaggle; дані не входять у репозиторій.

## Ліцензія

Код — MIT ([LICENSE](LICENSE)). Дані — за ліцензіями їхніх авторів (див. вище).
