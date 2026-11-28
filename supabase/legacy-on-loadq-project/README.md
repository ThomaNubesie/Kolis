# Quorly functions still deployed on the LoadQ/Kolis project

`cf-ai` and `cf-send-pdf` in `supabase/functions/` are the CURRENT Quorly versions, deployed to
Quorly's own project. Older copies are still deployed on the LoadQ/Kolis project
(`kzjptcpjpwlxfofzhyku`) and are reachable as a fallback when the Quorly env vars are missing.
The files here are exactly what runs there (patched in the 2026-11-27 security audit: member check
and prompt-input allowlist on cf-ai; max 10 recipients and escaped form name on cf-send-pdf).

Deploy from THIS folder's copy, never from `supabase/functions/`, to that project — or retire them.
