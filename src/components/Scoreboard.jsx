import React from 'react';

function ballChip(ball) {
  if (ball.is_wicket) return { label: 'W', cls: 'chip-w' };
  if (ball.extra_type === 'wide') return { label: 'wd', cls: 'chip-extra' };
  if (ball.extra_type === 'noball') return { label: `nb${ball.runs || ''}`, cls: 'chip-extra' };
  if (ball.runs === 0) return { label: '•', cls: 'chip-dot' };
  if (ball.runs === 4) return { label: '4', cls: 'chip-four' };
  if (ball.runs === 6) return { label: '6', cls: 'chip-six' };
  return { label: String(ball.runs), cls: 'chip-run' };
}

export default function Scoreboard({ match, score, recentBalls, battingTeam, bowlingTeam, stats, lastUpdated }) {
  const oversText = score?.overs || '0.0';
  const lastSix = recentBalls.slice(0, 6).reverse();
  const topBatter = stats?.topBatter;
  const topBowler = stats?.topBowler;

  return (
    <section className="scoreboard" aria-label="Live scoreboard">
      <div className="cb-score-head">
        <span className="cb-innings-tag">INNINGS {score?.innings || 1}</span>
        <span className="cb-vs">{battingTeam} <em>vs</em> {bowlingTeam}</span>
        <span className="cb-live-pill"><span className="cb-live-dot" /> LIVE</span>
      </div>

      <div className="cb-score-main">
        <div className="cb-score-left">
          <div className="cb-team-name">{battingTeam}</div>
          <div className="cb-score-line">
            <span className="cb-runs" aria-label={`${score?.runs ?? 0} runs`}>{score?.runs ?? 0}</span>
            <span className="cb-slash">/</span>
            <span className="cb-wickets" aria-label={`${score?.wickets ?? 0} wickets`}>{score?.wickets ?? 0}</span>
            <span className="cb-overs" aria-label={`${oversText} overs`}>({oversText} ov)</span>
          </div>
        </div>
        <div className="cb-score-right" role="status" aria-live="polite">
          <div className="cb-stat"><span>CRR</span><strong>{score?.runRate?.toFixed(2) ?? '0.00'}</strong></div>
          {score?.target && (
            <div className="cb-stat cb-target"><span>TARGET</span><strong>{score.target}</strong></div>
          )}
          <div className="cb-stat"><span>EXTRAS</span><strong>{stats?.extras?.total ?? 0}</strong></div>
        </div>
      </div>

      <div className="cb-player-strip">
        {topBatter && (
          <div className="cb-player">
            <span className="cb-player-role">BAT</span>
            <strong>{topBatter.name}</strong>
            <span>{topBatter.runs} ({topBatter.ballsFaced})</span>
          </div>
        )}
        {topBowler && (
          <div className="cb-player">
            <span className="cb-player-role">BOWL</span>
            <strong>{topBowler.name}</strong>
            <span>{topBowler.wickets}/{topBowler.runs} ({topBowler.overs})</span>
          </div>
        )}
      </div>

      <div className="cb-recent" aria-label="Last six deliveries">
        <span className="cb-recent-label">RECENT BALLS</span>
        <div className="cb-recent-chips">
          {lastSix.length ? lastSix.map((b) => {
            const c = ballChip(b);
            return <span key={b.seq} className={`cb-ball ${c.cls}`} title={`${b.batter} ${c.label} off ${b.bowler}`}>{c.label}</span>;
          }) : <span className="cb-recent-empty">Waiting for first ball…</span>}
        </div>
        {lastUpdated && <span className="cb-updated">Updated just now</span>}
      </div>
    </section>
  );
}
