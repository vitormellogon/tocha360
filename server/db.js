import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { DEFAULT_ENTITIES } from './entities-default.js';

fs.mkdirSync(config.dataDir, { recursive: true });

export const db = new DatabaseSync(path.join(config.dataDir, 'tocha360.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  name TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS occurrences (
  id INTEGER PRIMARY KEY,
  ref TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'publico',
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  proposal TEXT NOT NULL DEFAULT '',
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  photo TEXT,
  reporter_name TEXT,
  reporter_email TEXT,
  moderation TEXT NOT NULL DEFAULT 'pendente'
    CHECK (moderation IN ('pendente', 'aprovada', 'rejeitada')),
  public INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Nova',
  priority TEXT,
  measurements TEXT,
  legal_reference TEXT,
  deadline TEXT,
  admin_notes TEXT,
  approved_by TEXT,
  approved_at TEXT,
  rejected_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_occ_moderation ON occurrences(moderation, public);
CREATE INDEX IF NOT EXISTS idx_occ_photo ON occurrences(photo);

CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'portal', 'webhook')),
  email TEXT,
  portal_url TEXT,
  webhook_url TEXT,
  webhook_secret TEXT,
  instructions TEXT,
  categories TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 100
);

CREATE TABLE IF NOT EXISTS dispatches (
  id INTEGER PRIMARY KEY,
  occurrence_id INTEGER NOT NULL REFERENCES occurrences(id) ON DELETE CASCADE,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  channel TEXT NOT NULL,
  status TEXT NOT NULL,
  external_ref TEXT,
  error TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dispatch_occ ON dispatches(occurrence_id);

-- Histórico de ações. Não guarda dados pessoais nos detalhes.
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  actor TEXT,
  action TEXT NOT NULL,
  occurrence_id INTEGER,
  details TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_occ ON audit(occurrence_id);
`);

// Migrações simples (bases de dados criadas por versões anteriores).
const occCols = db.prepare('PRAGMA table_info(occurrences)').all().map((c) => c.name);
if (!occCols.includes('ip_hash')) db.exec('ALTER TABLE occurrences ADD COLUMN ip_hash TEXT');
db.exec(`
CREATE INDEX IF NOT EXISTS idx_occ_iphash ON occurrences(ip_hash);
CREATE TABLE IF NOT EXISTS blocked_senders (
  ip_hash TEXT PRIMARY KEY,
  until INTEGER NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL
);
`);

// ---- Fase 2: acompanhamento, votos, zonas seguidas, levantamentos, erosão, lembretes ----
const addCol = (table, col, def) => {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
};
addCol('occurrences', 'track_token', 'TEXT');
addCol('occurrences', 'notify', 'INTEGER NOT NULL DEFAULT 0');
addCol('occurrences', 'confirmations', 'INTEGER NOT NULL DEFAULT 0');
addCol('occurrences', 'upvotes', 'INTEGER NOT NULL DEFAULT 0');
addCol('occurrences', 'campaign_id', 'INTEGER');
addCol('occurrences', 'resolved_at', 'TEXT');
addCol('occurrences', 'after_photo', 'TEXT');
addCol('occurrences', 'subs_notified', 'INTEGER NOT NULL DEFAULT 0');
addCol('occurrences', 'asset_id', 'INTEGER');
addCol('occurrences', 'photos', 'TEXT');
addCol('occurrences', 'rejection_type', 'TEXT');
addCol('occurrences', 'rejection_message', 'TEXT');
addCol('dispatches', 'reminders', 'INTEGER NOT NULL DEFAULT 0');
addCol('dispatches', 'last_reminder_at', 'TEXT');

db.exec(`
CREATE UNIQUE INDEX IF NOT EXISTS idx_occ_track ON occurrences(track_token);
CREATE INDEX IF NOT EXISTS idx_occ_after ON occurrences(after_photo);

-- "Também vi isto" (vi) e "Dar prioridade" (apoio): um voto de cada tipo por pessoa e ocorrência.
CREATE TABLE IF NOT EXISTS votes (
  id INTEGER PRIMARY KEY,
  occurrence_id INTEGER NOT NULL REFERENCES occurrences(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('vi', 'apoio')),
  voter_hash TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (occurrence_id, kind, voter_hash)
);

-- "Seguir uma zona": avisos por email de ocorrências aprovadas perto de um ponto.
CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL,
  label TEXT,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  radius_m INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE,
  confirmed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  confirmed_at TEXT
);

-- Levantamentos (ex.: depois de um temporal).
CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  active INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL,
  closed_at TEXT
);

