\set ON_ERROR_STOP on
begin;

create function pg_temp.trip_config() returns jsonb language sql stable as $$
  select to_jsonb(config) from gogo_private.trip_route_config config where singleton
$$;

create function pg_temp.trip_fix(lat double precision, lon double precision, captured timestamptz, rev bigint, accuracy double precision default 5)
returns jsonb language sql immutable as $$
  select jsonb_build_object('vehicle_id', 'SHUTTLE-01', 'latitude', lat, 'longitude', lon,
    'captured_at', captured, 'received_at', captured, 'revision', rev, 'accuracy_meters', accuracy)
$$;

create function pg_temp.trip_step(state jsonb, lat double precision, lon double precision, seconds double precision default 1, accuracy double precision default 5)
returns jsonb language sql stable as $$
  select gogo_private.advance_vehicle_trip(state,
    pg_temp.trip_fix(lat, lon,
      coalesce((state->>'lastCapturedAt')::timestamptz, '2026-11-07T00:00:00Z'::timestamptz) + seconds * interval '1 second',
      coalesce((state->>'lastRevision')::bigint, 0) + 1, accuracy), pg_temp.trip_config())
$$;

create function pg_temp.trip_travel(state jsonb, lat double precision, lon double precision)
returns jsonb language plpgsql stable as $$
declare
  current_state jsonb := state;
  start_lat double precision := (state->>'lastLatitude')::double precision;
  start_lon double precision := (state->>'lastLongitude')::double precision;
  steps integer := greatest(1, ceil(gogo_private.trip_distance(start_lat, start_lon, lat, lon) / 25)::integer);
begin
  for step in 1..steps loop
    current_state := pg_temp.trip_step(current_state, start_lat + (lat - start_lat) * step / steps, start_lon + (lon - start_lon) * step / steps);
  end loop;
  return current_state;
end;
$$;

do $$
declare
  state jsonb;
  departure jsonb;
  entered_bts jsonb;
  passed_bts jsonb;
  entered_mrt jsonb;
  original_trip text;
  first_arrival text;
begin
  state := pg_temp.trip_step(null, 13.731144, 100.466352);
  assert state->'status' = '{"kind":"unknown"}'::jsonb, 'A single condo fix started a round';
  state := pg_temp.trip_step(state, 13.731144, 100.466352);
  assert state->'status' = '{"kind":"unknown"}'::jsonb, 'Confirmation did not span two seconds';
  state := pg_temp.trip_step(state, 13.731144, 100.466352);
  assert state->'status'->>'kind' = 'at-condo', state::text;
  assert state->'status'->'tripId' = 'null'::jsonb, 'Initial condo presence fabricated a previous trip';
  first_arrival := state->'status'->>'arrivedAt';
  state := pg_temp.trip_step(state, 13.731144, 100.466352, 10);
  assert state->'status'->>'arrivedAt' = first_arrival, 'Stationary updates changed confirmed arrival';

  state := pg_temp.trip_travel(state, 13.730175, 100.473615);
  assert state->'status'->>'kind' = 'running', state::text;
  assert state->'status'->>'stage' = 'before-bts', 'Outbound MRT counted as inbound passage';
  assert state->'status'->'mrtPassedAt' = 'null'::jsonb;
  departure := state;
  original_trip := state->'status'->>'tripId';
  state := pg_temp.trip_travel(state, 13.714582, 100.477552);
  assert state->'status'->>'stage' = 'before-bts', 'BTS entry counted as passage';
  assert state->'checkpoint'->>'kind' = 'bts', state::text;
  entered_bts := state;
  state := pg_temp.trip_travel(state, 13.730175, 100.473615);
  assert state->'status'->>'stage' = 'after-bts', 'MRT entry counted as passage';
  assert state->'status'->>'btsPassedAt' is not null;
  assert state->'status'->'mrtPassedAt' = 'null'::jsonb;
  assert state->'checkpoint'->>'kind' = 'mrt', state::text;
  entered_mrt := state;
  passed_bts := state;
  state := pg_temp.trip_travel(state, 13.731144, 100.466352);
  assert state->'status'->>'kind' = 'at-condo', state::text;
  assert state->'status'->>'tripId' = original_trip, 'Arrival lost the completed trip identity';
  state := pg_temp.trip_travel(state, 13.730175, 100.473615);
  assert state->'status'->>'stage' = 'before-bts', 'New departure retained previous passage';
  assert state->'status'->>'tripId' <> original_trip, 'New departure reused completed trip';
  assert state->'status'->'btsPassedAt' = 'null'::jsonb and state->'status'->'mrtPassedAt' = 'null'::jsonb;

  state := pg_temp.trip_travel(entered_mrt, 13.7306, 100.4707);
  assert state->'status'->>'stage' = 'after-mrt', state::text;
  assert state->'status'->>'btsPassedAt' = passed_bts->'status'->>'btsPassedAt', 'Passing MRT changed BTS passage';
  assert state->'status'->>'mrtPassedAt' is not null;

  state := pg_temp.trip_travel(entered_bts, 13.7120, 100.477552);
  assert state->'status'->>'stage' = 'before-bts', 'Exit away from next checkpoint counted as passage';
  state := pg_temp.trip_travel(state, 13.714582, 100.477552);
  assert state->'status'->>'stage' = 'before-bts', 'Reversing toward BTS counted as passed';
  state := pg_temp.trip_travel(state, 13.7170, 100.477552);
  assert state->'status'->>'stage' = 'after-bts', 'Qualified departure toward MRT did not pass BTS';
  raise notice 'PASS complete empty-bus round, outbound MRT exclusion, ordered boarding passage, direction, condo return and new round';
