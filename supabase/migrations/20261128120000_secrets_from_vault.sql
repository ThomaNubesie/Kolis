-- ============================================================================
-- Secrets out of cron commands and DB functions — 2026-11-28 (audit follow-up). APPLIED.
--
-- * The shared x-kolis-secret was a literal in 8 cron jobs and 6 DB functions (and 28 edge
--   functions). It now lives in vault as `kolis_shared_secret` (DB side) and in the edge env as
--   KOLIS_SHARED_SECRET (functions). SAME value as before — Stage 1, no behaviour change.
--   Rotating = update both (vault.update_secret + `supabase secrets set`) at the same time.
-- * Cron 1 (queue-close-watchdog) carried a plain-text sb_secret_ service key; it now sends the
--   vault `edge_service_key`.
-- * Cron 5 (kolis-webhook-dispatch) sent no x-kolis-cron header and had answered 403 every minute
--   since at least 2026-11-28 03:00; it now sends vault `kolis_cron_key`. The 10 deliveries that
--   failed between 2026-06-15 and 2026-07-10 stay 'failed' (only 'pending' is claimed).
-- The vault secret itself was created out-of-band (value not committed).
-- ============================================================================
select cron.alter_job(1, command := $cmd$
    select net.http_post(
      url :=
  'https://kzjptcpjpwlxfofzhyku.functions.supabase.co/queue-close-watchdog',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'edge_service_key')
      )
    ) as request_id;
    $cmd$);

select cron.alter_job(12, command := $cmd$
  select net.http_post(
    url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/kolis-payment-sync',
    headers := jsonb_build_object('Content-Type','application/json','x-kolis-secret',(select decrypted_secret from vault.decrypted_secrets where name = 'kolis_shared_secret')),
    body := '{}'::jsonb
  );
$cmd$);

