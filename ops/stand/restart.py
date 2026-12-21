"""Restart the SkeekS AI executor on a Windows stand with its settings file (no environment variables).

    python ops/stand/restart.py [--config <file>] [--log <file>]

Defaults: settings %USERPROFILE%/.skeeks-ai/executor.json, journal %USERPROFILE%/.skeeks-ai/logs/executor.log.
Steps: `check` of the settings; if the executor listens, POST /control/drain (running runs finish their step
and are handed back to the service, which redelivers them); start `serve` in the background with the journal
appended to the log file; print /health/ready. Prints no keys and no settings values except paths and port.
"""
import argparse
import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

RUNNER = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BIN = os.path.join(RUNNER, "bin", "skeeks-ai-executor.mjs")
HOME = os.path.expanduser("~")

parser = argparse.ArgumentParser()
parser.add_argument("--config", default=os.path.join(HOME, ".skeeks-ai", "executor.json"))
parser.add_argument("--log", default=os.path.join(HOME, ".skeeks-ai", "logs", "executor.log"))
args = parser.parse_args()
sys.stdout.reconfigure(encoding="utf-8")

node = shutil.which("node")
if not node:
    print("node not found")
    sys.exit(2)
check = subprocess.run([node, BIN, "check", "--config", args.config], capture_output=True, text=True, encoding="utf-8")
print(check.stdout.strip() or check.stderr.strip())
if check.returncode == 78:
    sys.exit(78)

with open(args.config, encoding="utf-8") as f:
    config = json.load(f)
host = config.get("listen", {}).get("host", "127.0.0.1")
host = "127.0.0.1" if host in ("0.0.0.0", "::") else host
port = int(config.get("listen", {}).get("port", 18764))
drain = int(config.get("runs", {}).get("drainSeconds", 90))
# Any service's key opens /control/drain (it is local-only anyway): the old «service» or the first of «services».
key_file = os.path.expanduser((config.get("service") or (config.get("services") or [{}])[0])["bridgeKeyFile"])
if not os.path.isabs(key_file):
    key_file = os.path.join(os.path.dirname(os.path.abspath(args.config)), key_file)
base = f"http://{host}:{port}"


def listening():
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex((host, port)) == 0


def call(method, path, key=None):
    request = urllib.request.Request(base + path, method=method, data=b"" if method == "POST" else None,
                                     headers={"x-skeeks-ai-bridge": key} if key else {})
    try:
        with urllib.request.urlopen(request, timeout=10) as r:
            return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")


if listening():
    with open(key_file, encoding="utf-8") as f:
        key = f.read().strip()
    status, body = call("POST", "/control/drain", key)
    del key
    print("drain:", status, body)
    if status != 202:
        print("the process on the port did not accept the drain; stop it by hand")
        sys.exit(3)
    for _ in range((drain + 30) * 2):
        if not listening():
            break
        time.sleep(0.5)
    if listening():
        print("the executor did not stop in", drain + 30, "s")
        sys.exit(4)
    print("stopped")

os.makedirs(os.path.dirname(args.log), exist_ok=True)
log = open(args.log, "ab")
flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) | getattr(subprocess, "DETACHED_PROCESS", 0)
process = subprocess.Popen([node, BIN, "serve", "--config", args.config], cwd=RUNNER, stdin=subprocess.DEVNULL,
                           stdout=log, stderr=subprocess.STDOUT, creationflags=flags, close_fds=True)
for _ in range(40):
    time.sleep(0.5)
    if process.poll() is not None:
        print("the executor exited with code", process.returncode, "- see", args.log)
        sys.exit(5)
    if listening():
        break
status, body = call("GET", "/health/ready")
print("pid:", process.pid, "| journal:", args.log)
print("ready:", status, body)
sys.exit(0 if status == 200 else 6)
