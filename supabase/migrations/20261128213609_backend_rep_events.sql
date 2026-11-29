-- Additive: store per-repetition events atomically with session completion.
--
-- public.rep_events existed since the initial schema but the backend had no
-- write path to it (service_role was never granted insert), so rep-level
-- detail was discarded when a session ended. Rows hold repetition timing and
-- projected angle estimates only: never frames, landmarks or video.
--
-- backend_complete_session is unchanged; this wrapper locks the session, checks
-- it is still active/paused, inserts the rep events and then delegates to it,
-- all in one transaction. Until this migration is applied the backend falls
-- back to backend_complete_session and flags REP_EVENTS_NOT_STORED.

-- select is required by the upsert (on conflict ... do update reads the row).
grant select, insert, update on public.rep_events to service_role;

create or replace function public.backend_complete_session_with_reps(
  p_session_id uuid,
  p_ended_at timestamptz,
  p_metrics jsonb,
  p_flags text[],
  p_rep_events jsonb
)
returns setof public.sessions
language plpgsql
set search_path = public, pg_temp
as $$
declare
  current_status text;
begin
  select status into current_status
  from public.sessions
  where id = p_session_id
  for update;

  if not found or current_status not in ('active', 'paused') then
    return;
  end if;

  insert into public.rep_events (
    session_id, rep_index, start_ms, end_ms, min_angle_deg, max_angle_deg, valid
  )
  select
    p_session_id,
    (event ->> 'rep_index')::integer,
    (event ->> 'start_ms')::bigint,
    (event ->> 'end_ms')::bigint,
    (event ->> 'min_angle_deg')::double precision,
    (event ->> 'max_angle_deg')::double precision,
    coalesce((event ->> 'valid')::boolean, true)
  from jsonb_array_elements(coalesce(p_rep_events, '[]'::jsonb)) as events(event)
  on conflict (session_id, rep_index) do update
    set start_ms = excluded.start_ms,
        end_ms = excluded.end_ms,
        min_angle_deg = excluded.min_angle_deg,
        max_angle_deg = excluded.max_angle_deg,
        valid = excluded.valid;

  return query
  select * from public.backend_complete_session(p_session_id, p_ended_at, p_metrics, p_flags);
end;
$$;

revoke all on function public.backend_complete_session_with_reps(
  uuid, timestamptz, jsonb, text[], jsonb
) from public, anon, authenticated;
grant execute on function public.backend_complete_session_with_reps(
  uuid, timestamptz, jsonb, text[], jsonb
) to service_role;
