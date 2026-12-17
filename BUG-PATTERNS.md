# Bug patterns — carry these to every app

Not a changelog. A changelog says what changed; this says **what kind of mistake it was**, so the
same shape can be spotted in ConcordXpress, Kolis, Quorly and whatever comes next.

Each entry: the pattern, what it actually cost here, and how to catch it.

---

## 1. Success is reported at every layer while the thing never happens

The most expensive pattern in this codebase. Five separate instances.

**`pg_cron` says `succeeded` for an HTTP call that failed.** `net.http_post` only *queues* the
request. The job log records that the SQL ran, not that the call was accepted. The Facebook board
post returned `401` every morning and the cron history was green throughout.
→ **Truth lives in `net._http_response`**, not `cron.job_run_details`:
```sql
select status_code, created at time zone 'America/Toronto', left(content,200)
  from net._http_response where created > now() - interval '2 hours' order by created desc;
```

**An unknown action fell through to a valid default.** The noon cron always sent
`action: "post_flyer"`; the function never implemented it. Unknown actions fell through to the
plain text post, which published the *queue summary* instead of the flyer — and returned `200`
with a real post id. A wrong action name is indistinguishable from a working one when the
fall-through is itself a valid operation.
→ **Every dispatcher needs a final `else` that errors.** Never let an unrecognised action land on
a default that does something.

**Our own log recording an id is not evidence the thing is visible.** Added an action that asks
the platform what it actually shows (`published`, `hidden`, `privacy`, `permalink`).
→ For anything published externally, **have a way to read back what the outside world sees.**

**A deploy went "ready" having shipped zero functions.** Netlify reported success; every route
502'd. Function size is the health signal: ~8 MB is a real Next build, 436 KB is a stub.

**Green is not evidence.** Verify the artefact, not the exit code.

---

## 2. The failure path is more durable than the success path

`ImageResponse` stamps og-image routes `immutable, max-age=31536000`. The populated branch
overrode it to two hours; the **empty-state branch returned the response directly** and kept the
default. So the failure case cached for **a year** and the success case for two hours. One
momentary empty read froze a live board permanently — Ottawa showed "no cars" through a morning
with eight in the line.

→ **Audit cache headers on error and empty branches specifically.** A transient failure must never
outlive the condition that caused it. Empty/error states should be `no-store`.

Related: the poisoning read was *my own deploy-verification curl at 1 a.m.*, when the line really
was empty. **Verification can create the bug it is checking for.**

---

## 3. Our problem recorded against the user's record

An unfunded API account made the document reader mark **drivers' documents** as `error`. A clean
licence would have landed in the review queue with a note about our billing.

→ **Classify failures by whose problem they are.** Infrastructure failures (401/403/429/5xx,
billing, quota) must abort the batch and leave records untouched — not annotate them. Only
failures *about the record* may be written to the record.

---

## 4. A state that belongs to no queue

Documents marked `error` were excluded from the machine queue (`machine_status is null`) *and*
the human queue (`in ('pass','uncertain')`). Stranded, pending, invisible to both, forever.

→ After adding a status value, **enumerate every query that filters on that column** and confirm
the new value lands somewhere. A status with no reader is a leak.

---

## 5. A state that belongs to no screen

Unpaid pickup quotes appeared on no operator view at all — the rider saw their own, a driver saw
runs, and runs only exist after payment. A real customer with a real phone number was invisible
until he phoned.

→ **Every state a record can occupy needs somewhere a human can see it.** Especially the states
where money is owed.

---

## 6. Trusting a client-supplied identifier

`passenger_id: b.passenger_id || null` — straight from the request body, stored unvalidated, with
**no foreign key** to object. A deleted account left a live $20.22 booking pointing at an id that
existed nowhere.

→ **Foreign keys on every id column, always.** `ON DELETE SET NULL` for transaction records —
deleting a person must never delete the record of a transaction they were part of.
→ Derive identity **server-side from the caller's token**, never from the body.

---

## 7. A delete routine that predates half the tables

`delete_my_account` cleared trips, messages, vehicles, driver and passenger rows — and had never
been updated for `loadq_pickup_requests`. The booking survived its own customer.

→ **When you add a table holding user data, open the delete routine the same day.** Keep a list
of tables that reference a user; make deletion cover it or explicitly decide it shouldn't.

