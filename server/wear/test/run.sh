#!/bin/bash
# schema.sql + fixes.sql + signals.sql 을 버리는 로컬 Postgres 16 에 얹어 시험합니다 (실제 서버를 건드리지 않음). root 로: bash server/wear/test/run.sh
set -e
B=${PGBIN:-/usr/lib/postgresql/16/bin}; here=$(cd "$(dirname "$0")" && pwd); D=$(mktemp -d); chown postgres "$D"; cp "$here/fixes.sql" "$here/../schema.sql" "$D/"; cp "$here/../fixes.sql" "$D/apply.sql"; cp "$here/signals.sql" "$D/signals-test.sql"; cp "$here/../signals.sql" "$D/"; chmod 644 "$D"/*.sql; cd /
trap 'su postgres -c "$B/pg_ctl -D $D/db -m immediate stop >/dev/null"; rm -rf "$D"' EXIT
su postgres -c "$B/initdb -D $D/db -A trust >/dev/null; $B/pg_ctl -D $D/db -o '-p 5499 -k $D -c listen_addresses=' -w -l $D/log start >/dev/null"
P="psql -h $D -p 5499 -U postgres -v ON_ERROR_STOP=1 -qAt"
$P <<'S'
create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema extensions; create extension pgcrypto schema extensions;
create table auth.users(id uuid primary key); grant usage on schema auth, extensions to anon, authenticated, service_role;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
insert into auth.users values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002');
S
$P -f "$D/schema.sql"; $P -f "$D/apply.sql"; $P -c "insert into wear.owners(user_id) values ('00000000-0000-0000-0000-000000000001')"
out=$({ $P -f "$D/fixes.sql"; $P -f "$D/signals.sql"; $P -f "$D/signals-test.sql"; } 2>&1 | sed 's/^psql.*NOTICE:  //' | grep .); echo "$out"; ! echo "$out" | grep -qE "FAIL|ERROR"
