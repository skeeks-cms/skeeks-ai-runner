#!/usr/bin/env bash
# SkeekS AI executor — a new execution node from an empty server (Ubuntu 24.04): the programs that ops/install.sh
# expects to find, in the versions every node runs, the memory limits counted for this machine, then ops/install.sh itself.
# Repeatable: looks first, changes only what is missing. The whole order, from the first login to taking the node
# out of service — docs/new-node.md. No addresses and no secrets here.
#
#   bash ops/node.sh --check     what is present and what is missing, and the limits it would set; changes nothing
#   bash ops/node.sh             install (root)
#   bash ops/node.sh --versions  one line per program: the same line on every node (compare the nodes with it)
#
# Steps:
#   1. Node.js from the publisher's archive (checksum pinned here) → /usr/local/lib/nodejs, links in /usr/local/bin;
#      under /usr, so the closed environment sees it without a word in the settings;
#   2. Claude Code (the program of the profile claude-deepseek) → /opt/skeeks-ai/engines/claude, pinned version;
#   3. more programs for documents (README, «Средства движков»): archives, PDF repair and compression, old Word and Excel;
#      LibreOffice — only on a machine from 8 GB of memory with 20 GB of free disk (SKAI_OFFICE=1 or 0 decides otherwise);
#   4. ops/install.sh --browser with the limits counted below: packages, the service user, folders, the unit,
#      the closed environment, the browser;
#   5. a draft of the settings of a node (config/node.example.json with the counted numbers) in place of the general
#      example — only while the file is still that untouched example.
#
# Memory (SKAI_* of ops/install.sh win over the counted ones): 1 GB is left to the system, 512 MB to a backup,
# the service with its browser takes 2560 MB (from 8 GB of memory; less — 1500 MB), the rest is given to the launches,
# 1280 MB each (1024 MB below 8 GB). Runs at once: how many whole launches fit, and not more than cores − 2.
#
# Settings: SKAI_APP_DIR — the checkout of the program (the one this script lies in).
set -euo pipefail

NODE_VERSION=24.22.3
NODE_SHA256=4f2b175a6d53a5c617a80dba2676238a0688cef28c6da4eba35c7d844e66fcfb   # node-v24.22.3-linux-x64.tar.xz
CLAUDE_VERSION=2.1.353

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP="${SKAI_APP_DIR:-$(cd "$HERE/.." && pwd)}"
ETC="${SKAI_ETC_DIR:-/etc/skeeks-ai-executor}"
EXEC_USER="${SKAI_EXEC_USER:-skai-exec}"
CONFIG="$ETC/executor.json"
NODE_HOME="/usr/local/lib/nodejs/node-v$NODE_VERSION-linux-x64"
ENGINES=/opt/skeeks-ai/engines
CLAUDE="$ENGINES/claude"
MODE=install
case "${1:-}" in
  "") ;; --check) MODE=check;; --versions) MODE=versions;;
  *) echo "Использование: bash ops/node.sh [--check | --versions]"; exit 64;;
esac

say() { printf '%s\n' "$*"; }
missing=0
need() { say "НЕТ: $*"; missing=$((missing + 1)); }
have() { say "есть: $*"; }

pkg() { dpkg-query -W -f='${Version}' "$1" 2>/dev/null || echo нет; }
claude_version() { [ -x "$CLAUDE/node_modules/.bin/claude" ] && "$CLAUDE/node_modules/.bin/claude" --version 2>/dev/null | cut -d' ' -f1 || true; }
if [ "$MODE" = versions ]; then
  . /etc/os-release
  say "Система: $PRETTY_NAME, ядро $(uname -r)"
  say "Исполнитель: $(git -C "$APP" -c safe.directory="$APP" describe --tags --always 2>/dev/null || echo нет)"
  say "Node.js: $(node --version 2>/dev/null || echo нет)"
  say "Claude Code: $(v="$(claude_version)"; echo "${v:-нет}")"
  say "Playwright: $(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$ENGINES/playwright/node_modules/playwright/package.json" 2>/dev/null || echo нет)"
  say "Chromium: $(ls "$ENGINES/playwright/browsers" 2>/dev/null | grep '^chromium-' | paste -sd, || echo нет)"
  for name in bubblewrap restic git python3 python3-pil python3-numpy python3-docx python3-openpyxl python3-lxml python3-pypdf weasyprint poppler-utils tesseract-ocr tesseract-ocr-rus imagemagick fonts-noto-core qpdf ghostscript catdoc antiword libreoffice-writer-nogui; do
    say "$name: $(pkg "$name")"
  done
  exit 0