end;
$$;

do $$
declare
  state jsonb;
  current_state jsonb;
  fix jsonb;
  config jsonb := pg_temp.trip_config();
  t timestamptz := '2026-11-07T00:00:00Z';
begin
  state := pg_temp.trip_step(null, 13.731144, 100.466352);
  fix := pg_temp.trip_fix(13.731144, 100.466352, (state->>'lastCapturedAt')::timestamptz, 2);
  current_state := gogo_private.advance_vehicle_trip(state, fix, config);
  assert current_state->'candidate' = state->'candidate', 'Same capture timestamp advanced confirmation';
  assert current_state->'status' = '{"kind":"unknown"}'::jsonb;
  current_state := pg_temp.trip_step(state, 13.731144, 100.466352, 2);
  assert current_state->'status'->>'kind' = 'at-condo', 'Two independent fixes over two seconds should qualify';
  state := current_state;
  for fix in select value from jsonb_array_elements(jsonb_build_array(
    pg_temp.trip_fix(13.731144, 100.466352, t, 10, null),
    pg_temp.trip_fix(13.731144, 100.466352, t, 10, 30.01),
    pg_temp.trip_fix(13.731144, 100.466352, t, 10) || jsonb_build_object('received_at', t + interval '10.001 seconds'),
    pg_temp.trip_fix(13.731144, 100.466352, t, 10) || jsonb_build_object('received_at', t - interval '5.001 seconds')
  )) loop
    current_state := gogo_private.advance_vehicle_trip(state, fix, config);
    assert current_state->'status' = '{"kind":"unknown"}'::jsonb, 'Unqualified fix retained trip certainty';
    assert current_state->'lastLatitude' = 'null'::jsonb, 'Unqualified fix retained usable geometry';
  end loop;
  current_state := gogo_private.advance_vehicle_trip(state, pg_temp.trip_fix(13.731144, 100.466352, t + interval '4 seconds', 10), config || '{"condo_latitude":null,"condo_longitude":null}'::jsonb);
  assert current_state->'status' = '{"kind":"unknown"}'::jsonb, 'Missing condo configuration invented a phase';
  current_state := gogo_private.advance_vehicle_trip(state, pg_temp.trip_fix(13.731144, 100.466352, t + interval '4 seconds', 10), null);
  assert current_state->'status' = '{"kind":"unknown"}'::jsonb, 'Missing configuration row invented a phase';

  current_state := pg_temp.trip_step(state, 13.714582, 100.477552);
  assert current_state->'status' = '{"kind":"unknown"}'::jsonb, 'GPS jump retained certainty';
  current_state := pg_temp.trip_step(state, 13.731144, 100.466352, 60.001);
  assert current_state->'status' = '{"kind":"unknown"}'::jsonb, 'Long gap retained certainty';
  current_state := pg_temp.trip_step(current_state, 13.731144, 100.466352, 2);
  assert current_state->'status'->>'kind' = 'at-condo', 'Condo evidence failed to recover after a gap';
  current_state := pg_temp.trip_step(state, 13.731144, 100.466352, 60);
  assert current_state->'status'->>'kind' = 'at-condo', 'Inclusive gap boundary rejected';

  current_state := gogo_private.advance_vehicle_trip(null, pg_temp.trip_fix(13.714582, 100.477552, t, 1), config);
  current_state := pg_temp.trip_step(current_state, 13.714582, 100.477552, 2);
  assert current_state->'status' = '{"kind":"unknown"}'::jsonb, 'Startup at BTS inferred an unobserved departure';
  current_state := pg_temp.trip_step(current_state, 13.730175, 100.473615, 60);
  assert current_state->'status' = '{"kind":"unknown"}'::jsonb, 'Unknown running location inferred boarding order';
  raise notice 'PASS independent timestamps, uncertainty, stale/future fixes, missing config, jumps, gap boundaries and conservative recovery';
