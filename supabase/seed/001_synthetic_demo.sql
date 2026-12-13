-- SYNTHETIC DEMO SEED ONLY.
-- Every row below is fake. NEVER insert real patient data, identifiable video
-- or health information. Run only in the competition/demo Supabase project.
-- Role escalation to 'clinician' is done here by the trusted seed (service role),
-- not by user-editable auth metadata.

-- The token columns must be '' and raw_app_meta_data must be non-NULL: GoTrue
-- scans them into non-nullable Go types, so a NULL makes every sign-in for
-- these rows fail with a 500 "Database error querying schema" rather than
-- anything diagnostic. Inserting auth.users directly bypasses the defaults
-- GoTrue would otherwise have set itself.
insert into auth.users (
  id, instance_id, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, aud, role, raw_user_meta_data, raw_app_meta_data,
  confirmation_token, recovery_token, email_change_token_new, email_change
) values
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000',
   'synthetic-patient@example.invalid', '', now(), now(), now(), 'authenticated', 'authenticated',
   '{"display_name":"Synthetic Patient"}'::jsonb,
   '{"provider":"email","providers":["email"]}'::jsonb, '', '', '', ''),
  ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000',
   'synthetic-clinician@example.invalid', '', now(), now(), now(), 'authenticated', 'authenticated',
   '{"display_name":"Synthetic Clinician"}'::jsonb,
   '{"provider":"email","providers":["email"]}'::jsonb, '', '', '', '')
on conflict (id) do nothing;

-- New users get a patient profile via the trigger; promote the synthetic clinician.
update public.profiles set role = 'clinician', display_name = 'Synthetic Clinician'
where id = '00000000-0000-0000-0000-000000000002';

insert into public.clinician_patient_links (clinician_id, patient_id, status)
values ('00000000-0000-0000-0000-000000000002',
        '00000000-0000-0000-0000-000000000001', 'active')
on conflict do nothing;

-- Example clinician-approved protocol (synthetic, version 1). Parameters are
-- demonstration values, not medical thresholds.
insert into public.exercise_protocols
  (id, patient_id, clinician_id, protocol_name, version, parameters, approved_at, active)
values (
  '00000000-0000-0000-0000-000000000101',
  '00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000002',
  'Seated knee extension — demonstration protocol', 1,
  '{"side":"right","target_reps":8,"target_min_deg":110,"target_max_deg":125,
    "rest_min_deg":70,"rest_max_deg":80,"camera":"side","hold_ms":400}'::jsonb,
  now(), true
) on conflict (id) do update set parameters = excluded.parameters;

-- Demonstration protocols for the generalized single-joint exercises. The
-- band values are synthetic geometry matched to the fixture sequences, not
-- medical thresholds; clinicians must supply their own protocol parameters.
insert into public.exercise_protocols
  (id, patient_id, clinician_id, protocol_name, version, parameters, approved_at, active)
values (
  '00000000-0000-0000-0000-000000000102',
  '00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000002',
  'Elbow flexion — demonstration protocol', 1,
  '{"exercise_type":"elbow_flexion","side":"left","target_reps":8,
    "target_min_deg":95,"target_max_deg":115,
    "rest_min_deg":150,"rest_max_deg":175,"hold_ms":400}'::jsonb,
  now(), true
) on conflict (id) do update set parameters = excluded.parameters;

insert into public.exercise_protocols
  (id, patient_id, clinician_id, protocol_name, version, parameters, approved_at, active)
values (
  '00000000-0000-0000-0000-000000000103',
  '00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000002',
  'Shoulder abduction — demonstration protocol', 1,
  '{"exercise_type":"shoulder_abduction","side":"right","target_reps":8,
    "target_min_deg":95,"target_max_deg":115,
    "rest_min_deg":150,"rest_max_deg":175,"hold_ms":400}'::jsonb,
  now(), true
) on conflict (id) do update set parameters = excluded.parameters;

insert into public.exercise_protocols
  (id, patient_id, clinician_id, protocol_name, version, parameters, approved_at, active)
values (
  '00000000-0000-0000-0000-000000000104',
  '00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000002',
  'Shoulder flexion — demonstration protocol', 1,
  '{"exercise_type":"shoulder_flexion","side":"left","target_reps":8,
    "target_min_deg":95,"target_max_deg":115,
    "rest_min_deg":150,"rest_max_deg":175,"hold_ms":400}'::jsonb,
  now(), true
) on conflict (id) do update set parameters = excluded.parameters;

-- Consent record for the synthetic patient.
insert into public.consent_records (id, patient_id, consent_version, purpose)
values ('44444444-4444-4444-8444-444444444444',
        '00000000-0000-0000-0000-000000000001',
        'camera-processing-v1', 'camera_processing')
on conflict do nothing;
