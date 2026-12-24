#!/usr/bin/env bash
# SkeekS AI executor — installation on the execution machine (Ubuntu 24.04, systemd 255). Repeatable: every step
# looks first and changes only what is missing or different. No addresses and no secrets here: the settings file
# and the key files are written by a person (the script names what to put where).
#
#   bash ops/install.sh --check     what is present and what is missing; changes nothing (any user)
#   bash ops/install.sh             install or update (root), from the checkout of the program itself
#   bash ops/install.sh --browser   also the browser of the executor (Playwright Chromium for browser_check);
#                                   with --check — look at it too
#
# Steps (README, «Установка на машину исполнения»):
#   1. packages: git, python3 with Pillow, bubblewrap, dbus-user-session, restic; the ordinary tools of the engines in the
#      launch environment (README, «Средства движков»): numpy, venv for packages of a draft, ImageMagick;
#   2. Node.js 22 or newer — found on the machine (SKAI_NODE, else `command -v node`), not installed here;
#   3. the system user of the service, without a login;
#   4. folders: settings and keys (0750 root:<group>), data (0700 <user>);
#   5. the program: owned by root, not writable by the service; dependencies by package-lock.json (npm ci --omit=dev);
#   6. a draft of the settings from config/executor.example.json when there is no settings file (an existing one is
#      never touched), the key files are checked, never written;
#   7. the unit from ops/systemd/skeeks-ai-executor.service: the path of Node and the memory limits put in;
#   8. the launch environment: ops/sandbox/install.sh;
#   9. backups, only when the settings have a «backup» section: ops/systemd/skeeks-ai-backup.service and .timer;
#  10. the service enabled and (re)started when the settings and the key are in place — restarted also when the
#      checkout moved on to another commit than the running service's (ops/service-code.sh); then `check` as the
#      service user.
# Optional (--browser or SKAI_BROWSER=1): Playwright of a pinned version in its own folder owned by root, Chromium and
# its system libraries, the AppArmor profile ops/apparmor/skeeks-ai-chromium with that folder, the unit's drop-in
# browser.conf (PLAYWRIGHT_BROWSERS_PATH, memory limits for the service with the browser). Chromium always runs with
# its sandbox. The «browser» section of the settings is written by a person (the script prints it).
#
# Settings (environment variables):
#   SKAI_EXEC_USER          the service user (its group of the same name)        (skai-exec)
#   SKAI_UNIT               the unit name                                         (skeeks-ai-executor)
#   SKAI_ETC_DIR            settings and keys                                     (/etc/skeeks-ai-executor)
#   SKAI_STATE_DIR          data, the service user's home                         (/var/lib/skeeks-ai-executor)
#   SKAI_NODE               Node.js program                                       (found: command -v node)
#   SKAI_MEMORY_HIGH        MemoryHigh of the service                             (1200M)
#   SKAI_MEMORY_MAX         MemoryMax of the service                              (1500M)
#   SKAI_BACKUP_TIMER       auto — the timer when settings have «backup»; no — never   (auto)
#   SKAI_BACKUP_MEMORY_MAX  MemoryMax of one backup (skeeks-ai-backup.service), its own, not the service's   (512M)
#   SKAI_BROWSER            1 — the same as --browser                                  (0)
#   SKAI_BROWSER_DIR        Playwright and its browsers                           (/opt/skeeks-ai/engines/playwright)
#   SKAI_BROWSER_MEMORY_HIGH, SKAI_BROWSER_MEMORY_MAX   the service's limits with the browser  (1200M, 1500M)
#   SKAI_RUNS_MEMORY_MAX, SKAI_RUNS_CPU_QUOTA, SKAI_RUNS_TASKS_MAX   limits of all launches (ops/sandbox/install.sh)
# The program folder is the checkout this script lives in (/opt/skeeks-ai-executor in the README).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP="$(cd "$HERE/.." && pwd)"
EXEC_USER="${SKAI_EXEC_USER:-skai-exec}"
UNIT="${SKAI_UNIT:-skeeks-ai-executor}"
ETC="${SKAI_ETC_DIR:-/etc/skeeks-ai-executor}"
STATE="${SKAI_STATE_DIR:-/var/lib/skeeks-ai-executor}"
MEMORY_HIGH="${SKAI_MEMORY_HIGH:-1200M}"
MEMORY_MAX="${SKAI_MEMORY_MAX:-1500M}"
BACKUP_TIMER="${SKAI_BACKUP_TIMER:-auto}"
BACKUP_MEMORY_MAX="${SKAI_BACKUP_MEMORY_MAX:-512M}"
CONFIG="$ETC/executor.json"
SYSTEMD=/etc/systemd/system
# The tested version of Playwright (README, «Браузер»): a new one is checked by hand first, then pinned here.
PLAYWRIGHT_VERSION=1.66.1
BROWSER="${SKAI_BROWSER:-0}"
BROWSER_DIR="${SKAI_BROWSER_DIR:-/opt/skeeks-ai/engines/playwright}"
BROWSER_MEMORY_HIGH="${SKAI_BROWSER_MEMORY_HIGH:-1200M}"
BROWSER_MEMORY_MAX="${SKAI_BROWSER_MEMORY_MAX:-1500M}"
CHECK=0
for arg in "$@"; do
  case "$arg" in
    --check) CHECK=1;;
    --browser) BROWSER=1;;
    *) echo "Использование: bash ops/install.sh [--check] [--browser]"; exit 64;;
  esac
