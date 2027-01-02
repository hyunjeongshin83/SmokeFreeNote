-- 휴대폰 신호 기록 (1분 한 줄) — schema.sql · fixes.sql 다음에 적용 · docs/WEAR-CLOUD.md 「휴대폰 신호」
-- 휴대폰 Termux 의 `wear phone` 이 보냅니다. 세기·전류 같은 숫자만. 와이파이 이름·주소(SSID·BSSID), 기지국 번호, 주변·연결된 기기 이름·주소는 받지 않습니다.
create table wear.signals (
  owner uuid not null references wear.owners(user_id) on delete cascade,
  t timestamptz not null,
  wifi_dbm smallint check (wifi_dbm between -120 and 0),       -- 와이파이 신호 세기
  wifi_mbps int check (wifi_mbps between 0 and 50000),         -- 연결 속도
  cell_dbm smallint check (cell_dbm between -160 and 0),       -- 통신사 신호 세기 (RSRP)
  cell_gen smallint check (cell_gen in (4, 5)),                -- 4 = LTE, 5 = 5G
  bt_on boolean, bt_link boolean,                              -- 블루투스 켜짐 · 무언가와 연결됨
  ma int check (ma between -12000 and 12000),                  -- 배터리 전류 (부호는 기기가 준 그대로)
  mv int check (mv between 1000 and 20000),
  temp real check (temp between -40 and 100),
  pct smallint check (pct between 0 and 100),
  charging boolean,
  primary key (owner, t)
);
alter table wear.signals enable row level security;
revoke all on wear.signals from public, anon, authenticated;
create policy g_read   on wear.signals for select to authenticated using (owner = (select auth.uid()));
create policy g_delete on wear.signals for delete to authenticated using (owner = (select auth.uid()));
grant select, delete on wear.signals to authenticated;

-- p_rows: [[t(ms), wifi_dbm, wifi_mbps, cell_dbm, cell_gen, bt_on, bt_link, ma, mv, temp, pct, charging], …] 최대 1000줄. 숫자나 null 만. 범위 밖의 값은 그 칸만 비웁니다
create function public.wear_signal_ingest(p_token text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d wear.devices; v_ok int;
begin
  select * into d from wear.devices
   where token_hash = extensions.digest(coalesce(p_token, ''), 'sha256') and revoked_at is null and (expires_at is null or expires_at > now());
  if not found then return jsonb_build_object('ok', false, 'error', 'token'); end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 1000 then return jsonb_build_object('ok', false, 'error', 'rows'); end if;
  if public.wear_full('wear.signals', 60 * 1024 * 1024, 500000) then return jsonb_build_object('ok', false, 'error', 'full'); end if;   -- 시계 기록(300MB)과 더해도 무료 한도 안
  with raw as materialized (
    select r from jsonb_array_elements(p_rows) r
    where case when jsonb_typeof(r) <> 'array' then false when jsonb_array_length(r) <> 12 or jsonb_typeof(r->0) <> 'number' then false
          else not exists (select 1 from jsonb_array_elements(r) e where jsonb_typeof(e) not in ('number', 'null')) end
  ), v as (
    select (r->>0)::numeric t, (r->>1)::numeric a, (r->>2)::numeric b, (r->>3)::numeric c, (r->>4)::numeric g, (r->>5)::numeric bo, (r->>6)::numeric bl,
           (r->>7)::numeric ma, (r->>8)::numeric mv, (r->>9)::numeric te, (r->>10)::numeric pc, (r->>11)::numeric ch from raw
  ), ins as (
    insert into wear.signals (owner, t, wifi_dbm, wifi_mbps, cell_dbm, cell_gen, bt_on, bt_link, ma, mv, temp, pct, charging)
    select distinct on (floor(t / 60000)) d.owner, to_timestamp((floor(t / 60000) * 60)::double precision),
      case when a between -120 and -1 then a end, case when b between 0 and 50000 then b end, case when c between -160 and -1 then c end, case when g in (4, 5) then g end,
      case when bo in (0, 1) then bo = 1 end, case when bl in (0, 1) then bl = 1 end, case when ma between -12000 and 12000 then ma end, case when mv between 1000 and 20000 then mv end,
      case when te between -40 and 100 then te end, case when pc between 0 and 100 then pc end, case when ch in (0, 1) then ch = 1 end
    from v where t between 1735689600000 and extract(epoch from now() + interval '10 minutes') * 1000
      and num_nonnulls(a, b, c, bo, ma, mv, te, pc) > 0
      and not exists (select 1 from wear.erased e where e.owner = d.owner and to_timestamp((floor(t / 60000) * 60)::double precision) >= e.t_from and to_timestamp((floor(t / 60000) * 60)::double precision) < e.t_to)   -- 본인이 지운 기간
    order by floor(t / 60000), t
    on conflict (owner, t) do nothing returning 1
  ) select count(*) into v_ok from ins;
  update wear.devices set last_seen_at = now() where id = d.id;
  return jsonb_build_object('ok', true, 'got', jsonb_array_length(p_rows), 'kept', v_ok);
end $$;
revoke all on function public.wear_signal_ingest(text, jsonb) from public, anon, authenticated;
grant execute on function public.wear_signal_ingest(text, jsonb) to service_role;

-- p_step 초 칸의 평균 (최대 2000칸). [t, wifi_dbm, wifi_mbps, cell_dbm, cell_gen, bt_on, bt_link, ma, mv, temp, pct, charging] — 켜짐·연결·충전은 칸 안에 한 번이라도면 true
create function public.wear_signal_read(p_from timestamptz, p_to timestamptz, p_step int) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_array(k * st * 1000, round(a), round(b), round(c), g, bo, bl, round(ma), round(mv), round(te::numeric, 1), round(pc), ch) order by k), '[]'::jsonb)
  from (
    select floor(extract(epoch from s.t) / q.st)::bigint k, q.st, avg(wifi_dbm) a, avg(wifi_mbps) b, avg(cell_dbm) c, max(cell_gen) g, bool_or(bt_on) bo, bool_or(bt_link) bl, avg(ma) ma, avg(mv) mv, avg(temp) te, avg(pct) pc, bool_or(charging) ch
    from wear.signals s, (select greatest(60, least(coalesce(p_step, 60), 86400), ceil(extract(epoch from p_to - p_from) / 2000))::int st) q
    where s.owner = (select auth.uid()) and s.t >= p_from and s.t < p_to group by 1, 2
  ) z $$;
revoke all on function public.wear_signal_read(timestamptz, timestamptz, int) from public, anon;
grant execute on function public.wear_signal_read(timestamptz, timestamptz, int) to authenticated;

-- 지우기는 휴대폰 신호까지 함께 (나머지는 fixes.sql 과 같음)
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
  delete from wear.signals where owner = v_uid and t >= v_from and t < coalesce(p_to, 'infinity');
  return v;
end $$;