---

## 8. A trusted-caller bypass placed above *all* checks instead of the soft ones

`queue_entries_require_eligible` let admins, list writers and anything without a JWT through
**before it looked at the driver**. The bypass existed so a list writer could queue an *unverified*
driver — but it sat above every check, so it carried `blocked` with it. A driver blocked for
threatening someone could still be put in a line.

→ **Order checks by whether they may be bypassed.** Absolute conditions (blocked, banned, legally
barred) go first and apply to everyone. Administrative conditions come after the bypass.

---

## 9. Silent-nothing query constructs

**PostgREST embeds.** `drivers!inner(full_name, phone)` returned zero rows with no error. Every
document send-back would have failed with `no_phone` — the driver would never learn their document
was refused. Silence is the worst failure mode: rejection that never arrives looks like nothing
happening.
→ Two plain queries beat one clever embed. If an embed returns empty, **check it returns anything
at all** before trusting it.

**Codes from the wrong taxonomy.** NAICS codes truncated to four digits and typed into a form
wanting Québec **CAE** codes. `4921` = *Distribution de gaz*. It would have registered a transport
company as a gas utility, silently, because the field accepts any 4 digits.
→ **Never truncate an identifier from one system to fit another's field width.** Use the target
system's own lookup.

---

## 10. Derived label reads the wrong field

The pickup reminder built its itinerary from `destination_region` — the *onward* region — instead
of the actual leg (`pickup_address` → `drop_zone_id`). A rider collected in Gatineau and dropped in
Ottawa was told his trip was "vers Montreal": a journey nobody was selling him, hiding the one he
was being asked to pay for.

→ When a record holds several locations, **name the field for the leg it describes**, and check
which one a user-facing string actually reads.

---

## 11. Renaming parents without renumbering children

Removing Article 8 and renumbering the headings 9–15 → 8–14 left every **sub-clause** carrying its
old parent number: Article 8 contained clauses `9.1, 9.2, 9.3`. Cross-references were updated;
sub-numbering wasn't.

→ After any renumbering, **enumerate every derived identifier** — sub-clauses, cross-references,
anchors, file names — not just the headings.

---

## 12. A bounding box that swallows its neighbour

Detecting the extent of `COVOITURAGE` in a flyer caught the **accent of MONTRÉAL below it** as part
of the same word. Repainting destroyed the accent, and the replacement text sat 49 px too low.
One wrong boundary produced two visible defects.

→ When deriving a region from content, **verify the region's edges against what's adjacent**.

---

## 13. Text search cannot read pictures

Reported "carpool eradicated" after sweeping code, database and cron. The word survived in **PNG
artwork** — including a flyer scheduled to publish that afternoon reading `COVOITURAGE INTERURBAIN`.

→ A terminology sweep must cover **images, PDFs, app-store copy, social profiles, email
letterheads and anything rendered rather than stored as text.** Grep proves nothing about them.

---

## 14. Configuration silently reset by a redeploy

`supabase functions deploy` **defaults `verify_jwt` to true** and does not read the function's
current setting. Redeploying anything originally shipped with `--no-verify-jwt` silently turns JWT
verification back on. Broke the Facebook poster; would have killed the letter to the City.

→ **Always pass `--no-verify-jwt` for cron-called functions, every time, even for a comment change.**
→ Better: have the cron send an `Authorization` header anyway, so it survives a forgetful redeploy.
→ After redeploying anything cron-driven, **call it exactly as the cron does** and check it answers.

---

## 15. A flag computed from a standard nobody meets

`loadq_driver_docs_complete()` required all seven by-law documents. Four of the seven had **zero**
approvals fleet-wide. Any recompute of `drivers.verified` would have flipped **127 of 127** drivers
to unverified — and `loadq_doc_certify` recomputed on every certification. Approving one licence
would have taken that driver off the road.

→ When tightening a requirement, **measure the population against it before wiring it to a gate.**
→ Phase it: `verified := verified OR complete` during grace, `verified := complete` after. Promote
only, until the deadline.

---

## 16. Environment traps that look like other problems

- **`auth.uid()` is NULL under the service role.** RPCs gated on an admin check return `forbidden`
  when called from an edge function. Use a `..._is_admin_or_service()` helper.
