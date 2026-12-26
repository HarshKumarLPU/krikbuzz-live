# Architecture · Krikbuzz Live

## System diagram

```
                       ┌──────────────────────────────┐
                       │  Browser (mobile-first PWA)  │
                       │  React · WS client · Speech  │
                       └───────┬──────────────┬───────┘
                      REST     │              │  /ws?matchId=demo&since=<seq>
                               ▼              ▼
        ┌──────────────────────────────────────────────────────────┐
        │           Node process (Express + ws server)             │
        │                                                          │
        │  ┌────────────┐  ┌─────────────┐  ┌───────────────────┐  │
        │  │ API routes │  │ Hub (rooms) │  │ Simulator (2.5 s) │  │
        │  └─────┬──────┘  └──────┬──────┘  └─────────┬─────────┘  │
        │        │                │                   │            │
        │        └────────────────┼───────────────────┘            │
        │                         ▼                                │
        │            ┌────────────────────────┐                    │
        │            │ SQLite (node:sqlite)   │◀── replay/facts    │
        │            │ WAL · monotonic seq    │                    │
        │            └────────────────────────┘                    │
        │                         │                                │
        │            async, off-critical-path ──▶ AI adapter       │
        │            (Gemini / Groq / grounded rules)              │
        └──────────────────────┬───────────────────────────────────┘
                               │ optional REDIS_URL
                    ┌──────────▼──────────┐
                    │ Redis pub/sub       │   ──▶ other Node instances
                    │ krikbuzz:v1:match:* │       (each fans out locally)
                    └─────────────────────┘
```

One process serves the built React app, the REST API, and the WebSocket endpoint on the same port. This avoids CORS, keeps the simulator independent of HTTP requests, and works on any persistent host (Render/Railway/Fly).

## Data model (SQLite)

| Table | Key columns | Purpose |
| --- | --- | --- |
| `users` | `id`, `email UNIQUE`, `password_hash` (`salt:scrypt`), `role ∈ fan/admin` | Accounts |
| `tokens` | `token_hash PK`, `user_id`, `expires_at` | Revocable hashed bearer tokens |
| `matches` | `id` (`demo`), `team_a`, `team_b`, `overs_limit`, `max_wickets` | Match config |
| `balls` | `(match_id, seq) UNIQUE`, `innings`, `match_number`, `over_number`, `legal_ball_number`, `runs`, `extra_type`, `extra_runs`, `is_wicket`, `total_runs`, `total_wickets`, `legal_balls`, `commentary` | Append-only delivery log + cumulative scorecard snapshot per row |
| `predictions` | `(match_id, user_id, innings, over, match_number) UNIQUE`, `bucket`, `points`, `scored` | One prediction per fan per over, scored once |
| `chat_messages` | `id`, `match_id`, `user_id`, `text`, `created_at` | Durable chat + 10 s rate-limit window |
| `innings_summaries` | `(match_id, innings, match_number) UNIQUE`, `summary`, `highlights_json` | G2 summaries |

**Why cumulative snapshots on `balls`?** The scoreboard after any delivery is a single indexed lookup (`ORDER BY seq DESC LIMIT 1`) instead of a full-table aggregation, and each row carries the exact running score for that ball — making replay deterministic and testable.

**Why monotonic `seq`?** `seq = MAX(seq) + 1` per match and never resets, including across innings and server restarts. A reconnecting client sends its last `seq` and gets every ball strictly after it in ascending order.

## Key flows

### Reconnect replay (M3)
1. On connect, the socket is registered in `rooms[matchId]` with `replaying = true` and an empty pending buffer.
2. `getBallsSince(matchId, since)` returns all deliveries with `seq > since`, sent in ascending order.
3. `replaying` flips to `false`; any live messages buffered during step 2 are flushed, ball messages deduped by `seq` and sorted ascending.
4. Because SQLite writes and WebSocket callbacks share one event loop, no delivery can slip between query and live subscription. The client tracks `lastSeqRef` and reconnects with exponential backoff using that value.

