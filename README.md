# Krikbuzz Live

A real-time cricket match centre built for **India AI Open · Round 2**. One always-on Node server drives a live 5-over demo match, fans out every ball over WebSockets in under a second, replays missed balls on reconnect by sequence number, and layers grounded AI commentary, Q&A, moderation and innings summaries on top of stored ball data.

**Live demo:** `demo` match · **Stack:** Node 22+ (`node:sqlite`), Express, `ws`, React + Vite, optional Redis pub/sub, Gemini / Groq.

---

## Quick start

```bash
npm install
cp .env.example .env          # local .env is auto-loaded by server/env.js; paste AI_API_KEY there
npm run build                 # builds React UI into dist/
npm start                     # http://localhost:3000  (WS on /ws)
```

`.env` is gitignored and auto-loaded locally for development. On Render/Railway, set the same variables in the dashboard instead — `.env` is not needed or committed there.

For local development with hot client reload:

```bash
npm run dev                   # server on :3000, Vite on :5173
```

Run the contract + unit suite:

```bash
npm test
```

### Environment variables

See `.env.example`. All are optional except that you **must change `ADMIN_PASSWORD` before deploying**.

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP/WS port (Render injects this) |
| `DB_PATH` | SQLite file; default `./data/krikbuzz.sqlite` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Seeded match-control admin account |
| `ADMIN_SIGNUP_CODE` | Optional server-side code needed to sign up an additional admin |
| `AI_PROVIDER` | `gemini` (default when key set) or `groq` or `none` |
| `AI_API_KEY` | LLM key. If unset, the grounded rule engine handles all AI features offline |
| `AI_MODEL` | Optional model override (`gemini-flash-lite-latest` for Gemini, `qwen/qwen3.8-27b` for Groq) |
| `REDIS_URL` | Enables multi-instance WebSocket fan-out via Redis pub/sub |
| `SIM_INTERVAL_MS` | Base delay between simulated balls (2500 ms; jitter ±200 ms, always < 3000 ms) |
| `DISABLE_SIMULATOR` | `1` disables the simulator (used by tests) |

