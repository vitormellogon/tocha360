import crypto from 'node:crypto';
import { db, nowIso } from './db.js';
import { config } from './config.js';

const COOKIE = 'ampt_sess';
const TTL_MS = 12 * 60 * 60 * 1000; // 12 horas
const SCRYPT = { N: 16384, r: 8, p: 1 };

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

export function verifyPassword(password, stored) {
  const [alg, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = crypto.scryptSync(String(password), Buffer.from(salt, 'base64'), expected.length, SCRYPT);
  return crypto.timingSafeEqual(actual, expected);
}

const sha256 = (t) => crypto.createHash('sha256').update(t).digest('hex');

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// O cookie fica limitado ao caminho da app (ex.: /tocha360 em praiadatocha.pt).
function cookie(value, maxAgeSec, path = '/') {
  return [
    `${COOKIE}=${value}`,
    `Path=${path}`,
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSec}`,
    config.secureCookies ? 'Secure' : null,
  ]
    .filter(Boolean)
    .join('; ');
}

export function login(username, password) {
  const user = db
    .prepare(
      `SELECT u.* FROM users u LEFT JOIN partners p ON p.id = u.partner_id
       WHERE u.username = ? AND u.active = 1 AND (u.role != 'parceiro' OR p.active = 1)`,
    )
    .get(String(username || '').trim().toLowerCase());
  // Calcula sempre um hash para não revelar se o utilizador existe.
  const ok = verifyPassword(password ?? '', user ? user.password_hash : DUMMY_HASH);
  return ok && user ? user : null;
}

export function createSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha256(token), userId, Date.now() + TTL_MS);
  res.setHeader('Set-Cookie', cookie(token, TTL_MS / 1000, req.basePath || '/'));
}

export function destroySession(req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.setHeader('Set-Cookie', cookie('', 0, req.basePath || '/'));
}

export function getUser(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.name, u.role, u.partner_id, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       LEFT JOIN partners p ON p.id = u.partner_id
       WHERE s.token_hash = ? AND u.active = 1 AND (u.role != 'parceiro' OR p.active = 1)`,
    )
    .get(sha256(token));
  if (!row || row.expires_at < Date.now()) return null;
  return { id: row.id, username: row.username, name: row.name, role: row.role, partnerId: row.partner_id ?? null };
}

// Parceiros locais (Junta, associações): só a API /api/parceiro, nunca a de administração.
export function requirePartner(req, res, next) {
  const user = getUser(req);
  if (!user || user.role !== 'parceiro' || !user.partnerId) {
    return res.status(401).json({ error: 'Sessão inválida ou expirada. Inicie sessão novamente.' });
  }
  req.user = user;
  next();
}

export function requireAdmin(req, res, next) {
  const user = getUser(req);
  if (!user || user.role !== 'admin') {
    return res.status(401).json({ error: 'Sessão inválida ou expirada. Inicie sessão novamente.' });
  }
  req.user = user;
  next();
}

export function createUser(username, name, password, role = 'admin') {
  const u = String(username).trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(u)) throw new Error('Nome de utilizador inválido (3–40 caracteres: letras, números, . _ -).');
  if (String(password).length < 10) throw new Error('A palavra-passe tem de ter pelo menos 10 caracteres.');
  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(u);
  if (existing) {
    db.prepare('UPDATE users SET name = ?, password_hash = ?, role = ?, active = 1 WHERE id = ?').run(name || u, hashPassword(password), role, existing.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
    return { updated: true };
  }
  db.prepare('INSERT INTO users (username, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)').run(u, name || u, hashPassword(password), role, nowIso());
  return { created: true };
}
