import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBallToState, bucketForRuns, formatOvers, openPredictionWindow,
  predictionPoints, runRate, deliveryRuns, scoreboardFromLatest,
} from '../server/scorecard.js';

test('bucket boundaries', () => {
  assert.equal(bucketForRuns(0), '0-5');
  assert.equal(bucketForRuns(5), '0-5');
  assert.equal(bucketForRuns(6), '6-10');
  assert.equal(bucketForRuns(10), '6-10');
  assert.equal(bucketForRuns(11), '11+');
  assert.equal(bucketForRuns(36), '11+');
});

test('prediction scoring: 10 exact, 3 adjacent, 0 two away', () => {
  assert.equal(predictionPoints('0-5', '0-5'), 10);
  assert.equal(predictionPoints('0-5', '6-10'), 3);
  assert.equal(predictionPoints('6-10', '0-5'), 3);
  assert.equal(predictionPoints('6-10', '11+'), 3);
  assert.equal(predictionPoints('0-5', '11+'), 0);
  assert.equal(predictionPoints('bad', '0-5'), 0);
});

test('overs formatting and run rate', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(8), '1.2');
  assert.equal(runRate(0, 0), 0);
  assert.equal(runRate(48, 12), 24);
  assert.equal(runRate(31, 8), 23.25);
});

test('scorecard applies legal balls and extras correctly', () => {
  let s = { runs: 0, wickets: 0, legalBalls: 0, overNumber: 0, ballInOver: 0 };
  s = applyBallToState(s, { runs: 4, extraType: null, extraRuns: 0, isWicket: 0 });
  assert.equal(s.runs, 4);
  assert.equal(s.legalBalls, 1);
  s = applyBallToState(s, { runs: 0, extraType: 'wide', extraRuns: 1, isWicket: 0 });
  assert.equal(s.runs, 5);
  assert.equal(s.legalBalls, 1);
  s = applyBallToState(s, { runs: 6, extraType: 'noball', extraRuns: 1, isWicket: 0 });
  assert.equal(s.runs, 12);
  assert.equal(s.legalBalls, 1);
  s = applyBallToState(s, { runs: 0, extraType: null, extraRuns: 0, isWicket: 1 });
  assert.equal(s.wickets, 1);
  assert.equal(s.legalBalls, 2);
  assert.equal(deliveryRuns({ runs: 6, extra_runs: 1 }), 7);
});

test('prediction window locks when an over starts and advances after 6 legal balls', () => {
  assert.deepEqual(openPredictionWindow(null), { innings: 1, over: 0, matchNumber: 1, status: 'open' });
  // First ball of over 0 locks over 0; over 1 is now open for predictions.
  const ball1 = { innings: 1, match_number: 1, legal_balls: 1, total_wickets: 0 };
  assert.equal(openPredictionWindow(ball1).over, 1);
  const endOver0 = { innings: 1, match_number: 1, legal_balls: 6, total_wickets: 0 };
  assert.equal(openPredictionWindow(endOver0).over, 1);
  const ballOver1 = { innings: 1, match_number: 1, legal_balls: 7, total_wickets: 0 };
  assert.equal(openPredictionWindow(ballOver1).over, 2);
  const inningsOver = { innings: 1, match_number: 1, legal_balls: 30, total_wickets: 3 };
  assert.equal(openPredictionWindow(inningsOver, 5).status, 'innings_over');
});

test('scoreboard exposes first-innings target during the chase', () => {
  const match = { id: 'demo', status: 'live' };
  const latest = {
    innings: 2, match_number: 1, total_runs: 12, total_wickets: 1,
    legal_balls: 8, created_at: 123,
  };
  const board = scoreboardFromLatest(latest, match, { 1: 59 });
  assert.equal(board.target, 60);
  assert.equal(board.overs, '1.2');
  assert.equal(board.runRate, 9);
});
