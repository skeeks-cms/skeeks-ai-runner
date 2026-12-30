#!/bin/bash
# ops/tls/dehydrated.sh against a local test authority (Pebble) in a throwaway Ubuntu 24.04; systemd is a stand-in that runs what the units say.
#   docker network create skai-tls
#   docker run -d --rm --name pebble --network skai-tls -v <pebble.json>:/p.json:ro ghcr.io/letsencrypt/pebble:latest -config /p.json   # httpPort 80
#   docker cp pebble:/test/certs/pebble.minica.pem <folder>
#   docker run --rm --network skai-tls --network-alias node.ai.example -v <package>:/src:ro -v <folder>:/ca:ro ubuntu:24.04 bash /src/tests/tls-container.sh
set -u; export DEBIAN_FRONTEND=noninteractive
apt-get update -q >/dev/null; apt-get install -y -q --no-install-recommends ca-certificates curl openssl python3 dehydrated bsdextrautils >/dev/null 2>&1
cp /ca/pebble.minica.pem /usr/local/share/ca-certificates/pebble.crt; update-ca-certificates >/dev/null 2>&1
cp -r /src /opt/app; cd /opt/app; useradd -r skai-exec; install -d -m 0750 -o root -g skai-exec /etc/skeeks-ai-executor
cat > /usr/local/bin/systemd-run <<'S'
#!/bin/bash
while [ $# -gt 0 ]; do case "$1" in -p) shift 2;; --*) shift;; *) break;; esac; done
setsid "$@" >/dev/null 2>&1 & echo $! > /tmp/acme.pid
S
cat > /usr/local/bin/systemctl <<'S'
#!/bin/bash
echo "$*" >> /tmp/systemctl
case "$*" in
  "is-active --quiet skeeks-ai-acme") [ -f /tmp/acme.pid ] && kill -0 "$(cat /tmp/acme.pid)" 2>/dev/null;;
  "is-active --quiet skeeks-ai-executor") exit 0;;
  "is-active --quiet "*) exit 1;;
  "stop skeeks-ai-acme") kill "$(cat /tmp/acme.pid)" 2>/dev/null; rm -f /tmp/acme.pid;;
  "start skeeks-ai-tls.service") sed -nE 's/^Exec(StartPre|Start|StartPost)=//p' /etc/systemd/system/skeeks-ai-tls.service > /tmp/steps; while read -r c; do bash -c "$c" < /dev/null >> /tmp/renew.log 2>&1 || { touch /tmp/failed; exit 1; }; done < /tmp/steps; rm -f /tmp/failed;;
  "is-failed --quiet skeeks-ai-tls.service") [ -f /tmp/failed ];;
  "enable --now skeeks-ai-tls.timer") touch /tmp/timer;;
  "is-enabled --quiet skeeks-ai-tls.timer") [ -f /tmp/timer ];;
esac
S
printf '#!/bin/bash\ncat /tmp/renew.log\n' > /usr/local/bin/journalctl; chmod +x /usr/local/bin/*
bad=0; expect() { if [ "$2" = "$3" ]; then echo "ok — $1"; else echo "FAILED: $1 ($2, not $3)"; bad=1; fi; }
export SKAI_ACME_CA=https://pebble:14000/dir; N=node.ai.example; R="bash ops/tls/dehydrated.sh $N"; T=/etc/skeeks-ai-executor/tls
$R > /tmp/o1 2>&1; expect "setup asks for nothing" $? 0
$R --issue > /tmp/o2 2>&1; expect "no agreement — no account" "$? $(ls /var/lib/skeeks-ai-tls/live/accounts 2>/dev/null | wc -l)" "1 0"
$R --staging --accept-terms > /tmp/o3 2>&1; expect "a trial issue" "$? $(ls $T 2>/dev/null | wc -l)" "0 0"
$R --issue --accept-terms > /tmp/o4 2>&1; expect "issued" $? 0
expect "handed to the service with the right modes" "$(stat -c '%a %U:%G' $T/privkey.pem $T/fullchain.pem | paste -sd' ')" "640 root:skai-exec 644 root:root"
expect "the key belongs to the certificate" "$(openssl pkey -in $T/privkey.pem -pubout | md5sum)" "$(openssl x509 -in $T/fullchain.pem -pubkey -noout | md5sum)"
grep -q '^reload skeeks-ai-executor' /tmp/systemctl; expect "the service was asked to read it again" $? 0
systemctl is-active --quiet skeeks-ai-acme; expect "port 80 is closed afterwards" $? 1
A=$(md5sum < $T/fullchain.pem); n=$(grep -c '^reload' /tmp/systemctl); systemctl start skeeks-ai-tls.service; expect "a fresh one is not renewed" "$(md5sum < $T/fullchain.pem) $(grep -c '^reload' /tmp/systemctl)" "$A $n"
sed -i 's/^RENEW_DAYS=.*/RENEW_DAYS=40000/' /etc/skeeks-ai-tls/config; systemctl start skeeks-ai-tls.service; [ "$(md5sum < $T/fullchain.pem)" != "$A" ]; expect "renewed by the unit of the timer, reloaded" "$? $(grep -c '^reload' /tmp/systemctl)" "0 $((n + 1))"
B=$(md5sum < $T/fullchain.pem); python3 -m http.server 80 >/dev/null 2>&1 & sleep 1; systemctl start skeeks-ai-tls.service; expect "port 80 taken: a failure, the old certificate stays" "$? $(md5sum < $T/fullchain.pem)" "1 $B"
$R --check > /tmp/o5 2>&1; expect "and check says so" "$? $(grep -c 'закончилось ошибкой' /tmp/o5)" "1 1"
[ $bad = 0 ] && echo "OK: the certificate" || { for f in /tmp/o3 /tmp/o4 /tmp/renew.log; do echo "== $f"; tail -n 15 $f; done; exit 1; }
