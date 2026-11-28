-- kolis-notify-drivers: a sender could re-trigger the "new parcel near you" push to every queued
-- driver in the region without limit (audit 2026-11-27). The function now claims this stamp
-- atomically and sends at most once per 10 minutes per parcel.
alter table public.kolis_parcels add column if not exists drivers_notified_at timestamptz;