end;
$$;

do $$
declare
  state jsonb;
  config jsonb := pg_temp.trip_config();
  t timestamptz := '2026-11-07T00:00:00Z';
  boundary_lat double precision;
begin
  boundary_lat := 13.731144 + (80 - 5) / (6371000 * pi() / 180);
  state := gogo_private.advance_vehicle_trip(null, pg_temp.trip_fix(boundary_lat, 100.466352, t, 1), config);
  state := gogo_private.advance_vehicle_trip(state, pg_temp.trip_fix(boundary_lat, 100.466352, t + interval '2 seconds', 2), config);
  assert state->'status'->>'kind' = 'at-condo', 'Inclusive inner boundary rejected';
  boundary_lat := 13.731144 + (80 - 5 + 0.01) / (6371000 * pi() / 180);
  state := gogo_private.advance_vehicle_trip(null, pg_temp.trip_fix(boundary_lat, 100.466352, t, 1), config);
  state := gogo_private.advance_vehicle_trip(state, pg_temp.trip_fix(boundary_lat, 100.466352, t + interval '2 seconds', 2), config);
  assert state->'status'->>'kind' = 'unknown', 'Accuracy overlap entered inner zone';
  state := pg_temp.trip_step(null, 13.731144, 100.466352, 1, 30);
  state := pg_temp.trip_step(state, 13.731144, 100.466352, 2, 30);
  assert state->'status'->>'kind' = 'at-condo', 'Inclusive accuracy boundary rejected';
  state := pg_temp.trip_travel(state, 13.731144 + 130 / (6371000 * pi() / 180), 100.466352);
  assert state->'status'->>'kind' = 'at-condo', 'Hysteresis band triggered departure';
  state := pg_temp.trip_step(state, 13.731144 + 170 / (6371000 * pi() / 180), 100.466352);
  assert state->'status'->>'kind' = 'at-condo', 'Single outer observation triggered departure';
  state := pg_temp.trip_step(state, 13.731144 + 130 / (6371000 * pi() / 180), 100.466352);
  state := pg_temp.trip_step(state, 13.731144 + 170 / (6371000 * pi() / 180), 100.466352);
  assert state->'status'->>'kind' = 'at-condo', 'Interrupted outside candidate retained count';
  raise notice 'PASS geofence uncertainty, hysteresis, interrupted candidate and inclusive accuracy boundaries';
end;
$$;

create function pg_temp.accepted_fix(vehicle text, session text, seq bigint, lat double precision, lon double precision, milliseconds integer default 0)
returns jsonb language sql volatile as $$
  select jsonb_build_object('vehicleId', vehicle, 'sessionId', session, 'sequence', seq,
    'latitude', lat, 'longitude', lon, 'capturedAtMs', floor(extract(epoch from clock_timestamp()) * 1000) + milliseconds,
    'accuracyMeters', 5, 'speedMetersPerSecond', null, 'bearingDegrees', null, 'mock', false)
$$;

do $$
declare
  t timestamptz := '2026-11-07T03:10:00Z';
  state jsonb;
  current_state jsonb;
  status jsonb := '{"kind":"running","tripId":"test-round","departedAt":"2026-11-07T03:00:00Z","stage":"before-bts","btsPassedAt":null,"mrtPassedAt":null}'::jsonb;
