# Agriculture Maintenance Log (standalone)

Spanish voice/text maintenance logs from workers → clarifying questions → structured English records for ranch/farm managers. Worker view (Spanish, name + PIN) and manager dashboard (English, PIN) in one installable PWA. Clarifying questions and the review summary can be read aloud in Spanish one at a time, only when the worker taps that item's Escuchar button (browser text-to-speech, with stop); nothing auto-reads. closed questions also offer tap choices alongside voice/type answers. UI is black/grey with red accents.

**Stack:** Next.js (App Router) · Supabase (Postgres) · Groq free tier (Whisper transcription + Llama analysis; OpenAI optional fallback) · Vercel hosting · GitHub for code.

**Two modes (decided server-side by `/api/session`):**
- **Supabase mode** (`NEXT_PUBLIC_SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` set): real shared database. Worker/manager PIN login is verified on the server against scrypt hashes and sets a signed, httpOnly session cookie (12h). Every read/write goes through authenticated API routes using the service-role key; tables have RLS enabled with no public policies, and the browser never sees the service key or any PIN hash. 5 wrong PINs lock that login for 15 minutes.
- **Demo mode** (Supabase env absent): clearly labeled in the UI; data lives in that browser's localStorage only and is not shared between devices. Rule-based analyzer unless `GROQ_API_KEY` (free) or `OPENAI_API_KEY` is set.

## Step-by-step setup

### 1. GitHub (own the code)
1. Create a free account at github.com (if needed) → **New repository** → name it `ag-maintenance-log` → Private is fine.
2. From this folder:
   ```bash
   git init && git add . && git commit -m "Agriculture maintenance log pilot"
   git branch -M main
   git remote add origin https://github.com/<your-username>/ag-maintenance-log.git
   git push -u origin main
   ```

### 2. Supabase (database)
1. Create a free project at supabase.com (pick a region near California, e.g. US West).
2. **SQL Editor → New query** → paste all of `supabase/schema.sql` → **Run**. This creates `workers`, `equipment`, `logs` with row-level security locked down (no public access).
3. **Project Settings → API**: copy the **Project URL** and **service_role key** (keep service_role secret — server only; the anon key is not used by the browser).

### 3. AI provider — Groq free tier (voice + translation + clarifying questions)
1. Create a free account at **console.groq.com** → **API Keys → Create API Key**. No paid plan needed for the pilot free tier.
2. Set `GROQ_API_KEY` in Vercel (step 4). Transcription uses `whisper-large-v3-turbo`; analysis/translation uses `openai/gpt-oss-120b` with `openai/gpt-oss-20b` fallback (llama-3.3-70b-versatile was shut down by Groq 2026-08-16; override with `GROQ_TRANSCRIBE_MODEL` / `GROQ_ANALYZE_MODEL` / `GROQ_ANALYZE_FALLBACK_MODEL`). If AI analysis fails, the UI shows the provider error instead of silently using demo mode.
3. Optional fallback: `OPENAI_API_KEY` (platform.openai.com) is used only if Groq is absent/failing. With neither key, analysis is the labeled rule-based demo and iOS voice shows an honest "needs setup" notice (typing/chips still work).
4. Keys are only used in server routes (`src/app/api/analyze`, `src/app/api/transcribe`) — never shipped to the browser.

