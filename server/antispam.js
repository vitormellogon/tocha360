// Proteção contra spam e abusos.
//
// Camadas (da mais barata à mais forte):
//  1. Campo-armadilha invisível (robôs simples preenchem-no).
//  2. Limites por endereço IP (por hora e por dia) e limite global de ocorrências por aprovar.
//  3. Captcha ALTCHA "Não sou um robô": prova de trabalho resolvida no navegador,
//     alojada no próprio servidor (sem Google, sem cookies, sem dados para terceiros).
//     Cada desafio só pode ser usado uma vez e expira em 15 minutos.
//  4. Filtros de conteúdo (links, texto repetido) e deteção de envios duplicados.
//  5. Remetentes bloqueados: ao rejeitar como spam, o admin bloqueia o remetente 30 dias.
//     Guarda-se só um "hash" do IP (pseudónimo), apagado ao fim de 30 dias.
//  6. Moderação: nada é publicado nem enviado sem aprovação de um admin.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { create, CappedMap, randomInt } from 'altcha-lib/frameworks/express';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';
import { config } from './config.js';
import { db } from './db.js';

function loadSecret() {
  if (process.env.APP_SECRET) return process.env.APP_SECRET;
  const file = path.join(config.dataDir, 'secret.key');
  try {
    const s = fs.readFileSync(file, 'utf8').trim();
    if (s) return s;
  } catch {
    /* ainda não existe */
  }
  const s = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, s, { mode: 0o600 });
  return s;
}

const SECRET = loadSecret();
const derive = (label) => crypto.createHmac('sha256', SECRET).update(label).digest('hex');

// ---------- Captcha ALTCHA ----------
const altcha = create({
  deriveKey,
  hmacSignatureSecret: derive('altcha-signature'),
  hmacKeySignatureSecret: derive('altcha-key-signature'),
  store: new CappedMap({ maxSize: 50000 }), // impede reutilizar a mesma solução
  createChallengeParameters: () => ({
    algorithm: 'PBKDF2/SHA-256',
    cost: config.captcha.cost,
    counter: randomInt(config.captcha.counterMax, Math.floor(config.captcha.counterMax / 2)), // (máx, mín)
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
  }),
});

export const captchaChallenge = altcha.challengeHandler;

const captchaCheck = altcha.middleware({ throwOnFailure: false });

export function requireCaptcha(req, res, next) {
  if (!config.captcha.enabled) return next();
  captchaCheck(req, res, (err) => {
    if (err) return next(err);
    if (res.locals.altcha?.error) {
      return res.status(400).json({
        error: 'A verificação "Não sou um robô" falhou ou expirou. Volte a marcar a caixa e envie de novo.',
        captcha: true,
      });
    }
    next();
  });
}

// ---------- IP do visitante ----------
// Atrás de um túnel Cloudflare (demo) ou do CloudFront (praiadatocha.pt/tocha360)
// o IP real vem num cabeçalho. Só se confia nesse cabeçalho quando é seguro.
export function clientIp(req) {
  if (config.trustCloudflare && req.headers['cf-connecting-ip']) {
    return String(req.headers['cf-connecting-ip']);
  }
  if (config.cdnSecret && req.headers['x-origin-verify'] === config.cdnSecret) {
    const viewer = req.headers['cloudfront-viewer-address'];
    if (viewer) return String(viewer).replace(/:\d+$/, '');
  }
  return req.ip || req.socket?.remoteAddress || 'desconhecido';
}

export function ipHash(req) {
  return crypto.createHmac('sha256', SECRET).update(clientIp(req)).digest('hex').slice(0, 32);
}

// ---------- Remetentes bloqueados ----------
export function isBlocked(hash) {
  const row = db.prepare('SELECT until FROM blocked_senders WHERE ip_hash = ?').get(hash);
  return Boolean(row && row.until > Date.now());
}

export function blockSender(hash, actor, days = 30) {
  db.prepare(
    `INSERT INTO blocked_senders (ip_hash, until, created_by, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(ip_hash) DO UPDATE SET until = excluded.until, created_by = excluded.created_by`,
  ).run(hash, Date.now() + days * 86400000, actor, new Date().toISOString());
}

// ---------- Filtros de conteúdo ----------
export function contentProblem({ title, description, proposal }) {
  const text = `${title}\n${description}\n${proposal}`;
  const links = (text.match(/https?:\/\/|www\.|\.(com|net|ru|xyz|top|io)\b\//gi) || []).length;
  if (links > 1) return 'Por segurança, não são aceites links no texto.';
  if (/(.)\1{11,}/u.test(text)) return 'O texto tem caracteres repetidos. Reveja, por favor.';
  if (/<\s*(script|a|iframe)\b/i.test(text)) return 'O texto não pode conter código HTML.';
  return null;
}

export function pendingCount() {
  return db.prepare("SELECT COUNT(*) AS n FROM occurrences WHERE moderation = 'pendente'").get().n;
}

export function pendingFromSender(hash) {
  return db.prepare("SELECT COUNT(*) AS n FROM occurrences WHERE moderation = 'pendente' AND ip_hash = ?").get(hash).n;
}

// Mesmo remetente, mesmo assunto, últimas 24 h → trata como reenvio (devolve a mesma referência).
export function findDuplicate(hash, title) {
  return db
    .prepare(
      `SELECT ref FROM occurrences WHERE ip_hash = ? AND lower(title) = lower(?) AND created_at > ? ORDER BY id DESC LIMIT 1`,
    )
    .get(hash, title, new Date(Date.now() - 86400000).toISOString());
}

// Minimização de dados: o hash do IP só é guardado 30 dias.
export function purgeOldHashes() {
  const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
  db.prepare('UPDATE occurrences SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND created_at < ?').run(cutoff);
  db.prepare('DELETE FROM blocked_senders WHERE until < ?').run(Date.now());
}
purgeOldHashes();
setInterval(purgeOldHashes, 12 * 60 * 60 * 1000).unref();
