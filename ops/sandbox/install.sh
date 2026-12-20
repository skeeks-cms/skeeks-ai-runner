#!/usr/bin/env bash
# SkeekS AI executor — what the launch environment (sandbox.mode: linux, manager: user) needs on the
# execution machine. Ubuntu 24.04, systemd 255, cgroup v2. Run as root, after the executor user and the
# unit are installed (README, «Установка на машину исполнения»). No addresses and no secrets here.
#
#   ops/sandbox/install.sh --check     show what is present and what is missing, change nothing (any user)
#   ops/sandbox/install.sh             install the missing parts (repeatable)
#
# What it does:
#   1. packages: bubblewrap and dbus-user-session (without it a minimal image starts the user's systemd manager
#      with no bus socket /run/user/<uid>/bus, and systemctl --user / systemd-run --user cannot reach it);
#   2. the AppArmor profile that lets bwrap create user namespaces (only where AppArmor closes them);
#   3. a systemd manager of the executor user that lives without a login (linger): launches are its units;
#   4. a drop-in of the executor unit: the address of that manager for the service;
#   5. limits for all launches together (the slice of the executor user) — the machine is shared;
#   6. a trial launch under the executor user.
# Nothing else on the machine is touched: no firewall rules, no other users, no other units.
#
# Settings (environment variables):
#   SKAI_EXEC_USER         the executor user                         (skai-exec)
#   SKAI_UNIT              the executor unit                         (skeeks-ai-executor)
#   SKAI_RUNS_MEMORY_MAX   memory of all launches together           (2G)
#   SKAI_RUNS_CPU_QUOTA    CPU of all launches together              (150%)
#   SKAI_RUNS_TASKS_MAX    processes of all launches together        (1024)
set -euo pipefail

EXEC_USER="${SKAI_EXEC_USER:-skai-exec}"
UNIT="${SKAI_UNIT:-skeeks-ai-executor}"
RUNS_MEMORY_MAX="${SKAI_RUNS_MEMORY_MAX:-2G}"
RUNS_CPU_QUOTA="${SKAI_RUNS_CPU_QUOTA:-150%}"
RUNS_TASKS_MAX="${SKAI_RUNS_TASKS_MAX:-1024}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHECK=0
[ "${1:-}" = "--check" ] && CHECK=1

say() { printf '%s\n' "$*"; }
missing=0
need() { say "НЕТ: $*"; missing=$((missing + 1)); }
have() { say "есть: $*"; }

# --check only reads: it may run as any user (what it cannot read is reported as missing); installing needs root.
[ "$(id -u)" = "0" ] || [ "$CHECK" = 1 ] || { say "Запускать от root (или с --check — только посмотреть)."; exit 1; }
id "$EXEC_USER" >/dev/null 2>&1 || { say "Нет пользователя $EXEC_USER: сначала установка исполнителя."; exit 1; }
EXEC_UID="$(id -u "$EXEC_USER")"

# --- the kernel and systemd ---
[ "$(stat -fc %T /sys/fs/cgroup)" = "cgroup2fs" ] && have "cgroup v2" || { say "Нет cgroup v2: пределы памяти и числа процессов не работают. Дальше нельзя."; exit 1; }
say "ядро $(uname -r), $(systemctl --version | head -n1)"

# --- 1. packages ---
installed() { dpkg-query -W -f='${Status}' "$1" 2>/dev/null | grep -q "install ok installed"; }
PACKAGES=()
if command -v bwrap >/dev/null 2>&1; then have "$(bwrap --version)"
elif [ "$CHECK" = 1 ]; then need "bubblewrap (apt-get install -y bubblewrap)"
else PACKAGES+=(bubblewrap); fi
if installed dbus-user-session; then have "dbus-user-session (шина менеджера systemd пользователя)"
elif [ "$CHECK" = 1 ]; then need "dbus-user-session (apt-get install -y dbus-user-session): без него у менеджера systemd пользователя нет шины /run/user/$EXEC_UID/bus"
else PACKAGES+=(dbus-user-session); fi
if [ "${#PACKAGES[@]}" -gt 0 ]; then
  apt-get update
  apt-get install -y "${PACKAGES[@]}"
  have "поставлено: ${PACKAGES[*]}"
  # A manager started before dbus-user-session has no bus: it is restarted (launches of the executor user stop with it).
  if [[ " ${PACKAGES[*]} " == *" dbus-user-session "* ]] && systemctl is-active --quiet "user@$EXEC_UID.service"; then
    systemctl restart "user@$EXEC_UID.service"
    have "user@$EXEC_UID.service перезапущен"
  fi