begin
  state := jsonb_build_object('status', status, 'lastRevision', 5,
    'lastCapturedAt', t, 'lastLatitude', 13.716582, 'lastLongitude', 100.477552, 'lastAccuracy', 5);
  current_state := gogo_private.advance_vehicle_trip(state, pg_temp.trip_fix(13.712582, 100.477552, t + interval '20 seconds', 6), pg_temp.trip_config());
  assert current_state->'status' = '{"kind":"unknown"}'::jsonb, 'Segment skipping BTS retained future-pickup certainty';
  current_state := gogo_private.advance_vehicle_trip(state, pg_temp.trip_fix(13.716582, 100.477552, t + interval '20 seconds', 6), pg_temp.trip_config());
  assert current_state->'status' = '{"kind":"unknown"}'::jsonb, 'Gap allowing a missed visit and return retained certainty';
  current_state := gogo_private.advance_vehicle_trip(state, pg_temp.trip_fix(13.716582, 100.477552, t + interval '1 second', 6), pg_temp.trip_config());
  assert current_state->'status' = status, 'Normal stationary fix outside stop lost certainty';
  state := state || jsonb_build_object('lastLatitude', 13.714582,
    'candidate', jsonb_build_object('kind', 'enter-bts', 'count', 1, 'firstAt', t));
  current_state := gogo_private.advance_vehicle_trip(state, pg_temp.trip_fix(13.716582, 100.477552, t + interval '20 seconds', 6), pg_temp.trip_config());
  assert current_state->'status' = '{"kind":"unknown"}'::jsonb, 'Single stop observation then departure retained future-pickup certainty';

  status := status || '{"stage":"after-bts","btsPassedAt":"2026-11-07T03:05:00Z"}'::jsonb;
  state := jsonb_build_object('status', status, 'lastRevision', 5,
    'lastCapturedAt', t, 'lastLatitude', 13.732175, 'lastLongitude', 100.473615, 'lastAccuracy', 5);
  current_state := gogo_private.advance_vehicle_trip(state, pg_temp.trip_fix(13.728175, 100.473615, t + interval '20 seconds', 6), pg_temp.trip_config());
  assert current_state->'status' = '{"kind":"unknown"}'::jsonb, 'Segment skipping MRT retained future-pickup certainty';
  status := status || '{"stage":"after-mrt","mrtPassedAt":"2026-11-07T03:09:00Z"}'::jsonb;
  state := jsonb_build_object('status', status, 'lastRevision', 5,
    'lastCapturedAt', t, 'lastLatitude', 13.730175, 'lastLongitude', 100.473615, 'lastAccuracy', 5);
  current_state := gogo_private.advance_vehicle_trip(state, pg_temp.trip_fix(13.730175, 100.473615, t + interval '40 seconds', 6), pg_temp.trip_config());
  assert current_state->'status' = '{"kind":"unknown"}'::jsonb, 'Gap allowing unobserved condo return retained previous round passage';
  current_state := gogo_private.advance_vehicle_trip(state, pg_temp.trip_fix(13.730175, 100.473615, t + interval '1 second', 6), pg_temp.trip_config());
  assert current_state->'status' = status, 'Continuous fixes far from condo lost passage certainty';
  raise notice 'PASS checkpoint-skipping segments, possible missed condo/stop visits, single-observation departure and normal continuous fixes';
end;
$$;

do $$
declare
  s1 text := 'b0000000-0000-4000-8000-000000000001';
  s2 text := 'b0000000-0000-4000-8000-000000000002';
  result jsonb;
  original jsonb;
  current_state jsonb;
  position_status jsonb;
  captured bigint;
