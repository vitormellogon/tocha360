// Verificação no local, para a AMPT não ter de ir a todo o lado:
//  - sinais do público ("Ainda está lá?": já resolvido / não encontrei). Não mudam nada sozinhos;
//    servem para a AMPT ir confirmar (ou para lembrar que algo já foi resolvido);
//  - parceiros locais (Junta de Freguesia, associações de moradores) com página própria (/parceiro),
//    que confirmam no local as ocorrências da sua zona, com ou sem pedido da AMPT.
// Os parceiros nunca veem dados pessoais dos participantes nem mudam o estado das ocorrências.
import crypto from 'node:crypto';
import { db, nowIso, audit } from './db.js';
import { config } from './config.js';
import * as auth from './auth.js';
import { rateLimit } from './security.js';
import { ipHash, isBlocked } from './antispam.js';
import { distanceM, insideArea } from './geo.js';
import { HttpError } from './dispatch.js';
import { savePhoto, photoUrl, occurrencePhotos } from './photos.js';
import { sendMail } from './mailer.js';
import { sendAdmin } from './notify.js';

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CLOSED = ['Resolvida', 'Arquivada'];
export const SIGNAL_KINDS = ['resolvida', 'nao_existe'];
export const RESULTS = {
  confirmada: 'O problema existe',
  resolvida: 'Já está resolvido',
  nao_encontrada: 'Não encontrado no local',
};
export const PARTNER_KINDS = { junta: 'Junta de Freguesia', associacao: 'Associação', outra: 'Outra entidade' };
const RADII = [300, 500, 1000, 2000, 3000, 5000];
// A AMPT recebe um email quando os sinais por rever de uma ocorrência chegam a este número.
const SIGNAL_ALERT_AT = Number(process.env.SIGNAL_ALERT_AT || 2);

export function voterHash(req) {
  return crypto
    .createHash('sha256')
    .update(`${ipHash(req)}|${req.headers['user-agent'] || ''}`)
    .digest('hex')
    .slice(0, 32);
}

// ---------- Resumos (usados nas vistas pública e de administração) ----------

const signalStmt = db.prepare(
  `SELECT s.kind, COUNT(*) AS n, MAX(s.created_at) AS last FROM signals s JOIN occurrences o ON o.id = s.occurrence_id
   WHERE s.occurrence_id = ? AND s.created_at > COALESCE(o.signals_reviewed_at, '') GROUP BY s.kind`,
);
/** Sinais do público ainda não revistos pela AMPT. */
export function signalSummary(id) {
  const out = { resolvida: 0, nao_existe: 0, last: null };
  for (const r of signalStmt.all(id)) {
    out[r.kind] = r.n;
    if (!out.last || r.last > out.last) out.last = r.last;
  }
  return out;
}

const partnerName = (id) => db.prepare('SELECT name FROM partners WHERE id = ?').get(id)?.name || null;

/** Última confirmação no local (a única que aparece no mapa público). */
export function publicVerification(id) {
  const v = db
    .prepare(
      `SELECT v.verified_at, p.name FROM verifications v JOIN partners p ON p.id = v.partner_id
       WHERE v.occurrence_id = ? AND v.result = 'confirmada' ORDER BY v.verified_at DESC LIMIT 1`,
    )
    .get(id);
  return v ? { by: v.name, at: v.verified_at } : null;
}

function verificationOut(v) {
  return {
    id: v.id,
    partnerId: v.partner_id,
    partner: partnerName(v.partner_id),
    requestedBy: v.requested_by,
    requestedAt: v.requested_at,
    requestNote: v.request_note,
    result: v.result,
    resultLabel: v.result ? RESULTS[v.result] : null,
    note: v.note,
    photo: photoUrl(v.photo),
    verifiedBy: v.verified_by,
    verifiedAt: v.verified_at,
    reviewedAt: v.reviewed_at,
  };
}

