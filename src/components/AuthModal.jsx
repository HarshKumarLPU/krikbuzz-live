import React, { useState } from 'react';
import { api, saveSession } from '../api.js';

export default function AuthModal({ onClose, onAuthenticated }) {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const path = mode === 'login' ? '/api/auth/login' : '/api/auth/signup';
      const body = mode === 'login' ? { email, password } : { email, password, name };
      const data = await api(path, { method: 'POST', body, token: null });
      saveSession(data);
      onAuthenticated(data.user);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function fill(kind) {
    setMode('login');
    setError('');
    if (kind === 'admin') {
      setEmail('admin@krikbuzz.live');
      setPassword('Admin@Krikbuzz2026');
    } else {
      setEmail('fan@krikbuzz.live');
      setPassword('Fan@Krikbuzz2026');
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="auth-title" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close">×</button>
        <div className="brand-mark small">KRIK<b>BUZZ</b><span className="brand-live">LIVE</span></div>
        <h2 id="auth-title">{mode === 'login' ? 'Welcome back' : 'Join the stadium'}</h2>
        <p className="modal-sub">Predict every over, chat with fans, and keep your score.</p>

        <div className="mode-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'active' : ''} onClick={() => { setMode('login'); setError(''); }}>Sign in</button>
          <button type="button" role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'active' : ''} onClick={() => { setMode('signup'); setError(''); }}>Create account</button>
        </div>

        <form onSubmit={submit} className="auth-form">
          {mode === 'signup' && (
            <label>Display name
              <input required minLength={2} maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoComplete="name" />
            </label>
          )}
          <label>Email
            <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" />
          </label>
          <label>Password
            <input required type="password" minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 6 characters" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
          </label>
          {error && <p className="inline-error" role="alert">{error}</p>}
          <button type="submit" className="btn-primary btn-block" disabled={busy}>
            {busy ? 'One moment…' : mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
        </form>

        <div className="quick-fill">
          <span>Quick test logins</span>
          <div>
            <button type="button" onClick={() => fill('fan')}>Demo fan</button>
            <button type="button" onClick={() => fill('admin')}>Match admin</button>
          </div>
        </div>
      </div>
    </div>
  );
}