begin
  delete from public.vehicle_positions;
  delete from gogo_private.retired_sessions;
  result := public.ingest_position(pg_temp.accepted_fix('SHUTTLE-01', s1, 1, 13.731144, 100.466352));
  assert result = '{"accepted":true,"revision":1}'::jsonb, result::text;
  select evidence into original from gogo_private.vehicle_trip_evidence where vehicle_id='SHUTTLE-01';
  assert original->'candidate'->>'count' = '1', 'Initial accepted insert advanced twice';
  result := public.ingest_position(pg_temp.accepted_fix('SHUTTLE-01', s1, 2, 13.731144, 100.466352, 2000));
  assert result = '{"accepted":true,"revision":2}'::jsonb, result::text;
  select evidence into current_state from gogo_private.vehicle_trip_evidence where vehicle_id='SHUTTLE-01';
  select trip_status into position_status from public.vehicle_positions where vehicle_id='SHUTTLE-01';
  assert position_status->>'kind' = 'at-condo', position_status::text;
  assert current_state->'status' = position_status, 'Public summary and evidence differ';
  original := current_state;
  result := public.ingest_position(pg_temp.accepted_fix('SHUTTLE-01', s1, 2, 13.714582, 100.477552, 2000));
  assert result = '{"accepted":false,"reason":"out_of_order"}'::jsonb;
  assert (select evidence from gogo_private.vehicle_trip_evidence where vehicle_id='SHUTTLE-01') = original, 'Rejected fix changed evidence';
  result := public.ingest_position(pg_temp.accepted_fix('SHUTTLE-01', s2, 1, 13.731144, 100.466352, 2500));
  assert result = '{"accepted":true,"revision":3}'::jsonb, result::text;
  assert (select trip_status->>'kind' from public.vehicle_positions where vehicle_id='SHUTTLE-01') = 'at-condo', 'Session rotation reset the trip';
  select evidence into original from gogo_private.vehicle_trip_evidence where vehicle_id='SHUTTLE-01';
  result := public.ingest_position(pg_temp.accepted_fix('SHUTTLE-02', s1, 1, 13.714582, 100.477552));
  assert result = '{"accepted":true,"revision":1}'::jsonb;
  assert (select evidence from gogo_private.vehicle_trip_evidence where vehicle_id='SHUTTLE-01') = original, 'Other vehicle changed evidence';
  assert (select trip_status from public.vehicle_positions where vehicle_id='SHUTTLE-02') = '{"kind":"unknown"}'::jsonb;

  begin
    perform public.ingest_position(pg_temp.accepted_fix('SHUTTLE-01', 'b0000000-0000-4000-8000-000000000003', 1, 91, 100.466352, 3000));
    raise exception 'Invalid position accepted';
  exception when check_violation then null;
  end;
  assert (select evidence from gogo_private.vehicle_trip_evidence where vehicle_id='SHUTTLE-01') = original, 'Failed public write committed private evidence';

  result := public.ingest_position(pg_temp.accepted_fix('SHUTTLE-03', s1, 1, 13.731144, 100.466352, -14000));
  assert result = '{"accepted":true,"revision":1}'::jsonb, result::text;
  assert (select trip_status from public.vehicle_positions where vehicle_id='SHUTTLE-03') = '{"kind":"unknown"}'::jsonb, 'Accepted but stale fix produced trip certainty';

  delete from public.vehicle_positions where vehicle_id='SHUTTLE-01';
  assert not exists(select 1 from gogo_private.vehicle_trip_evidence where vehicle_id='SHUTTLE-01'), 'Deleted position retained stale evidence';
  result := public.ingest_position(pg_temp.accepted_fix('SHUTTLE-01', s2, 2, 13.731144, 100.466352, 3000));
  assert result = '{"accepted":true,"revision":1}'::jsonb, result::text;
  assert (select trip_status from public.vehicle_positions where vehicle_id='SHUTTLE-01') = '{"kind":"unknown"}'::jsonb, 'Revision restart reused old trip';

  assert not has_table_privilege('anon', 'gogo_private.vehicle_trip_evidence', 'SELECT'), 'anon can read evidence';
  assert not has_table_privilege('authenticated', 'gogo_private.trip_route_config', 'SELECT'), 'authenticated can read private config';
  assert not has_table_privilege('anon', 'gogo_private.trip_route_config', 'UPDATE'), 'anon can change route config';
  assert not has_function_privilege('anon', 'gogo_private.advance_vehicle_trip(jsonb,jsonb,jsonb)', 'EXECUTE'), 'anon can execute reducer';
  assert not has_function_privilege('authenticated', 'gogo_private.update_vehicle_trip()', 'EXECUTE'), 'authenticated can execute trigger';
  assert has_column_privilege('anon', 'public.vehicle_positions', 'trip_status', 'SELECT'), 'anon cannot read public summary';
  raise notice 'PASS accepted GPS integration, upsert deduplication, session continuity, rejected writes, vehicle isolation, rollback, stale fixes and grants';
end;
$$;

set local role anon;
select vehicle_id, trip_status from public.vehicle_positions order by vehicle_id;
reset role;
rollback;
