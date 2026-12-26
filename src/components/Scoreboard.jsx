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

export default function Scoreboard({ match, score, recentBalls, battingTeam, bowlingTeam, lastUpdated }) {
  const oversText = score?.overs || '0.0';
  const lastSix = recentBalls.slice(0, 6).reverse();

  return (
    <section className="scoreboard" aria-label="Live scoreboard">
      <div className="scoreboard-top">
        <div className="team-block">
          <span className="team-eyebrow">INNINGS {score?.innings || 1} · {battingTeam}</span>
          <div className="score-line">
            <span className="score-runs" aria-label={`${score?.runs ?? 0} runs`}>{score?.runs ?? 0}</span>
            <span className="score-slash">/</span>
            <span className="score-wickets" aria-label={`${score?.wickets ?? 0} wickets`}>{score?.wickets ?? 0}</span>
            <span className="score-overs" aria-label={`${oversText} overs`}>({oversText})</span>
          </div>
          <div className="score-meta">
            <span>CRR <strong>{score?.runRate?.toFixed(2) ?? '0.00'}</strong></span>
            <span className="dot-sep">·</span>
            <span>{bowlingTeam} bowling</span>
            {score?.target && (
              <>
                <span className="dot-sep">·</span>
                <span className="target-chip">Target {score.target}</span>
              </>
            )}
          </div>
        </div>
        <div className="live-stamp" role="status" aria-live="polite">
          <span className="pulse-dot" /> LIVE
        </div>
      </div>

      <div className="recent-strip" aria-label="Last six deliveries">
        <span className="recent-label">LAST 6 BALLS</span>
        <div className="recent-chips">
          {lastSix.length ? lastSix.map((b) => {
            const c = ballChip(b);
            return <span key={b.seq} className={`ball-chip ${c.cls}`} title={`${b.batter} ${c.label} off ${b.bowler}`}>{c.label}</span>;
          }) : <span className="recent-empty">Waiting for first ball…</span>}
        </div>
        {lastUpdated && <span className="recent-time">Updated just now</span>}
      </div>
    </section>
  );
}
