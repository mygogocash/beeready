#!/usr/bin/env bash
# Provision and deploy one environment (dev or staging) on Cloudflare. Idempotent.
#
#   bunx wrangler login                     # once, as a user of the GoGoCash account
#   ./scripts/provision.sh dev              # from apps/worker
#   ./scripts/provision.sh staging
#
# Steps: build the Expo web export -> find or create the D1 database (APAC location hint) and
# write its ID into wrangler.jsonc -> apply D1 migrations -> deploy -> set BETTER_AUTH_SECRET
# (generated, only if missing) and LINE_CHANNEL_SECRET (only if .dev.vars has a real value).
# Secrets are piped to `wrangler secret put` and never printed.
set -euo pipefail

ENV_NAME="${1:?usage: provision.sh dev|staging}"
case "$ENV_NAME" in dev | staging) ;; *) echo "env must be dev or staging" >&2; exit 1 ;; esac
DB_NAME="beeready-$ENV_NAME"
WORKER_NAME="beeready-$ENV_NAME"
cd "$(dirname "$0")/.."
WR=(bunx wrangler)

"${WR[@]}" whoami | grep -q "187ab61ed9dbc6e616cb23e6b95aa8f1" || {
  echo "Not signed in to the GoGoCash account (187ab61e...). Run: bunx wrangler login" >&2
  exit 1
}

echo "==> Building the Expo web export"
(cd ../app && bun run export:web >/dev/null)

echo "==> D1 database $DB_NAME"
DB_ID="$("${WR[@]}" d1 list --json | python3 -c "import json,sys; print(next((d['uuid'] for d in json.load(sys.stdin) if d['name']=='$DB_NAME'),''))")"
if [[ -z "$DB_ID" ]]; then
  OUT="$("${WR[@]}" d1 create "$DB_NAME" --location apac)"
  DB_ID="$(printf '%s' "$OUT" | grep -oE '"database_id": *"[0-9a-f-]{36}"' | grep -oE '[0-9a-f-]{36}')"
fi
[[ -n "$DB_ID" ]] || { echo "could not determine database_id for $DB_NAME" >&2; exit 1; }
python3 - "$DB_NAME" "$DB_ID" <<'PY'
import re, sys
name, db_id = sys.argv[1], sys.argv[2]
p = "wrangler.jsonc"
s = open(p).read()
pat = re.compile(r'("database_name": "%s",\s*"database_id": ")[^"]*(")' % re.escape(name))
s2, n = pat.subn(lambda m: m.group(1) + db_id + m.group(2), s)
if n != 1:
    sys.exit(f"expected one d1 entry named {name} in {p}, found {n}")
open(p, "w").write(s2)
print(f"   {name} = {db_id}")
PY

echo "==> Migrations"
"${WR[@]}" d1 migrations apply DB --remote --env "$ENV_NAME"

echo "==> Deploy $WORKER_NAME"
"${WR[@]}" deploy --env "$ENV_NAME"

echo "==> Secrets"
EXISTING="$("${WR[@]}" secret list --env "$ENV_NAME" --format json 2>/dev/null || echo '[]')"
if ! printf '%s' "$EXISTING" | grep -q '"BETTER_AUTH_SECRET"'; then
  openssl rand -base64 32 | tr -d '\n' | "${WR[@]}" secret put BETTER_AUTH_SECRET --env "$ENV_NAME"
fi
LINE_SECRET="$(grep -E '^LINE_CHANNEL_SECRET=' .dev.vars 2>/dev/null | head -1 | cut -d= -f2- || true)"
if [[ -n "$LINE_SECRET" && "$LINE_SECRET" != "local-placeholder" ]]; then
  printf '%s' "$LINE_SECRET" | "${WR[@]}" secret put LINE_CHANNEL_SECRET --env "$ENV_NAME"
else
  echo "   LINE_CHANNEL_SECRET not set (no real value in .dev.vars); LINE sign-in stays off."
fi
unset LINE_SECRET

echo "==> Smoke test (a new workers.dev route can take a few seconds to appear)"
for _ in $(seq 1 15); do
  if curl -fsS "https://$WORKER_NAME.myinternal.workers.dev/api/health"; then echo; break; fi
  sleep 2
done
echo "Done: https://$WORKER_NAME.myinternal.workers.dev/"
