#!/usr/bin/env bash
# SkeekS AI executor — what the launch environment (sandbox.mode: linux, manager: user) needs on the
# execution machine. Ubuntu 24.04, systemd 255, cgroup v2. Run as root, after the executor user and the
# unit are installed (README, «Установка на машину исполнения»). No addresses and no secrets here.
#
#   ops/sandbox/install.sh --check     show what is present and what is missing, change nothing
#   ops/sandbox/install.sh             install the missing parts (repeatable)
#
# What it does:
#   1. bubblewrap (the only package);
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

[ "$(id -u)" = "0" ] || { say "Запускать от root."; exit 1; }
id "$EXEC_USER" >/dev/null 2>&1 || { say "Нет пользователя $EXEC_USER: сначала установка исполнителя."; exit 1; }
EXEC_UID="$(id -u "$EXEC_USER")"

# --- the kernel and systemd ---
[ "$(stat -fc %T /sys/fs/cgroup)" = "cgroup2fs" ] && have "cgroup v2" || { say "Нет cgroup v2: пределы памяти и числа процессов не работают. Дальше нельзя."; exit 1; }
say "ядро $(uname -r), $(systemctl --version | head -n1)"

# --- 1. bubblewrap ---
if command -v bwrap >/dev/null 2>&1; then have "$(bwrap --version)"
elif [ "$CHECK" = 1 ]; then need "bubblewrap (apt-get install -y bubblewrap)"
else apt-get install -y bubblewrap; fi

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

# --- 3. the executor user's own systemd manager ---
if [ -S "/run/user/$EXEC_UID/bus" ]; then have "менеджер systemd пользователя $EXEC_USER"
elif [ "$CHECK" = 1 ]; then need "менеджер systemd пользователя $EXEC_USER (loginctl enable-linger $EXEC_USER)"
else
  loginctl enable-linger "$EXEC_USER"
  for _ in $(seq 1 20); do [ -S "/run/user/$EXEC_UID/bus" ] && break; sleep 0.5; done
  [ -S "/run/user/$EXEC_UID/bus" ] && have "менеджер systemd пользователя $EXEC_USER запущен" || { say "Менеджер systemd пользователя $EXEC_USER не запустился."; exit 1; }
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
if [ "$missing" = 0 ] && command -v bwrap >/dev/null 2>&1 && [ -S "/run/user/$EXEC_UID/bus" ]; then
  if runuser -u "$EXEC_USER" -- env XDG_RUNTIME_DIR="/run/user/$EXEC_UID" systemd-run --user --quiet --pipe --wait --collect \
      -p MemoryMax=64M -p TasksMax=32 -- /usr/bin/bwrap --unshare-all --ro-bind /usr /usr --symlink usr/bin /bin \
      --symlink usr/lib /lib --symlink usr/lib64 /lib64 --proc /proc --dev /dev /usr/bin/true; then
    have "пробный запуск: временная служба с пределами и bwrap работают"
  else
    need "пробный запуск не прошёл (см. сообщение выше; при «Permission denied» — профиль AppArmor)"
  fi
fi

if [ "$missing" = 0 ]; then
  say "Готово. Дальше: sandbox.mode linux и requireIsolation true в настройках, systemctl restart $UNIT, затем"
  say "  sudo -u $EXEC_USER XDG_RUNTIME_DIR=/run/user/$EXEC_UID node <папка программы>/bin/skeeks-ai-executor.mjs check --config <файл настроек>"
else
  say "Не хватает: $missing."
  exit 1
fi
