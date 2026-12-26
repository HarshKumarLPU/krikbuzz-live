import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('fan','admin')) DEFAULT 'fan',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tokens (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  team_a TEXT NOT NULL,
  team_b TEXT NOT NULL,
  overs_limit INTEGER NOT NULL DEFAULT 5,
  max_wickets INTEGER NOT NULL DEFAULT 10,
  status TEXT NOT NULL DEFAULT 'live',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS balls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL REFERENCES matches(id),
  seq INTEGER NOT NULL,
  innings INTEGER NOT NULL,
  match_number INTEGER NOT NULL DEFAULT 1,
  over_number INTEGER NOT NULL,
  ball_in_over INTEGER NOT NULL,
  legal_ball_number INTEGER NOT NULL,
  batter TEXT NOT NULL,
  bowler TEXT NOT NULL,
  runs INTEGER NOT NULL DEFAULT 0,
  extra_type TEXT,
  extra_runs INTEGER NOT NULL DEFAULT 0,
  is_wicket INTEGER NOT NULL DEFAULT 0,
  wicket_type TEXT,
  dismissed TEXT,
  total_runs INTEGER NOT NULL,
  total_wickets INTEGER NOT NULL,
  legal_balls INTEGER NOT NULL,
  commentary TEXT,
  commentary_source TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE(match_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
CREATE INDEX IF NOT EXISTS idx_balls_window ON balls(match_id, innings, match_number, over_number);

CREATE TABLE IF NOT EXISTS predictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  innings INTEGER NOT NULL,
  over INTEGER NOT NULL,
  match_number INTEGER NOT NULL DEFAULT 1,
  bucket TEXT NOT NULL CHECK(bucket IN ('0-5','6-10','11+')),
  points INTEGER NOT NULL DEFAULT 0,
  scored INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE(match_id, user_id, innings, over, match_number)
);
CREATE INDEX IF NOT EXISTS idx_predictions_board ON predictions(match_id, scored, points);

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_match_id ON chat_messages(match_id, id);

CREATE TABLE IF NOT EXISTS innings_summaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL,
  innings INTEGER NOT NULL,
  match_number INTEGER NOT NULL,
  score INTEGER NOT NULL,
  wickets INTEGER NOT NULL,
  overs TEXT NOT NULL,
  summary TEXT NOT NULL,
  highlights_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(match_id, innings, match_number)
);
`;

export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  // busy_timeout must come before journal_mode so concurrent instances wait instead of failing.
  db.exec('PRAGMA busy_timeout = 5000;');
  try { db.exec('PRAGMA journal_mode = WAL;'); } catch { /* already WAL or locked briefly */ }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

export function seedMatch(db) {
  const now = Date.now();
  db.prepare(`
    INSERT OR IGNORE INTO matches (id, title, team_a, team_b, overs_limit, max_wickets, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run('demo', 'India vs Australia · 5-Over Blitz', 'India', 'Australia', 5, 10, 'live', now);
  return db.prepare('SELECT * FROM matches WHERE id = ?').get('demo');
}

