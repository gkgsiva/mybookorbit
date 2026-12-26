#!/usr/bin/env bash
# Temporary: rehearses docs/SWITCH_OVER.md on a private copy of a database. SOURCE_URL is only read.
# Everything it learns goes to $REPORT; stdout carries step names only, because job logs are public.
set -euo pipefail
: "${SOURCE_URL:?}" "${WORK:?}" "${REPORT:?}"
SCHEMA="${SCHEMA:-bookorbit}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SERVER="$ROOT/server"
LOCAL="postgres://bookorbit:bookorbit@localhost:5432"
SOCKET="postgres://bookorbit:bookorbit@%2Fvar%2Frun%2Fpostgresql"
umask 077
mkdir -p "$WORK"
exec 3>&1 >>"$REPORT" 2>&1

step() { STEP="$1"; echo "step: $1" >&3; printf '\n## %s\n' "$1"; }
trap 'echo "failed at: ${STEP:-start}" >&3' ERR
q() { psql "$LOCAL/$1" -v ON_ERROR_STOP=1 -qAt -c "SET search_path TO \"$SCHEMA\", public" -c "$2"; }
people() { q "$1" "SELECT md5(string_agg(concat_ws('|', id, username, email, password_hash, active, is_superuser, settings), E'\n' ORDER BY id)) FROM users"; }
grants() { q "$1" "SELECT md5(coalesce(string_agg(concat_ws('|', user_id, permission_name), E'\n' ORDER BY user_id, permission_name), '')) FROM user_permissions"; }
invite() { q "$1" "SELECT md5(coalesce(string_agg(token, ','), '')) FROM signup_invite_links"; }
waiting() { q "$1" "SELECT md5(coalesce(string_agg(user_id::text, ',' ORDER BY user_id), '')) FROM signup_requests"; }
settings() { q "$1" "SELECT md5(string_agg(key || '=' || value, E'\n' ORDER BY key)) FROM app_settings WHERE key <> ALL (ARRAY['default_library_access','book_dock_auto_finalize_enabled','book_dock_auto_finalize_library_id','book_dock_auto_finalize_folder_id'])"; }
fingerprint() { echo "$(people "$1") $(grants "$1") $(invite "$1") $(waiting "$1") $(settings "$1")"; }
create() {
  psql "$LOCAL/postgres" -v ON_ERROR_STOP=1 -q -c "DROP DATABASE IF EXISTS $1 WITH (FORCE)" -c "CREATE DATABASE $1 OWNER bookorbit"
  (cd "$SERVER" && DATABASE_URL="$LOCAL/$1" node -e "
    const { Client } = require('pg'); const { installPostgresExtensions } = require('./dist/scripts/postgres-extensions.js');
    (async () => { const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); await installPostgresExtensions(c); await c.end(); })()
      .catch((e) => { console.error(e); process.exit(1); });")
}

step "copy the source, read only"
PGOPTIONS='-c default_transaction_read_only=on' pg_dump "$SOURCE_URL" --format=custom --schema="$SCHEMA" --no-owner --no-privileges --lock-wait-timeout=15000 --file="$WORK/source.dump"
unset SOURCE_URL
ls -l "$WORK/source.dump" | awk '{print "dump bytes: " $5}'

step "restore into a private database"
create rehearsal
pg_restore --exit-on-error --no-owner --no-privileges --dbname="$LOCAL/rehearsal" "$WORK/source.dump"
rm -f "$WORK/source.dump"
psql "$LOCAL/rehearsal" -q -c ANALYZE
q rehearsal "SELECT 'size: ' || pg_size_pretty(pg_database_size(current_database()))"
q rehearsal "SELECT 'users: ' || count(*) || ', active: ' || count(*) FILTER (WHERE active) || ', superusers: ' || count(*) FILTER (WHERE is_superuser) FROM users"
q rehearsal "SELECT 'books: ' || count(*) || ', highest id: ' || coalesce(max(id), 0) FROM books"
q rehearsal "SELECT 'migrations: ' || count(*) FROM __drizzle_migrations"
q rehearsal "SELECT 'table: ' || relname FROM pg_class WHERE relkind = 'r' AND relnamespace = '$SCHEMA'::regnamespace AND (relname LIKE 'cloud%' OR relname LIKE 'hcl%' OR relname LIKE 'signup%') ORDER BY relname"
BEFORE="$(fingerprint rehearsal)"

step "run the main-new release"
export JWT_SECRET=rehearsal-only DATABASE_SCHEMA="$SCHEMA"
RELEASE_START=$SECONDS
(cd "$SERVER" && DATABASE_URL="$LOCAL/rehearsal" node dist/scripts/cloud/heroku-release.js)
echo "release seconds: $((SECONDS - RELEASE_START))"
[ "$(fingerprint rehearsal)" = "$BEFORE" ] && echo "after release: users, permissions, invites and settings identical"

step "preview the switch-over"
(cd "$SERVER" && DATABASE_URL="$LOCAL/rehearsal" node dist/scripts/switch-over.js --schema "$SCHEMA")
BOOKS="$(q rehearsal 'SELECT count(*) FROM books')"

step "back up and run the switch-over"
(cd "$SERVER" && DATABASE_URL="$LOCAL/rehearsal" node dist/scripts/switch-over.js --schema "$SCHEMA" --backup-file "$WORK/backup.dump" --confirm rehearsal | tail -3)
[ "$(fingerprint rehearsal)" = "$BEFORE" ]
echo "after switch-over: users, permissions, invites and settings identical"
[ "$(q rehearsal 'SELECT (SELECT count(*) FROM books) + (SELECT count(*) FROM libraries)')" = 0 ]

step "start main-new on the result, with no network"
q rehearsal "SELECT setval(pg_get_serial_sequence('users', 'id'), (SELECT max(id) FROM users))" >/dev/null
HASH="$(cd "$SERVER" && node -e "console.log(require('bcryptjs').hashSync('Rehearsal123', 4))")"
q rehearsal "INSERT INTO users (username, name, password_hash, is_superuser) VALUES ('rehearsal-check', 'Rehearsal', '$HASH', true)"
mkdir -p "$WORK/data" "$WORK/libraries"
sudo env PATH="$PATH" SERVER="$SERVER" WORK="$WORK" DATABASE_URL="$SOCKET/rehearsal" DATABASE_SCHEMA="$SCHEMA" unshare --net bash "$ROOT/rehearsal/check-server.sh"

step "restore the backup"
create restored
pg_restore --exit-on-error --no-owner --no-privileges --dbname="$LOCAL/restored" "$WORK/backup.dump"
rm -f "$WORK/backup.dump"
[ "$(fingerprint restored)" = "$BEFORE" ]
[ "$(q restored 'SELECT count(*) FROM books')" = "$BOOKS" ]
echo "backup restores: users identical, $BOOKS books back"
step "done"