## Test logins (seeded on first boot)

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@krikbuzz.live` | `Admin@Krikbuzz2026` |
| Fan | `fan@krikbuzz.live` | `Fan@Krikbuzz2026` |

The sign-in modal has **Demo fan** and **Match admin** quick-fill buttons. You can also create a fresh fan with `POST /api/auth/signup`. Admin-only `POST /api/matches/demo/simulate` returns `403` for fans.

## API contract

| Method & path | Auth | Notes |
| --- | --- | --- |
| `GET /api/health` | — | `{"status":"ok"}` |
| `POST /api/auth/signup` `{email,password,name}` | — | `{"token","user"}`; always creates `fan` unless `adminCode` matches |
| `POST /api/auth/login` `{email,password}` | — | `{"token","user"}`; Bearer auth on protected routes |
| `GET /api/matches` | — | Match list with live scoreboards |
| `GET /api/matches/:id/balls?since=<seq>` | — | `{"balls":[...]}` in ascending `seq` order |
| `WS /ws?matchId=<id>&since=<seq>` | — | Replays `seq > since`, then live `{type:"ball",seq,...}` |
| `POST /api/matches/:id/predictions` `{innings,over,bucket}` | Fan/Admin | `bucket` ∈ `0-5`, `6-10`, `11+`; locked once over starts |
| `GET /api/matches/:id/leaderboard` | — | Ranked by points, then scored predictions |
| `POST /api/matches/:id/chat` `{text}` | Fan/Admin | 5 msgs / 10 s; abuse → `422`; over limit → `429` |
| `POST /api/matches/:id/ask` `{question}` | — | `{"answer":"..."}` grounded in stored data |
| `POST /api/matches/:id/simulate` | **Admin** | Bowl one or more balls (`{"count":1}`) |
| `GET /api/matches/:id/state` | — | UI bootstrap: scoreboard, window, chat, summaries |
| `GET /api/matches/:id/chat?since=`, `GET /api/matches/:id/summaries`, `GET /api/me` | — / Bearer | Helper endpoints |

## Feature status

| Requirement | Status | Implementation |
| --- | --- | --- |
| M1 Auth & roles | ✅ | scrypt password hashing, SHA-256-hashed bearer tokens in SQLite, server-enforced `fan`/`admin`, seeded admin, optional invite-code admin signup |
| M2 Live feed & scorecard | ✅ | Every delivery has monotonic `seq`, cumulative `total_runs`/`total_wickets`/`legal_balls`; legal-ball overs, run rate, wides & no-balls handled |
| M3 Realtime & replay | ✅ | Single-event-loop register → replay → buffered-live flush; 50-client fan-out tested < 1 s |
| M4 Predictions | ✅ | Next over open, locked when over starts, unique per fan/over, 10 exact / 3 adjacent, live leaderboard |
| M5 Fan chat | ✅ | WS fan-out, durable 5 msgs / 10 s limit (HTTP 429), local + LLM moderation (HTTP 422) |
| M6 AI | ✅ | Async per-ball commentary (never blocks feed), grounded Q&A with numeric allowlist guard, abuse classifier |
| M7 Product quality | ✅ | Mobile-first responsive UI, bottom tabs, skeleton/empty/error/offline states, skip link, ARIA roles & live regions, keyboard focus |
| G1 Multi-instance scale | ✅ | Optional `REDIS_URL` pub/sub with pattern subscription; verified with two live processes |
| G2 Innings summary | ✅ | 3 highlights + summary generated when an innings ends, stored and broadcast |
| Bonus | ✅ | PWA manifest + service worker offline scorecard, browser wicket notifications, voice "Ask the match" (Web Speech API) |

## Test log

`npm test` (Node 25.2.1, 16/16 passing, ~0.5 s):

- `tests/scorecard.test.js` — bucket boundaries, 10/3/0 scoring, overs & run rate, extras & legal balls, prediction window locking.
- `tests/ai.test.js` — numeric allowlist guard, deterministic grounded answers & refusal, moderation, ball-only commentary, SQL fact aggregation.
- `tests/contract.test.js` — health, signup/login/roles, admin-only simulate, sequenced balls & `?since=` replay, WS replay-then-live, **50 clients receive a ball within 1 s**, prediction lock/duplicate/scoring/leaderboard, chat realtime/rate limit/moderation, grounded Q&A & refusal.

## AI usage log

Built with Claude Code / OpenCode assistance for scaffolding, UI styling, test design and documentation. Architecture, domain rules, AI grounding guardrails and release checks were reviewed and validated line by line.

**Runtime AI:** optional Gemini (`gemini-flash-lite-latest`) or Groq (`qwen/qwen3.8-27b`) for:
1. One-line ball commentary — prompt contains **only that delivery's fields**; 3 s timeout, length-checked and number/name-guarded, falling back to a deterministic template on any rejection.
2. Chat moderation classifier — short timeout (1.1 s), fallback to local abuse rules.
3. "Ask the match" & innings summary — prompt includes a JSON facts object computed from SQLite; every number and proper name in the response must appear in that facts object, otherwise the deterministic grounded answer is used.

With `AI_API_KEY` unset, all features still work using the grounded deterministic engine; no number is ever invented.

## Deploy on Render

1. Push this repo to GitHub (public).
2. Render → **New → Web Service → Git** → connect repo.
   - Runtime: `Node` (set `NODE_VERSION=22.11` **and** `NODE_OPTIONS=--experimental-sqlite` — needed on Node 22.5–22.12; flagless on 22.13+/24)
   - Build command: `npm install && npm run build`
   - Start command: `npm start`
   - Instance type: `free` in `render.yaml` (no card needed; spins down after ~15 min idle and SQLite lives on ephemeral disk), or `starter` + 1 GB disk at `/app/data` with `DB_PATH=/app/data/krikbuzz.sqlite` for 24/7 uptime and durable data
3. Add environment variables: `ADMIN_PASSWORD`, `AI_PROVIDER`, `AI_MODEL` (`gemini-flash-lite-latest`), `AI_API_KEY`.
4. (Optional) Add a Redis instance and set `REDIS_URL` for multi-instance fan-out.

`render.yaml` in the repo uses the free plan by default; switch `plan` to `starter` and add the disk block for production. To keep the free instance awake, ping `/api/health` every ~10 minutes with a free uptime cron.
