import crypto from 'node:crypto';
import { createUser, findUserByEmail, publicUser } from './db.js';

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || !stored.includes(':')) return false;
  const [salt, hex] = stored.split(':');
  const expected = Buffer.from(hex, 'hex');
  const actual = crypto.scryptSync(String(password), salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function issueToken(db, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  db.prepare('INSERT INTO tokens (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(sha256(token), userId, now, now + TOKEN_TTL_MS);
  return token;
}

export function userFromToken(db, token) {
  if (!token || typeof token !== 'string') return null;
  const now = Date.now();
  const row = db.prepare(`
    SELECT u.* FROM tokens t JOIN users u ON u.id = t.user_id
    WHERE t.token_hash = ? AND t.expires_at > ?
  `).get(sha256(token), now);
  return row ? publicUser(row) : null;
}

export function authenticateToken(db) {
  return (req, res, next) => {
    const header = req.headers.authorization || '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    const user = match ? userFromToken(db, match[1].trim()) : null;
    if (!user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    req.user = user;
    next();
  };
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Admin role required' });
  }
  next();
}

export function seedAccounts(db) {
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || 'Admin@Krikbuzz2026';
  if (!findUserByEmail(db, adminEmail)) {
    createUser(db, { email: adminEmail, name: 'Match Control', passwordHash: hashPassword(adminPassword), role: 'admin' });
  }
  const fanEmail = 'fan@krikbuzz.live';
  if (!findUserByEmail(db, fanEmail)) {
    createUser(db, { email: fanEmail, name: 'Samaksh', passwordHash: hashPassword('Fan@Krikbuzz2026'), role: 'fan' });
  }
  return { adminEmail, fanEmail };
}

export function registerUser(db, { email, password, name, adminCode }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { error: 'Enter a valid email address', status: 400 };
  }
  if (typeof password !== 'string' || password.length < 6) {
    return { error: 'Password must be at least 6 characters', status: 400 };
  }
  if (cleanName.length < 2 || cleanName.length > 40) {
    return { error: 'Name must be between 2 and 40 characters', status: 400 };
  }
  if (findUserByEmail(db, cleanEmail)) {
    return { error: 'An account with this email already exists', status: 409 };
  }
  // A client can never self-assign role:"admin". Admin signup requires the
  // server-configured invite code, and the default seeded admin is in .env.example.
  const invite = process.env.ADMIN_SIGNUP_CODE;
  const role = invite && adminCode === invite ? 'admin' : 'fan';
  const user = createUser(db, {
    email: cleanEmail,
    name: cleanName,
    passwordHash: hashPassword(password),
    role,
  });
  return { user: publicUser(user), token: issueToken(db, user.id) };
}

export function loginUser(db, { email, password }) {
  const user = findUserByEmail(db, email);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return { error: 'Invalid email or password', status: 401 };
  }
  return { user: publicUser(user), token: issueToken(db, user.id) };
}
