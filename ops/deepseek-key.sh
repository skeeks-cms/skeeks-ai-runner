#!/bin/bash
# Puts the DeepSeek API key into its file (ops/node.sh installs this as /usr/local/sbin/skeeks-ai-deepseek-key).
# The key is read hidden, checked with the provider (the balance request, free of charge) and never printed.
#   skeeks-ai-deepseek-key [file]
# The gateway reads the file for every launch: the service is not restarted for a new key.
set -u; umask 077
F=${1:-/etc/skeeks-ai-executor/keys/deepseek.key}
read -rsp 'Ключ DeepSeek API (ввод не виден), затем Enter: ' K; echo
K=$(printf %s "$K" | tr -d '[:space:]')
[[ $K =~ ^sk-[A-Za-z0-9_-]{16,200}$ ]] || { echo 'НЕ СОХРАНЕНО: это не похоже на ключ DeepSeek (sk-…).'; exit 1; }
C=$(printf 'header = "Authorization: Bearer %s"\n' "$K" | curl -s -m 20 -o /dev/null -w '%{http_code}' -K - https://api.deepseek.com/user/balance)
[ "$C" = 200 ] || { echo "НЕ СОХРАНЕНО: DeepSeek ответил $C (401 — неверный ключ)."; exit 1; }
T=$(mktemp "$(dirname "$F")/.k.XXXXXX"); printf %s "$K" > "$T"; chown skai-exec:skai-exec "$T"; chmod 600 "$T"; mv "$T" "$F"
echo 'Готово: ключ работает и сохранён.'
