#!/usr/bin/env bash
# Makes one encrypted backup file of the shop's database. Run every night by .github/workflows/backup.yml.
#
#   SUPABASE_DB_URL=... BACKUP_PASSPHRASE=... scripts/backup-database.sh <output folder>
#
# The file holds:
#   app.dump      the public and private schemas: structure, data and privileges
#   auth.dump     the login accounts (auth.users, auth.identities), because rows refer to them
#   auth-tables.dump  how those two tables are made; a new project has them, only the restore drill needs it
#   realtime.sql  which tables send live updates; pg_dump leaves this out when it dumps single schemas
# Linked authenticator apps are not in it on purpose: they are linked again after a restore.
# scripts/restore-backup.sh puts the file into a new project, scripts/restore-drill.sh tries that every night.
# PG_BIN is the folder of the PostgreSQL 17 programs, when they are not on the PATH.
set -euo pipefail
umask 077

out=${1:?Usage: scripts/backup-database.sh <output folder>}
: "${SUPABASE_DB_URL:?Set SUPABASE_DB_URL first}" "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE first}"
pg() { local program=$1; shift; "${PG_BIN:+$PG_BIN/}$program" "$@"; }

work=$(mktemp -d)
export GNUPGHOME="$work/gnupg" # not the home folder of whoever runs this
trap 'gpgconf --kill gpg-agent; rm -rf "$work"' EXIT
mkdir -p "$out" "$GNUPGHOME"
stamp=$(TZ=ICT-7 date +%Y-%m-%d_%H%M) # the time in Bangkok

pg pg_dump "$SUPABASE_DB_URL" --schema=public --schema=private --format=custom > "$work/app.dump"
pg pg_restore --list < "$work/app.dump" > "$work/app.list"
if ! grep -Eq '^[0-9]+; [0-9]+ [0-9]+ ACL ' "$work/app.list"; then
  echo "The application dump has no object privileges to restore." >&2
  exit 1
fi
# --data-only here, not when restoring: only then are the accounts written before the identities that refer to them.
pg pg_dump "$SUPABASE_DB_URL" --data-only --table=auth.users --table=auth.identities --format=custom > "$work/auth.dump"
pg pg_dump "$SUPABASE_DB_URL" --schema-only --table=auth.users --table=auth.identities --format=custom > "$work/auth-tables.dump"
pg psql "$SUPABASE_DB_URL" -X --set=ON_ERROR_STOP=1 --tuples-only --no-align --command="
  SELECT format('ALTER PUBLICATION supabase_realtime ADD TABLE %I.%I;', schemaname, tablename)
  FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname IN ('public', 'private')
  ORDER BY schemaname, tablename" > "$work/realtime.sql"

tar -C "$work" -czf "$work/backup.tar.gz" app.dump auth.dump auth-tables.dump realtime.sql
gpg --batch --yes --pinentry-mode loopback --passphrase-fd 3 --symmetric --cipher-algo AES256 \
  --output "$out/lablarr-db-$stamp.tar.gz.gpg" "$work/backup.tar.gz" 3<<<"$BACKUP_PASSPHRASE"
echo "Backup made: $out/lablarr-db-$stamp.tar.gz.gpg"
