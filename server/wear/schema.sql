-- 시계 기록 모으기 (Supabase · Postgres) — docs/WEAR-CLOUD.md
-- 시계가 10초마다 줄인 숫자(움직임·팔 각도·맥박)만 받습니다. 가속도 원자료·위치·소리는 받지 않습니다.
-- 읽기: 로그인한 본인 행만(RLS). 쓰기: 기기용 토큰을 가진 기기만(Edge Function wear → service_role 전용 함수).
-- 토큰은 해시만 저장합니다. 이 파일에는 계정·키·기록을 적지 않습니다. 주인 계정 등록은 배포하는 사람이 DB 에서 따로 합니다:
--   insert into wear.owners(user_id) values ('<auth.users 의 본인 id>');

create schema if not exists wear;
revoke all on schema wear from public, anon;
grant usage on schema wear to authenticated, service_role;

-- 이 기능을 쓸 수 있는 계정. 같은 프로젝트에 다른 사람이 가입해 있어도 여기 없으면 아무것도 못 합니다
create table wear.owners (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table wear.devices (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references wear.owners(user_id) on delete cascade,
  label text not null check (char_length(label) between 1 and 40),
  token_hash bytea not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz,            -- PC 기록 올리기용 토큰은 1시간
  revoked_at timestamptz,
  last_seen_at timestamptz
);
create index devices_owner on wear.devices(owner);

-- 시계 화면의 여섯 자리 숫자를 본인이 기록 화면에서 눌러 허락하는 과정 (10분)
create table wear.pairings (
  secret_hash bytea primary key,
  user_code text not null unique check (user_code ~ '^[0-9]{6}$'),
  label text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  approved_by uuid references wear.owners(user_id) on delete cascade
);

-- 10초 한 칸 = 한 줄. 같은 칸이 다시 오면 새 줄이 생기지 않습니다 (표본이 더 많은 쪽만 남김)
create table wear.samples (
  owner uuid not null references wear.owners(user_id) on delete cascade,
  t timestamptz not null,
  n smallint not null default 0 check (n between 0 and 1000),          -- 가속도 표본 수
  sd real check (sd between 0 and 200),                                -- 흔들림 (m/s², 가속도 크기의 표준편차)
  arm real check (arm between 0 and 90),                               -- 팔 든 각도 평균
  arm_max real check (arm_max between 0 and 90),
  hr_n smallint not null default 0 check (hr_n between 0 and 1000),    -- 맥박 표본 수
  hr real check (hr between 20 and 260),
  hr_min smallint check (hr_min between 20 and 260),
  hr_max smallint check (hr_max between 20 and 260),
  primary key (owner, t)
);

alter table wear.owners   enable row level security;
alter table wear.devices  enable row level security;
alter table wear.pairings enable row level security;   -- 정책 없음: 아래 함수로만
alter table wear.samples  enable row level security;
revoke all on all tables in schema wear from public, anon, authenticated;

create policy owner_self on wear.owners for select to authenticated using (user_id = (select auth.uid()));
create policy dev_read   on wear.devices for select to authenticated using (owner = (select auth.uid()));
create policy dev_revoke on wear.devices for update to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy s_read     on wear.samples for select to authenticated using (owner = (select auth.uid()));
create policy s_delete   on wear.samples for delete to authenticated using (owner = (select auth.uid()));
grant select on wear.owners to authenticated;
grant select (id, owner, label, created_at, expires_at, revoked_at, last_seen_at) on wear.devices to authenticated;  -- token_hash 는 빼고
grant update (revoked_at) on wear.devices to authenticated;
grant select, delete on wear.samples to authenticated;

-- ── 기기 쪽 (Edge Function 만 부름) ─────────────────────────────

create function public.wear_pair_start(p_label text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_secret text; v_code text;
begin
  delete from wear.pairings where expires_at < now();
  if (select count(*) from wear.pairings) >= 20 then return jsonb_build_object('ok', false, 'error', 'busy'); end if;
  v_secret := encode(extensions.gen_random_bytes(32), 'hex');
  for i in 1..20 loop
    v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
    begin
      insert into wear.pairings(secret_hash, user_code, label)
      values (extensions.digest(v_secret, 'sha256'), v_code, coalesce(nullif(left(btrim(p_label), 40), ''), '시계'));
      return jsonb_build_object('ok', true, 'code', v_code, 'secret', v_secret, 'expires_in', 600);
    exception when unique_violation then null;
    end;
  end loop;
  return jsonb_build_object('ok', false, 'error', 'busy');
end $$;

create function public.wear_pair_poll(p_secret text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p wear.pairings; v_token text;
begin
  select * into p from wear.pairings where secret_hash = extensions.digest(coalesce(p_secret, ''), 'sha256') and expires_at > now() for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  if p.approved_by is null then return jsonb_build_object('ok', true, 'status', 'waiting'); end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into wear.devices(owner, label, token_hash) values (p.approved_by, p.label, extensions.digest(v_token, 'sha256'));
  delete from wear.pairings where secret_hash = p.secret_hash;   -- 토큰은 한 번만 줍니다
  return jsonb_build_object('ok', true, 'status', 'linked', 'token', v_token);
end $$;

-- p_rows: [[t(ms), n, sd, arm, arm_max, hr_n, hr, hr_min, hr_max], …] 최대 1000줄. 범위를 벗어난 줄은 버립니다. kept = 새로 쓰거나 채운 줄 수
create function public.wear_ingest(p_token text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d wear.devices; v_ok int := 0; v_total int;
begin
  select * into d from wear.devices
   where token_hash = extensions.digest(coalesce(p_token, ''), 'sha256')
     and revoked_at is null and (expires_at is null or expires_at > now());
  if not found then return jsonb_build_object('ok', false, 'error', 'token'); end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 1000 then
    return jsonb_build_object('ok', false, 'error', 'rows');
  end if;
  -- 이 표가 300MB 를 넘으면 받지 않습니다: 무료 한도(500MB)를 채워 같은 프로젝트의 다른 서비스가 멈추지 않게
  if pg_total_relation_size('wear.samples') > 300 * 1024 * 1024 then return jsonb_build_object('ok', false, 'error', 'full'); end if;
  v_total := jsonb_array_length(p_rows);
  with raw as materialized (   -- 모양이 다른 줄을 먼저 걸러 낸 뒤에만 숫자로 바꿉니다
    select r from jsonb_array_elements(p_rows) r
    where case when jsonb_typeof(r) <> 'array' then false when jsonb_array_length(r) <> 9 or jsonb_typeof(r->0) <> 'number' then false
          else not exists (select 1 from jsonb_array_elements(r) e where jsonb_typeof(e) not in ('number', 'null')) end
  ), v as (
    select (r->>0)::numeric t, coalesce((r->>1)::numeric, 0) n, (r->>2)::numeric sd, (r->>3)::numeric arm, (r->>4)::numeric arm_max,
           coalesce((r->>5)::numeric, 0) hr_n, (r->>6)::numeric hr, (r->>7)::numeric hr_min, (r->>8)::numeric hr_max from raw
  ), good as (
    select distinct on (floor(t / 10000)) to_timestamp((floor(t / 10000) * 10)::double precision) t, n, sd, arm, arm_max, hr_n, hr, hr_min, hr_max from v
    where t between 1735689600000 and extract(epoch from now() + interval '10 minutes') * 1000   -- 2025-01-01 ~ 지금
      and n between 0 and 1000 and hr_n between 0 and 1000 and n + hr_n > 0
      and (sd is null or sd between 0 and 200) and (arm is null or arm between 0 and 90) and (arm_max is null or arm_max between 0 and 90)
      and (hr is null or hr between 20 and 260) and (hr_min is null or hr_min between 20 and 260) and (hr_max is null or hr_max between 20 and 260)
    order by floor(t / 10000), n + hr_n desc
  ), ins as (
    insert into wear.samples as s (owner, t, n, sd, arm, arm_max, hr_n, hr, hr_min, hr_max)
    select d.owner, t, n, sd, arm, arm_max, hr_n, hr, hr_min, hr_max from good
    on conflict (owner, t) do update set
      n       = case when excluded.n > s.n then excluded.n else s.n end,
      sd      = case when excluded.n > s.n then excluded.sd else s.sd end,
      arm     = case when excluded.n > s.n then excluded.arm else s.arm end,
      arm_max = case when excluded.n > s.n then excluded.arm_max else s.arm_max end,
      hr_n    = case when excluded.hr_n > s.hr_n then excluded.hr_n else s.hr_n end,
      hr      = case when excluded.hr_n > s.hr_n then excluded.hr else s.hr end,
      hr_min  = case when excluded.hr_n > s.hr_n then excluded.hr_min else s.hr_min end,
      hr_max  = case when excluded.hr_n > s.hr_n then excluded.hr_max else s.hr_max end
    where excluded.n > s.n or excluded.hr_n > s.hr_n   -- 똑같은 것이 다시 오면 쓰지도 않습니다
    returning 1
  ) select count(*) into v_ok from ins;
  update wear.devices set last_seen_at = now() where id = d.id;
  return jsonb_build_object('ok', true, 'got', v_total, 'kept', v_ok);
end $$;

revoke all on function public.wear_pair_start(text), public.wear_pair_poll(text), public.wear_ingest(text, jsonb) from public, anon, authenticated;
grant execute on function public.wear_pair_start(text), public.wear_pair_poll(text), public.wear_ingest(text, jsonb) to service_role;

-- ── 본인 쪽 (로그인한 기록 화면) ─────────────────────────────────

-- 주인인지. RLS 때문에 남의 계정으로는 늘 false
create function public.wear_is_owner() returns boolean
language sql stable security invoker set search_path = '' as $$ select exists (select 1 from wear.owners where user_id = (select auth.uid())) $$;

-- 여섯 자리 숫자 허락. pairings 는 아무도 직접 못 보므로 definer 이고, 주인 계정만 통과합니다
create function public.wear_pair_approve(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_label text;
begin
  if v_uid is null or not exists (select 1 from wear.owners where user_id = v_uid) then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  update wear.pairings set approved_by = v_uid
   where user_code = regexp_replace(coalesce(p_code, ''), '\D', '', 'g') and expires_at > now() and approved_by is null
   returning label into v_label;
  if v_label is null then return jsonb_build_object('ok', false, 'error', 'code'); end if;
  return jsonb_build_object('ok', true, 'label', v_label);
end $$;

-- PC 에 모아 둔 파일을 올릴 때만 쓰는 1시간짜리 토큰 (쓰는 길을 하나로 두려고 기록 화면도 이 토큰으로 보냅니다)
create function public.wear_import_token() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_token text;
begin
  if v_uid is null or not exists (select 1 from wear.owners where user_id = v_uid) then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  delete from wear.devices where owner = v_uid and expires_at < now() - interval '1 day';
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into wear.devices(owner, label, token_hash, expires_at) values (v_uid, 'PC 기록 올리기', extensions.digest(v_token, 'sha256'), now() + interval '1 hour');
  return jsonb_build_object('ok', true, 'token', v_token);
end $$;

-- 기간을 p_step 초 칸으로 묶어 돌려줍니다 (최대 2000칸). RLS 로 본인 행만
create function public.wear_read(p_from timestamptz, p_to timestamptz, p_step int) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_array(k * st * 1000, n, round(sd::numeric, 2), round(arm::numeric, 1), round(arm_max::numeric, 1), hr_n, round(hr::numeric, 1), hr_min, hr_max) order by k), '[]'::jsonb)
  from (
    select floor(extract(epoch from s.t) / g.st)::bigint k, g.st, sum(s.n) n,
           sum(s.sd * s.n) / nullif(sum(s.n) filter (where s.sd is not null), 0) sd, sum(s.arm * s.n) / nullif(sum(s.n) filter (where s.arm is not null), 0) arm, max(s.arm_max) arm_max,
           sum(s.hr_n) hr_n, sum(s.hr * s.hr_n) / nullif(sum(s.hr_n) filter (where s.hr is not null), 0) hr, min(s.hr_min) hr_min, max(s.hr_max) hr_max
    from wear.samples s, (select greatest(10, least(coalesce(p_step, 60), 86400), ceil(extract(epoch from p_to - p_from) / 2000))::int st) g
    where s.owner = (select auth.uid()) and s.t >= p_from and s.t < p_to
    group by 1, 2
  ) q $$;

create function public.wear_status() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'rows', (select count(*) from wear.samples where owner = (select auth.uid())),
    'first', (select min(t) from wear.samples where owner = (select auth.uid())),
    'last', (select max(t) from wear.samples where owner = (select auth.uid())),
    'devices', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'label', label, 'created', created_at, 'seen', last_seen_at, 'revoked', revoked_at is not null, 'temp', expires_at is not null) order by created_at desc), '[]'::jsonb)
                from wear.devices where owner = (select auth.uid()) and (expires_at is null or expires_at > now()))) $$;

