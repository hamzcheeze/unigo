begin;

create table if not exists gogo_private.trip_route_config (
  singleton boolean primary key default true check (singleton),
  condo_latitude double precision check (condo_latitude between -90 and 90),
  condo_longitude double precision check (condo_longitude between -180 and 180),
  bts_latitude double precision not null default 13.714582,
  bts_longitude double precision not null default 100.477552,
  mrt_latitude double precision not null default 13.730175,
  mrt_longitude double precision not null default 100.473615,
  inner_radius_meters double precision not null default 80 check (inner_radius_meters > 0),
  outer_radius_meters double precision not null default 150 check (outer_radius_meters > inner_radius_meters),
  max_accuracy_meters double precision not null default 30 check (max_accuracy_meters > 0),
  max_gap_seconds double precision not null default 60 check (max_gap_seconds > 0),
  confirmation_seconds double precision not null default 2 check (confirmation_seconds > 0),
  max_speed_meters_per_second double precision not null default 45 check (max_speed_meters_per_second > 0),
  check ((condo_latitude is null) = (condo_longitude is null))
);
insert into gogo_private.trip_route_config(singleton, condo_latitude, condo_longitude)
values (true, 13.731144, 100.466352) on conflict do nothing;
revoke all on gogo_private.trip_route_config from public, anon, authenticated;

alter table public.vehicle_positions add column if not exists trip_status jsonb not null default '{"kind":"unknown"}'::jsonb;

create table if not exists gogo_private.vehicle_trip_evidence (
  vehicle_id text primary key references gogo_private.vehicles(vehicle_id),
  evidence jsonb not null
);
revoke all on gogo_private.vehicle_trip_evidence from public, anon, authenticated;

create or replace function gogo_private.trip_distance(lat_a double precision, lon_a double precision, lat_b double precision, lon_b double precision)
returns double precision language sql immutable strict parallel safe set search_path = '' as $$
  select 12742000 * pg_catalog.asin(pg_catalog.sqrt(least(1.0, greatest(0.0,
    pg_catalog.power(pg_catalog.sin(pg_catalog.radians(lat_b - lat_a) / 2), 2)
    + pg_catalog.cos(pg_catalog.radians(lat_a)) * pg_catalog.cos(pg_catalog.radians(lat_b))
    * pg_catalog.power(pg_catalog.sin(pg_catalog.radians(lon_b - lon_a) / 2), 2)))))
$$;

