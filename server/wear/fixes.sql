-- 시계 기록 서버 고침 1 (2027-01-02 자동 점검 지적 반영) — schema.sql 다음에 적용. 함수는 모두 create or replace 라 권한은 그대로입니다
--   1) 지운 기간이 시계에 남아 있던 줄로 되살아나지 않게  2) 연결 답을 놓쳐도 같은 토큰을 다시 받게  3) 누가 연결 자리를 채워 막지 못하게
--   4) 오래된 기록을 지우면 다시 받게  5) 30일 휴대폰 상태가 잘리지 않게

-- 본인이 지운 기간. 지운 때보다 앞선 칸은 시계가 나중에 보내도 받지 않습니다 (기록 화면에서 PC 파일을 다시 올리는 것은 본인이 하는 일이라 받습니다)
create table wear.erased (
  owner uuid not null references wear.owners(user_id) on delete cascade,
  t_from timestamptz not null,
  t_to timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (owner, t_from, t_to)
);
alter table wear.erased enable row level security;
revoke all on wear.erased from public, anon, authenticated;
create policy e_read   on wear.erased for select to authenticated using (owner = (select auth.uid()));
create policy e_add    on wear.erased for insert to authenticated with check (owner = (select auth.uid()));
create policy e_delete on wear.erased for delete to authenticated using (owner = (select auth.uid()));
grant select, insert, delete on wear.erased to authenticated;

create or replace function public.wear_delete(p_from timestamptz default null, p_to timestamptz default null) returns bigint
language plpgsql security invoker set search_path = '' as $$
declare v bigint; v_uid uuid := (select auth.uid()); v_from timestamptz := coalesce(p_from, '-infinity'); v_to timestamptz := least(coalesce(p_to, 'infinity'), now());
begin
  if v_uid is null or not exists (select 1 from wear.owners where user_id = v_uid) then return 0; end if;
  if v_from < v_to then
    delete from wear.erased where owner = v_uid and t_from >= v_from and t_to <= v_to;   -- 새 기간에 들어가는 옛 표시는 합칩니다
    insert into wear.erased(owner, t_from, t_to) values (v_uid, v_from, v_to) on conflict do nothing;
  end if;
  delete from wear.samples where owner = v_uid and t >= v_from and t < coalesce(p_to, 'infinity');
  get diagnostics v = row_count;
  delete from wear.phone where owner = v_uid and t >= v_from and t < coalesce(p_to, 'infinity');
  return v;
end $$;

-- 연결 자리 20 → 200 (함수 wear 가 주소마다 10분에 6번까지만 받음). 허락된 것은 세지 않습니다
create or replace function public.wear_pair_start(p_label text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_secret text; v_code text;
begin
  delete from wear.pairings where expires_at < now();
  if (select count(*) from wear.pairings where approved_by is null) >= 200 then return jsonb_build_object('ok', false, 'error', 'busy'); end if;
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

-- 토큰을 기기만 아는 secret(256비트)에서 만들어, 답을 놓치고 다시 물어도 같은 토큰을 줍니다. 서버에는 지금처럼 해시만 남고, 10분이 지나면 이 길도 닫힙니다
create or replace function public.wear_pair_poll(p_secret text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p wear.pairings; v_token text;
begin
  select * into p from wear.pairings where secret_hash = extensions.digest(coalesce(p_secret, ''), 'sha256') and expires_at > now() for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  if p.approved_by is null then return jsonb_build_object('ok', true, 'status', 'waiting'); end if;
  v_token := encode(extensions.digest('wear-token:' || p_secret, 'sha256'), 'hex');
  insert into wear.devices(owner, label, token_hash) values (p.approved_by, p.label, extensions.digest(v_token, 'sha256')) on conflict (token_hash) do nothing;
  return jsonb_build_object('ok', true, 'status', 'linked', 'token', v_token);
end $$;

-- 자리 셈: 파일 크기는 지워도 줄지 않으므로(빈자리를 다시 씀), 300MB 를 넘었을 때는 살아 있는 줄 수로 봅니다. 400MB 는 어떤 때에도 넘지 않게
create or replace function public.wear_full(p_table regclass, p_bytes bigint, p_rows bigint) returns boolean
language sql volatile security definer set search_path = '' as $$
  select case when pg_catalog.pg_total_relation_size(p_table) <= p_bytes then false
              when pg_catalog.pg_total_relation_size(p_table) > p_bytes / 3 * 4 then true
              else coalesce(pg_catalog.pg_stat_get_live_tuples(p_table), 0) > p_rows end $$;
revoke all on function public.wear_full(regclass, bigint, bigint) from public, anon, authenticated;
grant execute on function public.wear_full(regclass, bigint, bigint) to service_role;

create or replace function public.wear_ingest(p_token text, p_rows jsonb) returns jsonb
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
  if public.wear_full('wear.samples', 300 * 1024 * 1024, 1500000) then return jsonb_build_object('ok', false, 'error', 'full'); end if;   -- 무료 한도(500MB)를 채워 같은 프로젝트의 다른 서비스가 멈추지 않게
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
    select d.owner, g.t, n, sd, arm, arm_max, hr_n, hr, hr_min, hr_max from good g
    where d.expires_at is not null   -- 본인이 화면에서 올리는 PC 파일
       or not exists (select 1 from wear.erased e where e.owner = d.owner and g.t >= e.t_from and g.t < e.t_to)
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

-- 10분에 한 줄이라 30일이면 4,320줄. 2,000줄에서 자르던 것을 늘립니다
create or replace function public.wear_phone_read(p_from timestamptz, p_to timestamptz) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_array((extract(epoch from t) * 1000)::bigint, battery, charging, net, model, os) order by t), '[]'::jsonb)
  from (select * from wear.phone where owner = (select auth.uid()) and t >= p_from and t < p_to order by t desc limit 5000) q $$;
