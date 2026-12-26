/**
 * Pure scorecard and prediction rules.
 * No I/O here so every rule can be unit tested directly.
 */

export const BUCKETS = ['0-5', '6-10', '11+'];

export function bucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function predictionPoints(predicted, actual) {
  if (!BUCKETS.includes(predicted) || !BUCKETS.includes(actual)) return 0;
  if (predicted === actual) return 10;
  return Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual)) === 1 ? 3 : 0;
}

export function formatOvers(legalBalls) {
  const n = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(n / 6)}.${n % 6}`;
}

export function runRate(runs, legalBalls) {
  if (!legalBalls) return 0;
  return Math.round((runs * 6 / legalBalls) * 100) / 100;
}

/**
 * Apply one delivery to a scorecard state.
 * Wide / no-ball do not consume a legal ball, but do add to the innings total.
 * @param {{runs:number, wickets:number, legalBalls:number, overNumber:number, ballInOver:number}} state
 * @param {{runs:number, extraType:string|null, extraRuns:number, isWicket:number|boolean}} ball
 */
export function applyBallToState(state, ball) {
  const isExtra = ball.extraType === 'wide' || ball.extraType === 'noball';
  const legal = !isExtra;
  const ballRuns = (ball.runs || 0) + (ball.extraRuns || 0);
  const legalBalls = state.legalBalls + (legal ? 1 : 0);
  return {
    runs: state.runs + ballRuns,
    wickets: state.wickets + (ball.isWicket ? 1 : 0),
    legalBalls,
    overNumber: Math.floor(legalBalls / 6),
    ballInOver: legalBalls % 6,
  };
}

/** Total runs in one delivery (bat runs + extras), for camelCase or DB rows. */
export function deliveryRuns(ball) {
  return (ball.runs || 0) + (ball.extraRuns ?? ball.extra_runs ?? 0);
}

/**
 * The open prediction window is always the NEXT over to start:
 *   legalBalls 0        -> over 0
 *   legalBalls 1..6     -> over 1 (over 0 is locked once its first ball arrives)
 *   legalBalls 7..12    -> over 2
 * `Math.ceil(legalBalls / 6)` gives fans ~6 deliveries to lock in before the
 * predicted over starts, and scoring happens after all 6 legal balls of it.
 */
export function openPredictionWindow(latestBall, oversLimit = 5, matchNumber = 1) {
  if (!latestBall) {
    return { innings: 1, over: 0, matchNumber, status: 'open' };
  }
  const legalBalls = latestBall.legal_balls ?? 0;
  if (legalBalls >= oversLimit * 6 || (latestBall.total_wickets ?? 0) >= 10) {
    return { innings: latestBall.innings, over: null, matchNumber: latestBall.match_number, status: 'innings_over' };
  }
  const over = Math.ceil(legalBalls / 6);
  if (over >= oversLimit) {
    return { innings: latestBall.innings, over: null, matchNumber: latestBall.match_number, status: 'innings_over' };
  }
  return {
    innings: latestBall.innings,
    over,
    matchNumber: latestBall.match_number,
    status: 'open',
  };
}

/** Build the public scoreboard object returned by API/WS. */
export function scoreboardFromLatest(latestBall, match, inningsRunsByNumber = {}) {
  if (!latestBall) {
    return {
      matchId: match.id,
      innings: 1,
      matchNumber: 1,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      runRate: 0,
      target: null,
      status: 'live',
      lastUpdated: null,
    };
  }
  // Target in innings 2 is the completed first-innings total + 1.
  const firstInningsRuns = inningsRunsByNumber[1] ?? null;
  return {
    matchId: match.id,
    innings: latestBall.innings,
    matchNumber: latestBall.match_number,
    runs: latestBall.total_runs,
    wickets: latestBall.total_wickets,
    legalBalls: latestBall.legal_balls,
    overs: formatOvers(latestBall.legal_balls),
    runRate: runRate(latestBall.total_runs, latestBall.legal_balls),
    target: latestBall.innings === 2 && firstInningsRuns !== null ? firstInningsRuns + 1 : null,
    status: match.status || 'live',
    lastUpdated: latestBall.created_at,
  };
}
