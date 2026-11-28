# Live versions that differ from the repo copy

Each folder here is EXACTLY what runs on the LoadQ/Kolis project (`kzjptcpjpwlxfofzhyku`) for a
function whose copy in `supabase/functions/` (Kolis or LoadQ) had drifted from the deployed one
when the shared secret was moved to the `KOLIS_SHARED_SECRET` env (2026-11-28). The repo copies were
not overwritten because they may hold newer, undeployed work. Reconcile each one (pick the right
version, keep the env read) and then delete the folder here.
