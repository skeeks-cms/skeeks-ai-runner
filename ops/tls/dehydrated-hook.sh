#!/bin/sh
# SkeekS AI executor — hook of dehydrated for the HTTPS listener (listen.tls). Installed by ops/tls/dehydrated.sh.
# A node has no web server: port 80 is served by a temporary unit, only while a name is being proved.
# A new certificate is handed to the service by the same script as with certbot (certbot-deploy-hook.sh next to it).
set -eu
UNIT=skeeks-ai-acme
WEB="${SKAI_ACME_WEB:-/run/skeeks-ai-acme}"
HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
case "${1:-}" in
  deploy_challenge)
    systemctl is-active --quiet "$UNIT" && exit 0
    # No rights beyond the port and reading this folder; gone by itself in ten minutes whatever happens.
    systemd-run --quiet --collect --unit="$UNIT" -p DynamicUser=yes -p AmbientCapabilities=CAP_NET_BIND_SERVICE -p ProtectSystem=strict \
      -p ProtectHome=yes -p PrivateDevices=yes -p MemoryMax=64M -p RuntimeMaxSec=600 \
      /usr/bin/python3 -I -m http.server 80 --directory "$WEB"
    i=0; until curl -s -o /dev/null -m 2 http://127.0.0.1/; do i=$((i + 1)); [ $i -lt 10 ] || { echo "skeeks-ai-tls: порт 80 не отвечает (занят?)" >&2; exit 1; }; sleep 1; done;;
  exit_hook)
    systemctl stop "$UNIT" 2>/dev/null || true;;
  deploy_cert) # name key cert fullchain chain timestamp
    RENEWED_LINEAGE="$(dirname "$5")" sh "$HERE/certbot-deploy-hook.sh";;
  invalid_challenge) echo "skeeks-ai-tls: проверка имени ${2:-} не прошла: ${3:-}" >&2;;
  request_failure) echo "skeeks-ai-tls: центр сертификатов ответил ${2:-}: ${3:-}" >&2;;
esac
exit 0