-- Pontos fixos de fotografia (erosão costeira).
CREATE TABLE IF NOT EXISTS photo_points (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  instructions TEXT,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS point_photos (
  id INTEGER PRIMARY KEY,
  point_id INTEGER NOT NULL REFERENCES photo_points(id) ON DELETE CASCADE,
  photo TEXT NOT NULL,
  note TEXT,
  moderation TEXT NOT NULL DEFAULT 'pendente' CHECK (moderation IN ('pendente', 'aprovada', 'rejeitada')),
  ip_hash TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pp_photo ON point_photos(photo);

-- Avisos da AMPT (obras, eventos, limpezas, cortes de estrada…), com local opcional.
CREATE TABLE IF NOT EXISTS notices (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  lat REAL,
  lng REAL,
  starts_on TEXT NOT NULL,
  ends_on TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

-- Equipamentos no mapa (postes de iluminação, contentores, ecopontos, bancos…).
-- Fonte: OpenStreetMap, inventário da AMPT ou ficheiro importado (ex.: dados pedidos à E-REDES/Câmara).
CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  ref TEXT,
  source TEXT NOT NULL DEFAULT 'ampt',
  source_id TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (source, source_id)
);

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
`);

// ---- Parceiros locais (Junta, associações) e verificação no local ----
addCol('users', 'partner_id', 'INTEGER');
addCol('occurrences', 'signals_reviewed_at', 'TEXT');
db.exec(`
-- Parceiros com acesso próprio (página /parceiro) para confirmar ocorrências no local.
-- Zona: centro + raio; sem zona = toda a área do Tocha 360.
CREATE TABLE IF NOT EXISTS partners (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'associacao' CHECK (kind IN ('junta', 'associacao', 'outra')),
  email TEXT,
  zone_label TEXT,
  lat REAL,
  lng REAL,
  radius_m INTEGER,
  see_pending INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

-- Pedidos de verificação da AMPT a um parceiro e verificações feitas no local.
-- Um pedido tem result = NULL até o parceiro responder; o parceiro também pode verificar sem pedido.
CREATE TABLE IF NOT EXISTS verifications (
  id INTEGER PRIMARY KEY,
  occurrence_id INTEGER NOT NULL REFERENCES occurrences(id) ON DELETE CASCADE,
  partner_id INTEGER NOT NULL REFERENCES partners(id),
  requested_by TEXT,
  requested_at TEXT,
  request_note TEXT,
  result TEXT CHECK (result IN ('confirmada', 'resolvida', 'nao_encontrada')),
  note TEXT,
  photo TEXT,
  verified_by TEXT,
  verified_at TEXT,
  reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_verif_occ ON verifications(occurrence_id);
CREATE INDEX IF NOT EXISTS idx_verif_partner ON verifications(partner_id, result);

-- Sinais do público ("Ainda está lá?"): já resolvido / não encontrei. Um por pessoa e ocorrência.
-- Não mudam nada sozinhos: servem para a AMPT ir confirmar.
CREATE TABLE IF NOT EXISTS signals (
  id INTEGER PRIMARY KEY,
  occurrence_id INTEGER NOT NULL REFERENCES occurrences(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('resolvida', 'nao_existe')),
  voter_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (occurrence_id, voter_hash)
);
CREATE INDEX IF NOT EXISTS idx_signals_occ ON signals(occurrence_id);
`);

export const nowIso = () => new Date().toISOString();

export function getMeta(key) {
  return db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
}
export function setMeta(key, value) {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}

export function audit(actor, action, occurrenceId = null, details = null) {
  db.prepare('INSERT INTO audit (at, actor, action, occurrence_id, details) VALUES (?, ?, ?, ?, ?)').run(
    nowIso(),
    actor ?? null,
    action,
    occurrenceId,
    details == null ? null : JSON.stringify(details),
  );
}

export function makeRef(id, createdAt) {
  return `AMPT-${new Date(createdAt).getFullYear()}-${String(id).padStart(4, '0')}`;
}

// Entidades iniciais (só na primeira execução).
const { n } = db.prepare('SELECT COUNT(*) AS n FROM entities').get();
if (n === 0) {
  const ins = db.prepare(
    `INSERT INTO entities (id, name, channel, email, portal_url, webhook_url, instructions, categories, active, sort)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
  );
  for (const e of DEFAULT_ENTITIES) {
    ins.run(e.id, e.name, e.channel, e.email ?? null, e.portal_url ?? null, e.webhook_url ?? null, e.instructions ?? null, JSON.stringify(e.categories), e.sort);
  }
}

db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