export function verificationsFor(id) {
  return db.prepare('SELECT * FROM verifications WHERE occurrence_id = ? ORDER BY COALESCE(verified_at, requested_at) DESC').all(id).map(verificationOut);
}

/** Campos extra para a lista de administração: sinais e verificações por rever. */
export function adminFlags(id) {
  const signals = signalSummary(id);
  const unreviewed = db.prepare('SELECT result FROM verifications WHERE occurrence_id = ? AND result IS NOT NULL AND reviewed_at IS NULL').all(id).map((r) => r.result);
  const openRequests = db.prepare('SELECT COUNT(*) AS n FROM verifications WHERE occurrence_id = ? AND result IS NULL').get(id).n;
  return {
    signals,
    partnerResults: unreviewed,
    openRequests,
    needsCheck: signals.resolvida + signals.nao_existe > 0 || unreviewed.length > 0,
  };
}

/** A AMPT já foi ver (ou mudou o estado): os sinais e as verificações deixam de contar como "por rever". */
export function markReviewed(occurrenceId) {
  const t = nowIso();
  db.prepare('UPDATE occurrences SET signals_reviewed_at = ? WHERE id = ?').run(t, occurrenceId);
  db.prepare('UPDATE verifications SET reviewed_at = ? WHERE occurrence_id = ? AND result IS NOT NULL AND reviewed_at IS NULL').run(t, occurrenceId);
}

// ---------- Zonas ----------

function partnerRow(id) {
  return db.prepare('SELECT * FROM partners WHERE id = ?').get(Number(id)) || null;
}

const inZone = (p, o) => p.lat == null || p.radius_m == null || distanceM(p.lat, p.lng, o.latitude, o.longitude) <= p.radius_m;

function partnerOut(p, { withUsers = false } = {}) {
  const out = {
    id: p.id,
    name: p.name,
    kind: p.kind,
    kindLabel: PARTNER_KINDS[p.kind],
    email: p.email,
    zoneLabel: p.zone_label,
    lat: p.lat,
    lng: p.lng,
    radius: p.radius_m,
    seePending: Boolean(p.see_pending),
    active: Boolean(p.active),
    createdAt: p.created_at,
  };
  if (withUsers) {
    out.users = db.prepare("SELECT id, username, name, active, created_at FROM users WHERE role = 'parceiro' AND partner_id = ? ORDER BY id").all(p.id).map((u) => ({ ...u, active: Boolean(u.active) }));
    out.pendingRequests = db.prepare('SELECT COUNT(*) AS n FROM verifications WHERE partner_id = ? AND result IS NULL').get(p.id).n;
    out.done = db.prepare('SELECT COUNT(*) AS n FROM verifications WHERE partner_id = ? AND result IS NOT NULL').get(p.id).n;
  }
  return out;
}

function cleanPartner(b, existing) {
  const name = str(b.name, 120);
  if (name.length < 3) throw new HttpError(400, 'Indique o nome do parceiro.');
  const kind = PARTNER_KINDS[b.kind] ? b.kind : existing?.kind || 'associacao';
  const email = str(b.email, 300) || null;
  if (email && !email.split(/[,;]\s*/).every((x) => EMAIL_RE.test(x))) throw new HttpError(400, 'Email inválido (pode separar vários por vírgula).');
  let lat = b.lat === '' || b.lat == null ? null : Number(b.lat);
  let lng = b.lng === '' || b.lng == null ? null : Number(b.lng);
  let radius = b.radius === '' || b.radius == null ? null : Number(b.radius);
  if (lat == null || lng == null || radius == null) lat = lng = radius = null;
  else {
    if (!insideArea(lat, lng)) throw new HttpError(400, 'O centro da zona tem de ficar na área do Tocha 360.');
    if (!RADII.includes(radius)) throw new HttpError(400, 'Raio inválido.');
  }
  return {
    name,
    kind,
    email,
    zone_label: str(b.zoneLabel, 120) || null,
    lat,
    lng,
    radius_m: radius,
    see_pending: b.seePending === false ? 0 : 1,
    active: b.active === false ? 0 : 1,
  };
}

