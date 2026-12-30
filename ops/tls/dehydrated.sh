#!/usr/bin/env bash
# SkeekS AI executor — the certificate of a node by dehydrated (Let's Encrypt, http-01) with automatic renewal. Repeatable.
#
#   bash ops/tls/dehydrated.sh <name>                   the program, its settings and the timer; asks nobody for anything yet
#   bash ops/tls/dehydrated.sh <name> --staging --accept-terms   a trial issue at the test address of Let's Encrypt, put nowhere
#   bash ops/tls/dehydrated.sh <name> --issue --accept-terms     the real one: issue, hand to the service, switch the timer on
#   bash ops/tls/dehydrated.sh <name> --check           the settings, the timer, the days left; exit 1 when something is wrong
#
# --accept-terms is written by a person who agrees to the terms of Let's Encrypt; without it an account is not made.
# Everything is its own (/etc/skeeks-ai-tls, /var/lib/skeeks-ai-tls): another dehydrated or certbot of the machine is not touched.
# Needs: an A record of the name on this machine, port 80 free here and open in the firewall (used for seconds at a renewal).
set -euo pipefail
NAME="${1:-}"; shift || true
[[ "$NAME" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || { echo "Использование: bash ops/tls/dehydrated.sh <имя> [--staging|--issue] [--accept-terms] [--check]"; exit 64; }
MODE=setup; TERMS=0
for arg in "$@"; do case "$arg" in --staging) MODE=staging;; --issue) MODE=issue;; --check) MODE=check;; --accept-terms) TERMS=1;; *) echo "Неизвестный параметр $arg"; exit 64;; esac; done
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ETC=/etc/skeeks-ai-tls; VAR=/var/lib/skeeks-ai-tls; WEB=/run/skeeks-ai-acme
LIVE="${SKAI_ACME_CA:-https://acme-v02.api.letsencrypt.org/directory}"; TEST="${SKAI_ACME_CA:-https://acme-staging-v02.api.letsencrypt.org/directory}"
SERVICE="${SKAI_TLS_SERVICE:-skeeks-ai-executor}"
say() { printf '%s\n' "$*"; }
left() { # days left of a certificate file
  echo $((($(date -d "$(openssl x509 -enddate -noout -in "$1" | cut -d= -f2)" +%s) - $(date +%s)) / 86400)); }

if [ "$MODE" = check ]; then
  bad=0
  F="$VAR/live/certs/$NAME/fullchain.pem"
  if [ -s "$F" ]; then D="$(left "$F")"; [ "$D" -ge 20 ] && say "есть: сертификат $NAME, осталось $D дн." || { say "ВНИМАНИЕ: сертификату $NAME осталось $D дн., продление не срабатывает"; bad=1; }
  else say "НЕТ: сертификата $NAME"; bad=1; fi
  cmp -s "$F" /etc/skeeks-ai-executor/tls/fullchain.pem && say "есть: служба получила этот же сертификат" || { say "НЕТ: у службы другой сертификат"; bad=1; }
  systemctl is-enabled --quiet skeeks-ai-tls.timer && say "есть: таймер продления" || { say "НЕТ: таймер продления выключен"; bad=1; }
  systemctl is-failed --quiet skeeks-ai-tls.service && { say "ВНИМАНИЕ: последнее продление закончилось ошибкой: journalctl -u skeeks-ai-tls"; bad=1; }
  exit $bad
fi

[ "$(id -u)" = 0 ] || { say "Запускать от root."; exit 1; }
if ! command -v dehydrated >/dev/null 2>&1; then
  apt-get update -q; DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 apt-get install -y -q --no-install-recommends dehydrated curl openssl
fi
install -d -m 0755 "$ETC"; install -d -m 0700 "$VAR" "$VAR/live" "$VAR/staging" "$VAR/staging-out"
config() { # folder address extra
  cat <<C
# Written by ops/tls/dehydrated.sh
BASEDIR=$VAR/$1
WELLKNOWN=$WEB/.well-known/acme-challenge
DOMAINS_TXT=$ETC/domains.txt
HOOK=$HERE/dehydrated-hook.sh
CA=$2
CHALLENGETYPE=http-01
KEY_ALGO=prime256v1
RENEW_DAYS=30
OCSP_MUST_STAPLE=no
export SKAI_ACME_WEB=$WEB
$3
C
}
config live "$LIVE" "export SKAI_TLS_SERVICE=$SERVICE" > "$ETC/config"
# The trial certificate goes to a folder of its own and to no service.
config staging "$TEST" "export SKAI_TLS_DIR=$VAR/staging-out SKAI_TLS_SERVICE=skeeks-ai-none" > "$ETC/config-staging"
echo "$NAME" > "$ETC/domains.txt"
cat > /etc/systemd/system/skeeks-ai-tls.service <<U
[Unit]
Description=SkeekS AI executor: renewal of the certificate (dehydrated)
After=network-online.target
Wants=network-online.target
[Service]
Type=oneshot
ExecStartPre=/usr/bin/install -d -m 0755 $WEB/.well-known/acme-challenge
ExecStart=/usr/bin/flock -n /run/skeeks-ai-tls.lock /usr/bin/dehydrated --cron --config $ETC/config
# The last word: a renewal that says nothing and gives nothing is a failure of the unit too.
ExecStartPost=/usr/bin/openssl x509 -checkend 1209600 -noout -in $VAR/live/certs/$NAME/cert.pem
TimeoutStartSec=600
U
cat > /etc/systemd/system/skeeks-ai-tls.timer <<U
[Unit]
Description=SkeekS AI executor: daily look at the certificate
[Timer]
OnCalendar=*-*-* 04:20
RandomizedDelaySec=2h
Persistent=true
[Install]
WantedBy=timers.target
U
systemctl daemon-reload
say "есть: dehydrated, настройки $ETC, юниты skeeks-ai-tls"
[ "$MODE" != setup ] || { say "Сертификат ещё не выпускался. Дальше: --staging --accept-terms, затем --issue --accept-terms"; exit 0; }

CONF="$ETC/config"; BASE="$VAR/live"; [ "$MODE" = staging ] && { CONF="$ETC/config-staging"; BASE="$VAR/staging"; }
if ! ls "$BASE"/accounts/*/account_key.pem >/dev/null 2>&1; then
  [ "$TERMS" = 1 ] || { say "Нужна учётная запись Let's Encrypt: прочитайте условия (letsencrypt.org/repository) и повторите с --accept-terms"; exit 1; }
  dehydrated --register --accept-terms --config "$CONF"
fi
install -d -m 0755 "$WEB/.well-known/acme-challenge"
if [ "$MODE" = staging ]; then dehydrated --cron --config "$CONF"; say "Проба прошла: $(openssl x509 -noout -issuer -enddate -in "$BASE/certs/$NAME/cert.pem" | paste -sd' ')"; exit 0; fi
systemctl start skeeks-ai-tls.service || { journalctl -u skeeks-ai-tls -n 30 --no-pager -o cat; exit 1; }
systemctl enable --now skeeks-ai-tls.timer >/dev/null 2>&1
bash "$HERE/dehydrated.sh" "$NAME" --check
