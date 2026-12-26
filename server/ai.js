import { formatOvers, runRate, deliveryRuns } from './scorecard.js';
import { getInningsBalls, getLeaderboard, getMatch } from './db.js';

const REFUSAL = "I don't have that in the stored match data. Ask about the score, top scorer, bowling, run rate, extras, boundaries, or recent balls.";

/* -------------------------------------------------------------------------- */
/* LLM provider (Gemini or Groq). Every call is short, optional and guarded.    */
/* -------------------------------------------------------------------------- */

export function aiConfig() {
  return {
    provider: (process.env.AI_PROVIDER || (process.env.AI_API_KEY ? 'gemini' : 'none')).toLowerCase(),
    apiKey: process.env.AI_API_KEY || '',
    model: process.env.AI_MODEL || '',
  };
}

export function aiEnabled() {
  const { provider, apiKey } = aiConfig();
  return Boolean(apiKey) && (provider === 'gemini' || provider === 'groq');
}

/** Non-secret diagnostic: lists model IDs available on the configured Groq key. */
export async function listGroqModels() {
  const { apiKey } = aiConfig();
  if (!apiKey) return { models: [] };
  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(5000),
    });
    const data = await res.json();
    return { status: res.status, models: (data.data || []).map((m) => m.id).slice(0, 40) };
  } catch (err) {
    return { error: err.message };
  }
}

/** Non-secret diagnostic: reports HTTP status/message of a test LLM call. */
export async function probeLLM(override = null) {
  const { provider, apiKey, model } = aiConfig();
  if (!apiKey) return { ok: false, error: 'AI_API_KEY is empty' };
  const chosen = override || model;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    let url;
    let body;
    let headers;
    if (provider === 'gemini') {
      const m = chosen || 'gemini-flash-lite-latest';
      url = `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(apiKey)}`;
      headers = { 'Content-Type': 'application/json' };
      body = { contents: [{ role: 'user', parts: [{ text: 'Reply with OK' }] }], generationConfig: { maxOutputTokens: 20 } };
    } else {
      url = 'https://api.groq.com/openai/v1/chat/completions';
      headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` };
      body = { model: chosen || 'qwen/qwen3.8-27b', max_tokens: 20, messages: [{ role: 'user', content: 'Reply with OK' }] };
    }
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal });
    const text = await res.text();
    return { ok: res.ok, status: res.status, provider, model: chosen || null, detail: text.slice(0, 300) };
  } catch (err) {
    return { ok: false, error: `${err.name}: ${err.message}`, cause: err.cause?.message || null };
  } finally {
    clearTimeout(timer);
  }
}

async function callLLM({ system, user, maxTokens = 120, timeoutMs = 2500 }) {
  const { provider, apiKey, model } = aiConfig();
  if (!apiKey || (provider !== 'gemini' && provider !== 'groq')) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let url;
    let body;
    let headers;
    if (provider === 'gemini') {
      const m = model || 'gemini-flash-lite-latest';
      url = `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(apiKey)}`;
      headers = { 'Content-Type': 'application/json' };
      body = {
        contents: [{ role: 'user', parts: [{ text: `${system}\n\n${user}` }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: maxTokens },
      };
    } else {
      const m = model || 'qwen/qwen3.8-27b';
      url = 'https://api.groq.com/openai/v1/chat/completions';
      headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` };
      body = {
        model: m,
        temperature: 0.2,
        max_tokens: maxTokens,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      };
    }
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = provider === 'gemini'
      ? data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim()
      : data?.choices?.[0]?.message?.content?.trim();
    return text || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/* -------------------------------------------------------------------------- */
/* Grounded facts from SQLite — the single source of truth for all AI output    */
/* -------------------------------------------------------------------------- */