fi

[ "$MODE" = check ] || [ "$(id -u)" = 0 ] || { say "Запускать от root (или с --check — только посмотреть)."; exit 1; }

# --- the machine ---
. /etc/os-release
stop() { say "СТОП: $*"; [ "$MODE" = check ] && missing=$((missing + 1)) || exit 1; }
[ "$ID $VERSION_ID" = "ubuntu 24.04" ] && have "$PRETTY_NAME" || stop "нужна Ubuntu 24.04, здесь $PRETTY_NAME"
[ "$(uname -m)" = x86_64 ] || stop "нужен процессор x86_64, здесь $(uname -m)"
case "$(systemd-detect-virt || true)" in
  openvz|lxc|docker|podman) stop "контейнер ($(systemd-detect-virt)): закрытой среде нужна машина со своим ядром (KVM или железо)";;
  *) have "виртуализация $(systemd-detect-virt || true)";;
esac
[ "$(stat -fc %T /sys/fs/cgroup)" = cgroup2fs ] && have "cgroup v2" || stop "нет cgroup v2"
[ -f "$APP/ops/install.sh" ] || { say "СТОП: в $APP нет программы исполнителя (SKAI_APP_DIR)."; exit 1; }

# --- the limits ---
TOTAL=$(($(sed -n 's/^MemTotal: *\([0-9]*\) kB/\1/p' /proc/meminfo) / 1024)); CORES="$(nproc)"
if [ "$TOTAL" -ge 7600 ]; then SERVICE_HIGH=2048; SERVICE_MAX=2560; RUN=1280; else SERVICE_HIGH=1200; SERVICE_MAX=1500; RUN=1024; fi
RUNS=$(((TOTAL - 1024 - 512 - SERVICE_MAX) / RUN))
[ "$RUNS" -le $((CORES - 2)) ] || RUNS=$((CORES - 2))
[ "$RUNS" -ge 1 ] || RUNS=1
CPU=$(((CORES > 2 ? CORES - 2 : CORES) * 100)); [ "$CORES" -gt 2 ] || CPU=150
export SKAI_MEMORY_HIGH="${SKAI_MEMORY_HIGH:-${SERVICE_HIGH}M}" SKAI_MEMORY_MAX="${SKAI_MEMORY_MAX:-${SERVICE_MAX}M}"
export SKAI_BROWSER_MEMORY_HIGH="${SKAI_BROWSER_MEMORY_HIGH:-$SKAI_MEMORY_HIGH}" SKAI_BROWSER_MEMORY_MAX="${SKAI_BROWSER_MEMORY_MAX:-$SKAI_MEMORY_MAX}"
export SKAI_RUNS_MEMORY_MAX="${SKAI_RUNS_MEMORY_MAX:-$((RUNS * RUN))M}" SKAI_RUNS_CPU_QUOTA="${SKAI_RUNS_CPU_QUOTA:-$CPU%}"
TASKS=$((RUNS * 256 + 256)); [ "$TASKS" -ge 1024 ] || TASKS=1024
export SKAI_RUNS_TASKS_MAX="${SKAI_RUNS_TASKS_MAX:-$TASKS}"
say "Память $TOTAL МБ, ядер $CORES. Служба с браузером $SKAI_MEMORY_HIGH/$SKAI_MEMORY_MAX; все запуски $SKAI_RUNS_MEMORY_MAX, процессор $SKAI_RUNS_CPU_QUOTA, процессов $SKAI_RUNS_TASKS_MAX; один запуск $RUN МБ; поручений сразу (runs.maxConcurrent) $RUNS"

# needrestart would restart services in the middle of the installation (and other people's ones on a shared machine).
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1

# --- 1. Node.js ---
if [ "$("$NODE_HOME/bin/node" --version 2>/dev/null || true)" = "v$NODE_VERSION" ]; then have "Node.js $NODE_VERSION — $NODE_HOME"
elif [ "$MODE" = check ]; then
  if command -v node >/dev/null 2>&1; then say "ВНИМАНИЕ: Node.js $(node --version) стоит иначе ($(readlink -f "$(command -v node)")); установка поставит $NODE_VERSION в $NODE_HOME"; fi
  need "Node.js $NODE_VERSION в $NODE_HOME"
