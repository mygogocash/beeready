#!/usr/bin/env bash
# Provision and deploy one mode (dev, staging or prod) on Cloudflare with the cf CLI. Idempotent.
#
#   bunx cf auth login                      # once, as a user of the GoGoCash account
#   ./scripts/provision.sh dev              # from apps/worker
#   ./scripts/provision.sh dev --confirm-remote-upload   # required before uploading .dev.vars secrets
#   ./scripts/provision.sh staging
#
# Steps: build the Expo web export -> find or create the D1 database (APAC location hint) and
# write its ID into cloudflare.config.ts -> check content R2 bucket and ensure private slip bucket
# (beeready-slips-{dev,staging,prod}) with 30-day expiration lifecycle -> apply D1 migrations ->
# deploy with `cf deploy --mode`, uploading BETTER_AUTH_SECRET (generated, only if the Worker does
# not have it yet) and LINE_CHANNEL_SECRET / GOOGLE_CLIENT_SECRET (only if .dev.vars has real values
# AND --confirm-remote-upload is passed) through a temporary --secrets-file deleted on exit.
# Secret values are never printed or committed.
set -euo pipefail

MODE=""
CONFIRM_REMOTE_UPLOAD=0
for arg in "$@"; do
  case "$arg" in
    dev | staging | prod)
      if [[ -n "$MODE" ]]; then
        echo "usage: provision.sh dev|staging|prod [--confirm-remote-upload]" >&2
        exit 1
      fi
      MODE="$arg"
      ;;
    --confirm-remote-upload)
      CONFIRM_REMOTE_UPLOAD=1
      ;;
    *)
      echo "unknown argument: $arg (usage: provision.sh dev|staging|prod [--confirm-remote-upload])" >&2
      exit 1
      ;;
  esac
done
[[ -n "$MODE" ]] || { echo "usage: provision.sh dev|staging|prod [--confirm-remote-upload]" >&2; exit 1; }
ACCOUNT_ID="187ab61ed9dbc6e616cb23e6b95aa8f1" # GoGoCash; also accountId in cloudflare.config.ts
DB_NAME="beeready-$MODE"
R2_BUCKET="beeready-kru-content-$MODE"
SLIP_R2_BUCKET="beeready-slips-$MODE"
WORKER_NAME="beeready-$MODE"
cd "$(dirname "$0")/.."
CF=(bunx cf)
export CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID"

"${CF[@]}" auth whoami 2>/dev/null | grep -q '"authenticated": *true' || {
  echo "cf is not signed in. Run: bunx cf auth login" >&2
  exit 1
}

echo "==> Building the Expo web export"
(cd ../app && bun run export:web >/dev/null)

