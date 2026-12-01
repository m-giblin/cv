-- MFA is off platform-wide for now. One switch decides it: public.mfa_required(). Flip it back to
-- `true` (create or replace) to require MFA again; the app reads the same answer through
-- public.is_mfa_exempt(), and the restrictive RLS policies through public.require_aal2().

create or replace function public.mfa_required()
returns boolean
language sql
immutable
as $$
  select false;
$$;

revoke all on function public.mfa_required() from public, anon;
grant execute on function public.mfa_required() to authenticated, service_role;

-- "MFA isn't needed for this person": MFA is off, or they have a current named exemption.
create or replace function public.is_mfa_exempt()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not public.mfa_required() or exists (
    select 1 from public.mfa_exemptions
    where user_id = auth.uid() and (expires_at is null or expires_at > now())
  );
$$;

create or replace function public.require_aal2()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((auth.jwt() ->> 'aal') = 'aal2', false) or public.is_mfa_exempt();
$$;
