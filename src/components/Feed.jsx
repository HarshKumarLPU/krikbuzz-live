import React, { useMemo } from 'react';

function labelFor(ball) {
  if (ball.is_wicket) return { text: 'W', cls: 'chip-w' };
  if (ball.extra_type === 'wide') return { text: 'wd', cls: 'chip-extra' };
  if (ball.extra_type === 'noball') return { text: `nb${ball.runs || ''}`, cls: 'chip-extra' };
  if (ball.runs === 0) return { text: '•', cls: 'chip-dot' };
  if (ball.runs === 4) return { text: '4', cls: 'chip-four' };
  if (ball.runs === 6) return { text: '6', cls: 'chip-six' };
  return { text: String(ball.runs), cls: 'chip-run' };
}

export default function Feed({ balls, summary, loading }) {
  const grouped = useMemo(() => {
    const groups = [];
    for (const ball of balls) {
      const key = `${ball.innings}-${ball.match_number}-${ball.over_number}`;
      let last = groups.at(-1);
      if (!last || last.key !== key) {
        last = { key, innings: ball.innings, over: ball.over_number, matchNumber: ball.match_number, balls: [] };
        groups.push(last);
      }
      last.balls.push(ball);
    }
    return groups.reverse();
  }, [balls]);

  return (
    <section className="panel feed-panel" aria-label="Ball by ball commentary">
      <header className="panel-head">
        <div>
          <h2>Ball by ball</h2>
          <p className="panel-sub">AI commentary from delivery data only</p>
        </div>
        <span className="panel-tag">{balls.length} balls</span>
      </header>

      {summary && (
        <div className="innings-summary" role="region" aria-label="Innings summary">
          <div className="summary-label">INNINGS {summary.innings} SUMMARY · AI</div>
          <p className="summary-text">{summary.summary}</p>
          <ul className="summary-highlights">
            {summary.highlights.map((h, i) => <li key={i}>{h}</li>)}
          </ul>
        </div>
      )}

      {loading ? (
        <div className="skeleton-list" aria-busy="true">
          {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton-row" />)}
        </div>
      ) : grouped.length === 0 ? (
        <div className="empty-state">
          <strong>No deliveries yet</strong>
          <span>The live ball feed will appear here as soon as play begins.</span>
        </div>
      ) : (
        <div className="over-list">
          {grouped.map((group) => (
            <div key={group.key} className="over-group">
              <div className="over-heading">Over {group.over + 1} <span>· Innings {group.innings}</span></div>
              {[...group.balls].reverse().map((ball) => {
                const lbl = labelFor(ball);
                return (
                  <article key={ball.seq} className={`ball-row ${ball.is_wicket ? 'ball-row-wicket' : ''}`}>
                    <span className={`ball-chip ${lbl.cls}`} aria-label={`${lbl.text} runs`}>{lbl.text}</span>
                    <div className="ball-body">
                      <div className="ball-line">
                        <strong>{ball.batter}</strong>
                        <span className="ball-vs">vs {ball.bowler}</span>
                        <span className="ball-seq">#{ball.seq}</span>
                      </div>
                      <p className="ball-commentary">{ball.commentary || 'Commentary arriving…'}</p>
                      {ball.commentary_source === 'llm' && <span className="ai-badge">AI</span>}
                    </div>
                  </article>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
