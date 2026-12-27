# Krikbuzz Live

[![Live](https://img.shields.io/badge/live-onrender.com-1b8a5a?style=flat-square)](https://krikbuzz-live-hz1p.onrender.com)
[![Node](https://img.shields.io/badge/node-%3E%3D22.5-0b2c5e?style=flat-square)](https://nodejs.org)
[![Tests](https://img.shields.io/badge/tests-17%2F17%20passing-1565c0?style=flat-square)](#verification)
[![License](https://img.shields.io/badge/round-India%20AI%20Open%20R2-e53935?style=flat-square)](https://github.com/Samakshg11/krikbuzz-live)

> **A real-time cricket match centre built for India AI Open · Round 2.**
> Ball-by-ball live scores, sub-second WebSocket fan-out, ordered reconnect replay, over predictions, fan chat and AI that never invents a number.

**🔗 Live demo:** [https://krikbuzz-live-hz1p.onrender.com](https://krikbuzz-live-hz1p.onrender.com) · **📁 Repository:** [Samakshg11/krikbuzz-live](https://github.com/Samakshg11/krikbuzz-live)

---

## Highlights

- **Always-live demo match (`demo`)** — a built-in simulator delivers a ball every ~2.5 s, forever, across looping 5-over innings.
- **Sub-second realtime** — 50 concurrent WebSocket clients received the same ball in **22 ms** on the deployed link; a reconnecting client replays every missed ball by `seq` before live ones.
- **Cricbuzz-inspired mobile-first UI** — scoreboard, ball-by-ball AI commentary, predictions, leaderboard, chat and "Ask the match", with loading, empty, error and offline states.
- **Grounded AI** — Gemini / Groq for commentary, Q&A, moderation and 3-highlight innings summaries, with a numeric **and** player-name allowlist guard plus a deterministic fact-based fallback.
- **Production-minded engineering** — 17 automated tests, SQLite WAL persistence, scrypt auth, server-enforced roles, optional Redis pub/sub for multi-instance scale, PWA offline scorecard, wicket alerts and voice Q&A.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the system diagram, data model, trade-offs and the 100,000-fan scaling plan.

---

## Quick start

```bash
npm install
cp .env.example .env          # optional: paste AI_API_KEY for real LLM calls
npm run build                 # builds React UI into dist/
npm start                     # http://localhost:3000  (WebSocket: /ws)
```

`.env` is gitignored and auto-loaded by `server/env.js` for local development. On Render/Railway, set the same variables in the dashboard instead.

For hot reload during development: `npm run dev` (server on `:3000`, Vite on `:5173`).
To run the full test suite: `npm test`.

> **Node note:** `node:sqlite` is flagless on Node ≥ 22.13. On Node 22.5–22.12 (including Render's `22.11`), set `NODE_OPTIONS=--experimental-sqlite`.

### Environment variables

Full template in [.env.example](.env.example).

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP/WS port (injected by the host) |
| `DB_PATH` | SQLite file; defaults to `./data/krikbuzz.sqlite` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Seeded match-control admin — **change the password before deploying** |
| `ADMIN_SIGNUP_CODE` | Optional server-side code required to sign up an additional admin |
| `AI_PROVIDER` | `gemini` (default when key set), `groq`, or `none` |
| `AI_API_KEY` | LLM key; without it, the grounded deterministic engine handles all AI features |
| `AI_MODEL` | `gemini-flash-lite-latest` for Gemini, `qwen/qwen3.8-27b` for Groq |
| `REDIS_URL` | Enables multi-instance WebSocket fan-out via Redis pub/sub (G1) |
| `SIM_INTERVAL_MS` | Base ball interval (2500 ms; jitter keeps every ball < 3000 ms) |
| `DISABLE_SIMULATOR` | `1` disables the simulator (used by tests) |

### Test logins (seeded locally on first boot)

| Role | Email | Password |
| --- | --- | --- |
| Fan | `fan@krikbuzz.live` | `Fan@Krikbuzz2026` |
| Admin | `admin@krikbuzz.live` | `Admin@Krikbuzz2026` *(local default only — changed on the live deployment)* |

The sign-in modal includes **Demo fan** and **Match admin** quick-fill buttons, or create a fresh fan via `POST /api/auth/signup`. Fans receive `403` on the admin-only `POST /api/matches/demo/simulate`.

---

## API contract

| Method & path | Auth | Notes |
| --- | --- | --- |
| `GET /api/health` | — | `{"status":"ok"}` |
| `POST /api/auth/signup` `{email,password,name}` | — | `{"token","user"}`; always creates `fan` unless `adminCode` matches |
| `POST /api/auth/login` `{email,password}` | — | `{"token","user"}`; Bearer token auth on protected routes |
| `GET /api/matches` | — | Matches with live scoreboards |
| `GET /api/matches/:id/balls?since=<seq>` | — | `{"balls":[...]}` in ascending `seq` order |
| `WS /ws?matchId=<id>&since=<seq>` | — | Ordered replay of `seq > since`, then live `{type:"ball",seq,...}` |
| `POST /api/matches/:id/predictions` `{innings,over,bucket}` | Fan/Admin | `bucket` ∈ `0-5`, `6-10`, `11+`; locked when the over starts |
| `GET /api/matches/:id/leaderboard` | — | Ranked by points, then scored predictions |
| `POST /api/matches/:id/chat` `{text}` | Fan/Admin | 5 msgs / 10 s (`429`), AI moderation (`422`), WS fan-out |
| `POST /api/matches/:id/ask` `{question}` | — | `{"answer":"..."}` grounded in stored ball data |
| `POST /api/matches/:id/simulate` | **Admin** | Bowl one or more balls (`{"count":1}`) |
| `GET /api/matches/:id/state` | — | UI bootstrap: scoreboard, stats, window, chat, summaries |
| `GET /api/matches/:id/chat?since=`, `GET /api/matches/:id/summaries`, `GET /api/me`, `GET /api/ai/status` | — / Bearer | Helper & diagnostic endpoints |

---

## Requirements coverage

| Requirement | Status | Implementation |
| --- | --- | --- |
| **M1** Auth & roles | ✅ | scrypt password hashing, SHA-256-hashed bearer tokens in SQLite, server-enforced `fan`/`admin`, invite-code admin signup |
| **M2** Live feed & scorecard | ✅ | Monotonic `seq`, cumulative score snapshots, legal-ball overs, run rate, wides & no-balls |
| **M3** Realtime & replay | ✅ | Register → replay → buffered-live flush on one event loop; 50-client fan-out < 1 s |
| **M4** Predictions | ✅ | Next over open, locked when it starts, unique per fan/over, 10 exact / 3 adjacent, live leaderboard |
| **M5** Fan chat | ✅ | WS fan-out, durable 5 msgs / 10 s limit (`429`), local + LLM abuse moderation (`422`) |
| **M6** AI | ✅ | Async delivery-only commentary, grounded Q&A with numeric + name guardrails, abuse classifier |
| **M7** Product quality | ✅ | Responsive mobile-first UI, bottom tabs, loading/empty/error/offline states, skip link, ARIA & keyboard focus |
| **G1** Multi-instance scale | ✅ | Optional `REDIS_URL` pub/sub with pattern subscription; verified with two live processes |
| **G2** Innings summary | ✅ | AI summary + 3 highlights generated and broadcast at innings end |
| **Bonus** | ✅ | PWA offline scorecard (network-first shell), browser wicket notifications, voice "Ask the match" |

---

## Verification

`npm test` — **17/17 passing** (`node --test`, ~0.5 s):

- `tests/scorecard.test.js` — bucket boundaries, 10/3/0 scoring, overs & run rate, extras, prediction-window locking, innings-2 target.
- `tests/ai.test.js` — numeric & player-name guard, deterministic grounded answers and refusal, moderation, ball-only commentary, SQL fact aggregation.
- `tests/contract.test.js` — health, signup/login/roles, admin-only simulate, sequenced balls & `?since=` replay, WS replay-then-live, **50 clients receive one ball within 1 s**, prediction lock/duplicate/scoring/leaderboard, chat realtime/rate limit/moderation, grounded Q&A and refusal.

Live deployment additionally verified: 50 WS clients received a ball in **22 ms**, ordered reconnect replay, all contract endpoints and error statuses, zero browser console errors, and active Groq LLM responses.

---

## AI usage log

Built with Claude Code / OpenCode assistance for scaffolding, UI styling, test design and documentation. Architecture, domain rules, AI grounding guardrails and release checks were reviewed and validated line by line.

**Runtime AI:** optional Gemini (`gemini-flash-lite-latest`) or Groq (`qwen/qwen3.8-27b`):

1. **Ball commentary** — prompt contains **only that delivery's fields**; 3 s timeout, length-checked and number/name-guarded, with a grounded template fallback so the live feed never blocks.
2. **Chat moderation** — short-timeout (1.1 s) LLM classifier with local abuse rules as fallback.
3. **"Ask the match" & innings summaries** — prompt includes a JSON facts object computed from SQLite; every number and proper name in the response must appear in those facts, otherwise the deterministic grounded answer is used. Out-of-scope questions are refused.

With `AI_API_KEY` unset, all features still work through the grounded deterministic engine; no number is ever invented.

---

## Deployment

[render.yaml](render.yaml) provisions the service with one click:

1. **Render → New → Blueprint** → connect `Samakshg11/krikbuzz-live`.
2. Set `AI_API_KEY` and a unique `ADMIN_PASSWORD` in the prompted environment fields.
3. Keep **Free** (no card required; sleeps after ~15 min idle, SQLite on ephemeral disk) or switch `plan` to `starter` with a 1 GB disk at `/app/data` and `DB_PATH=/app/data/krikbuzz.sqlite` for 24/7 uptime and durable storage.
4. Apply → wait for **Live** → open [the live demo](https://krikbuzz-live-hz1p.onrender.com).

Optional: add Render Redis and set `REDIS_URL` for multi-instance WS fan-out; ping `/api/health` every ~10 minutes with a free uptime cron to keep the free instance awake.

---

## Project structure

```text
server/
  index.js      entry point & graceful shutdown
  env.js        local .env loader
  app.js        Express routes, static UI, diagnostics
  db.js         SQLite schema & queries (WAL)
  auth.js       scrypt, hashed bearer tokens, roles
  scorecard.js  pure scorecard & prediction rules
  hub.js        WebSocket rooms, replay, Redis pub/sub
  simulator.js  self-rescheduling ball loop & innings rollover
  ai.js         LLM adapter, facts builder, guards, moderation, summaries
src/
  App.jsx       state, WS reconnect, PWA, notifications
  api.js        fetch client & 401 session recovery
  components/   Scoreboard, Feed, Predictions, Leaderboard, Chat, Ask, AuthModal
public/         manifest, service worker, app icon
tests/          unit + full contract suites
```

---

Built for **India AI Open · Round 2** · [Architecture & trade-offs](ARCHITECTURE.md) · [Live demo](https://krikbuzz-live-hz1p.onrender.com)
