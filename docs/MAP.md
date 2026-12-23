# Сервер моста Claude (образ) — карта проекта (читать первой)

Образ рабочего сервера, на котором чаты Claude выполняют команды: Debian, Node, Python с библиотеками агентов, GitHub CLI, вход по SSH. Сделан из открытого шаблона `claude-code-ssh` с доработками владельца. Репозиторий `aodess/claude-code-ssh`, сервис Railway `claude-cloud` → `claude`, диск `/data`.
**Главная карта моста** (как пользоваться, программы на диске, правила) — `aodess/mcp-bridge`, ветка `map`, `docs/MAP.md`. Здесь — только образ. Вход во все проекты: `aodess/corridor` → `README.md`.

## 0. Как идти по карте (экономия)
1. Этот файл → раздел 3 → один файл. `README.md` (10 КБ, по-английски) — описание исходного шаблона, целиком не читать.
2. Перед правкой: `grep -A6 '^### <путь>' docs/map/gen/<узел>.md`.
3. Изменил состав файлов: `node tools/map/gen.mjs` (проверка: `--check`).
4. Журнал проекта — `docs/JOURNAL.md`: целиком не читать, сначала заголовки `grep -n '^## ' docs/JOURNAL.md | tail -6`. Что сторож коридора нашёл в этом проекте — `WATCH.md` коридора.

## 1. Сейчас (срез 22.12.2026)
- **`master` = живой сервер моста.** Выкладку (пересборку и перезапуск сервера) запускают правки в: `Dockerfile`, `sshd_config`, `banner.txt`, `tmux.conf`, `scripts/**`, `s6-overlay/**`, `fail2ban/**` (`railway.json` → `watchPatterns`).
- Перезапуск сервера убивает запущенные программы **всех** чатов и исполнителей и стирает `/tmp`; диск `/data` остаётся. В `master` — только по слову владельца.
- Любой push в `master` запускает сценарии GitHub (сборка образа, проверка безопасности). **Карта живёт в ветке `map`** — там они не запускаются.
- `workspace-requirements.txt` и `docs/**` выкладку не запускают: новая библиотека попадает в образ только при следующей пересборке.
- Базовый образ закреплён точной версией (Node 24.23.0, Debian 12, Python 3.11): библиотеки на диске привязаны к Python 3.11.

## 2. Дерево → узлы
| Папка | Что там | Узел карты |
|---|---|---|
| корень: `Dockerfile`, `railway.json`, `sshd_config`, `workspace-requirements.txt`, `fail2ban/` | образ и его настройки | [gen/image.md](map/gen/image.md) |
| `scripts/` | настройка при старте | [gen/scripts.md](map/gen/scripts.md) |
| `s6-overlay/s6-rc.d/` | службы, которые работают на сервере | [gen/s6.md](map/gen/s6.md) |
| `.github/workflows/` | сценарии GitHub: сборка, проверки (только на `master`) | — |

## 3. Что нужно сделать → куда идти
| Задача | Файлы (вход) | Заденет | Документ |
|---|---|---|---|
| Пользоваться мостом, найти готовую программу | — | — | `aodess/mcp-bridge` · `map` → `docs/MAP.md`, `docs/map/TOOLS.md` |
| Новая библиотека Python для всех чатов | сразу: `python3 -m pip install --user <имя>` на мосту (ляжет на `/data`); навсегда: строка в `workspace-requirements.txt` | попадёт в образ при следующей пересборке | `Dockerfile`, раздел «Python libraries» |
| Новая системная программа (apt) | `Dockerfile`, раздел «system packages» | пересборка = перезапуск сервера | — |
| Версия Node, pnpm, Claude Code | `Dockerfile` (разделы «Node version manager», «Claude Code»); переменные `NODE_VERSION`, `PNPM_VERSION` | пересборка | `README.md` → «Environment Variables» |
| Что происходит при старте сервера | `scripts/init-setup.sh` (шаги 1–10 по комментариям: `grep -n '^# Step' scripts/init-setup.sh`) | все службы | `docs/architecture.md` |
| Фоновая задача сервера | **не здесь**: `/data/startup.sh` на диске; его запускает `s6-overlay/s6-rc.d/volume-startup/run` | — | карта моста → `docs/map/TOOLS.md` |
| Новая постоянная служба в образе | папка в `s6-overlay/s6-rc.d/<имя>/` (`type`, `run`, `dependencies.d/`) + файл в `user/contents.d/` | пересборка | `docs/architecture.md` → «Process Tree» |
| Вход по SSH: ключ, настройки | ключ — переменная Railway `SSH_PUBLIC_KEY` (пара к `CLAUDE_SSH_PRIVATE_KEY` коннектора); настройки — `sshd_config` | коннектор потеряет связь при ошибке | `README.md` → «Set Your SSH Public Key» |
| Блокировка адресов после неудачных входов | `fail2ban/jail.local` | — | `README.md` |
| Что пересобирает сервер | `railway.json` → `watchPatterns` | — | — |
| Проверка образа перед выкладкой | сценарии `.github/workflows/docker-build.yml`, `lint-dockerfile.yml`, `shellcheck.yml` (работают на `master` и в запросах на слияние) | — | — |

## 4. Где что живёт снаружи (имена, без значений)
- Railway `claude-cloud` → `claude`: `SSH_PUBLIC_KEY`, `TZ`; диск `/data`. Открыт только порт SSH; коннектор ходит по внутренней сети Railway.
- Читает при старте, если заданы: `ANTHROPIC_API_KEY`, `GITHUB_TOKEN`, `NODE_VERSION`, `PNPM_VERSION`.
- На диске: `/data/home` (домашняя папка), `/data/ssh_host_keys`, `/data/fail2ban`, `/data/workspace`; остальное — карта моста, раздел 4.

## 5. Дорожки → [map/LANES.md](map/LANES.md) · 6. Связи → [map/LINKS.md](map/LINKS.md) · документы → [map/DOCS.md](map/DOCS.md)
## 7. Правила, которые нельзя забыть
- В `master` не пушить без слова владельца: пересборка перезапускает мост для всех.
- Базовый образ и версию Python не менять «заодно»: пропадут библиотеки на диске.
- Сервер не перезапускать и службы не останавливать; правки фоновых задач — в `/data/startup.sh`, а не в образе.
- Значения ключей не печатать.
