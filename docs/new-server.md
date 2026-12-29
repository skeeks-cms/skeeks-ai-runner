# Новый сервер исполнителя

Порядок подключения ещё одного сервера клиентов. Составлен по коду, на настоящей машине не пройден: после первой установки исправить по факту. Адресов и ключей здесь не бывает.

**Нужно заранее:** Ubuntu 24.04 (KVM, не OpenVZ), от 8 ГБ памяти, вход по ключу SSH, имя для HTTPS, место для копий на другой машине. Работают CRM с `servers`, шлюз моделей и студийный сервер.

1. **Код сервера** — латиницей, например `ru2`. Он один в CRM (`servers`), на шлюзе (`executors[].id`) и на студийном сервере (`draw.clients[].id`). После первой услуги не меняется.
2. **Ключи**, каждый новый: связь с CRM, шлюз (`skeeks-ai-gateway key`), рисование, пароль копий. Ключа поставщика моделей на сервере нет.
3. **Установка:** `git clone` того же выпуска, что на остальных серверах, `bash ops/install.sh --check`, `bash ops/install.sh --browser`. Программа Claude Code — той же версии, что на остальных.
4. **`executor.json`** — с работающего сервера, меняются адреса и пути ключей. Главное для клиентского сервера:

```json
"engines": {"claude-deepseek": {"enabled": true, "mode": "folder", "bin": "/opt/skeeks-ai/engines/claude", "auth": {"type": "gateway", "provider": "deepseek"}}},
"images": {"provider": "executor", "executor": {"url": "https://<студийный>:18765", "keyFile": "/etc/skeeks-ai-executor/keys/draw.key"}},
"sandbox": {"mode": "linux", "requireIsolation": true, "gateway": {"providers": {"deepseek": {"gateway": true,
  "baseUrl": "https://<шлюз>:18781/v1/executor/deepseek", "spare": ["https://<запасной>:18781/v1/executor/deepseek"], "keyFile": "/etc/skeeks-ai-executor/keys/gateway.key"}}}}
```

5. **Допуск адреса** нового сервера: шлюз (`listen.allowFrom`, экран), студийный сервер (`listen.allowFrom`, экран, `draw.clients`). На новом — адрес CRM.
6. **Копии:** раздел `backup`, хранилище на другой машине в той же стране, `monthly` не больше 11. Одно восстановление с замером времени.
7. **CRM:** файл ключа, строка в `servers` с `accepts: false`, страной `country`, моделями и именем шлюза `gateway`; если серверы стоят в разных странах — `client.country`, сброс кеша, перезапуск воркеров.
8. **Готов ли:** `php yii cms-ai-client/servers`. Сервер отвечает, ключ принят, картинки есть, программы на месте, копия свежая. Остаток DeepSeek в разделе «SkeekS AI» пришёл через шлюз.
9. **Пробная услуга** студии с выбранным сервером: ответ, файл, картинка с образцом, остановка, перезапуск службы.
10. `accepts: true`.

**Убрать сервер:** `accepts: false`. Удалять строку из `servers`, пока на нём есть услуги, нельзя: их файлы там.
