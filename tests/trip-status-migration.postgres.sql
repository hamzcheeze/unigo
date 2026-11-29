\set ON_ERROR_STOP on

create temporary table original_trip_positions as select * from public.vehicle_positions;
create temporary table original_trip_evidence as select * from gogo_private.vehicle_trip_evidence;
create temporary table original_trip_sessions as select * from gogo_private.retired_sessions;
create temporary table original_trip_config as select * from gogo_private.trip_route_config;

begin;
delete from public.vehicle_positions;
delete from gogo_private.vehicle_trip_evidence;
delete from gogo_private.retired_sessions;
update gogo_private.trip_route_config set max_gap_seconds = 61, confirmation_seconds = 3 where singleton;
insert into public.vehicle_positions (
  vehicle_id, revision, session_id, sequence, latitude, longitude, accuracy_meters,
  speed_meters_per_second, bearing_degrees, captured_at, received_at
) values (
  'SHUTTLE-01', 1, 'c0000000-0000-4000-8000-000000000001', 1,
  13.731144, 100.466352, 5, 0, null, clock_timestamp(), clock_timestamp()
);
update public.vehicle_positions set revision = 2, sequence = 2,
  captured_at = captured_at + interval '3 seconds', received_at = captured_at + interval '3 seconds'
where vehicle_id = 'SHUTTLE-01';
do $$
begin
  assert (select trip_status->>'kind' from public.vehicle_positions where vehicle_id='SHUTTLE-01') = 'at-condo', 'Migration fixture lacks a confirmed public status';
  assert (select evidence->'status'->>'kind' from gogo_private.vehicle_trip_evidence where vehicle_id='SHUTTLE-01') = 'at-condo', 'Migration fixture lacks populated private evidence';
end;
$$;
create temporary table expected_trip_positions as select * from public.vehicle_positions;
create temporary table expected_trip_evidence as select * from gogo_private.vehicle_trip_evidence;
create temporary table expected_trip_config as select * from gogo_private.trip_route_config;
commit;

\ir ../supabase/migrations/002_vehicle_trip_status.sql

do $$
begin
  assert (select jsonb_agg(to_jsonb(p) order by vehicle_id) from public.vehicle_positions p)
    = (select jsonb_agg(to_jsonb(p) order by vehicle_id) from expected_trip_positions p), 'Migration rerun changed populated public position or trip status';
  assert (select jsonb_agg(to_jsonb(e) order by vehicle_id) from gogo_private.vehicle_trip_evidence e)
    = (select jsonb_agg(to_jsonb(e) order by vehicle_id) from expected_trip_evidence e), 'Migration rerun changed populated private evidence';
  assert (select to_jsonb(c) from gogo_private.trip_route_config c where singleton)
    = (select to_jsonb(c) from expected_trip_config c where singleton), 'Migration rerun overwrote customized route configuration';
  assert (select max_gap_seconds from gogo_private.trip_route_config where singleton) = 61, 'Custom configuration sentinel was reset';
  raise notice 'PASS migration rerun preserves populated public position, trip status, private evidence and customized configuration';
end;
$$;

begin;
alter table public.vehicle_positions disable trigger user;
delete from public.vehicle_positions;
delete from gogo_private.vehicle_trip_evidence;
delete from gogo_private.retired_sessions;
delete from gogo_private.trip_route_config;
insert into public.vehicle_positions select * from original_trip_positions;
insert into gogo_private.vehicle_trip_evidence select * from original_trip_evidence;
insert into gogo_private.retired_sessions select * from original_trip_sessions;
insert into gogo_private.trip_route_config select * from original_trip_config;
alter table public.vehicle_positions enable trigger user;
do $$
begin
  assert (select coalesce(jsonb_agg(to_jsonb(p) order by vehicle_id), '[]'::jsonb) from public.vehicle_positions p)
    = (select coalesce(jsonb_agg(to_jsonb(p) order by vehicle_id), '[]'::jsonb) from original_trip_positions p), 'Migration test did not restore original public rows';
  assert (select coalesce(jsonb_agg(to_jsonb(e) order by vehicle_id), '[]'::jsonb) from gogo_private.vehicle_trip_evidence e)
    = (select coalesce(jsonb_agg(to_jsonb(e) order by vehicle_id), '[]'::jsonb) from original_trip_evidence e), 'Migration test did not restore original private evidence';
  assert (select coalesce(jsonb_agg(to_jsonb(c) order by singleton), '[]'::jsonb) from gogo_private.trip_route_config c)
    = (select coalesce(jsonb_agg(to_jsonb(c) order by singleton), '[]'::jsonb) from original_trip_config c), 'Migration test did not restore original configuration';
end;
$$;
commit;
