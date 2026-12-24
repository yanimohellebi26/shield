#!/bin/sh
# Sends the code to the compute server, or brings results back: eco/sync.sh push | pull
cd "$(dirname "$0")/.." || exit 1
S="ssh -o BatchMode=yes -o ConnectTimeout=15 -o HostKeyAlias=eco"
H=${ECO:-eco}
case "$1" in
  push) rsync -az -e "$S" --exclude runs --exclude build --exclude __pycache__ --exclude .pytest_cache ./ "$H:shield-ml/" ;;
  # Past versions stay on the server: only the last weights, logs and settings come back.
  pull) rsync -az -e "$S" --exclude 'past-*' --exclude '*.out' "$H:shield-ml/runs/" runs/ ;;
esac
