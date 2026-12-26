import {
  getBallsSince, getBallsInWindow, getInningsBalls, getLatestBall, getMatch,
  getPredictionsForOver, insertBall, nextSeq, saveInningsSummary, updateBallCommentary,
} from './db.js';
import {
  bucketForRuns, deliveryRuns, formatOvers, predictionPoints, runRate,
} from './scorecard.js';
import { fallbackCommentary, generateCommentary, generateInningsSummary } from './ai.js';

const LINEUPS = {
  India: {
    batters: ['Rohit Sharma', 'Virat Kohli', 'Shubman Gill', 'Suryakumar Yadav', 'KL Rahul',
      'Hardik Pandya', 'Ravindra Jadeja', 'Axar Patel', 'Kuldeep Yadav', 'Jasprit Bumrah', 'Mohammed Siraj'],
    bowlers: ['Jasprit Bumrah', 'Mohammed Siraj', 'Hardik Pandya', 'Ravindra Jadeja', 'Axar Patel', 'Kuldeep Yadav'],
  },
  Australia: {
    batters: ['Travis Head', 'David Warner', 'Steve Smith', 'Marnus Labuschagne', 'Glenn Maxwell',
      'Mitchell Marsh', 'Alex Carey', 'Pat Cummins', 'Mitchell Starc', 'Adam Zampa', 'Josh Hazlewood'],
    bowlers: ['Pat Cummins', 'Mitchell Starc', 'Josh Hazlewood', 'Adam Zampa', 'Glenn Maxwell', 'Mitchell Marsh'],
  },
};

const DISMISSALS = ['b', 'lbw', 'c & b', 'c sub b', 'run out', 'stumped'];

function weightedRun(rng) {
  const r = rng();
  if (r < 0.34) return 0;
  if (r < 0.62) return 1;
  if (r < 0.74) return 2;
  if (r < 0.77) return 3;
  if (r < 0.93) return 4;
  return 6;
}

/** Derive the current innings state purely from the last stored ball (restart-safe). */
function currentState(db, match) {
  const latest = getLatestBall(db, match.id);
  if (!latest) {
    return { innings: 1, matchNumber: 1, runs: 0, wickets: 0, legalBalls: 0, seq: 0, ended: false };
  }
  const ended = latest.legal_balls >= match.overs_limit * 6 || latest.total_wickets >= match.max_wickets;
  return {
    innings: latest.innings,
    matchNumber: latest.match_number,
    runs: latest.total_runs,
    wickets: latest.total_wickets,
    legalBalls: latest.legal_balls,
    seq: latest.seq,
    ended,
    latest,
  };
}

function strikerIndex(db, matchId, innings, matchNumber, wickets) {
  const balls = getInningsBalls(db, matchId, innings, matchNumber);
  const oddRuns = balls.reduce((n, b) => n + (deliveryRuns(b) % 2), 0);
  return (wickets + (oddRuns % 2)) % 11;
}

