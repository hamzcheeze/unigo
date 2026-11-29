#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
: "${TEST_DATABASE_URL:?Set TEST_DATABASE_URL to an isolated disposable Postgres database}"
PSQL=${PSQL:-psql}
"$PSQL" "$TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f tests/prepare-local-roles.sql
for migration in supabase/migrations/*.sql; do
  "$PSQL" "$TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f "$migration"
done
"$PSQL" "$TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f tests/postgres.test.sql
"$PSQL" "$TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f tests/trip-status.postgres.sql
"$PSQL" "$TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f tests/trip-status-migration.postgres.sql
