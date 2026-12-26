import React, { useState } from 'react';

const SUGGESTIONS = [
  'Who is the top scorer?',
  'What is the current run rate?',
  'How many extras?',
  'Who is the best bowler?',
  'Summarise the last balls',
];

export default function Ask({ onAsk, busy, answer, error }) {
  const [question, setQuestion] = useState('');
  const [listening, setListening] = useState(false);
  const SpeechRec = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

  function speak(text) {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.02;
    window.speechSynthesis.speak(u);
  }

  function listen() {
    if (!SpeechRec) return;
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (e) => {
      const q = e.results[0][0].transcript;
      setQuestion(q);
      onAsk(q);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    setListening(true);
    rec.start();
  }

  function submit(e) {
    e.preventDefault();
    if (!question.trim() || busy) return;
    onAsk(question.trim());
  }

  return (
    <section className="panel ask-panel" aria-label="Ask the match">
      <header className="panel-head">
        <div>
          <h2>Ask the match</h2>
          <p className="panel-sub">Answers grounded in stored ball data</p>
        </div>
        <span className="panel-tag grounded-tag">GROUNDED AI</span>
      </header>

      <div className="suggestions" aria-label="Suggested questions">
        {SUGGESTIONS.map((s) => (
          <button key={s} type="button" className="suggestion" disabled={busy} onClick={() => { setQuestion(s); onAsk(s); }}>
            {s}
          </button>
        ))}
      </div>

      <form className="ask-form" onSubmit={submit}>
        <label htmlFor="ask-input" className="sr-only">Ask a question about the match</label>
        <input
          id="ask-input"
          value={question}
          maxLength={300}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about score, top scorer, bowling…"
          autoComplete="off"
        />
        {SpeechRec && (
          <button type="button" className={`icon-btn ${listening ? 'listening' : ''}`} onClick={listen} aria-label="Ask using voice">
            🎙
          </button>
        )}
        <button type="submit" className="btn-primary" disabled={!question.trim() || busy} aria-label="Ask question">
          {busy ? '…' : 'Ask'}
        </button>
      </form>

      {error && <p className="inline-error" role="alert">{error}</p>}

      {answer ? (
        <div className="answer-card" role="status" aria-live="polite">
          <div className="answer-head">
            <span className="grounded-pill">✓ From match data</span>
            <button type="button" className="text-btn" onClick={() => speak(answer)} aria-label="Read answer aloud">🔊 Read aloud</button>
          </div>
          <p>{answer}</p>
        </div>
      ) : (
        <div className="ask-hint">Only numbers and names stored from real deliveries are used. If the data can’t answer, Krikbuzz says so.</div>
      )}
    </section>
  );
}