### 4. Vercel (hosting + shareable link)
1. Create a free account at vercel.com → **Add New → Project** → import the GitHub repo.
2. Framework preset: **Next.js** (auto-detected). Root directory: this folder if the repo root differs.
3. **Environment Variables** — add all of these (see `.env.example`):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY` (secret)
   - `SESSION_SECRET` (secret, long random value; signs session cookies)
   - optional `MANAGER_SETUP_CODE` (secret; if set, first-time manager PIN creation requires it — recommended so a stranger who finds the link first can't claim the manager PIN)
   - `GROQ_API_KEY` (secret, free tier — primary AI provider)
   - optional: `GROQ_ANALYZE_MODEL`, `GROQ_TRANSCRIBE_MODEL`
   - optional fallback: `OPENAI_API_KEY`, `OPENAI_ANALYZE_MODEL`, `OPENAI_TRANSCRIBE_MODEL`
4. **Deploy**. You get a real HTTPS URL like `ag-maintenance-log.vercel.app` — this is the link workers open. HTTPS is what makes the microphone and Add to Home Screen work.
5. Every `git push` to `main` auto-deploys.

### 5. First use
1. Open the link → **Manager** → create your manager PIN.
2. Enroll each worker (name + PIN) in the dashboard.
3. Workers open the same link in **Safari (iPhone) / Chrome (Android)** → Share/Menu → **Add to Home Screen** → tap **Trabajador** → name + PIN → big mic button.
4. Test a vague log ("el tractor no arranca") — a generic type is not an identity, so it must ask which unit exactly (unit number or serial, with known tractors as tap chips) and which ranch (known ranches as chips, or "Sin rancho"), and it will not save until both are settled.

## Local development
```bash
npm install
cp .env.example .env.local   # fill in keys, or leave blank for demo mode
npm run dev                  # http://localhost:3000
npm run build                # production build check
```

## How it works
- `src/app/page.tsx` — role picker, worker flow (Nuevo registro / Buscar historial / Mis registros), manager dashboard (alerts, upcoming maintenance, worker enrollment, equipment, CSV). Talks only to `/api/*`; localStorage is used solely in labeled demo mode.
- `src/lib/server.ts` — server-only: Supabase service-role client (fetch cache disabled so reads are never stale), scrypt PIN hashing, HMAC-signed session cookie, login lockout, row mapping/validation.
- API routes (all require a session in Supabase mode; manager-only where noted):
  - `GET /api/session` — mode (supabase/demo), current session, whether manager PIN exists.
  - `POST /api/auth/login` / `POST /api/auth/logout` — worker name+PIN or manager PIN (first run creates it).
  - `GET/POST /api/logs` — list/search/filter (`q`, `filter=all|mine|open|urgent|follow`), create (equipment deduped by normalized name — "Tractor 3" = "tractor #3" = "Bomba dos" — and auto-created/refreshed; `loggedBy` comes from the session, never the client).
  - `PATCH/DELETE /api/logs/[id]` — status updates / delete (manager).
  - `GET/POST /api/equipment` (POST dedupes, returns `deduplicated:true`), `PATCH/DELETE /api/equipment/[id]` (rename colliding with another machine → 409), `POST /api/equipment/merge` (move logs to kept record, delete duplicate). Writes manager-only.
  - `PATCH /api/logs/[id]` — manager edits any log fields from the detail view; equipment renames re-run dedupe. Status changes (Mark done/Reopen) live only in log detail, not list rows.
  - `GET/POST /api/workers`, `PATCH/DELETE /api/workers/[id]` (manager; PIN reset/deactivate; hashes never returned).
  - `GET /api/alerts` — urgent/unsafe open logs, follow-ups due, and maintenance due within 7 days or 25 engine-hours, with counts.
- `src/app/api/analyze/route.ts` — GPT structured extraction + translation + clarifying questions (login required in Supabase mode, so the OpenAI key can't be abused anonymously); falls back to `src/lib/demoAnalyze.ts` without a key. Known equipment is passed in (database list in Supabase mode, client list in demo) for identity matching and tap chips.
- `src/lib/equipmentIdentity.ts` — equipment identity guardrail shared by demo/OpenAI analysis, the client save gate, and `POST /api/logs` (422 when incomplete): generic equipment ("tractor") triggers Spanish which-unit/serial + which-ranch questions with known-record chips; save requires a matched record or a name with a unit identifier/serial, plus a known ranch or explicit "Sin rancho".
- `src/lib/micToggle.ts` — microphone toggle controller: tap while listening always stops recognition (abort + stop, handlers detached, state reset synchronously, late events ignored via generation guard), visible ⏹ stop state, 60s auto-stop timeout.
- `src/app/api/transcribe/route.ts` — Whisper Spanish transcription (Groq `whisper-large-v3-turbo` first, OpenAI fallback); MediaRecorder capture is primary on iOS/standalone PWA, browser dictation elsewhere.
- `src/lib/aiProvider.ts` — provider order Groq → OpenAI → demo; `src/lib/audioRecorder.ts` — iOS/PWA recording controller; `src/lib/micToggle.ts` — browser dictation toggle.
- `supabase/schema.sql` — `workers`, `equipment` (incl. `serial_number`), `logs`, `app_settings` (manager PIN hash), `login_attempts`; RLS on, no public policies. Existing databases: re-run the file (or just the `alter table equipment add column if not exists serial_number …` migration) in the SQL Editor; code retries without the column until then, and a generic name + serial is canonicalized as e.g. "Tractor (Serie ABC123)" so identity is never lost.
- `public/manifest.webmanifest` + icons — PWA install.

## Production hardening (before real crews rely on it)
Done: authenticated server routes for login/logs/equipment/workers/alerts, scrypt-hashed PINs, signed session cookie, login lockout, RLS locked down.
Still to do:
1. Set `MANAGER_SETUP_CODE` (and create the manager PIN immediately after first deploy) so nobody else can claim it.
2. Multi-operation support: add an `operations` table + `operation_id` on workers/equipment/logs so different ranches' data is isolated (today: one operation per deployment; ranch name is stored on equipment/logs).
3. Push/SMS alerts for upcoming maintenance (e.g. Twilio) + a daily cron (Vercel Cron) checking `/api/alerts`-style due dates/engine hours.
4. Offline queue for field use with no signal (service worker + sync on reconnect).
5. Eval set: 20–30 realistic Spanish logs scored for equipment/problem/urgency/hours extraction accuracy.
