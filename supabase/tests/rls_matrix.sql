-- RLS role-matrix test (docs/backend_guide.md §7 and §11). SYNTHETIC DATA ONLY.
--
-- Run as the database owner (Supabase MCP execute_sql, or
-- `psql "$DB_URL" -f supabase/tests/rls_matrix.sql`). The whole test is ONE
-- DO block, i.e. one statement and one transaction, and it ALWAYS ends by
-- raising an exception, so every fixture row it creates is rolled back in any
-- client:
--   success -> ERROR:  RLS_MATRIX_PASSED (<n> checks)
--   failure -> ERROR:  RLS_MATRIX_FAILED: <what leaked or was blocked>
--
-- Actors: patient A, patient B, clinician C1 (active link to A), clinician C2
-- (revoked link to A, no link to B), and anon. Expectation: zero cross-patient
-- reads, and no client-side writes to backend-owned tables.

do $rls$
declare
  a  constant uuid := 'aaaaaaaa-0000-4000-8000-00000000a001';
  b  constant uuid := 'aaaaaaaa-0000-4000-8000-00000000b001';
  c1 constant uuid := 'aaaaaaaa-0000-4000-8000-00000000c001';
  c2 constant uuid := 'aaaaaaaa-0000-4000-8000-00000000c002';
  pa constant uuid := 'aaaaaaaa-0000-4000-8000-0000000000a1';
  pb constant uuid := 'aaaaaaaa-0000-4000-8000-0000000000b1';
  sa constant uuid := 'aaaaaaaa-0000-4000-8000-00000000a5a5';
  sb constant uuid := 'aaaaaaaa-0000-4000-8000-00000000b5b5';
  checks integer := 0;
  actor record;
  visible integer;
  expected integer;
  blocked boolean;
  probe text;
begin
  -- Fixtures (as owner). The auth trigger creates 'patient' profiles.
  insert into auth.users (
    id, instance_id, email, encrypted_password, email_confirmed_at, created_at, updated_at,
    aud, role, raw_user_meta_data, raw_app_meta_data,
    confirmation_token, recovery_token, email_change_token_new, email_change
  )
  select id, '00000000-0000-0000-0000-000000000000', email, '', now(), now(), now(),
         'authenticated', 'authenticated', '{}'::jsonb, '{"provider":"email"}'::jsonb,
         '', '', '', ''
  from (values (a, 'rls-a@example.invalid'), (b, 'rls-b@example.invalid'),
               (c1, 'rls-c1@example.invalid'), (c2, 'rls-c2@example.invalid')) as u(id, email);
  update public.profiles set role = 'clinician' where id in (c1, c2);

  insert into public.clinician_patient_links (clinician_id, patient_id, status)
  values (c1, a, 'active'), (c2, a, 'revoked');

  insert into public.exercise_protocols (id, patient_id, clinician_id, protocol_name, version,
                                         parameters, active)
  values (pa, a, c1, 'rls-matrix', 1, '{}'::jsonb, true),
         (pb, b, c1, 'rls-matrix', 1, '{}'::jsonb, true);
  insert into public.sessions (id, patient_id, protocol_id, status)
  values (sa, a, pa, 'completed'), (sb, b, pb, 'completed');
  insert into public.session_metrics (session_id, metric_key, numeric_value)
  values (sa, 'completed_reps', 1), (sb, 'completed_reps', 2);
  insert into public.session_flags (session_id, flag_code, severity)
  values (sa, 'SIMULATED_INPUT', 'info'), (sb, 'SIMULATED_INPUT', 'info');
  insert into public.rep_events (session_id, rep_index, valid)
  values (sa, 1, true), (sb, 1, true);
  insert into public.ai_summaries (session_id, provider, model_id, schema_version, body)
  values (sa, 'test', 'test', 'test', '{}'::jsonb), (sb, 'test', 'test', 'test', '{}'::jsonb);
  insert into public.consent_records (patient_id, consent_version, purpose)
  values (a, 'camera-processing-v1', 'camera_processing'),
         (b, 'camera-processing-v1', 'camera_processing');

  -- Read matrix: (actor, sees A's rows, sees B's rows).
  for actor in
    select * from (values
      ('patient A',    a,          'authenticated', true,  false),
      ('patient B',    b,          'authenticated', false, true),
      ('clinician C1', c1,         'authenticated', true,  false),
      ('clinician C2', c2,         'authenticated', false, false),
      ('anon',         null::uuid, 'anon',          false, false)
    ) as m(name, uid, db_role, sees_a, sees_b)
  loop
    perform set_config('request.jwt.claims',
      case when actor.uid is null then '{"role":"anon"}'
           else json_build_object('sub', actor.uid, 'role', 'authenticated')::text end, true);
    perform set_config('request.jwt.claim.sub', coalesce(actor.uid::text, ''), true);
    perform set_config('request.jwt.claim.role', actor.db_role, true);
    perform set_config('role', actor.db_role, true);

    -- Each probe counts how many of the two patients' rows are visible.
    -- "Permission denied" (no table grant, e.g. for anon) counts as zero.
    expected := (case when actor.sees_a then 1 else 0 end)
              + (case when actor.sees_b then 1 else 0 end);
    foreach probe in array array[
      'select count(*) from public.exercise_protocols where id in ($1, $2)',
      'select count(*) from public.sessions where id in ($3, $4)',
      'select count(*) from public.session_metrics where session_id in ($3, $4)',
      'select count(*) from public.session_flags where session_id in ($3, $4)',
      'select count(*) from public.rep_events where session_id in ($3, $4)',
      'select count(*) from public.ai_summaries where session_id in ($3, $4)',
      'select count(*) from public.consent_records where patient_id in ($5, $6)'
    ]
    loop
      begin
        execute probe into visible using pa, pb, sa, sb, a, b;
      exception when insufficient_privilege then
        visible := 0;
      end;
      checks := checks + 1;
      if visible <> expected then
        raise exception 'RLS_MATRIX_FAILED: % sees % row(s) for "%", expected %',
          actor.name, visible, probe, expected;
      end if;
    end loop;

    -- Backend-owned tables must not be client-writable by anyone.
    if actor.uid is not null then
      blocked := false;
      begin
        insert into public.session_metrics (session_id, metric_key, numeric_value)
        values (sa, 'client_write_probe', 1);
      exception when insufficient_privilege then blocked := true;
      end;
      checks := checks + 1;
      if not blocked then
        raise exception 'RLS_MATRIX_FAILED: % could insert session_metrics', actor.name;
      end if;

      blocked := false;
      begin
        update public.profiles set role = 'admin' where id = actor.uid;
      exception when others then blocked := true;
      end;
      checks := checks + 1;
      if not blocked
         and exists (select 1 from public.profiles where id = actor.uid and role = 'admin') then
        raise exception 'RLS_MATRIX_FAILED: % changed its own profile role', actor.name;
      end if;
    end if;

    perform set_config('role', 'none', true);
  end loop;

  raise exception 'RLS_MATRIX_PASSED (% checks)', checks;
end
$rls$;