export function buildMatchFacts(db, matchId, { innings = null, matchNumber = null } = {}) {
  const match = getMatch(db, matchId);
  if (!match) return null;
  // Default to the CURRENT mini-match so stats never mix innings from old loops.
  const latestOverall = db.prepare('SELECT match_number FROM balls WHERE match_id = ? ORDER BY seq DESC LIMIT 1').get(matchId);
  const activeMatchNumber = matchNumber ?? latestOverall?.match_number ?? 1;
  let balls = db.prepare('SELECT * FROM balls WHERE match_id = ? AND match_number = ? ORDER BY seq ASC')
    .all(matchId, activeMatchNumber).map((r) => ({ ...r }));
  if (innings !== null) balls = balls.filter((b) => b.innings === innings);
  const latest = balls.at(-1) || null;

  const batting = new Map();
  const bowling = new Map();
  let extras = 0;
  let wides = 0;
  let noBalls = 0;
  let fours = 0;
  let sixes = 0;
  let wickets = 0;

  for (const b of balls) {
    if (!batting.has(b.batter)) {
      batting.set(b.batter, { name: b.batter, runs: 0, ballsFaced: 0, fours: 0, sixes: 0, outs: 0 });
    }
    const bat = batting.get(b.batter);
    bat.runs += b.runs;
    if (b.extra_type !== 'wide') bat.ballsFaced += 1;
    if (b.runs === 4) { bat.fours += 1; fours += 1; }
    if (b.runs === 6) { bat.sixes += 1; sixes += 1; }
    if (b.is_wicket) bat.outs += 1;

    if (!bowling.has(b.bowler)) {
      bowling.set(b.bowler, { name: b.bowler, runs: 0, legalBalls: 0, wickets: 0, maidens: 0 });
    }
    const bowl = bowling.get(b.bowler);
    bowl.runs += deliveryRuns(b);
    if (b.extra_type !== 'wide' && b.extra_type !== 'noball') bowl.legalBalls += 1;
    if (b.is_wicket) bowl.wickets += 1;

    extras += b.extra_runs;
    if (b.extra_type === 'wide') wides += 1;
    if (b.extra_type === 'noball') noBalls += 1;
    wickets += b.is_wicket ? 1 : 0;
  }

  const batters = [...batting.values()].sort((a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced || a.name.localeCompare(b.name));
  const bowlers = [...bowling.values()].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs || a.name.localeCompare(b.name))
    .map((b) => ({ ...b, overs: formatOvers(b.legalBalls), economy: runRate(b.runs, b.legalBalls) }));

  const totalRuns = latest ? latest.total_runs : 0;
  const totalWickets = latest ? latest.total_wickets : wickets;
  const legalBalls = latest ? latest.legal_balls : 0;
  const currentMatchNumber = latest ? latest.match_number : (matchNumber || 1);
  const currentInnings = latest ? latest.innings : (innings || 1);

  // Target from the completed first innings of the current mini-match.
  const firstInningsEnd = db.prepare(`
    SELECT * FROM balls WHERE match_id = ? AND innings = 1 AND match_number = ?
    ORDER BY seq DESC LIMIT 1
  `).get(matchId, currentMatchNumber);
  const target = currentInnings === 2 && firstInningsEnd ? firstInningsEnd.total_runs + 1 : null;

  const recentBalls = balls.slice(-12).map((b) => ({
    seq: b.seq,
    over: `${b.over_number}.${b.ball_in_over}`,
    batter: b.batter,
    bowler: b.bowler,
    runs: deliveryRuns(b),
    extraType: b.extra_type,
    isWicket: Boolean(b.is_wicket),
  }));

  const leaderboard = getLeaderboard(db, matchId).slice(0, 5).map((r) => ({
    name: r.name, points: r.points, scored: r.scored, predictions: r.predictions,
  }));

  return {
    match: { id: match.id, title: match.title, teamA: match.team_a, teamB: match.team_b, oversLimit: match.overs_limit },
    score: {
      innings: currentInnings,
      matchNumber: currentMatchNumber,
      runs: totalRuns,
      wickets: totalWickets,
      legalBalls,
      overs: formatOvers(legalBalls),
      runRate: runRate(totalRuns, legalBalls),
      target,
      ballsRemaining: Math.max(0, match.overs_limit * 6 - legalBalls),
      requiredRunRate: target && target - totalRuns > 0 && match.overs_limit * 6 - legalBalls > 0
        ? Math.round(((target - totalRuns) * 6 / (match.overs_limit * 6 - legalBalls)) * 100) / 100
        : null,
    },
    extras: { total: extras, wides, noBalls },
    boundaries: { fours, sixes },
    batters,
    bowlers,
    recentBalls,
    leaderboard,
    totalDeliveries: balls.length,
  };
}