echo "==> D1 database $DB_NAME"
find_db() {
  "${CF[@]}" d1 list --mode "$MODE" | python3 -c '
import json, sys
d = json.load(sys.stdin)
items = d.get("result", d) if isinstance(d, dict) else d
print(next((x["uuid"] for x in items if x.get("name") == sys.argv[1]), ""))' "$DB_NAME"
}
DB_ID="$(find_db)"
COMMITTED_ID=""
if [[ "$MODE" == prod ]]; then
  COMMITTED_ID="$(grep -oE 'name: "beeready-prod", id: "[^"]*"' cloudflare.config.ts | grep -oE '[0-9a-f-]{36}' || true)"
  [[ -n "$COMMITTED_ID" ]] || { echo "could not find committed production D1 id in cloudflare.config.ts" >&2; exit 1; }
  if [[ -n "$DB_ID" && "$COMMITTED_ID" != "$DB_ID" ]]; then
    echo "production D1 id $DB_ID differs from the committed $COMMITTED_ID: fix cloudflare.config.ts via a reviewed PR first" >&2
    exit 1
  fi
  if [[ -z "$DB_ID" ]]; then
    echo "production D1 $DB_NAME not found (committed id $COMMITTED_ID): refusing to create a new prod D1 automatically" >&2
    exit 1
  fi
fi
if [[ -z "$DB_ID" ]]; then
  "${CF[@]}" d1 create --name "$DB_NAME" --primary-location-hint apac --mode "$MODE" >/dev/null
  DB_ID="$(find_db)"
fi
[[ -n "$DB_ID" ]] || { echo "could not determine the D1 ID for $DB_NAME" >&2; exit 1; }
if [[ "$MODE" == prod && "$COMMITTED_ID" != "$DB_ID" ]]; then
  echo "production D1 id $DB_ID differs from the committed $COMMITTED_ID: fix cloudflare.config.ts via a reviewed PR first" >&2
  exit 1
fi
python3 - "$DB_NAME" "$DB_ID" <<'PY'
import re, sys
name, db_id = sys.argv[1], sys.argv[2]
p = "cloudflare.config.ts"
s = open(p).read()
pat = re.compile(r'(d1: \{ name: "%s", id: ")[^"]*(")' % re.escape(name))
s2, n = pat.subn(lambda m: m.group(1) + db_id + m.group(2), s)
if n != 1:
    sys.exit(f"expected one d1 entry named {name} in {p}, found {n}")
open(p, "w").write(s2)
print(f"   {name} = {db_id}")
PY

echo "==> R2 buckets ($R2_BUCKET check + private slip bucket $SLIP_R2_BUCKET)"
R2_LIST=""
R2_LIST_OK=0
if R2_LIST="$("${CF[@]}" r2 buckets list --mode "$MODE" 2>/dev/null)"; then
  R2_LIST_OK=1
fi
r2_bucket_state() {
  local target="$1"
  if [[ "$R2_LIST_OK" -ne 1 ]]; then
    echo "unknown"
    return
  fi
  printf '%s' "$R2_LIST" | python3 -c '
import json, sys
try:
    d = json.load(sys.stdin)
except Exception:
    print("unknown")
    sys.exit(0)
res = d.get("result", d) if isinstance(d, dict) else d
items = res.get("buckets", []) if isinstance(res, dict) else (res if isinstance(res, list) else [])
print("present" if any(isinstance(x, dict) and x.get("name") == sys.argv[1] for x in items) else "missing")' "$target"
}
R2_STATE="$(r2_bucket_state "$R2_BUCKET")"
case "$R2_STATE" in
  present)
    echo "   $R2_BUCKET: present"
    ;;
  missing)
    echo "   $R2_BUCKET: not found (Worker falls back to bundled 4 sets until created & seeded)"
    echo "   Create: bunx cf r2 buckets create --name $R2_BUCKET --location-hint apac --mode $MODE"
    echo "   Upload: bun run scripts/import-drive-qbank.ts --source <golden.jsonl> --engine <engine_600m.py> --verify --upload --bucket $R2_BUCKET"
    ;;
  *)
    echo "   $R2_BUCKET: could not verify via cf r2 buckets list (check manually; Worker falls back to bundled 4 sets)"
    echo "   Create: bunx cf r2 buckets create --name $R2_BUCKET --location-hint apac --mode $MODE"
    ;;
esac

SLIP_STATE="$(r2_bucket_state "$SLIP_R2_BUCKET")"
case "$SLIP_STATE" in
  present)
    echo "   $SLIP_R2_BUCKET: present"
    ;;
  missing)
    echo "   $SLIP_R2_BUCKET: creating dedicated private slip bucket"
    "${CF[@]}" r2 buckets create --name "$SLIP_R2_BUCKET" --location-hint apac --mode "$MODE" >/dev/null
    SLIP_STATE="present"
    ;;
  *)
    echo "   $SLIP_R2_BUCKET: could not verify via cf r2 buckets list; skipping automatic creation"
    echo "   Create manually: bunx cf r2 buckets create --name $SLIP_R2_BUCKET --location-hint apac --mode $MODE"
    ;;
esac

if [[ "$SLIP_STATE" == present ]]; then
  echo "   $SLIP_R2_BUCKET: ensuring 30-day object expiration lifecycle rule"
  EXISTING_LIFECYCLE="$("${CF[@]}" r2 buckets lifecycle get "$SLIP_R2_BUCKET" --mode "$MODE" 2>/dev/null || echo '{}')"
  MERGED_RULES="$(printf '%s' "$EXISTING_LIFECYCLE" | python3 -c '
import json, sys
EXPIRE_ID = "expire-slips-30d"
MAX_AGE = 2592000  # 30 days in seconds
try:
    raw = json.load(sys.stdin)
except Exception:
    raw = {}
res = raw.get("result", raw) if isinstance(raw, dict) else raw
rules = res.get("rules", []) if isinstance(res, dict) else (res if isinstance(res, list) else [])
rules = [r for r in rules if isinstance(r, dict)]
has_expire = any(
    r.get("id") == EXPIRE_ID
    and r.get("enabled") is True
    and (r.get("conditions") or {}).get("prefix") == ""
    and ((r.get("deleteObjectsTransition") or {}).get("condition") or {}).get("type") == "Age"
    and ((r.get("deleteObjectsTransition") or {}).get("condition") or {}).get("maxAge") == MAX_AGE
    for r in rules
)
if has_expire:
    print("UNCHANGED")
    sys.exit(0)
next_rules = [r for r in rules if r.get("id") != EXPIRE_ID]
has_multipart = any("abortMultipartUploadsTransition" in r for r in next_rules)
if not has_multipart:
    next_rules.append({
        "id": "abort-incomplete-multipart-7d",
        "enabled": True,
        "conditions": {"prefix": ""},
        "abortMultipartUploadsTransition": {"condition": {"type": "Age", "maxAge": 604800}},
    })