select cron.alter_job(18, command := $cmd$
  select net.http_post(
    url := 'https://kzjptcpjpwlxfofzhyku.functions.supabase.co/loadq-ride-cascade',
    headers := ('{"Content-Type":"application/json"}'::jsonb || jsonb_build_object('x-kolis-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'kolis_shared_secret'))),
    body := '{}'::jsonb
  );
$cmd$);

select cron.alter_job(22, command := $cmd$
  select net.http_post(
    url := 'https://kzjptcpjpwlxfofzhyku.functions.supabase.co/loadq-seat-open-notify',
    headers := ('{"Content-Type":"application/json"}'::jsonb || jsonb_build_object('x-kolis-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'kolis_shared_secret'))),
    body := '{}'::jsonb
  );
$cmd$);

select cron.alter_job(27, command := $cmd$
  select net.http_post(
    url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-fb-post',
    headers := jsonb_build_object('Content-Type','application/json',
                                  'x-kolis-secret',(select decrypted_secret from vault.decrypted_secrets where name = 'kolis_shared_secret')),
    body := jsonb_build_object('action','post_boards','flyer',true));
$cmd$);

select cron.alter_job(28, command := $cmd$
  select net.http_post(
    url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-fb-post',
    headers := jsonb_build_object('Content-Type','application/json',
                                  'x-kolis-secret',(select decrypted_secret from vault.decrypted_secrets where name = 'kolis_shared_secret')),
    body := jsonb_build_object('action','post_boards','flyer',true));
$cmd$);

select cron.alter_job(30, command := $cmd$
  -- Today's flyer, claimed and stamped in one statement so the rotation cannot post without
  -- recording that it did. A NULL body would make net.http_post fail noisily rather than post
  -- something wrong, but the guard keeps it from being attempted at all.
  with body as (select loadq_flyer_claim_today() as b)
  select net.http_post(
    url     := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-fb-post',
    headers := jsonb_build_object('Content-Type','application/json',
                                  'x-kolis-secret',(select decrypted_secret from vault.decrypted_secrets where name = 'kolis_shared_secret')),
    body    := body.b)
  from body where body.b is not null;
  $cmd$);

select cron.alter_job(26, command := $cmd$
  select net.http_post(
    url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-fb-post',
    headers := jsonb_build_object('Content-Type','application/json',
                                  'x-kolis-secret',(select decrypted_secret from vault.decrypted_secrets where name = 'kolis_shared_secret')),
    body := jsonb_build_object('action','post_boards','flyer',true));
$cmd$);

select cron.alter_job(41, command := $cmd$
  select net.http_post(
    url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/kolis-fb-post',
    headers := jsonb_build_object('Content-Type','application/json','x-kolis-secret',(select decrypted_secret from vault.decrypted_secrets where name = 'kolis_shared_secret')),
    body := jsonb_build_object('action','post'),
    timeout_milliseconds := 50000
  );
$cmd$);

CREATE OR REPLACE FUNCTION public._loadq_notify_scheduled(p_request uuid, p_event text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform net.http_post(
    url := 'https://kzjptcpjpwlxfofzhyku.functions.supabase.co/loadq-scheduled-notify',
    headers := jsonb_build_object('Content-Type','application/json','x-kolis-secret',(select decrypted_secret from vault.decrypted_secrets where name = 'kolis_shared_secret')),
    body := jsonb_build_object('request_id', p_request, 'event', p_event)
  );
exception when others then null; -- never block the transaction on comms
end $function$;

CREATE OR REPLACE FUNCTION public.kolis_event_card_sweep()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'net'
AS $function$
declare r record; v_req bigint; n int := 0;
begin
  for r in
    select e.id, e.parcel_id, e.kind
      from public.kolis_parcel_events e
     where e.card_sent_at is null and e.shared_at is null
       and e.created_at > now() - interval '24 hours'
       and (e.kind = 'checkpoint'
            or e.photo_url is not null
            or (e.kind = 'picked_up' and e.created_at < now() - interval '5 minutes')
            or (e.kind = 'delivered' and e.created_at < now() - interval '10 minutes'))
       and not exists (select 1 from public.kolis_notifications n
                        where n.parcel_id = e.parcel_id and n.kind = 'ev:' || e.id::text)
     order by e.created_at
     limit 20
  loop
    select net.http_post(
      url     := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/kolis-notify-recipient',
      headers := jsonb_build_object('Content-Type','application/json','x-kolis-secret',(select decrypted_secret from vault.decrypted_secrets where name = 'kolis_shared_secret')),
      body    := jsonb_build_object('parcel_id', r.parcel_id, 'event_id', r.id,
                                    'status', case r.kind when 'checkpoint' then 'in_transit' else r.kind end)) into v_req;
    insert into public.kolis_notifications(parcel_id, kind, request_id, state, attempts, last_attempt_at)
      values (r.parcel_id, 'ev:' || r.id::text, v_req, 'inflight', 1, now())
      on conflict (parcel_id, kind) do nothing;
    update public.kolis_parcel_events set card_sent_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.kolis_courier_request_handover(p_id uuid, p_lat double precision DEFAULT NULL::double precision, p_lng double precision DEFAULT NULL::double precision)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'net'
AS $function$
declare v_p record; v_h record; v_dist integer;
begin
  select id, status, pickup_lat, pickup_lng into v_p from public.kolis_parcels
   where id = p_id and driver_id = public.kolis_courier_self();
  if v_p.id is null then return jsonb_build_object('error', 'not_your_parcel'); end if;
  if v_p.status not in ('matched', 'dispatched', 'received_at_hub') then return jsonb_build_object('error', 'bad_status'); end if;
  v_dist := round(public.kolis_distance_m(p_lat, p_lng, v_p.pickup_lat, v_p.pickup_lng));

  update public.kolis_handovers set status = 'expired' where parcel_id = p_id and status = 'pending';
  insert into public.kolis_handovers (parcel_id, courier_id, distance_m)
  values (p_id, public.kolis_courier_self(), v_dist) returning * into v_h;

  perform net.http_post(
    url     := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/kolis-notify-recipient',
    headers := jsonb_build_object('Content-Type','application/json','x-kolis-secret',(select decrypted_secret from vault.decrypted_secrets where name = 'kolis_shared_secret')),
    body    := jsonb_build_object('parcel_id', p_id, 'status', 'handover', 'handover_token', v_h.token));
  return jsonb_build_object('id', v_h.id, 'status', v_h.status, 'expires_at', v_h.expires_at, 'distance_m', v_dist);
end $function$;

CREATE OR REPLACE FUNCTION public.kolis_notify_recipient_created_trg()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'net'
AS $function$
begin
  if NEW.billing_mode is distinct from 'card'
     and (NEW.recipient_email is not null or NEW.recipient_phone is not null) then
    perform net.http_post(
      url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/kolis-notify-recipient',
      headers := jsonb_build_object('Content-Type','application/json','x-kolis-secret',(select decrypted_secret from vault.decrypted_secrets where name = 'kolis_shared_secret')),
      body := jsonb_build_object('parcel_id', NEW.id, 'status', 'created')
    );
  end if;
  return NEW;
end $function$;

CREATE OR REPLACE FUNCTION public.kolis_notify_recipient_trg()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'net'
AS $function$
declare v_url text := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/kolis-notify-recipient';
        v_hdr jsonb := jsonb_build_object('Content-Type','application/json','x-kolis-secret',(select decrypted_secret from vault.decrypted_secrets where name = 'kolis_shared_secret'));
        kinds text[] := '{}'; k text; v_req bigint;
begin
  if TG_OP = 'UPDATE' and NEW.status is distinct from OLD.status and NEW.status = 'matched' then
    kinds := array['incoming','pickup'];
  end if;
  foreach k in array kinds loop
    select net.http_post(url:=v_url, headers:=v_hdr, body:=jsonb_build_object('parcel_id',NEW.id,'status',k)) into v_req;
    insert into public.kolis_notifications(parcel_id, kind, request_id, state, attempts, last_attempt_at)
      values (NEW.id, k, v_req, 'inflight', 1, now())
      on conflict (parcel_id, kind) do update set request_id=excluded.request_id, state='inflight',
        attempts = public.kolis_notifications.attempts + 1, last_attempt_at = now();
  end loop;
  return NEW;
end $function$;

CREATE OR REPLACE FUNCTION public.kolis_notify_drain()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'net'
AS $function$
declare r record; v_code int; v_req bigint; conf int:=0; retried int:=0; dead int:=0;
        v_url text := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/kolis-notify-recipient';
        v_hdr jsonb := jsonb_build_object('Content-Type','application/json','x-kolis-secret',(select decrypted_secret from vault.decrypted_secrets where name = 'kolis_shared_secret'));
begin
  -- 1) confirm inflight
  for r in select * from public.kolis_notifications where state='inflight' loop
    select status_code into v_code from net._http_response where id = r.request_id;
    if v_code is not null and v_code between 200 and 299 then
      update public.kolis_notifications set state='sent', sent_at=now(), last_error=null where id=r.id; conf:=conf+1;
    elsif v_code is not null then
      update public.kolis_notifications set state='pending', last_error='http '||v_code where id=r.id;
    elsif r.last_attempt_at < now() - interval '2 minutes' then
      update public.kolis_notifications set state='pending', last_error='no_response' where id=r.id;
    end if;
  end loop;
  -- 2) retry pending
  for r in select * from public.kolis_notifications where state='pending' and attempts < 6 order by created_at limit 40 loop
    select net.http_post(url:=v_url, headers:=v_hdr, body:=jsonb_build_object('parcel_id',r.parcel_id,'status',r.kind)) into v_req;
    update public.kolis_notifications set request_id=v_req, state='inflight', attempts=attempts+1, last_attempt_at=now() where id=r.id; retried:=retried+1;
  end loop;
  -- 3) give up
  update public.kolis_notifications set state='dead' where state='pending' and attempts>=6;
  get diagnostics dead = row_count;
  return jsonb_build_object('confirmed',conf,'retried',retried,'dead',dead);
end; $function$;

select cron.alter_job(5, command := $c$
  select net.http_post(
    url := 'https://kzjptcpjpwlxfofzhyku.functions.supabase.co/kolis-webhook-dispatch',
    headers := jsonb_build_object('Content-Type','application/json','x-kolis-cron',
               (select decrypted_secret from vault.decrypted_secrets where name = 'kolis_cron_key')),
    body := '{}'::jsonb)
$c$);
