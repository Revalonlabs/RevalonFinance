#!/usr/bin/env bash
# Copy product-app Postgres data from one Neon project to the next.
#
# Usage:
#   SOURCE_DATABASE_URL='postgresql://…' \
#   TARGET_DATABASE_URL='postgresql://…' \
#   ./scripts/neon-rotate.sh
#
# Requires: pg_dump and psql (brew install libpq && brew link --force libpq)
#
# After a successful rotate:
#   1. Set DATABASE_URL to TARGET in production (.env / Railway / Fly / etc.)
#   2. Move the old primary URL into DATABASE_URL_FALLBACKS for history
#   3. Restart the API container
set -euo pipefail

if [[ -z "${SOURCE_DATABASE_URL:-}" || -z "${TARGET_DATABASE_URL:-}" ]]; then
  echo "Set SOURCE_DATABASE_URL and TARGET_DATABASE_URL" >&2
  exit 1
fi

if ! command -v pg_dump >/dev/null || ! command -v psql >/dev/null; then
  echo "Install PostgreSQL client tools (pg_dump, psql)" >&2
  exit 1
fi

echo "→ Probing target…"
psql "$TARGET_DATABASE_URL" -c "SELECT 1" >/dev/null

echo "→ Dumping source (schema + data, no owner/privileges)…"
dump="$(mktemp /tmp/revalon-neon-XXXXXX.sql)"
pg_dump "$SOURCE_DATABASE_URL" \
  --no-owner \
  --no-privileges \
  --clean \
  --if-exists \
  >"$dump"

echo "→ Restoring into target…"
psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$dump"

echo "→ Verifying row counts…"
psql "$TARGET_DATABASE_URL" -c "
  SELECT 'loans' AS tbl, COUNT(*)::int AS n FROM loans
  UNION ALL SELECT 'quotes', COUNT(*)::int FROM quotes
  UNION ALL SELECT 'invites', COUNT(*)::int FROM invites;
"

rm -f "$dump"
echo ""
echo "Done. Point DATABASE_URL at the target and restart the API."
