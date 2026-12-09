-- Unassign must not reach a parcel that has already moved.
--
-- kolis_admin_unassign checked the caller's capability and nothing else, then
-- blanked driver_id and reset status unconditionally. Used on KL-9775 after it
-- was delivered (2026-12-09) it erased the courier, threw away 'delivered', and
-- put a parcel already in the recipient's hands back into the available pool,
-- where another courier could have accepted it. delivered_at and the proof photo
-- survived only because nothing clears them.
--
-- Unassigning a courier who accepted and then went quiet is legitimate, so
-- 'matched' still unassigns. Once the parcel is physically moving it is not.
--
-- Kept as `returns void`, raising instead of returning {ok:false}: the admin app
-- treats an exception as a failure, where a soft result would read as success.
create or replace function public.kolis_admin_unassign(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_status text;
begin
  if not public.kolis_admin_has_cap('parcels') then raise exception 'forbidden'; end if;
  select status into v_status from public.kolis_parcels where id = p_id;
  if v_status is null then raise exception 'parcel not found'; end if;
  if v_status = 'delivered' then
    raise exception 'This parcel has been delivered — unassigning would discard the delivery and its proof.';
  end if;
  if v_status in ('picked_up','in_transit') then
    raise exception 'The courier is carrying this parcel (%). Cancel or reassign it instead.', v_status;
  end if;
  if v_status = 'cancelled' then raise exception 'This parcel is cancelled.'; end if;
  update public.kolis_parcels
     set driver_id = null, preferred_driver_id = null, offer_expires_at = null,
         status = case when dropoff_type='hub' then 'received_at_hub' else 'requested' end
   where id = p_id;
end $$;
