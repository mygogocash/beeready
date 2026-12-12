#!/usr/bin/env bash
# HTTP smoke check of a deployed BeeReady Worker. GET requests only; it writes nothing.
#
#   ./scripts/smoke.sh https://beeready-dev.myinternal.workers.dev
#
# Checks: /api/health answers ok for this host (retried while a new deployment spreads), the
# pages and the catalog return 200, an unknown path returns the 404 page, and /api/me has no user.
set -euo pipefail

BASE="${1:?usage: smoke.sh <base-url>}"
BASE="${BASE%/}"
HOST="${BASE#https://}"
fail() { echo "FAIL: $*" >&2; exit 1; }
status() { curl -sS -o /dev/null -w '%{http_code}' "$BASE$1"; }

health=""
for _ in $(seq 1 15); do
  if health="$(curl -fsS "$BASE/api/health" 2>/dev/null)"; then break; fi
  sleep 2
done
[[ "$health" == *'"ok":true'* ]] || fail "/api/health: ${health:-no answer}"
[[ "$health" == *"\"env\":\"$HOST\""* ]] || fail "/api/health names another host: $health"
echo "PASS /api/health $health"

for path in / /welcome /practice /packs/catalog.v1.json; do
  code="$(status "$path")"
  [[ "$code" == 200 ]] || fail "$path returned $code"
  echo "PASS $path 200"
done

code="$(status /smoke-check-no-such-page)"
[[ "$code" == 404 ]] || fail "an unknown path returned $code, not 404"
echo "PASS unknown path 404"

me="$(curl -fsS "$BASE/api/me")"
[[ "$me" == *'"user":null'* ]] || fail "/api/me without a session: $me"
echo "PASS /api/me {\"user\":null}"

echo "Smoke check passed: $BASE"