- **"Credit balance too low" while `/v1/models` returns 200** — the key is fine; the money went to
  a different *product* (Claude subscription top-up ≠ API credits).
- **Images over 8000 px are refused by the API.** Phone cameras clear that routinely. Resize on the
  way out — cheaper in tokens too.
- **Icons that type-check but don't exist at runtime.** `FileSignature`, `Fingerprint` aren't in the
  installed lucide. Check `node_modules/.../icons/` before importing.
- **Netlify CLI resolves `publish` from the working directory**, not `base` in netlify.toml. Run it
  from the app directory or it ships a stub.
- **Non-ASCII drift.** A Cyrillic word once slipped into a SQL comment. Scan before committing:
  `LC_ALL=C grep -n '[^\x00-\x7F]' file`

---

## 17. Layout faults that hide content

- **No `box-sizing: border-box`** — a fixed-height element plus padding pushed the footer 88 px
  below the clip. Content was there; nothing showed it.
- **Override placed before the rule it must beat** — a render harness prepended `body{margin:0}`
  ahead of the page's own `body{padding:...}`, so the page won and the capture was cropped.
- **Emoji colour cannot be controlled.** 🍁 is orange in every emoji font — invisible on a red pill.
  Draw flags and marks in CSS or SVG when colour matters.
- **Brand colour derived from the wrong background.** `Wordmark` computed ink from `Colors.bg`
  while the screen painted its own dark surface, so "Load" would have rendered dark-on-black. Let
  components take the background they're actually on.

---

## 18. Working practice that caught most of this

- **Rolled-back `DO` blocks** to test destructive behaviour against production data:
  do the thing, `raise exception` with the result, everything reverts.
- **Prove the negative.** After adding a guard, attempt the forbidden action and confirm refusal.
- **Read back what shipped** — render the PNG and look at it, fetch the URL and check the bytes,
  ask the platform what it displays.
- **Measure before enforcing.** Count the affected population before wiring a rule to a gate.
- **Deploy draft-first**, verify framework and artefact size, then promote.

---

## 19. Cancelling the timer is not cancelling the request

The address autocomplete debounced with `setTimeout` and cleared it in the effect cleanup. But
once the debounce had fired and the handler was `await`ing Google, **cleanup could no longer stop
it**. Tapping a suggestion cleared the list, then the in-flight response returned and reopened it —
showing the address the rider had just chosen, sitting under the now-filled field.

→ **Give every async lookup a ticket and discard stale replies.** `const mine = ++seq.current` before
the call, `if (mine !== seq.current) return` after it. Clearing a timer only helps before it fires.

Second fault in the same function: a `skip` flag set before `onChangeText`, to suppress the search
that the change would trigger. When the resolved address happened to equal the text already there,
the value didn't change, the effect never ran, the flag was never consumed — and it silently
swallowed the rider's next keystroke.

→ **A flag consumed by a side effect must only be set when that side effect will certainly happen.**
Guard it: `if (next !== current) skip.current = true`.

---

## 20. The same fix applied to one sibling and not the other

`PassengerBottomNav` already added `insets.bottom` to its padding. `BottomNav` — the driver's — did
not, so the phone's system navigation bar sat over it. One component was fixed when the bug was
found; its twin was never opened.

→ **When fixing a component, grep for its siblings.** Anything matching `*BottomNav*`, `*Header*`,
`*Card*` is a candidate for the identical defect.

---

## 21. Two doors into the same room

The passenger board had "Request a ride" as a prominent button and "Can't reach a loading point?"
as a grey link. Both ran `router.push("/(passenger)/pickup-options")`. Riders reasonably read two
different weights and two different labels as two different services.

→ **One entry point per destination.** If two controls navigate to the same screen, either merge
them or make each go somewhere that matches its label.

---

## 22. Asking for what you already have

Door-to-door booking asked eight questions before quoting. Three weren't new information:
**destination city** (already inside the drop-off address, which the autocomplete resolves with a
postal code), **preferred time** (asked immediately after a time block — the same question twice),
and **seat count** (meaningless for a whole-car booking).

→ **Before adding a field, check whether an answer already on the screen contains it.** Derive and
confirm — "✓ Destination: Montréal — taken from the address" — instead of asking again. Two fields
asking the same thing will eventually disagree, and then neither can be trusted.