create function public.wear_device_revoke(p_id uuid) returns boolean
language plpgsql security invoker set search_path = '' as $$
begin update wear.devices set revoked_at = now() where id = p_id and owner = (select auth.uid()) and revoked_at is null; return found; end $$;

-- ── 휴대폰 상태 (본인이 휴대폰에서 켰을 때만 · 기록 화면이 열려 있는 동안 10분마다 한 줄) ──
-- 배터리·충전·연결 종류·기종·안드로이드 버전만. 위치·연락처·전화번호·기기 식별번호·와이파이 이름은 받지 않습니다
create table wear.phone (
  owner uuid not null references wear.owners(user_id) on delete cascade,
  t timestamptz not null,
  battery smallint check (battery between 0 and 100),
  charging boolean,
  net text check (net in ('wifi', 'cellular', 'none', 'other')),
  model text check (char_length(model) <= 40),
  os text check (char_length(os) <= 20),
  primary key (owner, t)
);
alter table wear.phone enable row level security;
revoke all on wear.phone from public, anon, authenticated;
create policy p_read   on wear.phone for select to authenticated using (owner = (select auth.uid()));
create policy p_delete on wear.phone for delete to authenticated using (owner = (select auth.uid()));
grant select, delete on wear.phone to authenticated;

create function public.wear_phone_add(p_battery int, p_charging boolean, p_net text, p_model text, p_os text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null or not exists (select 1 from wear.owners where user_id = v_uid) then return false; end if;
  insert into wear.phone(owner, t, battery, charging, net, model, os)
  values (v_uid, to_timestamp(floor(extract(epoch from now()) / 600) * 600), case when p_battery between 0 and 100 then p_battery end, p_charging,
          case when p_net in ('wifi', 'cellular', 'none') then p_net when p_net is not null then 'other' end, left(p_model, 40), left(p_os, 20))
  on conflict (owner, t) do update set battery = excluded.battery, charging = excluded.charging, net = excluded.net, model = excluded.model, os = excluded.os;
  return true;
end $$;

-- [[t(ms), 배터리, 충전, 연결, 기종, 버전], …] 최근 2000줄까지
create function public.wear_phone_read(p_from timestamptz, p_to timestamptz) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_array((extract(epoch from t) * 1000)::bigint, battery, charging, net, model, os) order by t), '[]'::jsonb)
  from (select * from wear.phone where owner = (select auth.uid()) and t >= p_from and t < p_to order by t desc limit 2000) q $$;

