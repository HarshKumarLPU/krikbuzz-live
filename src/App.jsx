import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, clearSession, getSavedUser, wsUrl } from './api.js';
import Scoreboard from './components/Scoreboard.jsx';
import Feed from './components/Feed.jsx';
import Predictions from './components/Predictions.jsx';
import Leaderboard from './components/Leaderboard.jsx';
import Chat from './components/Chat.jsx';
import Ask from './components/Ask.jsx';
import AuthModal from './components/AuthModal.jsx';

const MATCH_ID = 'demo';
const MAX_FEED_BALLS = 120;

function formatOvers(n) {
  const v = Math.max(0, Math.floor(n));
  return `${Math.floor(v / 6)}.${v % 6}`;
}

function runRate(runs, legalBalls) {
  return legalBalls ? Math.round((runs * 6 / legalBalls) * 100) / 100 : 0;
}

function windowFromBall(ball, oversLimit = 5) {
  if (!ball) return { innings: 1, over: 0, matchNumber: 1, status: 'open' };
  if (ball.legal_balls >= oversLimit * 6 || ball.total_wickets >= 10) {
    return { innings: ball.innings, over: null, matchNumber: ball.match_number, status: 'innings_over' };
  }
  const over = Math.ceil(ball.legal_balls / 6);
  if (over >= oversLimit) {
    return { innings: ball.innings, over: null, matchNumber: ball.match_number, status: 'innings_over' };
  }
  return { innings: ball.innings, over, matchNumber: ball.match_number, status: 'open' };
}