next_rules.append({
    "id": EXPIRE_ID,
    "enabled": True,
    "conditions": {"prefix": ""},
    "deleteObjectsTransition": {"condition": {"type": "Age", "maxAge": MAX_AGE}},
})
print(json.dumps(next_rules, separators=(",", ":")))
')"
  if [[ "$MERGED_RULES" == "UNCHANGED" ]]; then
    echo "   $SLIP_R2_BUCKET: 30-day lifecycle rule already configured"
  else
    "${CF[@]}" r2 buckets lifecycle replace "$SLIP_R2_BUCKET" --rules "$MERGED_RULES" --force --mode "$MODE" >/dev/null
    echo "   $SLIP_R2_BUCKET: 30-day lifecycle rule applied"
  fi
fi

echo "==> Migrations"
# Reads the ID back from cloudflare.config.ts, the config cf deploy uses below: one identity.
bun scripts/d1-migrate.ts "$MODE"

echo "==> Secrets"
SECRETS_FILE="$(mktemp)"
chmod 600 "$SECRETS_FILE"
trap 'rm -f "$SECRETS_FILE"' EXIT
read_dev_var() {
  local key="$1" raw
  raw="$(grep -E "^${key}=" .dev.vars 2>/dev/null | head -1 | cut -d= -f2- | tr -d '\r' || true)"
  if [[ "$raw" == \"*\" && "$raw" == *\" && ${#raw} -ge 2 ]]; then
    raw="${raw:1:${#raw}-2}"
  elif [[ "$raw" == \'*\' && "$raw" == *\' && ${#raw} -ge 2 ]]; then
    raw="${raw:1:${#raw}-2}"
  fi
  printf '%s' "$raw"
}
if EXISTING="$("${CF[@]}" workers secrets list --worker "$WORKER_NAME" --mode "$MODE" 2>&1)"; then
  :
elif printf '%s' "$EXISTING" | grep -qiE 'not found|does not exist|code"?[[:space:]]*:[[:space:]]*10007'; then
  echo "   Worker $WORKER_NAME does not exist yet; treating secret list as empty"
  EXISTING='[]'
else
  echo "failed to list existing secrets for $WORKER_NAME (refusing to risk rotating BETTER_AUTH_SECRET):" >&2
  echo "$EXISTING" >&2
  exit 1
fi
if ! printf '%s' "$EXISTING" | grep -q '"BETTER_AUTH_SECRET"'; then
  printf 'BETTER_AUTH_SECRET=%s\n' "$(openssl rand -hex 32)" >>"$SECRETS_FILE"
  # A brand-new production Worker starts in maintenance mode, so no visitor reaches it before the
  # owner has set RESEND_API_KEY and checked it. Turn it off: PRODUCTION.md, "Go-live checklist".
  NEW_PROD=""; [[ "$MODE" == prod ]] && NEW_PROD=1  # maintenance is switched on right after the deploy
  echo "   BETTER_AUTH_SECRET: new value generated"
else
  echo "   BETTER_AUTH_SECRET: kept"
fi
LINE_SECRET="$(read_dev_var LINE_CHANNEL_SECRET)"
LINE_ID="$(python3 -c '
import re, sys
s = open("cloudflare.config.ts").read()
ph = re.search(r"const LINE_CHANNEL_ID_PLACEHOLDER = \"([^\"]*)\"", s)
m = re.search(r"name: \"beeready-%s\"[\s\S]*?lineChannelId: (?:LINE_CHANNEL_ID_PLACEHOLDER|\"([^\"]*)\")" % sys.argv[1], s)
val = m.group(1) if (m and m.group(1) is not None) else ""
print("" if not val or (ph and val == ph.group(1)) else val)' "$MODE")"
GOOGLE_SECRET="$(read_dev_var GOOGLE_CLIENT_SECRET)"
GOOGLE_ID="$(python3 -c '
import re, sys
m = re.search(r"name: \"beeready-%s\"[\s\S]*?googleClientId: \"([^\"]*)\"" % sys.argv[1], open("cloudflare.config.ts").read())
print(m.group(1) if m else "")' "$MODE")"
DEV_VARS_TO_UPLOAD=()
if [[ "$MODE" != prod && -n "$LINE_SECRET" && "$LINE_SECRET" != "local-placeholder" && -n "$LINE_ID" ]]; then
  DEV_VARS_TO_UPLOAD+=(LINE_CHANNEL_SECRET)
fi
if [[ "$MODE" != prod && -n "$GOOGLE_SECRET" && -n "$GOOGLE_ID" ]]; then
  DEV_VARS_TO_UPLOAD+=(GOOGLE_CLIENT_SECRET)
fi
if [[ ${#DEV_VARS_TO_UPLOAD[@]} -gt 0 && "$CONFIRM_REMOTE_UPLOAD" -ne 1 ]]; then
  echo "ABORT: refusing to upload secrets from .dev.vars (${DEV_VARS_TO_UPLOAD[*]}) to remote Worker $WORKER_NAME without --confirm-remote-upload." >&2
  echo "Re-run with: ./scripts/provision.sh $MODE --confirm-remote-upload" >&2
  exit 1
fi
if [[ "$MODE" != prod && -n "$LINE_SECRET" && "$LINE_SECRET" != "local-placeholder" && -n "$LINE_ID" ]]; then
  printf 'LINE_CHANNEL_SECRET=%s\n' "$LINE_SECRET" >>"$SECRETS_FILE"
  echo "   LINE_CHANNEL_SECRET: uploaded from .dev.vars"
else
  echo "   LINE_CHANNEL_SECRET: not uploaded (needs a real value in .dev.vars and a non-placeholder lineChannelId in cloudflare.config.ts)"
fi
unset LINE_SECRET LINE_ID
if [[ "$MODE" != prod && -n "$GOOGLE_SECRET" && -n "$GOOGLE_ID" ]]; then
  printf 'GOOGLE_CLIENT_SECRET=%s\n' "$GOOGLE_SECRET" >>"$SECRETS_FILE"
  echo "   GOOGLE_CLIENT_SECRET: uploaded from .dev.vars"
else
  echo "   GOOGLE_CLIENT_SECRET: not uploaded (needs the secret in .dev.vars and the client ID in cloudflare.config.ts)"
fi
unset GOOGLE_SECRET GOOGLE_ID

echo "==> Deploy $WORKER_NAME"
DEPLOY=("${CF[@]}" deploy --mode "$MODE")
[[ -s "$SECRETS_FILE" ]] && DEPLOY+=(--secrets-file "$SECRETS_FILE")
"${DEPLOY[@]}"

[[ "$MODE" == prod && "${BOOTSTRAP:-}" == 1 ]] && NEW_PROD=1   # resume an interrupted first deploy: BOOTSTRAP=1 ./scripts/provision.sh prod
if [[ -n "${NEW_PROD:-}" ]]; then
  # MAINTENANCE is undeclared, so --secrets-file cannot carry it: set it right after the first deploy.
  echo "==> Maintenance mode on (new production Worker)"
  "${CF[@]}" workers secrets update MAINTENANCE --text true --worker "$WORKER_NAME" --mode "$MODE"
fi

echo "==> Smoke test (a new route can take a few seconds to appear)"
PUBLIC_URL="https://$WORKER_NAME.myinternal.workers.dev"
[[ "$MODE" == prod ]] && PUBLIC_URL="https://beeready.ing"
ok=""
for _ in $(seq 1 15); do
  if h="$(curl -fsS "$PUBLIC_URL/api/health")"; then
    echo "$h"
    if [[ -n "${NEW_PROD:-}" && "$h" != *'"maintenance":true'* ]]; then sleep 2; continue; fi
    ok=1; break
  fi
  sleep 2
done
[[ -n "$ok" ]] || { echo "health check failed: $PUBLIC_URL" >&2; exit 1; }
echo "Done: $PUBLIC_URL/"
echo "Post-provision secrets (set manually via cf workers secrets update if not configured yet):"
echo "  - RESEND_API_KEY + EMAIL_VERIFY_SINCE (epoch ms cutoff for unverified-account cleanup)"
echo "  - ADMIN_READ_TOKEN / ADMIN_SLIPS_TOKEN / ADMIN_LEARNER_MUTATE_TOKEN (scoped admin bearer tokens)"
echo "  - SETTINGS_WRITE_TOKEN (separate from REPORTS_READ_TOKEN, for PUT /api/admin/kru-settings)"
echo "  - REPORTS_READ_TOKEN (for GET /api/admin/reports, if using admin reports inbox)"
echo "  - STRIPE_SECRET_KEY + STRIPE_WEBHOOK_SECRET (optional; leave unset to keep billing off)"
echo "  - SLIP_R2_BUCKET=$SLIP_R2_BUCKET (deploy env var binding dedicated private slip bucket)"
echo "Optional private R2 question bank ($R2_BUCKET, binding KRU_CONTENT_R2):"
echo "  - Create bucket (if missing): bunx cf r2 buckets create --name $R2_BUCKET --location-hint apac --mode $MODE"
echo "  - Seed from Drive files:      bun run scripts/import-drive-qbank.ts --source <golden.jsonl> --flashcards <flashcards.jsonl> --engine <engine_600m.py> --major-count 100 --verify --upload --bucket $R2_BUCKET"
