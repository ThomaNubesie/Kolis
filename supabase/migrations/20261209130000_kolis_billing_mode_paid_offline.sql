-- A parcel paid outside Stripe must not be billed as 'card'.
--
-- billing_mode defaults to 'card', which commits the delivery to a captured
-- Stripe escrow: kolis-finalize-payment refuses to close a delivery unless
-- settled is captured/succeeded/credit, OR billing_mode = 'invoice'. It never
-- looks at payment_status.
--
-- So a hand-created parcel — cash or e-transfer taken in person, marked paid,
-- no PaymentIntent — passes every check until the courier is at the door, where
-- it fails as "payment_not_captured". That happened on KL-9775 (2026-12-09),
-- 75 km out in Almonte with the recipient waiting.
--
-- Narrow on purpose: only an INSERT that is already paid and carries no
-- PaymentIntent is reclassified. A real card parcel is created 'pending' with a
-- PaymentIntent to follow, so it keeps 'card' and keeps the escrow guard.
create or replace function public.kolis_parcels_billing_mode_offline()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.billing_mode, 'card') = 'card'
     and new.stripe_payment_intent_id is null
     and new.payment_status = 'paid' then
    new.billing_mode := 'invoice';
  end if;
  return new;
end $$;

-- Name sorts before kolis_parcels_payment_default_trg, so this sees the
-- payment_status the caller supplied rather than the default that trigger fills in.
drop trigger if exists kolis_parcels_billing_mode_offline_trg on public.kolis_parcels;
create trigger kolis_parcels_billing_mode_offline_trg
  before insert on public.kolis_parcels
  for each row execute function public.kolis_parcels_billing_mode_offline();