---

## 23. The keyboard covers the button that dismisses the keyboard

A bottom sheet with one text field looks finished on the simulator you built it on, because the
simulator is tall and the keyboard is short. Four independent defects hide in the same twenty
lines, and each one alone is enough to make the sheet unusable:

- **`behavior={Platform.OS === "ios" ? "padding" : undefined}`** — correct for a full-screen
  ScrollView, wrong for a sheet. On Android `undefined` lifts nothing at all. Sheets need
  `"height"` there.
- **A `keyboardVerticalOffset` copied from a sibling screen.** Non-modal screens want
  `insets.top`; inside a `<Modal>` the view already starts at the screen top, so the same value
  pushes the content up by the height of the status bar for no reason. Modals want `0`.
- **A `ScrollView` whose parent has no `maxHeight`.** An unbounded ScrollView measures to its
  content, so it is a ScrollView that cannot scroll — it looks right in review and the submit
  button is still off-screen. The scroll only becomes real with `maxHeight: "82%"` on the sheet.
- **A sheet nested inside a full-screen `Pressable` dim.** With the keyboard up, the first tap
  anywhere is consumed dismissing it, so the submit button appears dead — the user taps it twice
  and reports that the button does nothing. `keyboardShouldPersistTaps="handled"` is what lets
  that first tap through.

→ **Test every text field on the shortest screen you support, with the keyboard open, on both
platforms.** The question is never "is there a KeyboardAvoidingView" — it is "can I reach the
submit button and does one tap press it". A `KeyboardAvoidingView` that is present and misconfigured
reads as handled in every code review.

---

## 24. One publish, one runtime, and a success message either way

LoadQ's `app.json` sets `runtimeVersion: { policy: "appVersion" }`. An OTA update is therefore only
offered to installs whose app version matches the version in `app.json` at publish time. Drivers are
never all on one build — some updated from the store, some did not — so a single
`eas update --branch production` reaches **one** of those populations and silently skips the other.

What makes it a trap rather than a nuisance: **the publish that reaches nobody looks exactly like the
publish that reaches everybody.** `✔ Published!` prints, an update group ID is minted, the dashboard
shows a healthy entry. Nothing anywhere says "0 devices match this runtime". The only tell is the
`Runtime version` line in the output, and you have to already know what to compare it against.

The history of the channel is the evidence: every release worth shipping appears **twice** in
`eas update:list`, once per live runtime. A release that appears once was half-shipped.

→ **Publish once per live runtime, and read the runtime line, not the checkmark.**
```
eas update:list --branch production --limit 8   # which runtimes are actually being served
eas build:list --limit 6                        # which app versions exist as builds
```
Then publish at the current version, temporarily set `app.json`'s `version` to the older live one,
publish again, and revert. Confirm the revert with `git status` — a version bump left behind silently
mislabels the next build.

→ **The general shape:** when a delivery mechanism targets a cohort, "success" means "accepted for
the cohort I named", never "reached the users I meant". The same reasoning as #1 — ask what the
success message is actually a statement about, and find the thing that counts recipients.

---

## 25. A pinned `search_path` that excludes the schema the function reaches

`SECURITY DEFINER` functions must pin `search_path` so a caller can't shadow a table, so they all
carry `set search_path = 'public'`. But `loadq_raffle_ensure_round` generates the round's seed with
`gen_random_bytes()` and `digest()` — those are **pgcrypto**, and Supabase installs pgcrypto in the
**`extensions`** schema, not `public`. With `public` alone on the path the calls resolve to nothing:
`function gen_random_bytes(integer) does not exist`. The round insert threw, so **no round was ever
created** during the 6:00–7:15 window and the Morning Raffle simply wasn't there when drivers went to
play.

