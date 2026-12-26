#!/usr/bin/env bash
# Runs inside an empty network namespace: the copy holds real accounts, so nothing may reach the outside.
set -euo pipefail
ip link set lo up
if curl -s --max-time 3 https://api.github.com >/dev/null; then echo "network is reachable, stopping"; exit 1; fi
cd "$SERVER"
export NODE_ENV=production PORT=7010 HOST=127.0.0.1 STORAGE_DRIVER=local APP_URL=http://localhost:7010 APP_DATA_PATH="$WORK/data" LIBRARY_BROWSE_ROOT="$WORK/libraries"
JWT_SECRET="$(openssl rand -hex 32)"; SETUP_BOOTSTRAP_TOKEN="$(openssl rand -hex 32)"; export JWT_SECRET SETUP_BOOTSTRAP_TOKEN
node dist/scripts/cloud/heroku-start.js >"$WORK/server.log" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null || true' EXIT
A=http://127.0.0.1:7010/api/v1
for _ in $(seq 90); do curl -sf -o /dev/null $A/health && break; kill -0 $PID || { tail -30 "$WORK/server.log"; exit 1; }; sleep 1; done
curl -s -o "$WORK/login.json" -w 'sign-in: %{http_code}\n' -H content-type:application/json -d '{"username":"rehearsal-check","password":"Rehearsal123"}' $A/auth/login
TOKEN="$(jq -er .accessToken "$WORK/login.json")"
for path in libraries users signup-invites/link signup-invites/requests collections; do
  curl -s -o "$WORK/out.json" -w "$path: %{http_code}\n" -H "authorization: Bearer $TOKEN" "$A/$path" | tee -a "$WORK/codes"
done
echo "server errors:"; grep -c 'ERROR' "$WORK/server.log" || true
grep 'ERROR' "$WORK/server.log" | cut -c1-300 | head -10 || true
! grep -v ': 200$' "$WORK/codes"
