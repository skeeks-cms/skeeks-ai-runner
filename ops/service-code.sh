# SkeekS AI executor — the service and the code it runs (step 10 of ops/install.sh; sourced, not run alone).
#
# After `git checkout` of a new commit the program folder holds new code, but the running service keeps the code it
# started with. The service reads its commit once at start and shows it in /health/ready («code.commit»); install.sh
# also remembers the commit it (re)started the service on, in $CODE_FILE next to the service's data. When the
# checkout differs from the code of the running service, the service is restarted (README «Обновление программы»).
# Which code the service runs: its own answer first (it also covers a restart by hand); without an answer — the file.
#
# The caller sets: APP (the program folder), UNIT, NODE, CODE_FILE, READY_URL (http://127.0.0.1:<port>/health/ready),
# CHECK, changed (1 — the unit, the dependencies or the browser changed), SETTINGS_READY; and say/have/need/note.
# tests/install-scenarios.mjs runs these functions with a fake systemctl and a fake service.

code_now() { git -C "$APP" -c safe.directory="$APP" rev-parse HEAD 2>/dev/null || true; }
code_short() { printf '%s' "${1:0:7}"; }
code_reported() { # the commit the running service answers in /health/ready, or nothing (no answer, an older version)
  [ -n "${READY_URL:-}" ] || return 0
  "$NODE" -e 'fetch(process.argv[1], {signal: AbortSignal.timeout(3000)}).then(r => r.json())
    .then(j => { const c = j && j.code && j.code.commit; if (typeof c === "string" && /^[0-9a-f]{40,64}$/.test(c)) process.stdout.write(c); }).catch(() => {});' "$READY_URL" 2>/dev/null || true
}
code_remembered() { [ -r "$CODE_FILE" ] && head -n 1 "$CODE_FILE" | tr -dc '0-9a-f' || true; }
code_remember() { # commit → $CODE_FILE (written whole: a temporary file, then a rename)
  [ -n "$1" ] || return 0
  printf '%s\n' "$1" > "$CODE_FILE.tmp" && chmod 0644 "$CODE_FILE.tmp" && mv -f "$CODE_FILE.tmp" "$CODE_FILE"
}
code_running() { local c; c="$(code_reported)"; [ -n "$c" ] || c="$(code_remembered)"; printf '%s' "$c"; }

# --check: what the service runs; changes nothing. A service on an older commit is a missing step (exit 1).
service_code_check() {
  systemctl is-active --quiet "$UNIT" || { say "служба $UNIT не запущена"; return 0; }
  local now running; now="$(code_now)"
  [ -n "$now" ] || { note "$APP — не папка git: на какой версии кода работает служба, не отследить"; return 0; }
  running="$(code_running)"
  if [ "$running" = "$now" ]; then have "служба $UNIT работает на коде $(code_short "$now") — он же в папке программы"
  elif [ -z "$running" ] && [ ! -r "$(dirname "$CODE_FILE")" ]; then
    note "служба $UNIT не сообщает версию кода, а $CODE_FILE читает только root: сравните сами — bash $APP/ops/install.sh --check от root"
  else need "служба $UNIT работает на прежней версии кода ($([ -n "$running" ] && code_short "$running" || echo 'неизвестной — запущена до того, как установка стала её запоминать'); в папке программы — $(code_short "$now")), нужен перезапуск: bash $APP/ops/install.sh"
  fi
}

# Install: start, or restart when the unit, the dependencies or the code changed; remember the code it now runs.
service_up() {
  local now running; now="$(code_now)"
  if ! systemctl is-active --quiet "$UNIT"; then
    systemctl start "$UNIT"; code_remember "$now"
    have "служба $UNIT запущена${now:+ на коде $(code_short "$now")}"
    return 0
  fi
  running="$(code_running)"
  if [ -n "$now" ] && [ "$running" != "$now" ]; then
    systemctl restart "$UNIT"; code_remember "$now"
    have "служба $UNIT перезапущена на новом коде $(code_short "$now") (работала на $([ -n "$running" ] && code_short "$running" || echo 'прежнем'); идущие поручения отданы сервису и продолжатся)"
  elif [ "$changed" = 1 ]; then
    systemctl restart "$UNIT"; code_remember "$now"
    have "служба $UNIT перезапущена (идущие поручения отданы сервису и продолжатся)"
  else
    [ -n "$now" ] && [ "$(code_remembered)" != "$now" ] && code_remember "$now"
    have "служба $UNIT работает${now:+ на коде $(code_short "$now")}"
  fi
}
