import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  openDatabase, seedMatch, getBallsSince, getChatSince,
  getInningsSummary, getLatestBall, getLeaderboard, getMatch, getMatches,
  getPrediction, getSummaries, countRecentChat, createPrediction, insertChat,
} from './db.js';
import {
  authenticateToken, loginUser, registerUser, requireAdmin, seedAccounts, userFromToken,
} from './auth.js';
import { attachHub } from './hub.js';
import { createSimulator } from './simulator.js';
import { aiConfig, aiEnabled, answerQuestion, buildMatchFacts, listGroqModels, moderateChat, probeLLM } from './ai.js';
import { openPredictionWindow, scoreboardFromLatest, BUCKETS } from './scorecard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function scoreboardFor(db, match) {
  const latest = getLatestBall(db, match.id);
  const firstInnings = latest
    ? db.prepare('SELECT * FROM balls WHERE match_id = ? AND innings = 1 AND match_number = ? ORDER BY seq DESC LIMIT 1')
      .get(match.id, latest.match_number)
    : null;
  const byInnings = firstInnings ? { 1: firstInnings.total_runs } : {};
  return scoreboardFromLatest(latest, match, byInnings);
}

export async function createServer(options = {}) {
  const dbPath = options.dbPath ?? process.env.DB_PATH ?? path.join(ROOT, 'data', 'krikbuzz.sqlite');
  const redisUrl = options.redisUrl ?? process.env.REDIS_URL ?? null;
  const db = openDatabase(dbPath);
  const match = seedMatch(db);
  seedAccounts(db);

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const server = http.createServer(app);
  const hub = attachHub(server, { db, redisUrl, logger: options.logger });
  const simulator = createSimulator({ db, hub, rng: options.rng });

  const requireMatch = (req, res, next) => {
    const m = getMatch(db, req.params.id);
    if (!m) return res.status(404).json({ error: 'Match not found' });
    req.match = m;
    next();
  };

  /* ------------------------------- Contract ------------------------------- */

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok' });
  });

  // Safe diagnostic (never exposes the key): lets us confirm the LLM adapter is active.
  app.get('/api/ai/status', async (req, res) => {
    const { provider, model } = aiConfig();
    res.json({
      enabled: aiEnabled(), provider, model: model || null,
      ...(req.query.probe === '1' ? await probeLLM(
        typeof req.query.model === 'string' && /^[a-zA-Z0-9/._-]{1,80}$/.test(req.query.model) ? req.query.model : null
      ) : {}),
      ...(req.query.models === '1' ? { available: await listGroqModels() } : {}),
    });
  });

  app.post('/api/auth/signup', (req, res) => {
    const result = registerUser(db, req.body || {});
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.status(201).json({ token: result.token, user: result.user });
  });

  app.post('/api/auth/login', (req, res) => {
    const result = loginUser(db, req.body || {});
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.json({ token: result.token, user: result.user });
  });

  app.get('/api/matches', (req, res) => {
    const matches = getMatches(db).map((m) => ({
      ...m,
      scoreboard: scoreboardFor(db, m),
    }));
    res.json({ matches });
  });

  app.get('/api/matches/:id/balls', requireMatch, (req, res) => {
    const since = req.query.since !== undefined ? Number(req.query.since) : 0;
    const balls = getBallsSince(db, req.match.id, Number.isFinite(since) ? since : 0);
    res.json({ balls });
  });

  app.post('/api/matches/:id/predictions', authenticateToken(db), requireMatch, (req, res) => {
    const latest = getLatestBall(db, req.match.id);
    const matchNumber = latest ? latest.match_number : 1;
    const window = openPredictionWindow(latest, req.match.overs_limit, matchNumber);
    if (window.status === 'innings_over') {
      return res.status(409).json({ error: 'The innings is over — predictions are closed', predictionWindow: window });
    }
    const innings = req.body?.innings !== undefined ? Number(req.body.innings) : window.innings;
    const over = req.body?.over !== undefined ? Number(req.body.over) : window.over;
    const bucket = String(req.body?.bucket || '');
    if (!BUCKETS.includes(bucket)) {
      return res.status(400).json({ error: 'bucket must be one of "0-5", "6-10", "11+"' });
    }
    if (innings !== window.innings || over !== window.over) {
      return res.status(409).json({
        error: `Predictions for over ${over} are locked — predict over ${window.over} instead`,
        predictionWindow: window,
      });
    }
    if (getPrediction(db, req.match.id, req.user.id, innings, matchNumber, over)) {
      return res.status(409).json({ error: 'You already predicted this over' });
    }
    const prediction = createPrediction(db, {
      matchId: req.match.id,
      userId: req.user.id,
      innings,
      matchNumber,
      over,
      bucket,
    });
    hub.emit(req.match.id, {
      type: 'prediction',
      user: req.user.name,
      over,
      bucket,
      predictionWindow: window,
    });
    res.status(201).json({ prediction, predictionWindow: window });
  });

  app.get('/api/matches/:id/leaderboard', requireMatch, (req, res) => {
    res.json({ leaderboard: getLeaderboard(db, req.match.id) });
  });

  app.post('/api/matches/:id/chat', authenticateToken(db), requireMatch, async (req, res, next) => {
    try {
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      const recent = countRecentChat(db, req.match.id, req.user.id, Date.now() - 10_000);
      if (recent >= 5) {
        return res.status(429).json({ error: 'Rate limit: 5 messages per 10 seconds' });
      }
      const verdict = await moderateChat(text);
      if (!verdict.allowed) {
        return res.status(422).json({ error: verdict.reason });
      }
      const message = insertChat(db, {
        matchId: req.match.id,
        userId: req.user.id,
        name: req.user.name,
        text,
      });
      hub.emit(req.match.id, { type: 'chat', message });
      res.status(201).json({ message });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/matches/:id/ask', requireMatch, async (req, res, next) => {
    try {
      const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
      if (!question) return res.status(400).json({ error: 'Question is required' });
      if (question.length > 300) return res.status(400).json({ error: 'Question is too long' });
      const facts = buildMatchFacts(db, req.match.id);
      if (!facts) return res.status(404).json({ error: 'Match not found' });
      const result = await answerQuestion(question, facts);
      res.json({ answer: result.answer, source: result.source });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/matches/:id/simulate', authenticateToken(db), requireAdmin, requireMatch, (req, res) => {
    const count = Math.min(20, Math.max(1, Number(req.body?.count) || 1));
    const force = req.body?.force && typeof req.body.force === 'object' ? req.body.force : null;
    const balls = [];
    for (let i = 0; i < count; i += 1) {
      const ball = simulator.simulateOneBall(force);
      if (ball) balls.push(ball);
    }
    res.json({ balls, count: balls.length });
  });

  /* ----------------------------- UI helpers ------------------------------- */

  app.get('/api/matches/:id/state', requireMatch, (req, res) => {
    const latest = getLatestBall(db, req.match.id);
    const matchNumber = latest ? latest.match_number : 1;
    const window = openPredictionWindow(latest, req.match.overs_limit, matchNumber);
    let myPrediction = null;
    if (req.headers.authorization) {
      const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization);
      const user = m ? userFromToken(db, m[1].trim()) : null;
      if (user && window.status === 'open') {
        myPrediction = getPrediction(db, req.match.id, user.id, window.innings, matchNumber, window.over);
      }
    }
    const facts = buildMatchFacts(db, req.match.id, { innings: latest?.innings ?? 1, matchNumber });
    res.json({
      match: req.match,
      scoreboard: scoreboardFor(db, req.match),
      stats: {
        topBatter: facts?.batters?.[0] || null,
        topBowler: facts?.bowlers?.[0] || null,
        extras: facts?.extras || null,
      },
      predictionWindow: window,
      myPrediction,
      chat: getChatSince(db, req.match.id, 0).slice(-50),
      summaries: getSummaries(db, req.match.id),
      lastSummary: latest ? getInningsSummary(db, req.match.id, latest.innings, latest.match_number) : null,
      totalBalls: latest ? latest.seq : 0,
      connectedFans: hub.totalClients(),
    });
  });

  app.get('/api/matches/:id/chat', requireMatch, (req, res) => {
    res.json({ messages: getChatSince(db, req.match.id, Number(req.query.since) || 0) });
  });

  app.get('/api/matches/:id/summaries', requireMatch, (req, res) => {
    res.json({ summaries: getSummaries(db, req.match.id) });
  });

  app.get('/api/me', authenticateToken(db), (req, res) => {
    res.json({ user: req.user });
  });

  /* ------------------------------ Static UI ------------------------------- */

  app.use('/assets', express.static(path.join(ROOT, 'public'), { maxAge: '1h' }));
  app.use('/sw.js', express.static(path.join(ROOT, 'public', 'sw.js'), { maxAge: 0 }));
  app.use('/manifest.webmanifest', express.static(path.join(ROOT, 'public', 'manifest.webmanifest')));
  app.use('/icon.svg', express.static(path.join(ROOT, 'public', 'icon.svg')));
  const distDir = path.join(ROOT, 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: 'index.html' }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path === '/ws') return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use((req, res) => res.status(404).json({ error: 'Not found' }));
  app.use((err, req, res, next) => {
    console.error('[api]', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  async function close() {
    simulator.stop();
    await hub.close();
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }

  return { app, server, db, hub, simulator, close };
}

export async function startServer(options = {}) {
  const instance = await createServer(options);
  const port = Number(options.port ?? process.env.PORT ?? 3000);
  await new Promise((resolve) => instance.server.listen(port, '0.0.0.0', resolve));
  if (options.startSimulator !== false && process.env.DISABLE_SIMULATOR !== '1') {
    instance.simulator.start({ seedBalls: 8 });
  }
  console.log(`[krikbuzz] listening on http://localhost:${port} (WS /ws)`);
  return { ...instance, port };
}