create or replace function gogo_private.advance_vehicle_trip(p_state jsonb, p_fix jsonb, p_config jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_status jsonb := coalesce(p_state->'status', '{"kind":"unknown"}'::jsonb);
  v_candidate jsonb := p_state->'candidate';
  v_checkpoint jsonb := p_state->'checkpoint';
  v_time timestamptz := (p_fix->>'captured_at')::timestamptz;
  v_received timestamptz := (p_fix->>'received_at')::timestamptz;
  v_previous_time timestamptz := (p_state->>'lastCapturedAt')::timestamptz;
  v_lat double precision := (p_fix->>'latitude')::double precision;
  v_lon double precision := (p_fix->>'longitude')::double precision;
  v_accuracy double precision := (p_fix->>'accuracy_meters')::double precision;
  v_condo_lat double precision := (p_config->>'condo_latitude')::double precision;
  v_condo_lon double precision := (p_config->>'condo_longitude')::double precision;
  v_inner double precision := (p_config->>'inner_radius_meters')::double precision;
  v_outer double precision := (p_config->>'outer_radius_meters')::double precision;
  v_condo_distance double precision;
  v_stop_distance double precision;
  v_next_distance double precision;
  v_stop_lat double precision;
  v_stop_lon double precision;
  v_expected_checkpoint text;
  v_previous_stop_distance double precision;
  v_possible_travel double precision;
  v_elapsed double precision;
  v_step double precision;
  v_action text;
  v_count integer;
  v_first_at timestamptz;
  v_at text := pg_catalog.to_char(v_time at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_result jsonb;
begin
  v_result := pg_catalog.jsonb_build_object(
    'lastRevision', p_fix->'revision', 'lastCapturedAt', v_at,
    'lastLatitude', v_lat, 'lastLongitude', v_lon, 'lastAccuracy', v_accuracy);
  if v_condo_lat is null or v_condo_lon is null or v_accuracy is null
    or v_accuracy > (p_config->>'max_accuracy_meters')::double precision
    or v_accuracy < 0 or v_time is null or v_received is null
    or v_time < v_received - interval '10 seconds' or v_time > v_received + interval '5 seconds' then
    return v_result || '{"status":{"kind":"unknown"},"lastLatitude":null,"lastLongitude":null}'::jsonb;
  end if;

  if v_previous_time is not null and p_state->>'lastLatitude' is not null then
    v_elapsed := extract(epoch from v_time - v_previous_time);
    v_step := gogo_private.trip_distance((p_state->>'lastLatitude')::double precision, (p_state->>'lastLongitude')::double precision, v_lat, v_lon);
    if v_elapsed < 0 or v_elapsed > (p_config->>'max_gap_seconds')::double precision
      or v_step > greatest(0, v_elapsed) * (p_config->>'max_speed_meters_per_second')::double precision
        + v_accuracy + coalesce((p_state->>'lastAccuracy')::double precision, 0) + 30 then
      v_status := '{"kind":"unknown"}'::jsonb;
      v_candidate := null;
      v_checkpoint := null;
    elsif v_elapsed = 0 then
      return coalesce(p_state, '{}'::jsonb) || pg_catalog.jsonb_build_object('lastRevision', p_fix->'revision');
    end if;
  end if;

  v_condo_distance := gogo_private.trip_distance(v_lat, v_lon, v_condo_lat, v_condo_lon);
  if v_status->>'kind' = 'running' and v_condo_distance - v_accuracy >= v_outer
    and v_elapsed > 0 and p_state->>'lastLatitude' is not null then
    v_previous_stop_distance := gogo_private.trip_distance((p_state->>'lastLatitude')::double precision, (p_state->>'lastLongitude')::double precision, v_condo_lat, v_condo_lon);
    v_possible_travel := v_elapsed * (p_config->>'max_speed_meters_per_second')::double precision
      + v_accuracy + coalesce((p_state->>'lastAccuracy')::double precision, 0) + 30;
    if greatest(0, v_previous_stop_distance - v_inner) + greatest(0, v_condo_distance - v_inner) <= v_possible_travel then
      return v_result || '{"status":{"kind":"unknown"}}'::jsonb;
    end if;
  end if;
  if v_condo_distance + v_accuracy <= v_inner then
    if v_status->>'kind' = 'at-condo' then
      return v_result || pg_catalog.jsonb_build_object('status', v_status);
    end if;
    v_action := 'arrive-condo';
  elsif v_status->>'kind' = 'at-condo' then
    if v_condo_distance - v_accuracy >= v_outer then v_action := 'depart-condo'; end if;
  elsif v_status->>'kind' = 'running' then
    if v_status->>'stage' in ('before-bts', 'after-bts') then
      v_expected_checkpoint := case v_status->>'stage' when 'before-bts' then 'bts' else 'mrt' end;
      v_stop_lat := (p_config->>(v_expected_checkpoint || '_latitude'))::double precision;
      v_stop_lon := (p_config->>(v_expected_checkpoint || '_longitude'))::double precision;
      v_stop_distance := gogo_private.trip_distance(v_lat, v_lon, v_stop_lat, v_stop_lon);
      if v_checkpoint->>'kind' is distinct from v_expected_checkpoint
        and v_stop_distance - v_accuracy >= v_outer and v_elapsed > 0
        and p_state->>'lastLatitude' is not null then
        v_previous_stop_distance := gogo_private.trip_distance((p_state->>'lastLatitude')::double precision, (p_state->>'lastLongitude')::double precision, v_stop_lat, v_stop_lon);
        v_possible_travel := v_elapsed * (p_config->>'max_speed_meters_per_second')::double precision
          + v_accuracy + coalesce((p_state->>'lastAccuracy')::double precision, 0) + 30;
        if greatest(0, v_previous_stop_distance - v_inner) + greatest(0, v_stop_distance - v_inner) <= v_possible_travel then
          return v_result || '{"status":{"kind":"unknown"}}'::jsonb;
        end if;
      end if;
    end if;
    if v_status->>'stage' = 'before-bts' then
      v_next_distance := gogo_private.trip_distance(v_lat, v_lon, (p_config->>'mrt_latitude')::double precision, (p_config->>'mrt_longitude')::double precision);
      if v_checkpoint->>'kind' = 'bts' then
        if v_stop_distance - v_accuracy >= v_outer
          and v_next_distance + v_accuracy + 30 < (v_checkpoint->>'nextDistance')::double precision then
          v_action := 'pass-bts';
        end if;
      elsif v_stop_distance + v_accuracy <= v_inner then v_action := 'enter-bts';
      end if;
    elsif v_status->>'stage' = 'after-bts' then
      v_next_distance := v_condo_distance;
      if v_checkpoint->>'kind' = 'mrt' then
        if v_stop_distance - v_accuracy >= v_outer
          and v_next_distance + v_accuracy + 30 < (v_checkpoint->>'nextDistance')::double precision then
          v_action := 'pass-mrt';
        end if;
      elsif v_stop_distance + v_accuracy <= v_inner then v_action := 'enter-mrt';
      end if;
    end if;
  end if;

  if v_action is null then
    return v_result || pg_catalog.jsonb_build_object('status', v_status, 'checkpoint', v_checkpoint);
  end if;
  if v_candidate->>'kind' = v_action then
    v_count := (v_candidate->>'count')::integer + 1;
    v_first_at := (v_candidate->>'firstAt')::timestamptz;
  else
    v_count := 1;
    v_first_at := v_time;
  end if;
  if v_count < 2 or extract(epoch from v_time - v_first_at) < (p_config->>'confirmation_seconds')::double precision then
    return v_result || pg_catalog.jsonb_build_object('status', v_status, 'checkpoint', v_checkpoint,
      'candidate', pg_catalog.jsonb_build_object('kind', v_action, 'count', v_count, 'firstAt', v_first_at));
  end if;

  case v_action
    when 'arrive-condo' then
      v_status := pg_catalog.jsonb_build_object('kind', 'at-condo', 'arrivedAt', v_at, 'tripId', v_status->'tripId');
      v_checkpoint := null;
    when 'depart-condo' then
      v_status := pg_catalog.jsonb_build_object('kind', 'running',
        'tripId', (p_fix->>'vehicle_id') || ':' || (p_fix->>'revision'), 'departedAt', v_at,
        'stage', 'before-bts', 'btsPassedAt', null, 'mrtPassedAt', null);
      v_checkpoint := null;
    when 'enter-bts' then
      v_checkpoint := pg_catalog.jsonb_build_object('kind', 'bts', 'nextDistance', v_next_distance);
    when 'enter-mrt' then
      v_checkpoint := pg_catalog.jsonb_build_object('kind', 'mrt', 'nextDistance', v_next_distance);
    when 'pass-bts' then
      v_status := v_status || pg_catalog.jsonb_build_object('stage', 'after-bts', 'btsPassedAt', v_at);
      v_checkpoint := null;
    when 'pass-mrt' then
      v_status := v_status || pg_catalog.jsonb_build_object('stage', 'after-mrt', 'mrtPassedAt', v_at);
      v_checkpoint := null;
  end case;
  return v_result || pg_catalog.jsonb_build_object('status', v_status, 'checkpoint', v_checkpoint);
end;
$$;

create or replace function gogo_private.update_vehicle_trip() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_state jsonb;
  v_config jsonb;
begin
  perform 1 from gogo_private.vehicles where vehicle_id = new.vehicle_id for update;
  select evidence into v_state from gogo_private.vehicle_trip_evidence where vehicle_id = new.vehicle_id;
  if (v_state->>'lastRevision')::bigint = new.revision then
    new.trip_status := v_state->'status';
    return new;
  end if;
  select pg_catalog.to_jsonb(config) into v_config from gogo_private.trip_route_config config where singleton;
  v_state := gogo_private.advance_vehicle_trip(v_state, pg_catalog.to_jsonb(new), v_config);
  insert into gogo_private.vehicle_trip_evidence(vehicle_id, evidence) values (new.vehicle_id, v_state)
    on conflict (vehicle_id) do update set evidence = excluded.evidence;
  new.trip_status := v_state->'status';
  return new;
end;
$$;

create or replace function gogo_private.delete_vehicle_trip() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from gogo_private.vehicle_trip_evidence where vehicle_id = old.vehicle_id;
  return old;
end;
$$;

drop trigger if exists update_vehicle_trip on public.vehicle_positions;
create trigger update_vehicle_trip before insert or update on public.vehicle_positions
  for each row execute function gogo_private.update_vehicle_trip();
drop trigger if exists delete_vehicle_trip on public.vehicle_positions;
create trigger delete_vehicle_trip after delete on public.vehicle_positions
  for each row execute function gogo_private.delete_vehicle_trip();

revoke all on function gogo_private.trip_distance(double precision, double precision, double precision, double precision) from public, anon, authenticated;
revoke all on function gogo_private.advance_vehicle_trip(jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function gogo_private.update_vehicle_trip() from public, anon, authenticated;
revoke all on function gogo_private.delete_vehicle_trip() from public, anon, authenticated;

commit;