It stayed hidden for the feature's whole life. The only paths exercised before a real play morning
were the admin test-taps, which return a fake number and **never generate a seed**; and outside the
window `ensure_round` returns early, *before* the crypto line, so the once-a-minute cron logged
`succeeded` on every run that wasn't inside the window. The failure lived on one branch, 75 minutes a
day — and `cron.job_run_details` was green on either side of it (see #1). The only tell was the red
rows in the exact window minutes.

→ **When a function pins `search_path`, list every schema it actually calls into — `public,
extensions` — or schema-qualify the extension call (`extensions.gen_random_bytes(...)`).** The pin is
mandatory for `SECURITY DEFINER`; the trap is pinning it too narrow. pgcrypto (`gen_random_bytes`,
`digest`, `crypt`, `gen_salt`), `uuid-ossp`, `pg_trgm` all live in `extensions` on Supabase.
→ **A call that runs on only one code path, inside a time window, is proven by nothing that doesn't
hit that exact path at that exact time.** Exercise the real branch — force a round inside the window
and read it back — not the demo that skips it.
→ Same shape as #16's environment traps: it compiles, it deploys, it's green; it fails only the one
time it is finally asked to do the thing.

## 26. One person, two accounts, and every lookup keyed on the one they didn't sign in with

Drivers often hold two accounts on the shared project: **LoadQ** (signed in by email) and **Kolis**
(signed in by phone). Every courier lookup from the LoadQ app — `kolis_carrying`,
`kolis_courier_pickup`, `kolis_available_parcels` — resolves "me" as
`kp.id = auth.uid() or kp.loadq_driver_id = auth.uid()`, falling back to `auth.uid()`. Dolly's parcel
(KL-7877) was assigned to his **Kolis** profile; his `loadq_driver_id` was empty; signed into LoadQ he
was a different uuid, so the parcel was **somebody else's** and the app showed nothing. No error, no
empty-state warning — just a courier holding a parcel the system said he didn't have. A sweep found
**13 more** couriers in the same state (same phone on both accounts, never linked), each one parcel
away from the same failure.

→ **When identity can arrive through two accounts, the link between them is load-bearing — make it
automatic, not an admin chore.** Here: triggers on both `kolis_profiles` and `drivers` link by the
last 10 phone digits, only when exactly one candidate matches (a shared/recycled number must never
join two people).
→ **Audit with the join, not the symptom.** `kolis_profiles ⋈ auth.users ⋈ drivers on phone where
loadq_driver_id is null` listed every latent case in one query; waiting for the next stranded courier
would have found them one at a time.
→ Same family as #1/#24: nothing failed loudly. A lookup that silently returns *someone else's* empty
set looks exactly like a correct empty set.

## 27. Asking the OS a question it is not allowed to answer

The courier's "WhatsApp" share button checked `Linking.canOpenURL("whatsapp://…")` first and showed
"WhatsApp isn't installed" when it returned false. On iOS, `canOpenURL` returns **false for any scheme
not listed in `LSApplicationQueriesSchemes`** in Info.plist — regardless of what's installed. So it said
"not installed" on every iPhone, including ones with WhatsApp open in the next tab.

→ **Don't gate on `canOpenURL` for third-party apps. Call `openURL` and catch**, then fall back to the
app's universal link (`https://wa.me/?text=…`), which needs no declaration.
→ If you do need `canOpenURL`, declare the scheme (`ios.infoPlist.LSApplicationQueriesSchemes`) — a native
change, so it only arrives with a store build; the try/catch ships OTA today.
→ Grep for `canOpenURL` in every Expo app (LoadQ, ConcordXpress, Kolis) — same shape everywhere.

## 28. A device-local copy of server state, written on only some paths

Kolis's tab bar read the user's role from `AsyncStorage("userRole")`. The launch screen wrote it — but only
on the paths for *unfinished* accounts; a fully verified, paid account was routed into the app **before**
the write. A fresh install of a verified courier therefore fell back to the default "sender" and lost every
courier tab. Changing role in Profile updated the server but not the device copy either.

→ **The server is the source of truth; the device copy is a fast first paint.** Re-read the server value
where it's consumed (the layout), and write the cache **before** any early `return` / redirect.
→ Test the paths users actually hit: fresh install of an *existing, complete* account — not just onboarding.
→ Caught on the App Review account during the TestFlight video; fixed OTA (no rebuild) because the build
already had expo-updates.

## 29. `verify_jwt = true` lets the PUBLIC anon key in

`loadq-raffle-push` (the 05:00 / reminder raffle push + SMS) was deployed with `verify_jwt = true` and had no
check of its own. The gateway only verifies that the JWT is *signed by the project* — and the **anon key is
such a JWT**. It ships in every app bundle and on the website. So anyone could POST to the function while a
round was open and re-send the push + SMS to ~46 drivers, as often as they liked, on the Twilio bill. Found
2026-11-27 while redeploying it for a title change: an anon POST came back `200`.

→ **`verify_jwt` is authentication of the *project*, not of the *caller*.** A cron-only or staff-only function
must check the `role` claim itself (`service_role`), or a shared secret header. `loadq-raffle-card` already did.
→ Reading the claim without verifying is safe **only** behind `verify_jwt = true`; with `--no-verify-jwt`
the claim is forgeable and you need a secret instead.
→ Probe every function that sends messages or spends money with the anon key: it must answer 401.

## 30. A column guard that only runs on UPDATE

`drivers_guard_privileged` stopped users changing `is_admin`, `verified`, `blocked` and the subscription
fields — **BEFORE UPDATE only**. The table also had `drivers_insert_own` (`id = auth.uid()`) and the
`authenticated` role held INSERT on every column, so a fresh signup could simply **create** their row with
`is_admin = true`, and `is_admin` feeds `kolis_admin_role()`, refunds, forced capture and the tablet. Same
day, `kolis_profiles` had no guard at all under `kolis_profiles_self_upd`: users could set their own
`identity_verified` / `verification_fee_paid` — the gates to carrying parcels and being paid. Nobody had
used either (Thomas was still the only admin). Fixed 2026-11-27.

→ **A privileged-column guard must be `BEFORE INSERT OR UPDATE`.** On INSERT, reset the columns to what a
new row gets; on UPDATE, keep `old`.
→ An RLS self-update policy (`auth.uid() = id`) protects *whose* row, never *which columns*. Every table
with one needs a column guard or column-level grants for anything that grants privilege or money.
→ Trusted functions that must grant those columns set a transaction flag (`set_config('kolis.priv_write',
'1', true)`) the guard honours — narrower than SECURITY DEFINER alone, which still runs as the user here.
→ Test it as a real user (`set local role authenticated` + `request.jwt.claims`) and **check the test user
isn't staff** — the first run of this test picked Thomas and "passed" for the wrong reason.

## Component declared inside a render function remounts its inputs on every keystroke (2026-11-29)
**Symptom:** on the iPad the keyboard closes (or the cursor jumps) after each letter typed in a form.
**Cause:** `const Field = (props) => <input …/>` declared *inside* the page component and used as `<Field/>` — each render creates a new component type, so React unmounts/remounts the input.
**Fix:** declare it at module scope, or call it as a plain function `{Field({…})}`. Seen twice: DriverProfile, incident report. Also check the local name doesn't shadow an import (a local `Check` hid the lucide tick icon).

## Polling refresh that wipes the screen on a failed call (2026-11-29)
**Symptom:** a live list goes blank, then repopulates, "after a while".
**Cause:** `setRows(data ?? [])` — a failed/timed-out RPC (weak network, token renewal) returns null and replaces the list with nothing; more polling = more blanks.
**Fix:** on error keep the current state; number each refresh and drop answers older than the latest.

## Edge function CORS list missing x-client-info → "Failed to send a request to the Edge Function" (2026-11-29)
**Symptom:** a browser call via `supabase.functions.invoke` fails before reaching the server; server-side tests pass.
**Cause:** `Access-Control-Allow-Headers` listed authorization/apikey/content-type but supabase-js also sends `x-client-info`, so the preflight was refused. The tablet's new-driver form had never worked from a browser.
**Fix:** allow `authorization, x-client-info, apikey, content-type` (or `*`). Test browser-called functions with an OPTIONS preflight, not only server-side calls.

## Temporary "park" offset collided with an auto-heal trigger → line shuffled (LoadQ, 2026-12-17)
**Symptom:** shifting queue positions with `position + 100000` then `- 100001` left the cars at 12–17 instead of 5–10, three of them in a new order.
**Cause:** trigger `loadq_autoheal_position` pulls any waiting row with a position in [100, 1 000 000) to the end of the line (a guard against an old runaway-position bug). The offset landed in its band, so each parked row was moved to "max + 1" one by one, in update order.
**Fix:** park in the band the trigger leaves alone (`+ 1000000`, the band every renumber function already uses), then set final positions explicitly. Before any bulk position update, list the table's triggers and what bands they react to.