done

say() { printf '%s\n' "$*"; }
missing=0; todo=()
need() { say "НЕТ: $*"; missing=$((missing + 1)); }
have() { say "есть: $*"; }
note() { say "ВНИМАНИЕ: $*"; }
hand() { todo+=("$*"); }
changed=0
ROOT=0; [ "$(id -u)" = "0" ] && ROOT=1
[ "$ROOT" = 1 ] || [ "$CHECK" = 1 ] || { say "Запускать от root (или с --check — только посмотреть)."; exit 1; }
[ "$ROOT" = 1 ] || say "(не root: сведения, которые читает только root, показаны как недостающие)"
command -v apt-get >/dev/null 2>&1 && command -v systemctl >/dev/null 2>&1 || { say "Нужны apt и systemd (Ubuntu 24.04)."; exit 1; }

# --- 1. packages ---
installed() { dpkg-query -W -f='${Status}' "$1" 2>/dev/null | grep -q "install ok installed"; }
PACKAGES=()
# Tools of the engines (seen read-only through /usr in the closed environment): python3-numpy, python3-venv (pip inside a
# draft's .venv; Debian strips ensurepip without it), imagemagick. Without recommended packages: no X, no office suites.
# Documents (owner's decision 24.12.2026): Word, Excel, PDF (read — poppler, make from HTML — WeasyPrint, join — pypdf), scans in
# Russian and English (tesseract), fonts with Cyrillic for the PDF made.
for pkg in git python3 python3-pil bubblewrap dbus-user-session restic python3-numpy python3-venv imagemagick \
    python3-docx python3-openpyxl python3-lxml poppler-utils python3-pypdf weasyprint tesseract-ocr tesseract-ocr-rus tesseract-ocr-eng \
    fonts-dejavu-core fonts-liberation fonts-noto-core; do
  if installed "$pkg"; then have "пакет $pkg"
  elif [ "$CHECK" = 1 ]; then need "пакет $pkg (apt-get install -y $pkg)"
  else PACKAGES+=("$pkg"); fi
done
if [ "${#PACKAGES[@]}" -gt 0 ]; then
  apt-get update
  apt-get install -y --no-install-recommends "${PACKAGES[@]}"
  have "поставлено: ${PACKAGES[*]}"
fi
# PyMuPDF (PDF attachments) is not in the Ubuntu 24.04 repository: README, «Разбор вложений».

# --- 2. Node.js ---
NODE="${SKAI_NODE:-$(command -v node || true)}"
[ -n "$NODE" ] || for candidate in /usr/local/bin/node /usr/bin/node; do [ -x "$candidate" ] && NODE="$candidate" && break; done
if [ -z "$NODE" ] || [ ! -x "$NODE" ]; then
  say "Нет Node.js: поставьте Node.js 22 или новее (архив издателя в /usr/local или пакет) и повторите; путь можно задать SKAI_NODE."
  exit 1
