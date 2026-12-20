#!/bin/sh
# SkeekS AI executor — certbot deploy hook for the HTTPS listener (listen.tls, README «Связь с боевой CRM»).
#
# certbot keeps the private key readable by root only (/etc/letsencrypt/archive, 0600). The executor runs as skai-exec,
# so after every issue and renewal of ITS certificate this hook copies the pair to the executor's settings folder
# (key 0640 root:skai-exec, certificate 0644) and asks the service to read it again (systemctl reload → SIGHUP; runs go on).
#
# Install once (root):
#   install -m 0755 /opt/skeeks-ai-executor/ops/tls/certbot-deploy-hook.sh /usr/local/sbin/skeeks-ai-tls-deploy
# and give it to this certificate only (it is saved in /etc/letsencrypt/renewal/<name>.conf, other certificates of the
# machine are not affected):
#   certbot certonly --standalone --http-01-address <machine address> -d <name> \
#     --deploy-hook /usr/local/sbin/skeeks-ai-tls-deploy
#
# certbot passes RENEWED_LINEAGE (/etc/letsencrypt/live/<name>). Run by hand: RENEWED_LINEAGE=/etc/letsencrypt/live/<name> skeeks-ai-tls-deploy
set -eu

LINEAGE="${RENEWED_LINEAGE:-}"
DEST="${SKAI_TLS_DIR:-/etc/skeeks-ai-executor/tls}"
GROUP="${SKAI_TLS_GROUP:-skai-exec}"
SERVICE="${SKAI_TLS_SERVICE:-skeeks-ai-executor}"

if [ -z "$LINEAGE" ] || [ ! -r "$LINEAGE/fullchain.pem" ] || [ ! -r "$LINEAGE/privkey.pem" ]; then
  echo "skeeks-ai-tls-deploy: RENEWED_LINEAGE не задан или в нём нет fullchain.pem и privkey.pem" >&2
  exit 1
fi

install -d -m 0750 -o root -g "$GROUP" "$DEST"
# New files next to the old ones, then a rename: the service never reads half a file.
install -m 0644 -o root -g root "$LINEAGE/fullchain.pem" "$DEST/.fullchain.pem.new"
install -m 0640 -o root -g "$GROUP" "$LINEAGE/privkey.pem" "$DEST/.privkey.pem.new"
mv -f "$DEST/.fullchain.pem.new" "$DEST/fullchain.pem"
mv -f "$DEST/.privkey.pem.new" "$DEST/privkey.pem"

if systemctl is-active --quiet "$SERVICE"; then
  systemctl reload "$SERVICE"
  echo "skeeks-ai-tls-deploy: сертификат обновлён, служба $SERVICE перечитала его"
else
  echo "skeeks-ai-tls-deploy: сертификат положен в $DEST; служба $SERVICE не запущена"
fi
