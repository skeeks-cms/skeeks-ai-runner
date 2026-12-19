#!/usr/bin/env bash
# SkeekS AI executor — the root helper of the launch environment for `sandbox.linux.manager: "system"`:
# every project works under its own system user skai-p<project id>, launches are transient units of the
# system manager. NOT TESTED on a machine yet (step З1в-3 verified `manager: "user"` only) — check it on
# the execution machine before use.
#
# The executor is not root and must not become root. It may call only this program through sudo:
#   install -o root -g root -m 0755 ops/sandbox/skeeks-ai-sandbox-helper.sh /usr/local/libexec/skeeks-ai-sandbox-helper
#   /etc/sudoers.d/skeeks-ai-sandbox:   skai-exec ALL=(root) NOPASSWD: /usr/local/libexec/skeeks-ai-sandbox-helper
#   settings:  "sandbox": {"linux": {"manager": "system", "helper": ["sudo", "-n", "/usr/local/libexec/skeeks-ai-sandbox-helper"]}}
# sudo needs NoNewPrivileges=false in the executor unit. The draft folder of a chat must belong to the
# project's user (the executor keeps access through its group).
#
# Every argument is checked here: the caller chooses the project, the unit name, the limits and what
# bwrap runs — never the user (it is derived from the project), never the program (it is always bwrap).
#
#   helper run <project> <unit> <memory bytes> <cpu %> <tasks> <seconds> <file bytes> <options file> -- <command…>
#   helper kill <unit> | result <unit> | cleanup | user-add <project> | user-del <project>
set -euo pipefail
PATH=/usr/sbin:/usr/bin:/sbin:/bin
SLICE=skai
BWRAP=/usr/bin/bwrap
RUNTIME=/run/skeeks-ai-executor/sandbox

die() { echo "skeeks-ai-sandbox-helper: $*" >&2; exit 64; }
number() { [[ "$1" =~ ^[0-9]{1,15}$ ]] || die "не число: $2"; }
unit() { [[ "$1" =~ ^skai-run-[a-z0-9-]{1,80}$ ]] || die "некорректное имя службы"; }

case "${1:-}" in
  run)
    [ "$#" -ge 11 ] || die "run: мало аргументов"
    project="$2"; name="$3"; memory="$4"; cpu="$5"; tasks="$6"; seconds="$7"; file="$8"; options="$9"
    [ "${10}" = "--" ] || die "run: ожидается --"
    shift 10
    number "$project" project; unit "$name"; number "$memory" memory; number "$cpu" cpu; number "$tasks" tasks; number "$seconds" seconds; number "$file" file
    [[ "$options" =~ ^$RUNTIME/run-[A-Za-z0-9]{1,16}/bwrap\.args$ ]] && [ -f "$options" ] && [ ! -L "$options" ] || die "некорректный файл параметров"
    user="skai-p$project"
    id "$user" >/dev/null 2>&1 || die "нет пользователя проекта $user"
    exec systemd-run --quiet --pipe --wait --service-type=exec --slice="$SLICE" --unit="$name" --uid="$user" --gid="$user" \
      -p MemoryMax="$memory" -p MemorySwapMax=0 -p TasksMax="$tasks" -p CPUQuota="$cpu%" -p RuntimeMaxSec="$seconds" \
      -p LimitFSIZE="$file" -p LimitCORE=0 -p OOMPolicy=kill -p KillMode=control-group -p TimeoutStopSec=3 -p NoNewPrivileges=yes \
      -- /bin/sh -c 'f="$1"; shift; "$0" --args 3 -- "$@" 3<"$f"; c=$?; echo "$c" > "$f.exit"; exit "$c"' "$BWRAP" "$options" "$@"
    ;;
  kill)
    unit "${2:-}"
    systemctl kill --kill-whom=all --signal=SIGKILL "$2.service" 2>/dev/null || true
    ;;
  result)
    unit "${2:-}"
    systemctl show "$2.service" -p LoadState -p Result
    systemctl stop "$2.service" 2>/dev/null || true
    systemctl reset-failed "$2.service" 2>/dev/null || true
    ;;
  cleanup)
    systemctl stop 'skai-run-*.service' 2>/dev/null || true
    systemctl reset-failed 'skai-run-*.service' 2>/dev/null || true
    ;;
  user-add)
    number "${2:-}" project
    id "skai-p$2" >/dev/null 2>&1 || useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "skai-p$2"
    ;;
  user-del)
    number "${2:-}" project
    id "skai-p$2" >/dev/null 2>&1 && userdel "skai-p$2"
    ;;
  *)
    die "использование: run | kill | result | cleanup | user-add | user-del"
    ;;
esac