const newPassword = () => `tocha-${crypto.randomBytes(5).toString('hex')}`;

// ---------- Vista do parceiro (nunca inclui dados pessoais) ----------

function partnerOccView(o, partnerId) {
  const mine = db.prepare('SELECT * FROM verifications WHERE occurrence_id = ? AND partner_id = ? ORDER BY id DESC').all(o.id, partnerId).map(verificationOut);
  return {
    id: o.id,
    ref: o.ref,
    title: o.title,
    category: o.category,
    description: o.description,
    status: o.status,
    moderation: o.moderation,
    public: Boolean(o.public),
    latitude: o.latitude,
    longitude: o.longitude,
    createdAt: o.created_at,
    photos: occurrencePhotos(o).map(photoUrl),
    confirmations: o.confirmations,
    upvotes: o.upvotes,
    signals: signalSummary(o.id),
    request: mine.find((v) => !v.result) || null,
    lastResult: mine.find((v) => v.result) || null,
  };
}

function partnerCanSee(p, o, { requested }) {
  if (!o) return false;
  if (o.moderation === 'rejeitada' || o.status === 'Arquivada') return false;
  if (o.moderation === 'pendente' && !p.see_pending && !requested) return false;
  if (o.moderation === 'aprovada' && !o.public && !requested) return false;
  return requested || inZone(p, o);
}

const hasOpenRequest = (occId, partnerId) => Boolean(db.prepare('SELECT 1 FROM verifications WHERE occurrence_id = ? AND partner_id = ? AND result IS NULL').get(occId, partnerId));

function sendPartner(p, subject, text) {
  if (!p.email) return;
  sendMail({
    to: p.email,
    subject: `[${config.orgShort}] ${subject}`,
    text: `${text}\n\n${config.orgName}${config.contactEmail ? `\n${config.contactEmail}` : ''}`,
  }).catch((e) => console.error('Email ao parceiro falhou:', e.message));
}

