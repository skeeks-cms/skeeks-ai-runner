# skeeks-ai-runner

Исполнитель SkeekS AI на Node.js: адаптеры движков (Codex SDK, Claude Agent SDK, OpenCode CLI) с общим договором шага (`src/engine.mjs`).

**Состояние:** первый выпуск для сотрудников студии. Ключи и адреса серверов задаются переменными окружения и файлами на сервере исполнения, в репозитории их нет.

План и решения — [platform-plan, crm/ai-technical.md](https://github.com/skeeks-cms/platform-plan/blob/main/crm/ai-technical.md).

## Версии и установка

Пакет вне Composer и не публикуется в npm (`"private": true`). Версия — поле `version` в `package.json` и тег `vX.Y.Z` этого репозитория; изменения — [CHANGELOG.md](CHANGELOG.md). Ветка выпуска раннера совпадает с веткой `skeeks/cms-ai-service`: исполнитель `cms-ai-service/pilot/server.mjs` 1.0.x работает с раннером 1.0.x. Несовместимое изменение договора шага (`src/engine.mjs`) — новая старшая версия обоих.

Установка на машину исполнителя (Node.js 22 и новее):

```
git clone --branch v1.0.0 https://github.com/skeeks-cms/skeeks-ai-runner.git vendor/skeeks/skeeks-ai-runner
cd vendor/skeeks/skeeks-ai-runner && npm install --omit=dev
```

Раннер кладётся рядом с `skeeks/cms-ai-service` (`vendor/skeeks/`): исполнитель пилота импортирует его по пути `../../skeeks-ai-runner/src/engine.mjs`. Зависимости закреплены точными версиями в `package.json`. Профиль Claude (`profiles/claude`) ставится отдельно на сервере исполнения: `npm install --omit=dev` в его папке. Где и как исполнитель работает службой — шаг плана З1.

## OpenCode

Адаптер `src/opencode-engine.mjs` запускает `opencode run --format json` на машине исполнителя для бесплатных моделей OpenCode, например DeepSeek V4.1 Flash Free: у них нет HTTP API. Путь к программе — `SKEEKS_AI_OPENCODE_BIN`, рабочие папки — `SKEEKS_AI_OPENCODE_HOME` (по умолчанию `~/.skeeks-ai/opencode`).

- Программа работает со своими домашней папкой, настройками и базой. Иначе она взяла бы настройки пользователя машины (разрешение запускать команды, его поставщиков) и отправила бы поставщику его общие `CLAUDE.md`, `AGENTS.md` и навыки. Выше рабочей папки не должно быть `AGENTS.md`.
- Все собственные инструменты OpenCode запрещены. Модель возвращает тот же JSON-шаг, что и другие движки; операции CRM, подтверждения и записи выполняет сервис.
- Сессии OpenCode не продолжаются: сервис передаёт весь контекст в каждом вызове.
- Отказ поставщика (исчерпан бесплатный лимит, 429, модель недоступна) завершает поручение понятным сообщением без повторов. На другой движок чат сам не переходит.
- Установка на Ubuntu: `curl -fsSL https://opencode.ai/v2/install | bash`.