else
  for name in curl xz-utils ca-certificates git; do
    [ "$(pkg "$name")" != нет ] || { apt-get update -q; apt-get install -y -q --no-install-recommends curl xz-utils ca-certificates git; break; }
  done
  TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
  curl -fsSL --retry 3 -o "$TMP/node.tar.xz" "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-x64.tar.xz"
  echo "$NODE_SHA256  $TMP/node.tar.xz" | sha256sum -c - >/dev/null || { say "СТОП: контрольная сумма Node.js не совпала."; exit 1; }
  install -d -m 0755 "$(dirname "$NODE_HOME")"
  tar -xJf "$TMP/node.tar.xz" -C "$(dirname "$NODE_HOME")" --no-same-owner
  for name in node npm npx; do ln -sfn "$NODE_HOME/bin/$name" "/usr/local/bin/$name"; done
  have "поставлено: Node.js $NODE_VERSION, контрольная сумма совпала"
fi

# --- 2. Claude Code ---
CLAUDE_HAVE="$(claude_version)"
if [ "$CLAUDE_HAVE" = "$CLAUDE_VERSION" ]; then have "Claude Code $CLAUDE_VERSION — $CLAUDE"
elif [ "$MODE" = check ]; then need "Claude Code $CLAUDE_VERSION в $CLAUDE${CLAUDE_HAVE:+ (сейчас $CLAUDE_HAVE)}"
else
  install -d -m 0755 /opt/skeeks-ai "$ENGINES" "$CLAUDE"
  "$NODE_HOME/bin/node" "$NODE_HOME/bin/npm" install --prefix "$CLAUDE" --save-exact --no-audit --no-fund --no-update-notifier --loglevel=error "@anthropic-ai/claude-code@$CLAUDE_VERSION"
  chown -R root:root "$CLAUDE"; chmod -R u+rwX,go+rX,go-w "$CLAUDE"
  [ "$(claude_version)" = "$CLAUDE_VERSION" ] || { say "СТОП: Claude Code поставлен, но не отвечает версией $CLAUDE_VERSION."; exit 1; }
  have "поставлено: Claude Code $CLAUDE_VERSION"
fi

# --- 3. more programs for documents ---
DOCS=(zip unzip 7zip file jq qpdf ghostscript catdoc antiword python3-xlrd libxml2-utils)
FREE=$(($(stat -f -c '%a * %S' /) / 1073741824))
OFFICE="${SKAI_OFFICE:-$([ "$TOTAL" -ge 7600 ] && { [ "$FREE" -ge 20 ] || [ "$(pkg libreoffice-writer-nogui)" != нет ]; } && echo 1 || echo 0)}"
[ "$OFFICE" = 1 ] && DOCS+=(libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui) || say "LibreOffice не ставится: мало памяти или места (SKAI_OFFICE=1 — всё равно поставить)"
LACK=(); for name in "${DOCS[@]}"; do [ "$(pkg "$name")" != нет ] || LACK+=("$name"); done
if [ "${#LACK[@]}" = 0 ]; then have "программы документов: ${DOCS[*]}"
elif [ "$MODE" = check ]; then need "программы документов: ${LACK[*]}"
else apt-get update -q; apt-get install -y -q --no-install-recommends "${LACK[@]}"; have "поставлено: ${LACK[*]}"; fi

# --- 4. the executor ---
say "=== ops/install.sh ==="
if [ "$MODE" = check ]; then
  if command -v node >/dev/null 2>&1; then bash "$APP/ops/install.sh" --check --browser || missing=$((missing + 1)); else need "установка исполнителя (ops/install.sh) — после Node.js"; fi
else bash "$APP/ops/install.sh" --browser; fi
say "==="

# --- 5. a draft of the settings of a node ---
if [ -f "$CONFIG" ] && cmp -s "$CONFIG" "$APP/config/executor.example.json"; then
  if [ "$MODE" = check ]; then need "заготовка настроек узла (сейчас в $CONFIG общий образец)"
  else
    sed -e "s/\"maxConcurrent\": 0/\"maxConcurrent\": $RUNS/" -e "s/\"memoryMb\": 0/\"memoryMb\": $RUN/" "$HERE/../config/node.example.json" > "$CONFIG.new"
    chown "root:$EXEC_USER" "$CONFIG.new"; chmod 0640 "$CONFIG.new"; mv "$CONFIG.new" "$CONFIG"
    have "заготовка настроек узла $CONFIG: поручений сразу $RUNS, память запуска $RUN МБ"
  fi
fi
[ "$missing" = 0 ] || { say "Не хватает: $missing."; exit 1; }
say "Программы на месте. Дальше — docs/new-node.md: настройки и ключи, затем снова bash ops/node.sh"
