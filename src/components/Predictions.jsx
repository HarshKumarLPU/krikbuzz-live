import React, { useState } from 'react';

const BUCKETS = [
  { key: '0-5', title: '0–5', sub: 'Tight over' },
  { key: '6-10', title: '6–10', sub: 'Steady' },
  { key: '11+', title: '11+', sub: 'Big over' },
];

export default function Predictions({ window: win, myPrediction, lastOverResult, user, onPredict, busy, error }) {
  const [choice, setChoice] = useState(null);
  const isOpen = win?.status === 'open';
  const selected = myPrediction?.bucket || choice;

  return (
    <section className="panel predict-panel" aria-label="Over predictions">
      <header className="panel-head">
        <div>
          <h2>Predict the over</h2>
          <p className="panel-sub">Lock in before the first ball</p>
        </div>
        <span className={`panel-tag ${isOpen ? 'tag-live' : 'tag-locked'}`}>
          {isOpen ? `OVER ${win.over + 1} OPEN` : 'LOCKED'}
        </span>
      </header>

      {!isOpen ? (
        <div className="locked-state">
          <div className="lock-icon" aria-hidden="true">🔒</div>
          <strong>Predictions are locked</strong>
          <p>{win?.status === 'innings_over' ? 'Innings complete — next over opens with the new innings.' : 'This over is already underway. We reopen as soon as the next over is due.'}</p>
        </div>
      ) : (
        <>
          <p className="predict-prompt">
            How many runs will be scored in <strong>over {win.over + 1}</strong> (innings {win.innings})?
          </p>
          <div className="bucket-grid" role="radiogroup" aria-label="Runs bucket">
            {BUCKETS.map((b) => (
              <button
                key={b.key}
                type="button"
                role="radio"
                aria-checked={selected === b.key}
                disabled={Boolean(myPrediction) || busy}
                className={`bucket-card ${selected === b.key ? 'selected' : ''}`}
                onClick={() => setChoice(b.key)}
              >
                <span className="bucket-title">{b.title}</span>
                <span className="bucket-sub">{b.sub}</span>
              </button>
            ))}
          </div>
          {myPrediction ? (
            <div className="predict-done" role="status">
              <span className="check-mark">✓</span>
              Locked in: <strong>{myPrediction.bucket}</strong> · {myPrediction.scored ? `${myPrediction.points} pts` : 'Awaiting over'}
            </div>
          ) : (
            <button
              type="button"
              className="btn-primary btn-block"
              disabled={!choice || busy}
              onClick={() => onPredict({ innings: win.innings, over: win.over, bucket: choice })}
            >
              {busy ? 'Submitting…' : user ? 'Lock prediction' : 'Sign in to predict'}
            </button>
          )}
          {error && <p className="inline-error" role="alert">{error}</p>}
        </>
      )}

      <div className="rules-row">
        <span><strong>10 pts</strong> exact bucket</span>
        <span><strong>3 pts</strong> adjacent bucket</span>
        <span>1 per fan per over</span>
      </div>

      {lastOverResult && (
        <div className="over-result">
          <span className="over-result-label">LAST OVER RESULT</span>
          <span>Over {lastOverResult.over + 1} went for <strong>{lastOverResult.runs}</strong> → <strong>{lastOverResult.bucket}</strong></span>
        </div>
      )}
    </section>
  );
}
