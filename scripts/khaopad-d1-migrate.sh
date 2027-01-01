#!/usr/bin/env bash
# Apply pending D1 migrations to a remote database, for deploy workflows.
#
#   bash scripts/khaopad-d1-migrate.sh <database> <env>
#
# Retries only when D1 answers "D1 DB is overloaded ... [code: 7429]".
# That error is transient: the database was busy, nothing was applied
# for the failed call, and wrangler records each applied migration in
# d1_migrations, so a retry picks up where the last call stopped. Every
# other error fails at once, because retrying a broken migration only
# hides the cause.
#
# Default waits are 15, 30 and 60 seconds (4 tries in all). Tests set
# D1_MIGRATE_DELAYS and D1_MIGRATE_WRANGLER to run fast against a fake.
#
# Writes a "D1 migrations" section to $GITHUB_STEP_SUMMARY when it is set.
# Exit 0 applied (or nothing to apply), otherwise wrangler's exit code.
set -uo pipefail

DB="${1:-}"
ENV_NAME="${2:-}"
if [[ ! "$DB" =~ ^[A-Za-z0-9_-]+$ || ! "$ENV_NAME" =~ ^[A-Za-z0-9_-]+$ ]]; then
  echo "::error::Usage: khaopad-d1-migrate.sh <database> <env>"
  exit 1
fi

read -r -a DELAYS <<<"${D1_MIGRATE_DELAYS:-15 30 60}"
read -r -a WRANGLER <<<"${D1_MIGRATE_WRANGLER:-pnpm exec wrangler}"
MAX=$((${#DELAYS[@]} + 1))
LOG="$(mktemp)"
trap 'rm -f "$LOG"' EXIT

summary() {
  # $1 = result line. Output without colour codes, last 40 lines.
  [[ -n "${GITHUB_STEP_SUMMARY:-}" ]] || return 0
  {
    echo "### D1 migrations (${ENV_NAME})"
    echo
    echo "$1"
    echo
    echo '```'
    sed -e 's/\x1b\[[0-9;]*[A-Za-z]//g' "$LOG" | tail -n 40
    echo '```'
  } >>"$GITHUB_STEP_SUMMARY"
}

status=0
for ((attempt = 1; attempt <= MAX; attempt++)); do
  echo "Applying D1 migrations to ${DB} (env ${ENV_NAME}), try ${attempt} of ${MAX}"
  "${WRANGLER[@]}" d1 migrations apply "$DB" --remote --env "$ENV_NAME" 2>&1 | tee "$LOG"
  status=${PIPESTATUS[0]}
  if ((status == 0)); then
    summary "Applied on try ${attempt} of ${MAX}."
    exit 0
  fi
  if ! grep -Eq 'code: ?7429([^0-9]|$)|D1 DB is overloaded' "$LOG"; then
    echo "::error::D1 migrations failed (exit ${status}). Not retried: this is not a D1 overload (7429)."
    summary "Failed on try ${attempt} of ${MAX} (exit ${status}). Not retried."
    exit "$status"
  fi
  if ((attempt < MAX)); then
    delay="${DELAYS[attempt - 1]}"
    echo "::warning::D1 is overloaded (7429). Trying again in ${delay} s."
    sleep "$delay"
  fi
done

echo "::error::D1 stayed overloaded (7429) for ${MAX} tries. Run the deploy again later."
summary "Failed: D1 stayed overloaded (7429) for ${MAX} tries."
exit "$status"