fi

# --- 2. AppArmor ---
RESTRICT=/proc/sys/kernel/apparmor_restrict_unprivileged_userns
if [ -r "$RESTRICT" ] && [ "$(cat "$RESTRICT")" = "1" ]; then
  if [ -e /etc/apparmor.d/skeeks-ai-bwrap ]; then have "профиль AppArmor skeeks-ai-bwrap"
  elif grep -ls '/usr/bin/bwrap' /etc/apparmor.d/* 2>/dev/null | grep -q .; then
    say "ВНИМАНИЕ: для /usr/bin/bwrap уже есть профиль AppArmor: $(grep -ls '/usr/bin/bwrap' /etc/apparmor.d/* | tr '\n' ' ')— свой не ставится; пробный запуск ниже покажет, хватает ли его."
  elif [ "$CHECK" = 1 ]; then need "профиль AppArmor для bwrap (ops/apparmor/skeeks-ai-bwrap)"
  else
    install -m 0644 "$HERE/../apparmor/skeeks-ai-bwrap" /etc/apparmor.d/skeeks-ai-bwrap
    apparmor_parser -r /etc/apparmor.d/skeeks-ai-bwrap
    have "профиль AppArmor skeeks-ai-bwrap установлен"
  fi
else
  have "пространства имён пользователя не закрыты AppArmor — профиль не нужен"
fi

# --- 3. the executor user's own systemd manager and its bus ---
BUS="/run/user/$EXEC_UID/bus"
# A socket file may be left from a bus that is gone (the package removed, the manager restarted): ask the bus itself.
# Not systemctl --user: it reaches the manager by its private socket even without a bus, systemd-run --user does not.
bus_alive() {
  [ -S "$BUS" ] || return 1
  if [ "$(id -u)" = "0" ]; then runuser -u "$EXEC_USER" -- env -i PATH=/usr/bin:/bin XDG_RUNTIME_DIR="/run/user/$EXEC_UID" busctl --user --no-pager status >/dev/null 2>&1
  elif [ "$(id -u)" = "$EXEC_UID" ]; then env -i PATH=/usr/bin:/bin XDG_RUNTIME_DIR="/run/user/$EXEC_UID" busctl --user --no-pager status >/dev/null 2>&1
  else return 0; fi
}
no_bus() {
  say "Менеджер systemd пользователя $EXEC_USER запущен (user@$EXEC_UID.service), но его шина $BUS не отвечает. Проверить:"
  say "  dpkg -s dbus-user-session                 — пакет должен быть установлен"
  say "  systemctl restart user@$EXEC_UID.service   — менеджер, запущенный до установки пакета, шины не получит"
  say "  ls -l $BUS; systemctl --user -M $EXEC_USER@ status dbus.socket"
}
if bus_alive; then have "менеджер systemd пользователя $EXEC_USER и его шина $BUS"
elif [ "$CHECK" = 1 ]; then
  if systemctl is-active --quiet "user@$EXEC_UID.service"; then need "шина $BUS (менеджер пользователя работает, шина не отвечает: пакет dbus-user-session и перезапуск user@$EXEC_UID.service)"
  else need "менеджер systemd пользователя $EXEC_USER (loginctl enable-linger $EXEC_USER)"; fi
else
  loginctl enable-linger "$EXEC_USER"
  for _ in $(seq 1 20); do bus_alive && break; sleep 0.5; done
  # A manager started before dbus-user-session was installed never gets a bus: one restart (only the executor user's units).
  if ! bus_alive && systemctl is-active --quiet "user@$EXEC_UID.service"; then
    systemctl restart "user@$EXEC_UID.service"
    for _ in $(seq 1 20); do bus_alive && break; sleep 0.5; done
    bus_alive && have "user@$EXEC_UID.service перезапущен: шина появилась"
  fi
  if bus_alive; then have "менеджер systemd пользователя $EXEC_USER запущен, шина $BUS"
  elif systemctl is-active --quiet "user@$EXEC_UID.service"; then no_bus; exit 1
  else say "Менеджер systemd пользователя $EXEC_USER не запустился: systemctl status user@$EXEC_UID.service; loginctl show-user $EXEC_USER -p Linger"; exit 1; fi
fi
CONTROLLERS="/sys/fs/cgroup/user.slice/user-$EXEC_UID.slice/user@$EXEC_UID.service/cgroup.controllers"
if [ -r "$CONTROLLERS" ]; then
  for c in memory pids cpu; do grep -qw "$c" "$CONTROLLERS" && have "контроллер $c у менеджера пользователя" || need "контроллер $c не передан менеджеру пользователя (Delegate= в user@.service)"; done
fi

# --- 4. the executor unit learns where that manager is ---
DROPIN="/etc/systemd/system/$UNIT.service.d/sandbox.conf"
if [ -e "$DROPIN" ]; then have "$DROPIN"
elif [ "$CHECK" = 1 ]; then need "$DROPIN"
else
  install -d -m 0755 "$(dirname "$DROPIN")"
  cat > "$DROPIN" <<CONF
# Written by ops/sandbox/install.sh: the service starts launches as units of its user's systemd manager.
# ProtectHome=true of the unit hides /run/user; it is replaced by an empty /home, /root and /run/user
# with the manager's own folder mounted back read-only (the bus socket is all the service needs).
[Service]
Environment=XDG_RUNTIME_DIR=/run/user/$EXEC_UID
ProtectHome=tmpfs
BindReadOnlyPaths=/run/user/$EXEC_UID
CONF
  have "$DROPIN записан"
fi

# --- 5. limits for all launches together ---
SLICE="/etc/systemd/system/user-$EXEC_UID.slice.d/skeeks-ai.conf"
if [ -e "$SLICE" ]; then have "$SLICE"
elif [ "$CHECK" = 1 ]; then need "$SLICE (общие пределы запусков)"
else
  install -d -m 0755 "$(dirname "$SLICE")"
  cat > "$SLICE" <<CONF
# Written by ops/sandbox/install.sh: everything the launch environment starts, together.
[Slice]
MemoryMax=$RUNS_MEMORY_MAX
MemorySwapMax=0
CPUQuota=$RUNS_CPU_QUOTA
TasksMax=$RUNS_TASKS_MAX
CONF
  have "$SLICE записан (память $RUNS_MEMORY_MAX, процессор $RUNS_CPU_QUOTA, процессов $RUNS_TASKS_MAX)"
fi
[ "$CHECK" = 1 ] || systemctl daemon-reload

# --- 6. a trial launch ---
# The environment of the trial is clean: a bus address of the root session must not reach the executor user.
if [ "$(id -u)" != "0" ]; then say "пробный запуск пропущен: он делается от root (runuser)"
elif [ "$missing" = 0 ] && command -v bwrap >/dev/null 2>&1 && bus_alive; then
  if runuser -u "$EXEC_USER" -- env -i PATH=/usr/local/bin:/usr/bin:/bin XDG_RUNTIME_DIR="/run/user/$EXEC_UID" systemd-run --user --quiet --pipe --wait --collect \
      -p MemoryMax=64M -p TasksMax=32 -- /usr/bin/bwrap --unshare-all --ro-bind /usr /usr --symlink usr/bin /bin \
      --symlink usr/lib /lib --symlink usr/lib64 /lib64 --proc /proc --dev /dev /usr/bin/true; then
    have "пробный запуск: временная служба с пределами и bwrap работают"
  else
    need "пробный запуск не прошёл (см. сообщение выше: «Failed to connect to bus» — шина пользователя, шаг 3; «Permission denied» или «uid map» от bwrap — профиль AppArmor, шаг 2)"
  fi
fi

if [ "$missing" = 0 ]; then
  say "Готово. Дальше: sandbox.mode linux и requireIsolation true в настройках, systemctl restart $UNIT, затем"
  say "  runuser -u $EXEC_USER -- env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=<домашняя папка службы> XDG_RUNTIME_DIR=/run/user/$EXEC_UID \\"
  say "    node <папка программы>/bin/skeeks-ai-executor.mjs check --config <файл настроек>"
else
  say "Не хватает: $missing."
  exit 1
fi
