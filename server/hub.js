import { WebSocketServer, WebSocket } from 'ws';
import Redis from 'ioredis';
import { getBallsSince } from './db.js';

/**
 * WebSocket fan-out hub.
 *
 * Replay-then-live ordering is guaranteed without a lock:
 *  1. Register the socket in the match set with replaying = true.
 *  2. Query `seq > since` from SQLite and send every ball in ascending order.
 *  3. Flip replaying = false and flush any live messages buffered during step 2,
 *     sorted by seq. Because ball insertion and WebSocket callbacks both run on
 *     the same single-threaded event loop, no ball can be missed between steps.
 *
 * With REDIS_URL set, each instance publishes emitted messages to Redis and
 * subscribers fan them out to their own local sockets (G1 multi-instance scale).
 */
export function attachHub(server, { db, redisUrl = null, logger = console }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  const rooms = new Map(); // matchId -> Set<client>
  let pub = null;
  let sub = null;

  const channel = (matchId) => `krikbuzz:v1:match:${matchId}`;

  if (redisUrl) {
    try {
      pub = new Redis(redisUrl, { lazyConnect: false, maxRetriesPerRequest: 1, enableOfflineQueue: false });
      sub = new Redis(redisUrl, { lazyConnect: false, maxRetriesPerRequest: null });
      pub.on('error', (err) => logger.warn?.('[redis:pub]', err.message));
      sub.on('error', (err) => logger.warn?.('[redis:sub]', err.message));
      sub.on('pmessage', (pattern, chan, raw) => {
        try {
          const parsed = JSON.parse(raw);
          const matchId = chan.slice(channel('').length);
          broadcastLocal(matchId, parsed);
        } catch (err) {
          logger.warn?.('[redis:message]', err.message);
        }
      });
      sub.psubscribe(channel('*')).catch((err) => logger.warn?.('[redis:subscribe]', err.message));
    } catch (err) {
      logger.warn?.('[redis] disabled:', err.message);
      pub = null;
      sub = null;
    }
  }

  function room(matchId) {
    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    return rooms.get(matchId);
  }

  function send(client, payload) {
    if (client.ws.readyState !== WebSocket.OPEN) return;
    try {
      client.ws.send(JSON.stringify(payload));
    } catch {
      // Socket died mid-send; cleanup happens on close/error.
    }
  }

  function broadcastLocal(matchId, payload) {
    const clients = rooms.get(matchId);
    if (!clients) return;
    for (const client of clients) {
      if (client.replaying) {
        client.pending.push(payload);
      } else {
        send(client, payload);
      }
    }
  }

  function emit(matchId, payload) {
    broadcastLocal(matchId, payload);
    if (pub && pub.status === 'ready') {
      pub.publish(channel(matchId), JSON.stringify(payload)).catch(() => {});
    }
  }

  function flushPending(client) {
    client.replaying = false;
    if (!client.pending.length) return;
    // Preserve ball ordering even if multiple live balls arrived during replay.
    const seenSeq = new Set();
    const balls = [];
    const others = [];
    for (const msg of client.pending) {
      if (msg.type === 'ball') {
        if (seenSeq.has(msg.seq)) continue;
        seenSeq.add(msg.seq);
        balls.push(msg);
      } else {
        others.push(msg);
      }
    }
    client.pending = [];
    // Guarantee every missed ball in strict seq order first, followed by
    // non-ball events that arrived during replay.
    balls.sort((a, b) => a.seq - b.seq);
    for (const msg of balls) send(client, msg);
    for (const msg of others) send(client, msg);
  }

  server.on('upgrade', (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      socket.destroy();
      return;
    }
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const matchId = url.searchParams.get('matchId') || 'demo';
      const sinceRaw = url.searchParams.get('since');
      const since = sinceRaw !== null && Number.isFinite(Number(sinceRaw)) ? Math.max(0, Math.floor(Number(sinceRaw))) : 0;
      const client = { ws, matchId, since, replaying: true, pending: [], alive: true };
      room(matchId).add(client);

      ws.on('pong', () => { client.alive = true; });
      ws.on('close', () => { room(matchId).delete(client); });
      ws.on('error', () => { room(matchId).delete(client); });
      ws.on('message', (raw) => {
        // Minimal client control message: clients can request a catch-up replay.
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'resync') {
            const lastSeq = Number(msg.since) || 0;
            for (const b of getBallsSince(db, matchId, lastSeq)) send(client, { type: 'ball', ...b });
          }
        } catch { /* ignore malformed client messages */ }
      });

      // Replay missed balls BEFORE subscribing to live events (buffered while replaying).
      for (const ball of getBallsSince(db, matchId, since)) {
        send(client, { type: 'ball', ...ball });
      }
      flushPending(client);
    });
  });

  const heartbeat = setInterval(() => {
    for (const clients of rooms.values()) {
      for (const client of clients) {
        if (!client.alive) {
          client.ws.terminate();
          continue;
        }
        client.alive = false;
        try { client.ws.ping(); } catch { client.ws.terminate(); }
      }
    }
  }, 25_000);
  heartbeat.unref?.();

  async function close() {
    clearInterval(heartbeat);
    for (const clients of rooms.values()) {
      for (const client of clients) {
        try { client.ws.close(1001, 'Server shutting down'); } catch { /* noop */ }
      }
    }
    rooms.clear();
    wss.close();
    await Promise.allSettled([pub?.quit(), sub?.quit()]);
  }

  return {
    emit,
    close,
    clientsCount: (matchId) => rooms.get(matchId)?.size || 0,
    totalClients: () => [...rooms.values()].reduce((n, s) => n + s.size, 0),
  };
}
