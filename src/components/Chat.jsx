import React, { useEffect, useRef, useState } from 'react';

export default function Chat({ messages, user, onSend, busy, error }) {
  const [text, setText] = useState('');
  const listRef = useRef(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  async function submit(e) {
    e.preventDefault();
    const value = text.trim();
    if (!value || busy) return;
    const ok = await onSend(value);
    if (ok) setText('');
  }

  return (
    <section className="panel chat-panel" aria-label="Fan chat">
      <header className="panel-head">
        <div>
          <h2>Fan chat</h2>
          <p className="panel-sub">5 messages / 10s · AI moderated</p>
        </div>
        <span className="panel-tag">{messages.length} msgs</span>
      </header>

      <div className="chat-list" ref={listRef} role="log" aria-live="polite" aria-relevant="additions">
        {messages.length === 0 ? (
          <div className="empty-state compact">
            <strong>Be the first to cheer</strong>
            <span>Chat appears here in real time for every fan watching.</span>
          </div>
        ) : messages.map((m) => (
          <div key={m.id} className={`chat-msg ${user && m.user_id === user.id ? 'chat-own' : ''}`}>
            <div className="chat-meta">
              <strong>{m.name}</strong>
              <time>{new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
            </div>
            <p>{m.text}</p>
          </div>
        ))}
      </div>

      <form className="chat-form" onSubmit={submit}>
        <label htmlFor="chat-input" className="sr-only">Your message</label>
        <input
          id="chat-input"
          value={text}
          maxLength={240}
          onChange={(e) => setText(e.target.value)}
          placeholder={user ? 'What a shot! Say something…' : 'Sign in to join the chat'}
          disabled={!user || busy}
          autoComplete="off"
        />
        <button type="submit" className="btn-primary" disabled={!user || !text.trim() || busy} aria-label="Send message">
          Send
        </button>
      </form>
      <div className="chat-foot">
        <span>{text.length}/240</span>
        {error && <span className="inline-error" role="alert">{error}</span>}
      </div>
    </section>
  );
}
