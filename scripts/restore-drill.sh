#!/usr/bin/env bash
# Proves that a backup can be restored: puts it into a throw-away PostgreSQL on this computer, laid out like a new
# Supabase project, with the script that a real restore uses, and looks at the result. The real database is not used.
# Run every night on the backup just made by .github/workflows/backup.yml.
#
#   BACKUP_PASSPHRASE=... scripts/restore-drill.sh lablarr-db-<date>.tar.gz.gpg
#
# Needs bash, gpg, tar and the PostgreSQL 17 server with its contrib modules. PG_BIN is the folder of its programs.
set -euo pipefail
umask 077

backup=${1:?Usage: scripts/restore-drill.sh <backup file>}
: "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE first}"
here=$(cd "$(dirname "$0")" && pwd)
port=${DRILL_PORT:-55433}
pg() { local program=$1; shift; "${PG_BIN:+$PG_BIN/}$program" "$@"; }
sql() { local user=$1 database=$2; shift 2; pg psql "postgresql://$user@127.0.0.1:$port/$database" -X --quiet --set=ON_ERROR_STOP=1 "$@"; }

work=$(mktemp -d)
export GNUPGHOME="$work/gnupg" # not the home folder of whoever runs this
cleanup() {
  gpgconf --kill gpg-agent
  pg pg_ctl -D "$work/data" -m immediate stop > /dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
mkdir "$GNUPGHOME"

pg initdb -D "$work/data" -U supabase_admin -A trust --encoding=UTF8 --locale=C > "$work/initdb.log"
pg pg_ctl -D "$work/data" -l "$work/server.log" -w -o "-p $port -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c wal_level=logical" start > /dev/null
sql supabase_admin template1 < "$here/restore-drill.sql"

# A new project has the login tables already. Their definition comes from the backup, so it fits the data.
gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 --decrypt "$backup" 3<<<"$BACKUP_PASSPHRASE" | tar -C "$work" -xzf - auth-tables.dump
# Their triggers are left out: they call functions of the shop, which is still empty.
pg pg_restore --list < "$work/auth-tables.dump" | tr -d '\r' | sed -E '/^[0-9]+; [0-9]+ [0-9]+ TRIGGER /s/^/;/' > "$work/auth.list"
pg pg_restore --no-owner --no-privileges --use-list="$work/auth.list" --file=- < "$work/auth-tables.dump" \
  | sql supabase_admin shop > /dev/null
sql supabase_admin shop --command='GRANT ALL ON auth.users, auth.identities TO postgres'

NEW_URL="postgresql://postgres@127.0.0.1:$port/shop" bash "$here/restore-backup.sh" "$backup"

# Rows alone are not enough: the shop owner must also get through the policies, functions and privileges.
sql postgres shop <<'SQL'
DO $$
DECLARE v_owner uuid;
BEGIN
    SELECT user_id INTO v_owner FROM public.organization_members WHERE role = 'owner' LIMIT 1;
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'aal', 'aal1')::text, true);
    SET LOCAL ROLE authenticated;
    IF NOT EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = auth.uid()) THEN
        RAISE EXCEPTION 'The shop owner cannot read the restored database.';
    END IF;
END $$;
SQL
echo "The backup can be restored, and the shop owner can read it."