export function registerPartners({ app, admin, jsonSmall, jsonLarge, getOcc, adminView }) {
  // ================= Sinais do público =================
  const signalLimit = rateLimit({ windowMs: 3600000, max: 60, message: 'Demasiados votos. Tente mais tarde.' });
  const openPublic = (id) => {
    const o = db.prepare("SELECT * FROM occurrences WHERE id = ? AND moderation = 'aprovada' AND public = 1").get(Number(id));
    if (!o) throw new HttpError(404, 'Ocorrência não encontrada.');
    if (CLOSED.includes(o.status)) throw new HttpError(409, 'Esta ocorrência já está fechada.');
    return o;
  };

  app.post('/api/occurrences/:id/signal', signalLimit, jsonSmall, (req, res) => {
    const kind = req.body?.kind;
    if (!SIGNAL_KINDS.includes(kind)) throw new HttpError(400, 'Opção inválida.');
    const o = openPublic(req.params.id);
    if (isBlocked(ipHash(req))) return res.json({ signals: signalSummary(o.id) });
    const before = signalSummary(o.id);
    // Um sinal por pessoa: escolher a outra opção substitui a anterior (e volta a contar desde agora).
    db.prepare(
      `INSERT INTO signals (occurrence_id, kind, voter_hash, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(occurrence_id, voter_hash) DO UPDATE SET kind = excluded.kind, created_at = excluded.created_at`,
    ).run(o.id, kind, voterHash(req), nowIso());
    const after = signalSummary(o.id);
    const total = (s) => s.resolvida + s.nao_existe;
    if (total(before) < SIGNAL_ALERT_AT && total(after) >= SIGNAL_ALERT_AT) {
      sendAdmin(
        `Ir confirmar: ${o.ref} pode já estar resolvida`,
        `${total(after)} pessoa(s) indicaram no mapa que a ocorrência "${o.title}" (${o.ref}) já não está lá:\n` +
          `• Já foi resolvido: ${after.resolvida}\n• Não encontrei: ${after.nao_existe}\n\n` +
          `Isto não muda nada sozinho. Confirme no local (ou peça a um parceiro) e atualize o estado.\n\n${config.publicUrl}/admin`,
      );
      audit('sistema', `sinais do público: ${total(after)} dizem que já não está lá`, o.id);
    }
    res.json({ signals: after });
  });

  app.delete('/api/occurrences/:id/signal', signalLimit, (req, res) => {
    const o = openPublic(req.params.id);
    db.prepare('DELETE FROM signals WHERE occurrence_id = ? AND voter_hash = ?').run(o.id, voterHash(req));
    res.json({ signals: signalSummary(o.id) });
  });

  // ================= Página dos parceiros =================
  const partner = (req) => {
    const p = partnerRow(req.user.partnerId);
    if (!p || !p.active) throw new HttpError(401, 'Sessão inválida ou expirada. Inicie sessão novamente.');
    return p;
  };
  const visibleOcc = (req, id) => {
    const p = partner(req);
    const o = db.prepare('SELECT * FROM occurrences WHERE id = ?').get(Number(id));
    if (!partnerCanSee(p, o, { requested: o ? hasOpenRequest(o.id, p.id) : false })) throw new HttpError(404, 'Ocorrência não encontrada.');
    return { p, o };
  };

  app.get('/api/parceiro/me', auth.requirePartner, (req, res) => {
    res.json({ user: req.user, partner: partnerOut(partner(req)), results: RESULTS, retentionMonths: config.retentionMonths });
  });

  app.get('/api/parceiro/occurrences', auth.requirePartner, (req, res) => {
    const p = partner(req);
    const requested = new Set(db.prepare('SELECT occurrence_id FROM verifications WHERE partner_id = ? AND result IS NULL').all(p.id).map((r) => r.occurrence_id));
    const rows = db
      .prepare("SELECT * FROM occurrences WHERE moderation != 'rejeitada' AND status != 'Arquivada' ORDER BY created_at DESC LIMIT 3000")
      .all()
      .filter((o) => partnerCanSee(p, o, { requested: requested.has(o.id) }))
      .filter((o) => requested.has(o.id) || o.status !== 'Resolvida');
    res.json({ rows: rows.map((o) => partnerOccView(o, p.id)) });
  });

  app.get('/api/parceiro/occurrences/:id', auth.requirePartner, (req, res) => {
    const { p, o } = visibleOcc(req, req.params.id);
    res.json(partnerOccView(o, p.id));
  });

  app.post(
    '/api/parceiro/occurrences/:id/verify',
    rateLimit({ windowMs: 3600000, max: 120, message: 'Demasiados envios. Tente mais tarde.' }),
    auth.requirePartner,
    jsonLarge,
    async (req, res) => {
      const { p, o } = visibleOcc(req, req.params.id);
      const result = req.body?.result;
      if (!RESULTS[result]) throw new HttpError(400, 'Escolha o que encontrou no local.');
      const note = str(req.body?.note, 1500) || null;
      if (result === 'nao_encontrada' && !note) throw new HttpError(400, 'Diga em poucas palavras o que viu no local (ajuda a AMPT a decidir).');
      const photo = req.body?.photo ? await savePhoto(req.body.photo) : null;
      const t = nowIso();
      const open = db.prepare('SELECT id FROM verifications WHERE occurrence_id = ? AND partner_id = ? AND result IS NULL ORDER BY id LIMIT 1').get(o.id, p.id);
      if (open) {
        db.prepare('UPDATE verifications SET result = ?, note = ?, photo = ?, verified_by = ?, verified_at = ? WHERE id = ?').run(result, note, photo, req.user.username, t, open.id);
      } else {
        db.prepare('INSERT INTO verifications (occurrence_id, partner_id, result, note, photo, verified_by, verified_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(o.id, p.id, result, note, photo, req.user.username, t);
      }
      audit(req.user.username, `verificada no local por ${p.name}: ${RESULTS[result]}`, o.id, { parceiro: p.id, resultado: result });
      sendAdmin(
        `${p.name} verificou ${o.ref}: ${RESULTS[result]}`,
        `${p.name} foi ao local da ocorrência "${o.title}" (${o.ref}, ${o.moderation === 'pendente' ? 'por aprovar' : o.status}).\n\n` +
          `Resultado: ${RESULTS[result]}${note ? `\nNota: ${note}` : ''}${photo ? '\n(Com fotografia.)' : ''}\n\n` +
          `O estado da ocorrência não mudou: decida na área AMPT.\n${config.publicUrl}/admin`,
      );
      res.json(partnerOccView(getOcc(o.id), p.id));
    },
  );

  // ================= Administração =================
  admin.get('/partners', (req, res) => {
    res.json({ rows: db.prepare('SELECT * FROM partners ORDER BY active DESC, kind, name').all().map((p) => partnerOut(p, { withUsers: true })), kinds: PARTNER_KINDS, radii: RADII, results: RESULTS });
  });

  admin.post('/partners', (req, res) => {
    const v = cleanPartner(req.body || {});
    const { lastInsertRowid } = db
      .prepare('INSERT INTO partners (name, kind, email, zone_label, lat, lng, radius_m, see_pending, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(v.name, v.kind, v.email, v.zone_label, v.lat, v.lng, v.radius_m, v.see_pending, v.active, nowIso());
    audit(req.user.username, 'parceiro criado', null, { parceiro: Number(lastInsertRowid) });
    res.status(201).json(partnerOut(partnerRow(lastInsertRowid), { withUsers: true }));
  });

  admin.put('/partners/:id', (req, res) => {
    const p = partnerRow(req.params.id);
    if (!p) throw new HttpError(404, 'Parceiro não encontrado.');
    const v = cleanPartner(req.body || {}, p);
    db.prepare('UPDATE partners SET name = ?, kind = ?, email = ?, zone_label = ?, lat = ?, lng = ?, radius_m = ?, see_pending = ?, active = ? WHERE id = ?').run(
      v.name, v.kind, v.email, v.zone_label, v.lat, v.lng, v.radius_m, v.see_pending, v.active, p.id,
    );
    if (!v.active) db.prepare('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE partner_id = ?)').run(p.id);
    audit(req.user.username, v.active ? 'parceiro alterado' : 'parceiro desativado', null, { parceiro: p.id });
    res.json(partnerOut(partnerRow(p.id), { withUsers: true }));
  });

  // Acesso de uma pessoa do parceiro. A palavra-passe é gerada e mostrada uma única vez.
  admin.post('/partners/:id/users', (req, res) => {
    const p = partnerRow(req.params.id);
    if (!p) throw new HttpError(404, 'Parceiro não encontrado.');
    const username = str(req.body?.username, 40).toLowerCase();
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new HttpError(400, 'Utilizador inválido (3–40 caracteres: letras, números, . _ -).');
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw new HttpError(409, 'Já existe um utilizador com esse nome. Escolha outro.');
    const password = newPassword();
    const name = str(req.body?.name, 100) || username;
    db.prepare("INSERT INTO users (username, name, password_hash, role, partner_id, created_at) VALUES (?, ?, ?, 'parceiro', ?, ?)").run(username, name, auth.hashPassword(password), p.id, nowIso());
    audit(req.user.username, 'acesso de parceiro criado', null, { parceiro: p.id, utilizador: username });
    res.status(201).json({ username, password, partner: partnerOut(partnerRow(p.id), { withUsers: true }) });
  });

  const partnerUser = (id) => {
    const u = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'parceiro'").get(Number(id));
    if (!u) throw new HttpError(404, 'Acesso não encontrado.');
    return u;
  };

  admin.post('/partner-users/:id/reset', (req, res) => {
    const u = partnerUser(req.params.id);
    const password = newPassword();
    db.prepare('UPDATE users SET password_hash = ?, active = 1 WHERE id = ?').run(auth.hashPassword(password), u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    audit(req.user.username, 'palavra-passe de parceiro renovada', null, { utilizador: u.username });
    res.json({ username: u.username, password, partner: partnerOut(partnerRow(u.partner_id), { withUsers: true }) });
  });

  admin.post('/partner-users/:id/active', (req, res) => {
    const u = partnerUser(req.params.id);
    const active = req.body?.active === true ? 1 : 0;
    db.prepare('UPDATE users SET active = ? WHERE id = ?').run(active, u.id);
    if (!active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    audit(req.user.username, active ? 'acesso de parceiro reativado' : 'acesso de parceiro desativado', null, { utilizador: u.username });
    res.json(partnerOut(partnerRow(u.partner_id), { withUsers: true }));
  });

  // Pedir a um parceiro que vá confirmar ao local.
  admin.post('/occurrences/:id/verification-request', (req, res) => {
    const o = getOcc(req.params.id);
    const p = partnerRow(req.body?.partner);
    if (!p || !p.active) throw new HttpError(400, 'Escolha um parceiro ativo.');
    if (o.moderation === 'rejeitada') throw new HttpError(409, 'Esta ocorrência foi rejeitada.');
    if (hasOpenRequest(o.id, p.id)) throw new HttpError(409, `Já há um pedido em aberto para ${p.name}.`);
    const note = str(req.body?.note, 600) || null;
    db.prepare('INSERT INTO verifications (occurrence_id, partner_id, requested_by, requested_at, request_note) VALUES (?, ?, ?, ?, ?)').run(o.id, p.id, req.user.username, nowIso(), note);
    audit(req.user.username, `verificação pedida a ${p.name}`, o.id, { parceiro: p.id });
    sendPartner(
      p,
      `Pedido de verificação: ${o.title}`,
      `A AMPT pede-vos que confirmem no local a ocorrência "${o.title}" (${o.ref}, ${o.category}).` +
        `${note ? `\n\nNota da AMPT: ${note}` : ''}\n\nAbra a página dos parceiros para ver a fotografia, a localização e responder:\n${config.publicUrl}/parceiro?o=${o.id}`,
    );
    res.json(adminView(getOcc(o.id), { full: true }));
  });

  admin.delete('/verifications/:id', (req, res) => {
    const v = db.prepare('SELECT * FROM verifications WHERE id = ?').get(Number(req.params.id));
    if (!v) throw new HttpError(404, 'Pedido não encontrado.');
    if (v.result) throw new HttpError(409, 'Este pedido já tem resposta.');
    db.prepare('DELETE FROM verifications WHERE id = ?').run(v.id);
    audit(req.user.username, `pedido de verificação a ${partnerName(v.partner_id)} cancelado`, v.occurrence_id);
    res.json(adminView(getOcc(v.occurrence_id), { full: true }));
  });

  // "Já vi": sinais e verificações deixam de contar como por rever (ex.: fomos lá e continua por resolver).
  admin.post('/occurrences/:id/reviewed', (req, res) => {
    const o = getOcc(req.params.id);
    markReviewed(o.id);
    audit(req.user.username, 'sinais e verificações revistos', o.id);
    res.json(adminView(getOcc(o.id), { full: true }));
  });
}

/** Fotografias usadas pelas verificações (para a limpeza de ficheiros órfãos e para o acesso). */
export function verificationPhotoOwner(name) {
  return db.prepare('SELECT occurrence_id, partner_id FROM verifications WHERE photo = ?').get(name) || null;
}
export function verificationPhotos() {
  return db.prepare('SELECT photo FROM verifications WHERE photo IS NOT NULL').all().map((r) => r.photo);
}