fi
NODE="$(readlink -f "$NODE")"
NODE_MAJOR="$("$NODE" -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -ge 22 ]; then have "Node.js $("$NODE" --version) — $NODE"
else say "Node.js $("$NODE" --version) ($NODE) старше 22: нужна 22 или новее."; exit 1; fi
NODE_DIR="$(dirname "$NODE")"
# Inside the launch environment only /usr and named folders are visible: a Node elsewhere is mounted alone (linux.mjs).
case "$NODE" in /usr/*) ;; *) note "Node.js вне /usr ($NODE): в закрытой среде он подключается отдельным файлом; движки, которым нужен Node, должны лежать в sandbox.linux.readOnlyPaths";; esac

# --- 3. the service user ---
if id "$EXEC_USER" >/dev/null 2>&1; then have "пользователь $EXEC_USER ($(id "$EXEC_USER"))"
elif [ "$CHECK" = 1 ]; then need "пользователь $EXEC_USER (useradd --system --home-dir $STATE --shell /usr/sbin/nologin $EXEC_USER)"
else
  useradd --system --home-dir "$STATE" --shell /usr/sbin/nologin "$EXEC_USER"
  have "пользователь $EXEC_USER создан"
fi

# --- 4. folders ---
folder() { # path mode owner:group
  local path="$1" mode="$2" owner="$3"
  if [ -d "$path" ] && [ "$(stat -c '%a %U:%G' "$path")" = "${mode#0} $owner" ]; then have "$path ($mode $owner)"
  elif [ "$CHECK" = 1 ]; then
    if [ -d "$path" ]; then need "$path: права $(stat -c '%a %U:%G' "$path"), нужно $mode $owner"; else need "папка $path ($mode $owner)"; fi
  else
    install -d -m "$mode" -o "${owner%%:*}" -g "${owner##*:}" "$path"
    chmod "$mode" "$path"; chown "$owner" "$path"
    have "$path ($mode $owner)"
  fi
}
if id "$EXEC_USER" >/dev/null 2>&1 || [ "$CHECK" = 0 ]; then
  folder "$ETC" 0750 "root:$EXEC_USER"
  folder "$ETC/keys" 0750 "root:$EXEC_USER"
  folder "$STATE" 0700 "$EXEC_USER:$EXEC_USER"
fi

# --- 5. the program ---
if [ -f "$APP/package.json" ] && grep -q '"name": "skeeks-ai-runner"' "$APP/package.json"; then
  REV="$(git -C "$APP" -c safe.directory="$APP" rev-parse --short HEAD 2>/dev/null || echo "без git")"
  have "программа $APP ($REV)"
else say "$APP — не папка программы skeeks-ai-runner."; exit 1; fi
if [ "$(stat -c %U "$APP")" != "root" ] || [ -n "$(find "$APP" -maxdepth 2 \( -user "$EXEC_USER" -o -perm -o+w \) -not -type l -print -quit 2>/dev/null)" ]; then
  note "программа $APP должна принадлежать root и не быть доступной службе на запись (chown -R root:root $APP)"
fi
LOCK="$APP/package-lock.json"
if [ ! -f "$LOCK" ]; then need "$LOCK (версии зависимостей): программа взята не из репозитория?"
elif [ -f "$APP/node_modules/.package-lock.json" ] && [ "$APP/node_modules/.package-lock.json" -nt "$LOCK" ]; then have "зависимости по $LOCK"
elif [ "$CHECK" = 1 ]; then need "зависимости программы (cd $APP && npm ci --omit=dev)"
else
  NPM="$NODE_DIR/npm"; [ -x "$NPM" ] || NPM="$(command -v npm || true)"
  [ -n "$NPM" ] || { say "Нет npm рядом с $NODE."; exit 1; }
  (cd "$APP" && PATH="$NODE_DIR:$PATH" "$NPM" ci --omit=dev --no-audit --no-fund)
  have "зависимости поставлены по $LOCK"; changed=1
fi

# --- 6. settings and keys (written by a person) ---
secret_ok() { # file: 0600/0400 of the service user, or 0640/0440 root:<group>
  local file="$1" info; info="$(stat -c '%a %U %G' "$file")"
  case "$info" in "600 $EXEC_USER "*|"400 $EXEC_USER "*|"640 root $EXEC_USER"|"440 root $EXEC_USER") return 0;; *) return 1;; esac
}
SETTINGS_READY=0
if [ -f "$CONFIG" ]; then
  have "настройки $CONFIG (не меняются сценарием)"
  [ "$(stat -c '%a %U:%G' "$CONFIG")" = "640 root:$EXEC_USER" ] || note "$CONFIG: права $(stat -c '%a %U:%G' "$CONFIG"), нужно 640 root:$EXEC_USER"
  if grep -q 'crm\.example\|provider\.example\|<' "$CONFIG" 2>/dev/null; then hand "в $CONFIG остались значения образца (crm.example, <…>): впишите адрес CRM, движки и хранилище копий"
  else SETTINGS_READY=1; fi
elif [ "$CHECK" = 1 ]; then need "настройки $CONFIG (будет заготовка из config/executor.example.json)"
else
  install -m 0640 -o root -g "$EXEC_USER" "$APP/config/executor.example.json" "$CONFIG"
  have "заготовка настроек $CONFIG из образца"
  hand "заполните $CONFIG: service.url (адрес CRM), движки (engines), раздел backup или удалите его; образец — README, «Настройки»"
fi
setting() { # a value from the settings file, or nothing
  [ -r "$CONFIG" ] || return 0
  "$NODE" -e 'const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); const v = process.argv[2].split(".").reduce((o, k) => o == null ? o : o[k], c);
    if (v !== undefined && v !== null && v !== false && v?.enabled !== false) process.stdout.write(typeof v === "object" ? "yes" : String(v));' "$CONFIG" "$1" 2>/dev/null || true
}
bridge_keys() { # the bridge key file of every service: service.bridgeKeyFile and services[].bridgeKeyFile, one per line
  [ -r "$CONFIG" ] || return 0
  "$NODE" -e 'const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    for (const s of [c.service, ...(Array.isArray(c.services) ? c.services : [])]) if (s && typeof s.bridgeKeyFile === "string" && s.bridgeKeyFile) console.log(s.bridgeKeyFile);' "$CONFIG" 2>/dev/null || true
}
KEYS="$(bridge_keys)"; [ -n "$KEYS" ] || KEYS="$ETC/bridge.key"
while IFS= read -r KEY; do
  case "$KEY" in /*) ;; *) KEY="$ETC/$KEY";; esac
  if [ -f "$KEY" ]; then
    if secret_ok "$KEY"; then have "ключ связи $KEY"; else need "ключ связи $KEY: права $(stat -c '%a %U:%G' "$KEY"), нужно 640 root:$EXEC_USER или 600 $EXEC_USER"; SETTINGS_READY=0; fi
  else
    hand "положите ключ связи с CRM в $KEY (тот же, что у сервиса), chown root:$EXEC_USER, chmod 640"
    SETTINGS_READY=0
  fi
done <<< "$KEYS"

# --- 7. the unit ---
render_unit() { # sample memory-high memory-max → stdout with this machine's paths, user, Node and the unit's own limits
  # Each unit gets its own limits: the service its MemoryHigh/MemoryMax, a backup its MemoryMax (not the service's).
  local limits=()
  [ -n "$2" ] && limits+=(-e "s#^MemoryHigh=.*#MemoryHigh=$2#")
  [ -n "$3" ] && limits+=(-e "s#^MemoryMax=.*#MemoryMax=$3#")
  sed -e "/^ExecStart=/s#/usr/bin/node #$NODE #" -e "s#/opt/skeeks-ai-executor#$APP#g" -e "s#/etc/skeeks-ai-executor#$ETC#g" \
      -e "s#/var/lib/skeeks-ai-executor#$STATE#g" -e "s#skai-exec#$EXEC_USER#g" -e "s#skeeks-ai-executor\.service#$UNIT.service#g" \
      "${limits[@]}" "$1"
}
put_unit() { # sample target [memory-high memory-max]
  local sample="$1" target="$2" text; text="$(render_unit "$sample" "${3:-}" "${4:-}")"
  if [ -f "$target" ] && [ "$(cat "$target")" = "$text" ]; then have "$target"
  elif [ "$CHECK" = 1 ]; then [ -f "$target" ] && need "$target отличается от образца $(basename "$sample") (будет заменён, прежний — в .bak)" || need "$target (из ops/systemd/$(basename "$sample"))"
  else
    [ -f "$target" ] && cp -p "$target" "$target.bak-$(date +%Y%m%d%H%M%S)"
    printf '%s\n' "$text" > "$target"; chmod 0644 "$target"
    have "$target записан (Node $NODE$(grep -q '^MemoryMax=' "$target" && echo ", память $(grep -h '^Memory\(High\|Max\)=' "$target" | cut -d= -f2 | paste -sd/)"))"; changed=1
  fi
}
put_unit "$APP/ops/systemd/skeeks-ai-executor.service" "$SYSTEMD/$UNIT.service" "$MEMORY_HIGH" "$MEMORY_MAX"
[ "$CHECK" = 1 ] || systemctl daemon-reload

# --- 8. the launch environment ---
say "--- среда запуска (ops/sandbox/install.sh) ---"
if id "$EXEC_USER" >/dev/null 2>&1; then
  if SKAI_EXEC_USER="$EXEC_USER" SKAI_UNIT="$UNIT" bash "$APP/ops/sandbox/install.sh" $([ "$CHECK" = 1 ] && echo --check); then have "среда запуска"
  else need "среда запуска (вывод выше)"; fi
else need "среда запуска: сначала пользователь $EXEC_USER"; fi
say "---"
[ "$CHECK" = 1 ] || systemctl daemon-reload

# --- browser (optional: --browser) ---
if [ "$BROWSER" = 1 ]; then
  say "--- браузер (Playwright $PLAYWRIGHT_VERSION, Chromium с песочницей) ---"
  # The folder goes into the AppArmor profile as a pattern: plain characters only.
  case "$BROWSER_DIR" in /*) ;; *) say "SKAI_BROWSER_DIR — абсолютный путь."; exit 1;; esac
  case "$BROWSER_DIR" in *[!A-Za-z0-9/._-]*) say "SKAI_BROWSER_DIR — только латиница, цифры и / . _ - (путь входит в профиль AppArmor)."; exit 1;; esac
  BROWSERS="$BROWSER_DIR/browsers"
  PW="$BROWSER_DIR/node_modules/playwright"
  pw() { PLAYWRIGHT_BROWSERS_PATH="$BROWSERS" PATH="$NODE_DIR:$PATH" "$NODE" "$PW/cli.js" "$@"; }
  PW_NEW=0
  PW_HAVE="$( [ -f "$PW/package.json" ] && "$NODE" -p "require('$PW/package.json').version" 2>/dev/null || true)"
  if [ "$PW_HAVE" = "$PLAYWRIGHT_VERSION" ]; then have "Playwright $PW_HAVE в $BROWSER_DIR"
  elif [ "$CHECK" = 1 ]; then need "Playwright $PLAYWRIGHT_VERSION в $BROWSER_DIR${PW_HAVE:+ (сейчас $PW_HAVE)}"
  else
    install -d -m 0755 -o root -g root "$BROWSER_DIR"
    NPM="$NODE_DIR/npm"; [ -x "$NPM" ] || NPM="$(command -v npm || true)"
    [ -n "$NPM" ] || { say "Нет npm рядом с $NODE."; exit 1; }
    PATH="$NODE_DIR:$PATH" "$NPM" install --prefix "$BROWSER_DIR" --save-exact --no-audit --no-fund "playwright@$PLAYWRIGHT_VERSION"
    have "Playwright $PLAYWRIGHT_VERSION поставлен в $BROWSER_DIR"; changed=1; PW_NEW=1
  fi
  # A new Playwright wants its own Chromium build: installed again after an update (the old build stays until removed).
  if ls -d "$BROWSERS"/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell >/dev/null 2>&1 && [ "$PW_NEW" = 0 ]; then have "Chromium в $BROWSERS"
  elif [ "$CHECK" = 1 ]; then need "Chromium и его системные библиотеки (PLAYWRIGHT_BROWSERS_PATH=$BROWSERS playwright install-deps chromium; … install chromium)"
  else
    pw install-deps chromium
    pw install chromium
    have "Chromium и его системные библиотеки поставлены в $BROWSERS"; changed=1
  fi
  # The service only reads the browser folder.
  if [ "$CHECK" = 0 ]; then chown -R root:root "$BROWSER_DIR"; chmod -R u+rwX,go+rX,go-w "$BROWSER_DIR"; fi
  RESTRICT=/proc/sys/kernel/apparmor_restrict_unprivileged_userns
  if [ -r "$RESTRICT" ] && [ "$(cat "$RESTRICT")" = "1" ]; then
    PROFILE_TEXT="$(sed "s#/opt/skeeks-ai/engines/playwright/browsers#$BROWSERS#g" "$APP/ops/apparmor/skeeks-ai-chromium")"
    if [ -f /etc/apparmor.d/skeeks-ai-chromium ] && [ "$(cat /etc/apparmor.d/skeeks-ai-chromium)" = "$PROFILE_TEXT" ]; then have "профиль AppArmor skeeks-ai-chromium ($BROWSERS)"
    elif [ "$CHECK" = 1 ]; then need "профиль AppArmor skeeks-ai-chromium для $BROWSERS (ops/apparmor/skeeks-ai-chromium): без него песочница Chromium не запускается"
    else
      printf '%s\n' "$PROFILE_TEXT" > /etc/apparmor.d/skeeks-ai-chromium; chmod 0644 /etc/apparmor.d/skeeks-ai-chromium
      apparmor_parser -r /etc/apparmor.d/skeeks-ai-chromium
      have "профиль AppArmor skeeks-ai-chromium установлен ($BROWSERS)"; changed=1
    fi
  else have "пространства имён пользователя не закрыты AppArmor — профиль браузера не нужен"; fi
  BROWSER_DROPIN="$SYSTEMD/$UNIT.service.d/browser.conf"
  BROWSER_CONF="# Written by ops/install.sh --browser: the browser folder of the service and its memory with the browser.
[Service]
Environment=PLAYWRIGHT_BROWSERS_PATH=$BROWSERS
MemoryHigh=$BROWSER_MEMORY_HIGH
MemoryMax=$BROWSER_MEMORY_MAX"
  if [ -f "$BROWSER_DROPIN" ] && [ "$(cat "$BROWSER_DROPIN")" = "$BROWSER_CONF" ]; then have "$BROWSER_DROPIN"
  elif [ "$CHECK" = 1 ]; then need "$BROWSER_DROPIN (PLAYWRIGHT_BROWSERS_PATH, память $BROWSER_MEMORY_HIGH/$BROWSER_MEMORY_MAX)"
  else
    install -d -m 0755 "$(dirname "$BROWSER_DROPIN")"
    printf '%s\n' "$BROWSER_CONF" > "$BROWSER_DROPIN"; chmod 0644 "$BROWSER_DROPIN"
    systemctl daemon-reload
    have "$BROWSER_DROPIN записан"; changed=1
  fi
  if [ "$(setting browser.playwright)" = "$PW" ] && [ "$(setting browser)" = "yes" ]; then have "в настройках browser.playwright — $PW"
  else hand "в $CONFIG раздел браузера: \"browser\": {\"enabled\": true, \"playwright\": \"$PW\", \"channel\": \"\"}"; fi
  say "---"
fi

# --- 9. backups (only with a «backup» section) ---
if [ "$(setting backup)" = "yes" ] && [ "$BACKUP_TIMER" != "no" ] && [ "$SETTINGS_READY" = 0 ]; then
  have "копии: раздел backup есть, таймер — после того как настройки заполнены"
elif [ "$(setting backup)" = "yes" ] && [ "$BACKUP_TIMER" != "no" ]; then
  REPO="$(setting backup.repository)"
  case "$REPO" in
    /*) folder "$REPO" 0700 "$EXEC_USER:$EXEC_USER";;
    *:*) have "хранилище копий — внешнее (адрес не показывается)";;
    "") need "backup.repository в настройках";;
  esac
  PASSWORD="$(setting backup.passwordFile)"; BACKUP_KEYS=1
  if [ -n "$PASSWORD" ] && [ -f "$PASSWORD" ]; then
    secret_ok "$PASSWORD" && have "пароль хранилища копий $PASSWORD" || need "$PASSWORD: права $(stat -c '%a %U:%G' "$PASSWORD"), нужно 600 $EXEC_USER"
  else hand "положите пароль хранилища копий в ${PASSWORD:-backup.passwordFile} (случайный, chmod 600, владелец $EXEC_USER) и сохраните его вне машины: без него копии не прочитать"; BACKUP_KEYS=0; fi
  ENVFILE="$(setting backup.envFile)"
  if [ -n "$ENVFILE" ] && [ ! -f "$ENVFILE" ]; then hand "положите ключи хранилища (строки ИМЯ=значение) в $ENVFILE, chmod 600, владелец $EXEC_USER — или уберите backup.envFile для папки на машине"; BACKUP_KEYS=0; fi
  put_unit "$APP/ops/systemd/skeeks-ai-backup.service" "$SYSTEMD/skeeks-ai-backup.service" "" "$BACKUP_MEMORY_MAX"
  put_unit "$APP/ops/systemd/skeeks-ai-backup.timer" "$SYSTEMD/skeeks-ai-backup.timer"
  if [ "$CHECK" = 1 ]; then systemctl is-enabled --quiet skeeks-ai-backup.timer 2>/dev/null && have "таймер копий включён" || need "таймер копий (systemctl enable --now skeeks-ai-backup.timer)"
  elif [ "$BACKUP_KEYS" = 1 ]; then systemctl daemon-reload; systemctl enable --now skeeks-ai-backup.timer >/dev/null 2>&1 && have "таймер копий включён (раз в час)"
  else say "таймер копий не включён: сначала пароль и ключи хранилища (ниже)"; fi
else
  have "копии: раздела backup в настройках нет$([ "$BACKUP_TIMER" = no ] && echo ' (или SKAI_BACKUP_TIMER=no)') — таймер не ставится"
fi

# --- 10. the service and the check ---
EXEC_UID="$(id -u "$EXEC_USER" 2>/dev/null || echo 0)"
# The service's own environment from the unit's drop-ins (the browser folder): the check sees what the service sees.
UNIT_ENV=(); for var in $(sed -n 's/^Environment=\(PLAYWRIGHT_BROWSERS_PATH=.*\)$/\1/p' "$SYSTEMD/$UNIT.service.d/"*.conf 2>/dev/null); do UNIT_ENV+=("$var"); done
as_service() { runuser -u "$EXEC_USER" -- env -i PATH="$NODE_DIR:/usr/local/bin:/usr/bin:/bin" HOME="$STATE" XDG_RUNTIME_DIR="/run/user/$EXEC_UID" LANG=C.UTF-8 "${UNIT_ENV[@]}" "$@"; }
# The code the service runs: its own answer in /health/ready, else the commit remembered at its last (re)start.
CODE_FILE="$STATE/running-code"
READY_HOST="$(setting listen.host)"
case "$READY_HOST" in ""|0.0.0.0) READY_HOST=127.0.0.1;; ::) READY_HOST="[::1]";; *:*) READY_HOST="[$READY_HOST]";; esac
READY_PORT="$(setting listen.port)"
READY_URL="http://$READY_HOST:${READY_PORT:-18764}/health/ready"
. "$HERE/service-code.sh"
if [ "$CHECK" = 1 ]; then service_code_check
elif [ "$missing" = 0 ]; then
  systemctl enable "$UNIT" >/dev/null 2>&1
  if [ "$SETTINGS_READY" = 1 ]; then service_up
  else say "служба $UNIT включена, но не запускается: сначала настройки и ключ (ниже)"; fi
fi
if [ "$ROOT" = 1 ] && [ -r "$CONFIG" ] && id "$EXEC_USER" >/dev/null 2>&1; then
  say "--- check от имени $EXEC_USER ---"
  as_service "$NODE" "$APP/bin/skeeks-ai-executor.mjs" check --config "$CONFIG" || true
  say "---"
fi

for item in "${todo[@]}"; do say "РУКАМИ: $item"; done
if [ "$missing" = 0 ] && [ "${#todo[@]}" = 0 ]; then
  say "Готово.$([ "$CHECK" = 1 ] && echo ' Менять нечего.') Журнал: journalctl -u $UNIT -f; готовность: curl -s 127.0.0.1:<listen.port>/health/ready"
elif [ "$missing" = 0 ]; then
  say "Установлено; осталось сделать руками: ${#todo[@]}. Затем снова: bash $APP/ops/install.sh"
else
  say "Не хватает: $missing$([ "$CHECK" = 1 ] && echo " — установка: bash $APP/ops/install.sh (от root)")."
  exit 1
fi
