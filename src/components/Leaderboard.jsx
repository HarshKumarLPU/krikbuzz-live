import React from 'react';

export default function Leaderboard({ rows }) {
  return (
    <section className="panel leaderboard-panel" aria-label="Prediction leaderboard">
      <header className="panel-head">
        <div>
          <h2>Leaderboard</h2>
          <p className="panel-sub">Live prediction points</p>
        </div>
        <span className="panel-tag">TOP FANS</span>
      </header>
      {!rows?.length ? (
        <div className="empty-state compact">
          <strong>No points yet</strong>
          <span>Predict an over to put yourself on the board.</span>
        </div>
      ) : (
        <ol className="leader-list">
          {rows.slice(0, 8).map((row, i) => (
            <li key={row.user_id} className={`leader-row ${i === 0 ? 'leader-first' : ''}`}>
              <span className="leader-rank">{i + 1}</span>
              <span className="leader-name">{row.name}</span>
              <span className="leader-meta">{row.scored}/{row.predictions} scored</span>
              <span className="leader-points">{row.points} <small>pts</small></span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