### Prediction locking (M4)
`openOver = ceil(legalBalls / 6)` (0 when no balls exist). Over 0 is locked by its first legal ball; over 1 is open during over 0 and locked when over 1 starts. When the sixth legal ball of an over lands, `scoreCompletedOver` sums `runs + extra_runs` for that `(innings, match_number, over)` window, maps to `0-5 / 6-10 / 11+`, and awards 10 points for an exact bucket or 3 for an adjacent bucket. A database unique constraint prevents double predictions even under concurrent requests.

### Stopping AI from inventing stats (M6)
- **Commentary:** the prompt receives one JSON object containing **only the current delivery** (`batter`, `bowler`, `over`, `runsOffBat`, `extraType`, `extraRuns`, `isWicket`, `wicketType`, `inningsScore`). No match history, no player careers.
- **Q&A & summaries:** `buildMatchFacts()` aggregates SQLite deliveries into a facts JSON (score, overs, run rate, target, batters, bowlers, extras, boundaries, recent balls, leaderboard). The LLM is instructed to use only those facts. `guardAnswer()` extracts every numeric token from the LLM output and rejects the answer if **any number is absent from the facts JSON**, falling back to a deterministic template built directly from the same facts. Out-of-scope questions return an explicit refusal.
- **Non-blocking:** `simulateOneBall` writes to SQLite and calls `hub.emit({type:'ball'})` synchronously; `generateCommentary()` runs in a detached promise with a 1.8 s timeout and later emits `{type:'commentary', seq}`. The live feed never waits on an LLM.

## Trade-offs

| Choice | Why | Cost / mitigation |
| --- | --- | --- |
| SQLite via `node:sqlite` | Zero native deps, works on Node 22+, persistent file on a Render disk | Single-writer. Fine for one authoritative simulator instance; multiple instances share the DB file with WAL + busy timeout, but only one should run the simulator |
| WebSockets (native `ws`) instead of Socket.IO | Required by contract `/ws?...`, lower overhead, simple JSON frames | Manual reconnect/backoff on client (implemented) |
| Redis pub/sub optional | G1 scale-out without adding Redis to the single-instance happy path | Two Redis connections (pub + sub) because subscribed connections cannot PUBLISH; pattern `psubscribe` + `pmessage` |
| 5-over demo innings | A full innings completes in ~2 min so G2 summaries are visible to judges | Clearly labelled "5-Over Blitz" in UI |
| Grounded deterministic fallback | Live link works with no API key and stays compliant with "never invent numbers" | Less colourful prose when no key is configured; add `AI_API_KEY` for LLM phrasing |

## What breaks first at 100,000 fans

1. **The single WebSocket process's socket/event-loop fan-out** — 100k open TCP connections plus 100k `JSON.stringify` + `ws.send` calls every 2.5 s (40k messages/s). Fix: horizontally scale WebSocket nodes behind a sticky/LSB-capable load balancer with Redis pub/sub (already wired via `REDIS_URL`) or NATS, and avoid serializing the ball payload 100k times (share a pre-serialized string).
2. **SQLite writes + shared disk** — the simulator is one writer, so write contention is low, but replay queries and `GET /balls` on every reconnect would hammer the file. Fix: keep hot state (latest scoreboard, last N balls) in Redis/memory, serve replay from a read replica or append-only stream, and shard historical balls by match.
3. **LLM rate limits/cost** — one commentary call per ball is cheap at one ball/2.5 s, but an LLM call per chat message and Q&A scales with fans. Fix: strict per-user quotas, batch/cache common Q&A, fall back to the grounded template engine on 429/timeout (already implemented).
4. **Client reconnect storms** — a network blip causes 100k clients to replay at once. Fix: jittered backoff (implemented), cap replay chunk size, and ask clients to resume from their last `seq` rather than full history.
