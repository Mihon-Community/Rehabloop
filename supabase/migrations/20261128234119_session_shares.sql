-- Additive: a patient can share a completed session record with their
-- actively assigned clinician(s), who see it in a "Shared with you" list.
--
-- A share is a pointer to an existing session the clinician can already read
-- through the assignment; it copies no measurements, frames or video. Writes
-- go through the backend's service role only; clients get read access via RLS.

create table public.session_shares (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  patient_id uuid not null references public.profiles(id),
  clinician_id uuid not null references public.profiles(id),
  shared_at timestamptz not null default now(),
  viewed_at timestamptz,
  unique (session_id, clinician_id)
);

create index session_shares_clinician_idx
  on public.session_shares(clinician_id, shared_at desc);
create index session_shares_patient_idx on public.session_shares(patient_id);

alter table public.session_shares enable row level security;

create policy "patient reads own shares" on public.session_shares
  for select to authenticated
  using (patient_id = (select auth.uid()));

-- Only while the assignment is still active: a revoked link hides old shares.
create policy "assigned clinician reads shares addressed to them" on public.session_shares
  for select to authenticated
  using (
    clinician_id = (select auth.uid())
    and public.clinician_link_active(patient_id)
  );

-- Default privileges grant nothing on new tables (20261125090352), so opt in.
revoke all on public.session_shares from public, anon, authenticated;
grant select on public.session_shares to authenticated;
grant select, insert, update on public.session_shares to service_role;
