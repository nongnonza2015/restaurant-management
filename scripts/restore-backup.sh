#!/usr/bin/env bash
# Puts a nightly backup into a NEW Supabase project. It stops when the database already has the shop's tables, and it
# restores everything or nothing.
#
#   NEW_URL=... BACKUP_PASSPHRASE=... scripts/restore-backup.sh lablarr-db-<date>.tar.gz.gpg
#
# NEW_URL is the "Session pooler" connection string of the new project, with its password.
# Needs bash, gpg, tar and the PostgreSQL 17 programs (17.6 or later). PG_BIN is their folder, when not on the PATH.
# What to do before and after: docs/HANDOVER.md, "สำรองและกู้ข้อมูล".
set -euo pipefail
umask 077

backup=${1:?Usage: scripts/restore-backup.sh <backup file>}
: "${NEW_URL:?Set NEW_URL to the connection string of the new project first}" "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE first}"
pg() { local program=$1; shift; "${PG_BIN:+$PG_BIN/}$program" "$@"; }
new_db() { pg psql "$NEW_URL" -X --quiet --set=ON_ERROR_STOP=1 "$@"; }

if [ "$(new_db --tuples-only --no-align --command="SELECT count(*) FROM pg_tables WHERE schemaname = 'public'" | tr -d '\r')" != 0 ]; then
  echo "This database already has tables. Restore only into a new, empty project." >&2
  exit 1
fi

work=$(mktemp -d)
export GNUPGHOME="$work/gnupg" # not the home folder of whoever runs this
trap 'gpgconf --kill gpg-agent; rm -rf "$work"' EXIT
mkdir "$GNUPGHOME"
gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 --decrypt --output "$work/backup.tar.gz" "$backup" 3<<<"$BACKUP_PASSPHRASE"
tar -C "$work" -xzf "$work/backup.tar.gz"

# A Supabase project has its public schema already, and "postgres" may not change what "supabase_admin" gives by
# default: with either line in it, the restore stops and nothing is kept.
pg pg_restore --list < "$work/app.dump" | tr -d '\r' | sed -E \
  -e '/^[0-9]+; [0-9]+ [0-9]+ SCHEMA - public /s/^/;/' \
  -e '/^[0-9]+; [0-9]+ [0-9]+ DEFAULT ACL .* supabase_admin$/s/^/;/' > "$work/app.list"

{
  # What a new project gives everyone by default would come on top of the privileges in the backup.
  for kind in TABLES FUNCTIONS SEQUENCES; do
    echo "ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON $kind FROM anon, authenticated, service_role;"
  done
  echo "CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;"
  pg pg_restore --no-owner --file=- < "$work/auth.dump"
  pg pg_restore --no-owner --use-list="$work/app.list" --file=- < "$work/app.dump"
  if [ -f "$work/realtime.sql" ]; then cat "$work/realtime.sql"; fi
} > "$work/restore.sql"
new_db --single-transaction < "$work/restore.sql" > /dev/null

if [ ! -f "$work/realtime.sql" ]; then
  echo "This backup does not say which tables send live updates. Run migrations 202612040001 to 202612040004 again for that." >&2
fi
new_db --tuples-only --no-align --command="SET client_min_messages = error" --command="ANALYZE" --command="
  SELECT 'Restored: ' || count(*) || ' tables, ' || sum(greatest(c.reltuples, 0))::bigint || ' rows'
  FROM pg_class c WHERE c.relkind = 'r' AND c.relnamespace IN ('public'::regnamespace, 'private'::regnamespace)"