export default function App() {
  const [user, setUser] = useState(() => getSavedUser());
  const [match, setMatch] = useState(null);
  const [score, setScore] = useState(null);
  const [stats, setStats] = useState(null);
  const [balls, setBalls] = useState([]);
  const [messages, setMessages] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [predictionWindow, setPredictionWindow] = useState({ innings: 1, over: 0, matchNumber: 1, status: 'open' });
  const [myPrediction, setMyPrediction] = useState(null);
  const [lastOverResult, setLastOverResult] = useState(null);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [conn, setConn] = useState('connecting');
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  const [tab, setTab] = useState('score');
  const [authOpen, setAuthOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [predictBusy, setPredictBusy] = useState(false);
  const [predictError, setPredictError] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState('');
  const [askBusy, setAskBusy] = useState(false);
  const [askError, setAskError] = useState('');
  const [answer, setAnswer] = useState('');
  const [simBusy, setSimBusy] = useState(false);
  const [notif, setNotif] = useState(() => typeof Notification !== 'undefined' ? Notification.permission : 'default');

  const lastSeqRef = useRef(0);
  const wsRef = useRef(null);
  const retryRef = useRef(0);
  const toastTimer = useRef(null);

  const flash = useCallback((text) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 4200);
  }, []);

  const loadState = useCallback(async () => {
    const s = await api(`/api/matches/${MATCH_ID}/state`);
    const since = Math.max(0, (s.totalBalls || 0) - 80);
    const b = await api(`/api/matches/${MATCH_ID}/balls?since=${since}`);
    const lb = await api(`/api/matches/${MATCH_ID}/leaderboard`);
    setMatch(s.match);
    setScore(s.scoreboard);
    setStats(s.stats);
    setPredictionWindow(s.predictionWindow);
    setMyPrediction(s.myPrediction);
    setMessages(s.chat || []);
    setBalls(b.balls || []);
    setLeaderboard(lb.leaderboard || []);
    setSummary(s.lastSummary || (s.summaries?.[0] || null));
    lastSeqRef.current = Math.max(s.totalBalls || 0, b.balls?.at(-1)?.seq || 0);
    return s;
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadState().catch((err) => { if (!cancelled) setLoadError(err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [loadState]);

  // Refresh "my prediction" when the open over changes or auth changes.
  useEffect(() => {
    if (!user) { setMyPrediction(null); return; }
    const key = `${predictionWindow.innings}-${predictionWindow.over}-${predictionWindow.matchNumber}`;
    api(`/api/matches/${MATCH_ID}/state`)
      .then((s) => setMyPrediction(s.myPrediction))
      .catch(() => {});
    void key;
  }, [user, predictionWindow.innings, predictionWindow.over, predictionWindow.matchNumber]);

  const refreshLeaderboard = useCallback(() => {
    api(`/api/matches/${MATCH_ID}/leaderboard`)
      .then((d) => setLeaderboard(d.leaderboard || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    function onOnline() { setOnline(true); retryRef.current = 0; }
    function onOffline() { setOnline(false); setConn('offline'); }
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // WebSocket with seq-based replay on every (re)connect.
  useEffect(() => {
    if (loadError) return undefined;
    let closed = false;

    function connect() {
      if (closed) return;
      setConn((c) => (c === 'live' ? 'reconnecting' : c));
      const ws = new WebSocket(wsUrl(MATCH_ID, lastSeqRef.current));
      wsRef.current = ws;

      ws.onopen = () => {
        retryRef.current = 0;
        setConn('live');
      };

      ws.onmessage = (event) => {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        if (msg.type === 'ball') {
          if (msg.seq <= lastSeqRef.current) return;
          lastSeqRef.current = msg.seq;
          setBalls((prev) => [...prev, msg].slice(-MAX_FEED_BALLS));
          setScore((prev) => ({
            ...prev,
            innings: msg.innings,
            matchNumber: msg.match_number,
            runs: msg.total_runs,
            wickets: msg.total_wickets,
            legalBalls: msg.legal_balls,
            overs: formatOvers(msg.legal_balls),
            runRate: runRate(msg.total_runs, msg.legal_balls),
            lastUpdated: msg.created_at,
          }));
          setPredictionWindow((prev) => {
            const next = windowFromBall(msg, match?.overs_limit || 5);
            if (next.innings !== prev.innings || next.matchNumber !== prev.matchNumber) {
              loadState().catch(() => {});
            }
            return next;
          });
          if (msg.seq % 6 === 0) {
            api(`/api/matches/${MATCH_ID}/state`).then((s) => setStats(s.stats)).catch(() => {});
          }
          if (msg.is_wicket) {
            flash(`WICKET! ${msg.batter} ${msg.dismissed || 'is out'}`);
            if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              try {
                new Notification('WICKET · Krikbuzz Live', {
                  body: `${msg.batter} ${msg.dismissed || 'is out'} off ${msg.bowler} · ${msg.total_runs}/${msg.total_wickets}`,
                });
              } catch { /* notifications unsupported */ }
            }
          }
        } else if (msg.type === 'commentary') {
          setBalls((prev) => prev.map((b) => b.seq === msg.seq
            ? { ...b, commentary: msg.commentary, commentary_source: msg.source }
            : b));
        } else if (msg.type === 'chat') {
          setMessages((prev) => prev.some((m) => m.id === msg.message.id) ? prev : [...prev, msg.message].slice(-60));
        } else if (msg.type === 'prediction_scored') {
          setLastOverResult(msg);
          refreshLeaderboard();
          flash(`Over ${msg.over + 1}: ${msg.runs} runs → ${msg.bucket}`);
        } else if (msg.type === 'innings_end') {
          setSummary({ innings: msg.innings, summary: msg.summary, highlights: msg.highlights });
          flash(`Innings ${msg.innings} complete · ${msg.score}/${msg.wickets} (${msg.overs})`);
          loadState().catch(() => {});
        } else if (msg.type === 'prediction') {
          flash(`${msg.user} predicted ${msg.bucket} for over ${msg.over + 1}`);
        }
      };

      ws.onclose = () => {
        if (closed) return;
        setConn('reconnecting');
        const wait = Math.min(5000, 700 * (2 ** retryRef.current));
        retryRef.current += 1;
        setTimeout(connect, wait);
      };
      ws.onerror = () => { try { ws.close(); } catch { /* noop */ } };
    }

    connect();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && wsRef.current?.readyState === WebSocket.CLOSED) connect();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      closed = true;
      document.removeEventListener('visibilitychange', onVisible);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
    };
  }, [loadError, match?.overs_limit, loadState, refreshLeaderboard, flash]);

  function handleAuthError(err) {
    if (err?.status === 401) {
      setUser(null);
      setMyPrediction(null);
      setAuthOpen(true);
      flash('Session expired — please sign in again');
      return true;
    }
    return false;
  }

  async function requireUser() {
    if (user) return true;
    setAuthOpen(true);
    return false;
  }

  async function onPredict(payload) {
    if (!await requireUser()) return;
    setPredictBusy(true);
    setPredictError('');
    try {
      const res = await api(`/api/matches/${MATCH_ID}/predictions`, { method: 'POST', body: payload });
      setMyPrediction(res.prediction);
      flash(`Prediction locked: ${res.prediction.bucket}`);
    } catch (err) {
      if (!handleAuthError(err)) setPredictError(err.message);
      loadState().catch(() => {});
    } finally {
      setPredictBusy(false);
    }
  }

  async function onSend(text) {
    if (!await requireUser()) return false;
    setChatBusy(true);
    setChatError('');
    try {
      const res = await api(`/api/matches/${MATCH_ID}/chat`, { method: 'POST', body: { text } });
      setMessages((prev) => prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message].slice(-60));
      return true;
    } catch (err) {
      if (!handleAuthError(err)) setChatError(err.message);
      return false;
    } finally {
      setChatBusy(false);
    }
  }

  async function onAsk(question) {
    setAskBusy(true);
    setAskError('');
    try {
      const res = await api(`/api/matches/${MATCH_ID}/ask`, { method: 'POST', body: { question } });
      setAnswer(res.answer);
    } catch (err) {
      setAskError(err.message);
    } finally {
      setAskBusy(false);
    }
  }

  async function enableNotifications() {
    if (typeof Notification === 'undefined') return;
    const permission = await Notification.requestPermission();
    setNotif(permission);
    if (permission === 'granted') flash('Wicket alerts are on');
  }

  async function simulate(count) {
    setSimBusy(true);
    try {
      await api(`/api/matches/${MATCH_ID}/simulate`, { method: 'POST', body: { count } });
      flash(`Bowled ${count} ball${count > 1 ? 's' : ''}`);
    } catch (err) {
      if (!handleAuthError(err)) flash(err.message);
    } finally {
      setSimBusy(false);
    }
  }

  function logout() {
    clearSession();
    setUser(null);
    setMyPrediction(null);
    flash('Signed out');
  }

  const battingTeam = score?.innings === 2 ? match?.team_b : match?.team_a;
  const bowlingTeam = score?.innings === 2 ? match?.team_a : match?.team_b;
  const connLabel = !online ? 'OFFLINE' : conn === 'live' ? 'LIVE' : conn === 'connecting' ? 'CONNECTING' : 'RECONNECTING';

  return (
    <div className="app-shell">
      <a href="#main" className="skip-link">Skip to match content</a>

      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-mark">KRIK<b>BUZZ</b><span className="brand-live">LIVE</span></div>
          <div className="match-title">{match?.title || 'India vs Australia · 5-Over Blitz'}</div>
          <div className="topbar-actions">
            <span className={`conn-pill conn-${conn === 'live' && online ? 'live' : 'warn'}`} role="status" aria-live="polite">
              <span className="pulse-dot" /> {connLabel}
            </span>
            {notif === 'default' && typeof Notification !== 'undefined' && (
              <button type="button" className="top-btn" onClick={enableNotifications} title="Enable wicket push notifications" aria-label="Enable wicket alerts">🔔</button>
            )}
            {user ? (
              <div className="account-chip">
                <span className="avatar" aria-hidden="true">{user.name.charAt(0).toUpperCase()}</span>
                <span className="account-name">{user.name}</span>
                {user.role === 'admin' && <span className="admin-badge">ADMIN</span>}
                <button type="button" className="logout-btn" onClick={logout} aria-label="Sign out">Sign out</button>
              </div>
            ) : (
              <button type="button" className="btn-signin" onClick={() => setAuthOpen(true)}>Sign in</button>
            )}
          </div>
        </div>
      </header>

      {!online && (
        <div className="banner banner-warn" role="alert">
          You’re offline — showing the last cached scorecard. We’ll catch up on every missed ball when you reconnect.
        </div>
      )}
      {conn === 'reconnecting' && online && (
        <div className="banner banner-warn" role="status">
          Reconnecting… on reconnect we replay every ball since #{lastSeqRef.current}.
        </div>
      )}
      {loadError && (
        <div className="banner banner-error" role="alert">
          Could not load the match: {loadError}
          <button type="button" className="text-btn" onClick={() => { setLoadError(''); loadState().catch((e) => setLoadError(e.message)); }}>Retry</button>
        </div>
      )}
      {toast && <div className="toast" role="status" aria-live="polite">{toast}</div>}

      <main id="main" className="main-grid">
        <div className="col-primary">
          <div className={`panel-slot slot-score ${tab === 'score' ? 'view-active' : ''}`}>
            {loading ? (
              <div className="skeleton-board" aria-busy="true" aria-label="Loading scoreboard">
                <div className="skeleton-line wide" /><div className="skeleton-line big" /><div className="skeleton-line" />
              </div>
            ) : (
              <Scoreboard
                match={match}
                score={score}
                recentBalls={balls.slice(0, 6)}
                battingTeam={battingTeam}
                bowlingTeam={bowlingTeam}
                stats={stats}
                lastUpdated={score?.lastUpdated}
              />
            )}

            {user?.role === 'admin' && (
              <div className="admin-bar" aria-label="Match control">
                <span>MATCH CONTROL</span>
                <button type="button" disabled={simBusy} onClick={() => simulate(1)}>Bowl 1 ball</button>
                <button type="button" disabled={simBusy} onClick={() => simulate(5)}>Bowl 5</button>
                <small>Admin-only simulator endpoint</small>
              </div>
            )}

            <Feed balls={balls} summary={summary} loading={loading} />
          </div>
        </div>

        <aside className="col-secondary" aria-label="Match interaction panels">
          <div className={`panel-slot slot-predict ${tab === 'predict' ? 'view-active' : ''}`}>
            <Predictions
              window={predictionWindow}
              myPrediction={myPrediction}
              lastOverResult={lastOverResult}
              user={user}
              onPredict={onPredict}
              busy={predictBusy}
              error={predictError}
            />
            <Leaderboard rows={leaderboard} />
          </div>
          <div className={`panel-slot slot-chat ${tab === 'chat' ? 'view-active' : ''}`}>
            <Chat messages={messages} user={user} onSend={onSend} busy={chatBusy} error={chatError} />
          </div>
          <div className={`panel-slot slot-ask ${tab === 'ask' ? 'view-active' : ''}`}>
            <Ask onAsk={onAsk} busy={askBusy} answer={answer} error={askError} />
          </div>
        </aside>
      </main>

      <nav className="bottom-tabs" aria-label="Match sections">
        {[
          { id: 'score', label: 'Score', icon: '◉' },
          { id: 'predict', label: 'Predict', icon: '◎' },
          { id: 'chat', label: 'Chat', icon: '💬' },
          { id: 'ask', label: 'Ask AI', icon: '✦' },
        ].map((t) => (
          <button key={t.id} type="button" className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}>
            <span aria-hidden="true">{t.icon}</span>{t.label}
          </button>
        ))}
      </nav>

      <footer className="footer">
        <span>KRIKBUZZ LIVE · Ball-by-ball realtime cricket</span>
        <span>Grounded AI · No invented numbers</span>
      </footer>

      {authOpen && <AuthModal onClose={() => setAuthOpen(false)} onAuthenticated={(u) => { setUser(u); flash(`Signed in as ${u.name}`); }} />}
    </div>
  );
}
