import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedNumbers, deterministicAnswer, guardAnswer, localModerate, fallbackCommentary, buildMatchFacts } from '../server/ai.js';
import { openDatabase } from '../server/db.js';

test('guardAnswer rejects invented numbers', () => {
  const facts = { score: { runs: 42, wickets: 1 }, batters: [{ name: 'Virat Kohli', runs: 28, ballsFaced: 19, fours: 3, sixes: 1 }] };
  assert.ok(guardAnswer('Virat Kohli has 28 runs.', facts));
  assert.equal(guardAnswer('Virat Kohli has 57 runs.', facts), null);
  assert.equal(guardAnswer('India scored 312/4.', facts), null);
  assert.equal(guardAnswer('MS Dhoni has 28 runs.', facts), null);
  assert.ok(allowedNumbers(facts).has('28'));
});

test('deterministicAnswer is grounded and refuses out-of-scope data', () => {
  const facts = {
    match: { teamA: 'India', teamB: 'Australia', oversLimit: 5 },
    score: { innings: 1, runs: 42, wickets: 1, overs: '4.2', runRate: 9.88, target: null, ballsRemaining: 4, requiredRunRate: null },
    extras: { total: 2, wides: 1, noBalls: 1 },
    boundaries: { fours: 3, sixes: 2 },
    batters: [{ name: 'Virat Kohli', runs: 28, ballsFaced: 19, fours: 3, sixes: 1 }],
    bowlers: [{ name: 'Pat Cummins', runs: 18, wickets: 1, overs: '1.0', economy: 18 }],
    recentBalls: [{ seq: 1, over: '0.1', batter: 'Virat Kohli', runs: 4, extraType: null, isWicket: false }],
    leaderboard: [{ name: 'Samaksh', points: 10, scored: 1, predictions: 1 }],
  };
  assert.match(deterministicAnswer('Who is the top scorer?', facts), /Virat Kohli/);
  assert.match(deterministicAnswer('What is the score?', facts), /42\/1/);
  assert.match(deterministicAnswer('How many extras?', facts), /2/);
  assert.match(deterministicAnswer('Who is the top of the leaderboard?', facts), /Samaksh/);
  assert.match(deterministicAnswer('What is the weather in Mumbai?', facts), /don't have that in the stored match data/);
});

test('local moderation blocks abuse and allows cricket banter', () => {
  assert.equal(localModerate('What a beautiful cover drive!').allowed, true);
  assert.equal(localModerate('Bowled him, what a yorker!').allowed, true);
  assert.equal(localModerate('you are an idiot').allowed, false);
  assert.equal(localModerate('fucking cheat').allowed, false);
  assert.equal(localModerate('http://spam.example').allowed, false);
});

test('fallback commentary uses only delivery data', () => {
  const ball = {
    batter: 'Rohit Sharma', bowler: 'Pat Cummins', over_number: 2, ball_in_over: 4,
    runs: 6, extra_type: null, extra_runs: 0, is_wicket: 0, wicket_type: null, dismissed: null,
  };
  const text = fallbackCommentary(ball, { runs: 48, wickets: 1, overs: '2.4' });
  assert.match(text, /SIX/);
  assert.match(text, /Rohit Sharma/);
  assert.match(text, /48\/1/);
});

test('buildMatchFacts aggregates real stored deliveries', () => {
  const db = openDatabase(':memory:');
  db.exec(`
    INSERT INTO matches (id, title, team_a, team_b, overs_limit, max_wickets, status, created_at)
    VALUES ('demo','T','India','Australia',5,10,'live',1);
  `);
  const base = {
    match_id: 'demo', innings: 1, match_number: 1, over_number: 0, ball_in_over: 1,
    bowler: 'Pat Cummins', runs: 4, extra_type: null, extra_runs: 0, is_wicket: 0,
    wicket_type: null, dismissed: null, commentary: 'x', commentary_source: 'x', created_at: 1,
  };
  for (let i = 1; i <= 6; i += 1) {
    db.prepare(`INSERT INTO balls (seq, legal_ball_number, batter, total_runs, total_wickets, legal_balls, ${Object.keys(base).join(',')})
      VALUES (@seq, @legal_ball_number, @batter, @total_runs, 0, @legal_balls, ${Object.keys(base).map((k) => '@' + k).join(',')})`)
      .run({ ...base, seq: i, legal_ball_number: i, batter: 'Virat Kohli', total_runs: i * 4, legal_balls: i, ball_in_over: i });
  }
  const facts = buildMatchFacts(db, 'demo');
  assert.equal(facts.score.runs, 24);
  assert.equal(facts.score.overs, '1.0');
  assert.equal(facts.batters[0].runs, 24);
  assert.equal(facts.boundaries.fours, 6);
  assert.equal(facts.bowlers[0].wickets, 0);
  db.close();
});
