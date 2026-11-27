-- ============================================================================
-- Close two privilege holes found in the 2026-11-27 function audit.
--
-- 1. drivers: drivers_guard_privileged ran BEFORE UPDATE only. Every signed-in
--    user may INSERT their own row ("drivers_insert_own"), so a fresh signup
--    could create a row with is_admin / verified / an active subscription
--    already set — and is_admin passes kolis_admin_role(), refunds, forced
--    payment capture and loadq-onboard-driver. Nobody had (only Thomas is admin).
--    Fix: the same guard on INSERT, resetting the privileged columns to what a
--    new driver gets anyway (trialing → the trial trigger sets trial_ends_at).
--    The app's own insert (id, phone, full_name, subscription_status 'trialing')
--    is unaffected; service-role inserts (loadq-onboard-driver) and admins bypass.
--
-- 2. kolis_profiles: "kolis_profiles_self_upd" lets a user update their whole
--    row, so they could set identity_verified / verification_fee_paid (the gates
--    to carrying parcels and being paid) themselves. Fix: a guard that keeps
--    those columns unless the writer is the server (service role, auth.uid()
--    null), staff (kolis_is_staff), or a trusted function that sets
--    kolis.priv_write (kolis_activate_founding). role / full_name / email /
--    country / push_token stay user-editable — the app writes those.
-- ============================================================================

-- ---- 1. drivers --------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.drivers_guard_privileged()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then
    return new;
  end if;
  if exists (select 1 from public.drivers d where d.id = auth.uid() and d.is_admin) then
    return new;
  end if;
  if current_setting('loadq.priv_write', true) = '1' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    -- a new driver starts exactly like everyone else: on trial, unverified, not admin
    new.subscription_status     := 'trialing';   -- drivers_set_default_trial_trg (runs next) sets trial_ends_at
    new.subscription_plan       := null;
    new.trial_ends_at           := null;
    new.grace_ends_at           := null;
    new.subscription_ends_at    := null;
    new.stripe_customer_id      := null;
    new.stripe_subscription_id  := null;
    new.verified                := false;
    new.is_admin                := false;
    new.blocked                 := false;
    new.trust_score             := 100;
    new.waiver_months           := 0;
    new.waiver_until            := null;
    new.referral_waiver_granted := false;
    return new;
  end if;
  new.subscription_status     := old.subscription_status;
  new.subscription_plan       := old.subscription_plan;
  new.trial_ends_at           := old.trial_ends_at;
  new.grace_ends_at           := old.grace_ends_at;
  new.subscription_ends_at    := old.subscription_ends_at;
  new.stripe_customer_id      := old.stripe_customer_id;
  new.stripe_subscription_id  := old.stripe_subscription_id;
  new.verified                := old.verified;
  new.is_admin                := old.is_admin;
  new.blocked                 := old.blocked;
  new.trust_score             := old.trust_score;
  new.waiver_months           := old.waiver_months;
  new.waiver_until            := old.waiver_until;
  new.referral_waiver_granted := old.referral_waiver_granted;
  return new;
end; $function$;

-- Same name as before, now INSERT OR UPDATE. BEFORE triggers fire in name order, so this
-- still runs before drivers_set_default_trial_trg.
drop trigger if exists drivers_guard_privileged_trg on public.drivers;
create trigger drivers_guard_privileged_trg
  before insert or update on public.drivers
  for each row execute function public.drivers_guard_privileged();

-- ---- 2. kolis_profiles -------------------------------------------------------
create or replace function public.kolis_profiles_guard()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if auth.uid() is null then return new; end if;                        -- server / service role
  if current_setting('kolis.priv_write', true) = '1' then return new; end if;  -- trusted function
  if public.kolis_is_staff() then return new; end if;                    -- staff
  if tg_op = 'INSERT' then
    new.identity_verified     := false;
    new.verified_name         := null;
    new.identity_session_id   := null;
    new.verification_fee_paid := false;
    new.is_founding           := false;
    new.founding_number       := null;
  else
    new.identity_verified     := old.identity_verified;
    new.verified_name         := old.verified_name;
    new.identity_session_id   := old.identity_session_id;
    new.verification_fee_paid := old.verification_fee_paid;
    new.is_founding           := old.is_founding;
    new.founding_number       := old.founding_number;
  end if;
  return new;
end $function$;

drop trigger if exists kolis_profiles_guard_trg on public.kolis_profiles;
create trigger kolis_profiles_guard_trg
  before insert or update on public.kolis_profiles
  for each row execute function public.kolis_profiles_guard();

-- ---- kolis_activate_founding: the trusted path that grants founding / fee-paid ----
CREATE OR REPLACE FUNCTION public.kolis_activate_founding()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_role text; v_verified boolean; v_paid boolean; v_fn int; n int;
begin
  select role, identity_verified, verification_fee_paid, founding_number
    into v_role, v_verified, v_paid, v_fn
    from public.kolis_profiles where id = auth.uid();
  if v_role is null then raise exception 'no_profile'; end if;
  if coalesce(v_paid, false) then return jsonb_build_object('ok', true, 'founding_number', v_fn); end if;
  if not coalesce(v_verified, false) then raise exception 'verify_identity_first'; end if;
  update public.kolis_founding set count = count + 1
    where role = v_role and count < 100 returning count into n;
  if n is null then return jsonb_build_object('founding', false); end if; -- cap reached → must pay
  -- kolis_profiles_guard locks these columns against the user; this function is the
  -- trusted path that grants them (identity already verified above, slot claimed atomically).
  perform set_config('kolis.priv_write', '1', true);
  update public.kolis_profiles
    set is_founding = true, founding_number = n, verification_fee_paid = true
    where id = auth.uid();
  return jsonb_build_object('ok', true, 'founding_number', n);
end; $function$;
