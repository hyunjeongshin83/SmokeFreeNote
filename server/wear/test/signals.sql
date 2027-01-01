\set me '00000000-0000-0000-0000-000000000001'
\set other '00000000-0000-0000-0000-000000000002'
grant all on schema t to public; alter default privileges in schema t grant all on tables to public;
create or replace function t.ok(what text, c boolean) returns text language sql as $$ select case when c then '맞음 ' else 'FAIL ' end || what $$;
create function t.s(t0 timestamptz, n int) returns jsonb language sql as $$ select jsonb_agg(jsonb_build_array((extract(epoch from t0)*1000)::bigint + i*60000, -52, 866, -91, 4, 1, 1, -345, 4021, 31.2, 78, 0)) from generate_series(0, n-1) i $$;
delete from wear.erased;   -- 앞 시험이 남긴 표시
insert into wear.devices(owner, label, token_hash) values (:'me', '휴대폰 신호', extensions.digest(repeat('a', 64), 'sha256'));
select t.ok('신호 받기', (public.wear_signal_ingest(repeat('a', 64), t.s(now() - interval '2 hours', 100))->>'kept')::int = 100);
select t.ok('같은 줄 다시 오면 0', (public.wear_signal_ingest(repeat('a', 64), t.s(now() - interval '2 hours', 100))->>'kept')::int = 0);
select t.ok('틀린 토큰', public.wear_signal_ingest(repeat('b', 64), '[]')->>'error' = 'token');
select t.ok('모양이 다른 줄·글자는 버림', (public.wear_signal_ingest(repeat('a', 64), jsonb_build_array('"x"'::jsonb, '[1]'::jsonb, jsonb_set(t.s(now() - interval '5 hours', 1)->0, '{1}', '"SSID"'), jsonb_set(t.s(now() - interval '6 hours', 1)->0, '{7}', '99999')))->>'kept')::int = 1);
select t.ok('범위 밖 전류는 빈칸', (select count(*) from wear.signals where ma is null) = 1);
set request.uid = :'other'; set role authenticated;
select t.ok('다른 계정은 못 봄', public.wear_signal_read('-infinity', now(), 60) = '[]' and (select count(*) from wear.signals) = 0);
reset role; set request.uid = :'me'; set role authenticated;
select t.ok('본인은 봄', jsonb_array_length(public.wear_signal_read(now() - interval '3 hours', now(), 60)) = 100);
do $$ begin insert into wear.signals(owner, t) values ('00000000-0000-0000-0000-000000000001', now()); raise notice 'FAIL 바로 넣기'; exception when others then raise notice '맞음 바로 넣기 막힘'; end $$;
do $$ begin perform public.wear_signal_ingest('', '[]'); raise notice 'FAIL 받기 함수를 바로 부름'; exception when others then raise notice '맞음 받기 함수는 바로 못 부름'; end $$;
select public.wear_delete() * 0;
select t.ok('함께 지워짐', (select count(*) from wear.signals) = 0);
reset role;
select t.ok('지운 기간은 되살아나지 않음', (public.wear_signal_ingest(repeat('a', 64), t.s(now() - interval '2 hours', 100))->>'kept')::int = 0);