/** Collect every number that appears in the facts JSON — the LLM may use only these. */
export function allowedNumbers(facts) {
  const found = new Set();
  const walk = (v) => {
    if (typeof v === 'number') found.add(String(v));
    else if (typeof v === 'string') {
      for (const n of v.match(/\d+(?:\.\d+)?/g) || []) found.add(n);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(facts);
  return found;
}

const ALLOWED_PROPER_STARTERS = new Set([
  'The', 'He', 'She', 'It', 'They', 'Their', 'His', 'Her', 'In', 'On', 'At', 'For',
  'With', 'From', 'To', 'Over', 'An', 'And', 'But', 'After', 'Before', 'This', 'That',
  'These', 'Those', 'There', 'Here', 'As', 'By', 'Of', 'If', 'When', 'While', 'No',
  'Both', 'All', 'India', 'Australia',
]);

/**
 * Reject any answer containing a number OR a proper name absent from stored facts.
 * Combined with the prompt, this makes hallucinated stats and players impossible
 * to reach the user: a rejected answer falls back to a deterministic fact-based one.
 */
export function guardAnswer(answer, facts) {
  if (!answer) return null;
  const allowed = allowedNumbers(facts);
  const nums = answer.match(/\d+(?:\.\d+)?/g) || [];
  if (nums.some((n) => !allowed.has(n))) return null;
  if (answer.length > 500) return null;
  const factsText = JSON.stringify(facts);
  const allowedWords = new Set([
    ...ALLOWED_PROPER_STARTERS,
    ...(factsText.match(/\b[A-Z][a-zA-Z]{2,}\b/g) || []),
  ]);
  const properNouns = answer.match(/\b[A-Z][a-z]{2,}\b/g) || [];
  if (properNouns.some((w) => !allowedWords.has(w))) return null;
  return answer;
}

/* -------------------------------------------------------------------------- */
/* Deterministic grounded answers (also used as the no-key / guard fallback)    */
/* -------------------------------------------------------------------------- */

export function deterministicAnswer(question, facts) {
  const q = String(question || '').toLowerCase().trim();
  const { score, batters, bowlers, extras, boundaries, recentBalls, leaderboard, match } = facts;
  const team = score.innings === 1 ? match.teamA : match.teamB;

  if (/top scorer|highest score|most runs|leading run|best batter|best bat/.test(q)) {
    const b = batters[0];
    if (!b) return 'No batting data has been recorded yet.';
    return `${b.name} is the top scorer with ${b.runs} runs from ${b.ballsFaced} balls (${b.fours} fours, ${b.sixes} sixes).`;
  }
  if (/score|how many runs|runs so far|total|current/.test(q) && !/run rate|required/.test(q)) {
    return `${team} are ${score.runs}/${score.wickets} in ${score.overs} overs at a run rate of ${score.runRate}.`;
  }
  if (/run rate|rrr|required rate|needed/.test(q)) {
    if (score.requiredRunRate !== null && score.target !== null) {
      return `The target is ${score.target}. Required run rate is ${score.requiredRunRate} with ${score.ballsRemaining} balls remaining; current run rate is ${score.runRate}.`;
    }
    return `The current run rate is ${score.runRate} after ${score.overs} overs.`;
  }
  if (/target|chase|chasing|to win|need to/.test(q)) {
    if (score.target !== null) return `${team} need ${score.target} to win; they are ${score.runs}/${score.wickets} in ${score.overs} overs.`;
    return `The target will be set once the first innings ends; ${match.teamA} are currently ${score.runs}/${score.wickets}.`;
  }
  if (/best bowler|bowling|wickets taken|who took|took a wicket|dismissed|got out/.test(q)) {
    const wicketTakers = bowlers.filter((b) => b.wickets > 0);
    if (!wicketTakers.length) return `No wickets have fallen yet. ${bowlers[0] ? `${bowlers[0].name} has bowled ${bowlers[0].overs} overs for ${bowlers[0].runs} runs.` : ''}`.trim();
    const top = wicketTakers[0];
    return `${top.name} is the leading wicket-taker with ${top.wickets} for ${top.runs} in ${top.overs} overs.`;
  }
  if (/wicket|how many out|lost/.test(q)) {
    return `${team} have lost ${score.wickets} wickets in ${score.overs} overs.`;
  }
  if (/extras|wide|no.?ball/.test(q)) {
    return `Extras so far: ${extras.total} (${extras.wides} wides, ${extras.noBalls} no-balls).`;
  }
  if (/six|four|boundary|boundaries/.test(q)) {
    return `The innings has ${boundaries.fours} fours and ${boundaries.sixes} sixes.`;
  }
  if (/last over|recent|last ball|last \d+|last five|last 5/.test(q)) {
    if (!recentBalls.length) return 'No deliveries have been bowled yet.';
    const slice = /last ball/.test(q) ? recentBalls.slice(-1)
      : /last (five|5)/.test(q) ? recentBalls.slice(-5)
        : /last over/.test(q) ? recentBalls.slice(-6) : recentBalls.slice(-5);
    return `Recent deliveries: ${slice.map((b) => `${b.batter} ${b.runs}${b.isWicket ? ' (W)' : ''} vs ${b.bowler} [${b.over}]`).join('; ')}.`;
  }
  if (/over|balls left|how long|remaining/.test(q)) {
    return `${score.overs} overs bowled, ${score.ballsRemaining} legal balls remaining in the innings.`;
  }
  if (/leaderboard|leader|top of the|points|prediction/.test(q)) {
    const top = leaderboard[0];
    if (!top) return 'No predictions have been scored yet.';
    return `${top.name} leads the prediction leaderboard with ${top.points} points from ${top.scored} scored predictions.`;
  }
  if (/who is batting|at the crease|who won|result|winner/.test(q)) {
    return score.wickets >= 10 || score.legalBalls >= match.oversLimit * 6
      ? `The innings is complete at ${score.runs}/${score.wickets} in ${score.overs} overs.`
      : `${team} are batting at ${score.runs}/${score.wickets} in ${score.overs} overs.`;
  }
  return REFUSAL;
}

export function answerQuestion(question, facts) {
  const fallback = deterministicAnswer(question, facts);
  if (!aiEnabled()) return { answer: fallback, source: 'grounded-rules' };
  const factsJson = JSON.stringify(facts);
  return callLLM({
    system: 'You are Krikbuzz Live match analyst. Answer using ONLY the facts in the JSON below. Never invent, assume, or compute any number that is not literally present in the facts. Never name a player who is not in the facts. Answer in at most 2 short sentences. If the facts do not contain the answer, respond exactly: I don\'t have that in the stored match data.',
    user: `FACTS:\n${factsJson}\n\nQUESTION: ${question}`,
    maxTokens: 140,
    timeoutMs: 2200,
  }).then((text) => {
    const clean = text?.replace(/\s+/g, ' ').trim();
    const safe = guardAnswer(clean, facts);
    return safe ? { answer: safe, source: 'llm-grounded' } : { answer: fallback, source: 'grounded-rules' };
  });
}

/* -------------------------------------------------------------------------- */
/* Ball commentary — ball-data only, generated asynchronously                  */
/* -------------------------------------------------------------------------- */

export function fallbackCommentary(ball, score) {
  const name = ball.batter;
  const bowler = ball.bowler;
  const overStr = `${ball.over_number}.${ball.ball_in_over}`;
  if (ball.is_wicket) {
    const kind = ball.wicket_type ? ` (${ball.wicket_type})` : '';
    return `WICKET! ${name} ${ball.dismissed || 'is out'}${kind} off ${bowler} — ${score.runs}/${score.wickets} in ${score.overs} overs.`;
  }
  if (ball.extra_type === 'wide') {
    return `Wide from ${bowler}, an extra run — ${score.runs}/${score.wickets}.`;
  }
  if (ball.extra_type === 'noball') {
    return `No-ball! ${bowler} oversteps and ${name} adds ${(ball.runs || 0) + ball.extra_runs} — ${score.runs}/${score.wickets}.`;
  }
  if (ball.runs === 6) return `SIX! ${name} launches ${bowler} over the rope — ${score.runs}/${score.wickets} in ${score.overs} overs.`;
  if (ball.runs === 4) return `FOUR! ${name} finds the gap off ${bowler} — ${score.runs}/${score.wickets} in ${score.overs} overs.`;
  if (ball.runs === 0) return `Dot ball, ${bowler} to ${name} — ${score.runs}/${score.wickets} in ${score.overs} overs.`;
  return `${ball.runs} run${ball.runs > 1 ? 's' : ''} to ${name} off ${bowler} — ${score.runs}/${score.wickets} in ${score.overs} overs.`;
}

export function generateCommentary(ball, score) {
  const fallback = fallbackCommentary(ball, score);
  if (!aiEnabled()) return Promise.resolve({ text: fallback, source: 'grounded-template' });
  const deliveryOnly = {
    batter: ball.batter,
    bowler: ball.bowler,
    over: `${ball.over_number}.${ball.ball_in_over}`,
    runsOffBat: ball.runs,
    extraType: ball.extra_type,
    extraRuns: ball.extra_runs,
    isWicket: Boolean(ball.is_wicket),
    wicketType: ball.wicket_type,
    inningsScore: `${score.runs}/${score.wickets} in ${score.overs} overs`,
  };
  return callLLM({
    system: 'Write exactly ONE crisp line of live cricket commentary (max 16 words) about this single delivery. Use only the names and numbers in the delivery JSON. Never invent stats, events, or players. No hashtags, no markdown, no emojis.',
    user: JSON.stringify(deliveryOnly),
    maxTokens: 100,
    timeoutMs: 3000,
  }).then((text) => {
    const clean = text?.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
    const facts = { ...deliveryOnly, ...score };
    const reason = !clean ? 'empty/timeout'
      : clean.split(/\s+/).length > 24 ? 'too long'
        : !guardAnswer(clean, facts) ? 'guard rejected'
          : null;
    if (reason) {
      if (process.env.AI_DEBUG === '1') console.log('[ai:commentary fallback]', reason, clean?.slice(0, 140));
      return { text: fallback, source: 'grounded-template' };
    }
    return { text: clean, source: 'llm' };
  });
}

/* -------------------------------------------------------------------------- */
/* Chat moderation — fast local guardrails + optional LLM classifier            */
/* -------------------------------------------------------------------------- */

const ABUSE_TERMS = [
  'fuck', 'fucking', 'fucker', 'shit', 'bullshit', 'bastard', 'asshole', 'bitch',
  'dickhead', 'cunt', 'motherfucker', 'prick', 'slut', 'whore', 'idiot', 'moron',
  'stupid', 'loser', 'trash', 'scum', 'pig', 'rape', 'kill yourself', 'kys',
  'go die', 'i hate you', 'terrorist', 'nigger', 'nigga', 'chink', 'paki', 'gook',
  'retard', 'faggot', 'dyke', 'sucks', 'shut the fuck up', 'stfu',
];

export function localModerate(text) {
  const raw = String(text || '').trim();
  if (!raw) return { allowed: false, reason: 'Message cannot be empty' };
  if (raw.length > 240) return { allowed: false, reason: 'Message is too long (max 240 characters)' };
  const norm = raw.toLowerCase().replace(/[^a-z0-9\s]/g, '');
  const compact = norm.replace(/\s+/g, ' ');
  for (const term of ABUSE_TERMS) {
    const needle = term.replace(/[^a-z0-9\s]/g, '');
    if (compact.includes(needle)) {
      return { allowed: false, reason: 'Message blocked by abuse moderation' };
    }
  }
  if (/(.)\1{6,}/.test(raw) || /(https?:\/\/|www\.)/i.test(raw)) {
    return { allowed: false, reason: 'Spam or links are not allowed' };
  }
  return { allowed: true };
}

export async function moderateChat(text) {
  const local = localModerate(text);
  if (!local.allowed) return local;
  if (!aiEnabled()) return local;
  const verdict = await callLLM({
    system: 'You are a live cricket chat moderator. Reply with exactly one word: BLOCK if the message contains abuse, slurs, harassment, hate speech, threats, or sexual content; otherwise ALLOW. Normal cricket banter, cheering, and criticism of a team or player is ALLOW.',
    user: String(text),
    maxTokens: 4,
    timeoutMs: 1100,
  });
  if (verdict && /^BLOCK\b/i.test(verdict.trim())) {
    return { allowed: false, reason: 'Message blocked by AI moderation' };
  }
  return { allowed: true };
}

/* -------------------------------------------------------------------------- */
/* Innings summary with 3 highlights (G2)                                       */
/* -------------------------------------------------------------------------- */

export function inningsHighlights(balls, match) {
  const inningsBalls = balls.filter((b) => b.innings === inningsOf(balls) && b.match_number === (balls[0]?.match_number || 1));
  const byBatter = new Map();
  const byBowler = new Map();
  const byOver = new Map();
  let lastWicket = null;
  let biggestBoundary = null;
  for (const b of inningsBalls) {
    const bat = byBatter.get(b.batter) || { name: b.batter, runs: 0, balls: 0, fours: 0, sixes: 0 };
    bat.runs += b.runs;
    bat.balls += b.extra_type === 'wide' ? 0 : 1;
    if (b.runs === 4) bat.fours += 1;
    if (b.runs === 6) bat.sixes += 1;
    byBatter.set(b.batter, bat);
    const bowl = byBowler.get(b.bowler) || { name: b.bowler, runs: 0, wickets: 0 };
    bowl.runs += deliveryRuns(b);
    bowl.wickets += b.is_wicket ? 1 : 0;
    byBowler.set(b.bowler, bowl);
    byOver.set(b.over_number, (byOver.get(b.over_number) || 0) + deliveryRuns(b));
    if (b.is_wicket) lastWicket = b;
    if ((b.runs === 6 || b.runs === 4) && (!biggestBoundary || b.runs > biggestBoundary.runs)) biggestBoundary = b;
  }
  const topBat = [...byBatter.values()].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const wicketTakers = [...byBowler.values()].filter((b) => b.wickets > 0).sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
  const topBowl = wicketTakers[0] || [...byBowler.values()].sort((a, b) => a.runs - b.runs)[0];
  const topOver = [...byOver.entries()].sort((a, b) => b[1] - a[1])[0];
  const highlights = [];
  if (topBat) highlights.push(`${topBat.name} top-scored with ${topBat.runs} off ${topBat.balls} balls (${topBat.fours} fours, ${topBat.sixes} sixes).`);
  if (topBowl && wicketTakers.length) highlights.push(`${topBowl.name} picked up ${topBowl.wickets} wicket${topBowl.wickets === 1 ? '' : 's'} for ${topBowl.runs} runs.`);
  if (lastWicket) {
    const mode = /run out|stumped/i.test(lastWicket.wicket_type || '');
    highlights.push(mode
      ? `Wicket: ${lastWicket.batter} was ${lastWicket.wicket_type} in over ${lastWicket.over_number + 1}.`
      : `Wicket: ${lastWicket.batter} ${lastWicket.dismissed || `b ${lastWicket.bowler}`} in over ${lastWicket.over_number + 1}.`);
  }
  if (topOver) highlights.push(`Over ${topOver[0] + 1} was the most expensive, yielding ${topOver[1]} runs.`);
  if (biggestBoundary && highlights.length < 3) highlights.push(`${biggestBoundary.batter} hit a ${biggestBoundary.runs} off ${biggestBoundary.bowler}.`);
  if (topBowl && !wicketTakers.length && highlights.length < 3) highlights.push(`${topBowl.name} conceded ${topBowl.runs} runs without taking a wicket.`);
  return highlights.slice(0, 3);
}

function inningsOf(balls) {
  return balls[0]?.innings ?? 1;
}

export async function generateInningsSummary(db, matchId, innings, matchNumber) {
  const facts = buildMatchFacts(db, matchId, { innings, matchNumber });
  const balls = getInningsBalls(db, matchId, innings, matchNumber);
  if (!facts || !balls.length) return null;
  const highlights = inningsHighlights(balls, facts.match);
  const s = facts.score;
  const team = innings === 1 ? facts.match.teamA : facts.match.teamB;
  const fallback = `${team} posted ${s.runs}/${s.wickets} in ${s.overs} overs. ${highlights.join(' ')}`;
  if (!aiEnabled()) return { summary: fallback, highlights };
  const text = await callLLM({
    system: 'Write a 2-sentence innings summary using ONLY the JSON facts. Never invent or compute numbers not in the JSON. No markdown.',
    user: JSON.stringify({ team: innings === 1 ? facts.match.teamA : facts.match.teamB, score: s, highlights }),
    maxTokens: 120,
    timeoutMs: 2200,
  });
  const clean = text?.replace(/\s+/g, ' ').trim();
  const summary = guardAnswer(clean, { ...facts, highlights }) ? clean : fallback;
  return { summary, highlights };
}