export function createSimulator({ db, hub, rng = Math.random, intervalMs = Number(process.env.SIM_INTERVAL_MS || 2500) }) {
  let timer = null;
  let stopped = false;
  let finalizedInnings = new Set();
  const matchId = 'demo';

  function emit(match, payload) {
    hub?.emit(matchId, payload);
  }

  /** Score every prediction for a completed over (10 exact bucket, 3 adjacent). */
  function scoreCompletedOver(match, ball) {
    const overBalls = getBallsInWindow(db, matchId, ball.innings, ball.match_number, ball.over_number);
    const runs = overBalls.reduce((sum, b) => sum + deliveryRuns(b), 0);
    const actualBucket = bucketForRuns(runs);
    const predictions = getPredictionsForOver(db, matchId, ball.innings, ball.match_number, ball.over_number);
    for (const p of predictions) {
      if (!p.scored) {
        const pts = predictionPoints(p.bucket, actualBucket);
        // local import via closure below to avoid circular dependencies
        scoreOnePrediction(p.id, pts);
      }
    }
    emit(match, {
      type: 'prediction_scored',
      innings: ball.innings,
      matchNumber: ball.match_number,
      over: ball.over_number,
      runs,
      bucket: actualBucket,
      scored: predictions.length,
    });
  }

  function scoreOnePrediction(id, points) {
    db.prepare('UPDATE predictions SET points = ?, scored = 1 WHERE id = ?').run(points, id);
  }

  async function finalizeInnings(match, state) {
    const key = `${state.matchNumber}:${state.innings}`;
    if (finalizedInnings.has(key)) return;
    finalizedInnings.add(key);
    try {
      const result = await generateInningsSummary(db, matchId, state.innings, state.matchNumber);
      if (!result) return;
      const s = state;
      saveInningsSummary(db, {
        matchId,
        innings: s.innings,
        matchNumber: s.matchNumber,
        score: s.runs,
        wickets: s.wickets,
        overs: formatOvers(s.legalBalls),
        summary: result.summary,
        highlights: result.highlights,
      });
      emit(match, {
        type: 'innings_end',
        innings: s.innings,
        matchNumber: s.matchNumber,
        score: s.runs,
        wickets: s.wickets,
        overs: formatOvers(s.legalBalls),
        summary: result.summary,
        highlights: result.highlights,
      });
    } catch (err) {
      console.warn('[simulator] innings summary failed:', err.message);
    }
  }

  /** Simulate exactly one delivery and fan it out. Returns the stored ball. */
  function simulateOneBall(forced = null) {
    const match = getMatch(db, matchId);
    if (!match) return null;
    let state = currentState(db, match);

    // If previous innings ended, seamlessly begin the next one (seq keeps climbing).
    if (state.ended) {
      if (state.innings === 1) {
        state = { ...state, innings: 2, runs: 0, wickets: 0, legalBalls: 0, ended: false };
      } else {
        state = { ...state, innings: 1, matchNumber: state.matchNumber + 1, runs: 0, wickets: 0, legalBalls: 0, ended: false };
      }
    }

    const battingTeam = state.innings === 1 ? match.team_a : match.team_b;
    const bowlingTeam = state.innings === 1 ? match.team_b : match.team_a;
    const batLineup = LINEUPS[battingTeam]?.batters || LINEUPS.India.batters;
    const bowlLineup = LINEUPS[bowlingTeam]?.bowlers || LINEUPS.Australia.bowlers;
    const striker = batLineup[strikerIndex(db, matchId, state.innings, state.matchNumber, state.wickets) % batLineup.length];
    const bowler = bowlLineup[Math.floor(state.legalBalls / 6) % bowlLineup.length];

    const roll = forced || {};
    const p = rng();
    let isWicket = roll.isWicket !== undefined ? Boolean(roll.isWicket) : p < 0.045;
    let extraType = roll.extraType !== undefined ? roll.extraType : null;
    if (roll.extraType === undefined && extraType === null) {
      if (p >= 0.045 && p < 0.085) extraType = 'wide';
      else if (p >= 0.085 && p < 0.105) extraType = 'noball';
    }
    if (extraType) isWicket = false; // wides/no-balls cannot be wickets in this simulator
    const runs = roll.runs !== undefined ? Number(roll.runs) : weightedRun(rng);
    const extraRuns = extraType === 'wide' ? 1 : extraType === 'noball' ? 1 : 0;
    const wicketType = isWicket ? DISMISSALS[Math.floor(rng() * DISMISSALS.length)] : null;
    const dismissed = isWicket
      ? (wicketType === 'b' || wicketType === 'lbw' || wicketType === 'c & b'
        ? `${wicketType === 'c & b' ? 'c & b ' : ''}${bowler}`
        : `${wicketType} ${bowler}`)
      : null;

    const legalBalls = state.legalBalls + (extraType ? 0 : 1);
    const totalRuns = state.runs + runs + extraRuns;
    const totalWickets = state.wickets + (isWicket ? 1 : 0);
    const overNumber = Math.floor(state.legalBalls / 6);
    const ballInOver = (state.legalBalls % 6) + 1;
    const scoreSnapshot = {
      runs: totalRuns, wickets: totalWickets, legalBalls, overs: formatOvers(legalBalls),
    };

    const ball = {
      match_id: matchId,
      seq: nextSeq(db, matchId),
      innings: state.innings,
      match_number: state.matchNumber,
      over_number: overNumber,
      ball_in_over: ballInOver,
      legal_ball_number: legalBalls,
      batter: striker,
      bowler,
      runs,
      extra_type: extraType,
      extra_runs: extraRuns,
      is_wicket: isWicket ? 1 : 0,
      wicket_type: wicketType,
      dismissed,
      total_runs: totalRuns,
      total_wickets: totalWickets,
      legal_balls: legalBalls,
      commentary: fallbackCommentary({ batter: striker, bowler, over_number: overNumber, ball_in_over: ballInOver, runs, extra_type: extraType, extra_runs: extraRuns, is_wicket: isWicket ? 1 : 0, wicket_type: wicketType, dismissed }, scoreSnapshot),
      commentary_source: 'grounded-template',
      created_at: Date.now(),
    };

    const stored = insertBall(db, ball);
    // Live feed first, always. AI commentary is generated off the critical path.
    emit(match, { type: 'ball', ...stored });

    generateCommentary(stored, scoreSnapshot).then(({ text, source }) => {
      try {
        updateBallCommentary(db, stored.seq, matchId, text, source);
        emit(match, { type: 'commentary', seq: stored.seq, matchId, commentary: text, source });
      } catch { /* DB closed during shutdown */ }
    }).catch(() => {});

    if (legalBalls % 6 === 0) scoreCompletedOver(match, stored);

    const inningsEnded = legalBalls >= match.overs_limit * 6 || totalWickets >= match.max_wickets;
    if (inningsEnded) finalizeInnings(match, { ...state, runs: totalRuns, wickets: totalWickets, legalBalls });

    return stored;
  }

  function schedule() {
    if (stopped) return;
    const jitter = Math.round((rng() - 0.5) * 400);
    const wait = Math.min(2800, Math.max(2000, intervalMs + jitter));
    timer = setTimeout(() => {
      try {
        simulateOneBall();
      } catch (err) {
        console.error('[simulator] tick failed:', err.message);
      }
      schedule();
    }, wait);
    timer.unref?.();
  }

  function start({ seedBalls = 8 } = {}) {
    stopped = false;
    const latest = getLatestBall(db, matchId);
    if (!latest && seedBalls > 0) {
      for (let i = 0; i < seedBalls; i += 1) simulateOneBall();
    } else if (latest) {
      // Finalise an innings that ended while the server was down.
      const match = getMatch(db, matchId);
      const state = currentState(db, match);
      if (state.ended) finalizeInnings(match, state);
    }
    schedule();
  }

  function stop() {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
  }

  return { start, stop, simulateOneBall, getBallsSince };
}