export function publicUser(row) {
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

export function findUserByEmail(db, email) {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(String(email).trim().toLowerCase());
}

export function findUserById(db, id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

export function createUser(db, { email, name, passwordHash, role = 'fan' }) {
  const now = Date.now();
  const result = db.prepare(`
    INSERT INTO users (email, name, password_hash, role, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(String(email).trim().toLowerCase(), String(name).trim(), passwordHash, role, now);
  return findUserById(db, result.lastInsertRowid);
}

export function getMatches(db) {
  return db.prepare('SELECT * FROM matches ORDER BY created_at ASC').all().map((m) => ({
    ...m,
  }));
}

export function getMatch(db, id) {
  return db.prepare('SELECT * FROM matches WHERE id = ?').get(id) || null;
}

export function getLatestBall(db, matchId) {
  return db.prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq DESC LIMIT 1').get(matchId) || null;
}

export function getBallsSince(db, matchId, since = 0) {
  const from = Math.max(0, Number.isFinite(Number(since)) ? Math.floor(Number(since)) : 0);
  return db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC').all(matchId, from).map((b) => ({ ...b }));
}

export function getBallsInWindow(db, matchId, innings, matchNumber, overNumber) {
  return db.prepare(`
    SELECT * FROM balls
    WHERE match_id = ? AND innings = ? AND match_number = ? AND over_number = ?
    ORDER BY seq ASC
  `).all(matchId, innings, matchNumber, overNumber).map((b) => ({ ...b }));
}

export function getInningsBalls(db, matchId, innings, matchNumber) {
  return db.prepare(`
    SELECT * FROM balls
    WHERE match_id = ? AND innings = ? AND match_number = ?
    ORDER BY seq ASC
  `).all(matchId, innings, matchNumber).map((b) => ({ ...b }));
}

export function nextSeq(db, matchId) {
  const row = db.prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = ?').get(matchId);
  return (row?.max_seq || 0) + 1;
}

export function insertBall(db, ball) {
  const result = db.prepare(`
    INSERT INTO balls (
      match_id, seq, innings, match_number, over_number, ball_in_over, legal_ball_number,
      batter, bowler, runs, extra_type, extra_runs, is_wicket, wicket_type, dismissed,
      total_runs, total_wickets, legal_balls, commentary, commentary_source, created_at
    ) VALUES (
      @match_id, @seq, @innings, @match_number, @over_number, @ball_in_over, @legal_ball_number,
      @batter, @bowler, @runs, @extra_type, @extra_runs, @is_wicket, @wicket_type, @dismissed,
      @total_runs, @total_wickets, @legal_balls, @commentary, @commentary_source, @created_at
    )
  `).run(ball);
  return { ...ball, id: Number(result.lastInsertRowid) };
}

export function updateBallCommentary(db, seq, matchId, commentary, source) {
  db.prepare('UPDATE balls SET commentary = ?, commentary_source = ? WHERE match_id = ? AND seq = ?')
    .run(commentary, source, matchId, seq);
}

export function getChatSince(db, matchId, since = 0) {
  return db.prepare(`
    SELECT id, match_id, user_id, name, text, created_at
    FROM chat_messages WHERE match_id = ? AND id > ? ORDER BY id ASC LIMIT 100
  `).all(matchId, Math.max(0, Number(since) || 0)).map((r) => ({ ...r }));
}

export function countRecentChat(db, matchId, userId, sinceMs) {
  return db.prepare(`
    SELECT COUNT(*) AS count FROM chat_messages
    WHERE match_id = ? AND user_id = ? AND created_at > ?
  `).get(matchId, userId, sinceMs)?.count || 0;
}

export function insertChat(db, { matchId, userId, name, text }) {
  const now = Date.now();
  const result = db.prepare(`
    INSERT INTO chat_messages (match_id, user_id, name, text, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(matchId, userId, name, text, now);
  return { id: Number(result.lastInsertRowid), match_id: matchId, user_id: userId, name, text, created_at: now };
}

export function getPredictionsForOver(db, matchId, innings, matchNumber, over) {
  return db.prepare(`
    SELECT p.*, u.name AS user_name
    FROM predictions p JOIN users u ON u.id = p.user_id
    WHERE p.match_id = ? AND p.innings = ? AND p.match_number = ? AND p.over = ?
    ORDER BY p.created_at ASC
  `).all(matchId, innings, matchNumber, over).map((r) => ({ ...r }));
}

export function getPrediction(db, matchId, userId, innings, matchNumber, over) {
  return db.prepare(`
    SELECT * FROM predictions
    WHERE match_id = ? AND user_id = ? AND innings = ? AND match_number = ? AND over = ?
  `).get(matchId, userId, innings, matchNumber, over) || null;
}

export function createPrediction(db, { matchId, userId, innings, matchNumber, over, bucket }) {
  const now = Date.now();
  db.prepare(`
    INSERT INTO predictions (match_id, user_id, innings, over, match_number, bucket, points, scored, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?)
  `).run(matchId, userId, innings, over, matchNumber, bucket, now);
  return getPrediction(db, matchId, userId, innings, matchNumber, over);
}

export function scorePrediction(db, id, points) {
  db.prepare('UPDATE predictions SET points = ?, scored = 1 WHERE id = ?').run(points, id);
}

export function getLeaderboard(db, matchId) {
  return db.prepare(`
    SELECT u.id AS user_id, u.name,
           COUNT(p.id) AS predictions,
           SUM(CASE WHEN p.scored = 1 THEN 1 ELSE 0 END) AS scored,
           COALESCE(SUM(p.points), 0) AS points
    FROM users u JOIN predictions p ON p.user_id = u.id
    WHERE p.match_id = ?
    GROUP BY u.id
    ORDER BY points DESC, scored DESC, predictions DESC, u.name ASC
    LIMIT 50
  `).all(matchId).map((r) => ({ ...r }));
}

export function saveInningsSummary(db, { matchId, innings, matchNumber, score, wickets, overs, summary, highlights }) {
  const now = Date.now();
  db.prepare(`
    INSERT INTO innings_summaries (match_id, innings, match_number, score, wickets, overs, summary, highlights_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(match_id, innings, match_number) DO UPDATE SET
      score = excluded.score, wickets = excluded.wickets, overs = excluded.overs,
      summary = excluded.summary, highlights_json = excluded.highlights_json, created_at = excluded.created_at
  `).run(matchId, innings, matchNumber, score, wickets, overs, summary, JSON.stringify(highlights), now);
  return getInningsSummary(db, matchId, innings, matchNumber);
}

export function getInningsSummary(db, matchId, innings, matchNumber) {
  const row = db.prepare(`
    SELECT * FROM innings_summaries
    WHERE match_id = ? AND innings = ? AND match_number = ?
    ORDER BY id DESC LIMIT 1
  `).get(matchId, innings, matchNumber);
  if (!row) return null;
  return { ...row, highlights: JSON.parse(row.highlights_json) };
}

export function getSummaries(db, matchId) {
  return db.prepare('SELECT * FROM innings_summaries WHERE match_id = ? ORDER BY id DESC LIMIT 20')
    .all(matchId).map((r) => ({ ...r, highlights: JSON.parse(r.highlights_json) }));
}