-- 기간의 시계 기록과 휴대폰 상태를 지웁니다. 둘 다 비우면 전부. 되돌릴 수 없습니다. 돌려주는 수는 시계 기록 칸
create function public.wear_delete(p_from timestamptz default null, p_to timestamptz default null) returns bigint
language plpgsql security invoker set search_path = '' as $$
declare v bigint;
begin
  delete from wear.samples where owner = (select auth.uid()) and t >= coalesce(p_from, '-infinity') and t < coalesce(p_to, 'infinity');
  get diagnostics v = row_count;
  delete from wear.phone where owner = (select auth.uid()) and t >= coalesce(p_from, '-infinity') and t < coalesce(p_to, 'infinity');
  return v;
end $$;

revoke all on function public.wear_is_owner(), public.wear_pair_approve(text), public.wear_import_token(), public.wear_read(timestamptz, timestamptz, int),
  public.wear_status(), public.wear_device_revoke(uuid), public.wear_delete(timestamptz, timestamptz),
  public.wear_phone_add(int, boolean, text, text, text), public.wear_phone_read(timestamptz, timestamptz) from public, anon;
grant execute on function public.wear_is_owner(), public.wear_pair_approve(text), public.wear_import_token(), public.wear_read(timestamptz, timestamptz, int),
  public.wear_status(), public.wear_device_revoke(uuid), public.wear_delete(timestamptz, timestamptz),
  public.wear_phone_add(int, boolean, text, text, text), public.wear_phone_read(timestamptz, timestamptz) to authenticated;
