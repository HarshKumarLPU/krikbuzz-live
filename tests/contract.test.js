import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createServer } from '../server/app.js';

let instance;
let base;
let adminToken;
let fanToken;

process.env.AI_API_KEY = '';
process.env.AI_PROVIDER = 'none';
process.env.DISABLE_SIMULATOR = '1';

before(async () => {
  instance = await createServer({ dbPath: ':memory:', redisUrl: null });
  await new Promise((resolve) => instance.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${instance.server.address().port}`;
});

after(async () => {
  await instance.close();
});

async function req(path, { method = 'GET', body, token } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function connectWs(since = 0) {
  const url = base.replace('http://', 'ws://') + `/ws?matchId=demo&since=${since}`;
  const ws = new WebSocket(url);
  const messages = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    messages.push(msg);
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      if (waiters[i].predicate(msg)) {
        clearTimeout(waiters[i].timer);
        waiters[i].resolve(msg);
        waiters.splice(i, 1);
      }
    }
  });
  return {
    ws,
    messages,
    opened: new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); }),
    waitFor(predicate, ms = 1500) {
      const found = messages.find(predicate);
      if (found) return Promise.resolve(found);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('WS message timeout')), ms);
        waiters.push({ predicate, resolve, timer });
      });
    },
    close: () => ws.close(),
  };
}

test('health and auth contract', async () => {
  assert.deepEqual((await req('/api/health')).data, { status: 'ok' });
  const admin = await req('/api/auth/login', { method: 'POST', body: { email: 'admin@krikbuzz.live', password: 'Admin@Krikbuzz2026' } });
  assert.equal(admin.status, 200);
  assert.equal(admin.data.user.role, 'admin');
  assert.ok(admin.data.token);
  adminToken = admin.data.token;

  const fan = await req('/api/auth/login', { method: 'POST', body: { email: 'fan@krikbuzz.live', password: 'Fan@Krikbuzz2026' } });
  assert.equal(fan.status, 200);
  assert.equal(fan.data.user.role, 'fan');
  assert.ok(fan.data.token);

  const signup = await req('/api/auth/signup', { method: 'POST', body: { email: 'predictor@test.dev', password: 'secret123', name: 'Predictor' } });
  assert.equal(signup.status, 201);
  assert.equal(signup.data.user.role, 'fan');
  assert.ok(signup.data.token);
  fanToken = signup.data.token;

  assert.equal((await req('/api/auth/signup', { method: 'POST', body: { email: 'predictor@test.dev', password: 'secret123', name: 'Predictor' } })).status, 409);
  assert.equal((await req('/api/matches')).status, 200);
});

test('admin-only simulate and sequenced balls + scorecard', async () => {
  assert.equal((await req('/api/matches/demo/simulate', { method: 'POST', body: { count: 1 } })).status, 401);
  assert.equal((await req('/api/matches/demo/simulate', { method: 'POST', token: fanToken, body: { count: 1 } })).status, 403);

  // Six straight fours = 24 runs in over 0 (bucket 11+)
  const res = await req('/api/matches/demo/simulate', {
    method: 'POST', token: adminToken, body: { count: 6, force: { runs: 4, extraType: null, isWicket: false } },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.balls.map((b) => b.seq), [1, 2, 3, 4, 5, 6]);
  assert.equal(res.data.balls[5].total_runs, 24);
  assert.equal(res.data.balls[5].total_wickets, 0);
  assert.equal(res.data.balls[5].legal_balls, 6);

  const balls = await req('/api/matches/demo/balls?since=4');
  assert.deepEqual(balls.data.balls.map((b) => b.seq), [5, 6]);
});

test('predictions: open window, lock, no duplicates, scoring and leaderboard', async () => {
  const initial = await req('/api/matches/demo/state');
  assert.equal(initial.data.predictionWindow.over, 1);

  const p1 = await req('/api/matches/demo/predictions', {
    method: 'POST', token: fanToken, body: { innings: 1, over: 1, bucket: '11+' },
  });
  assert.equal(p1.status, 201);

  assert.equal((await req('/api/matches/demo/predictions', {
    method: 'POST', token: fanToken, body: { innings: 1, over: 1, bucket: '0-5' },
  })).status, 409);
  assert.equal((await req('/api/matches/demo/predictions', {
    method: 'POST', token: fanToken, body: { innings: 1, over: 0, bucket: '6-10' },
  })).status, 409);

  // Over 1: six fours = 24 runs -> 11+ -> exact 10 points
  const over1 = await req('/api/matches/demo/simulate', {
    method: 'POST', token: adminToken, body: { count: 6, force: { runs: 4, extraType: null, isWicket: false } },
  });
  assert.equal(over1.status, 200);
  assert.equal(over1.data.balls[5].legal_balls, 12);

  const leaderboard = await req('/api/matches/demo/leaderboard');
  assert.equal(leaderboard.status, 200);
  const entry = leaderboard.data.leaderboard.find((r) => r.name === 'Predictor');
  assert.equal(entry.points, 10);
  assert.equal(entry.scored, 1);

  const p2 = await req('/api/matches/demo/predictions', {
    method: 'POST', token: fanToken, body: { innings: 1, over: 2, bucket: '0-5' },
  });
  assert.equal(p2.status, 201);
});

test('WebSocket replay-then-live and 50-client fan-out within 1 second', async () => {
  const before = (await req('/api/matches/demo/state')).data.totalBalls; // 12
  const since = before - 3;
  const replay = connectWs(since);
  await replay.opened;
  await replay.waitFor((m) => m.type === 'ball' && m.seq === before, 1500);
  assert.deepEqual(replay.messages.filter((m) => m.type === 'ball').map((m) => m.seq), [10, 11, 12]);

  const clients = Array.from({ length: 50 }, () => connectWs(before));
  await Promise.all(clients.map((c) => c.opened));
  const start = Date.now();
  const sim = await req('/api/matches/demo/simulate', {
    method: 'POST', token: adminToken, body: { count: 1, force: { runs: 1, extraType: null, isWicket: false } },
  });
  assert.equal(sim.status, 200);
  const seq = sim.data.balls[0].seq;
  await Promise.all(clients.map((c) => c.waitFor((m) => m.type === 'ball' && m.seq === seq, 1000)));
  const elapsed = Date.now() - start;
  assert.ok(elapsed < 1000, `50-client fan-out took ${elapsed}ms`);
  clients.forEach((c) => c.close());
  replay.close();
});

test('chat: realtime delivery, rate limit and AI moderation (422)', async () => {
  const current = (await req('/api/matches/demo/state')).data.totalBalls;
  const ws = connectWs(current);
  await ws.opened;
  for (let i = 1; i <= 5; i += 1) {
    const msg = await req('/api/matches/demo/chat', { method: 'POST', token: fanToken, body: { text: `Great shot ${i}!` } });
    assert.equal(msg.status, 201);
  }
  await ws.waitFor((m) => m.type === 'chat' && m.message.text === 'Great shot 5!');
  assert.equal((await req('/api/matches/demo/chat', { method: 'POST', token: fanToken, body: { text: 'One more' } })).status, 429);
  assert.equal((await req('/api/matches/demo/chat', { method: 'POST', token: adminToken, body: { text: 'you are an idiot' } })).status, 422);
  assert.equal((await req('/api/matches/demo/chat', { method: 'POST', body: { text: 'hello' } })).status, 401);
  ws.close();
});

test('Ask the match is grounded and refuses unknown data', async () => {
  const top = await req('/api/matches/demo/ask', { method: 'POST', body: { question: 'Who is the top scorer?' } });
  assert.equal(top.status, 200);
  assert.match(top.data.answer, /is the top scorer with \d+ runs/);

  const score = await req('/api/matches/demo/ask', { method: 'POST', body: { question: 'What is the score?' } });
  assert.match(score.data.answer, /49\/0/);

  const outOfScope = await req('/api/matches/demo/ask', { method: 'POST', body: { question: 'What is the weather in Mumbai tomorrow?' } });
  assert.match(outOfScope.data.answer, /don't have that in the stored match data/i);
});
