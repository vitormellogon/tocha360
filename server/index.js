import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { db, nowIso, audit, makeRef } from './db.js';
import { CATEGORY_NAMES, STATUSES, PRIORITIES, categoriesInSeasonOrder, season } from './categories.js';
import { insideArea, AREA, areaDescription } from './geo.js';
import * as auth from './auth.js';
import { mailSimulated, sendMail } from './mailer.js';
import { securityHeaders, sameOriginJson, rateLimit } from './security.js';
import {
  captchaChallenge,
  requireCaptcha,
  ipHash,
  isBlocked,
  blockSender,
  contentProblem,
  pendingCount,
  pendingFromSender,
  findDuplicate,
} from './antispam.js';
import {
  HttpError,
  DISPATCH_DONE,
  buildMessage,
  dispatchOccurrence,
  retryDispatch,
  listEntities,
  getEntity,
  suggestedEntityIds,
  entityReady,
} from './dispatch.js';
import { uploadsDir, savePhotos, removePhoto, photoUrl as photoPath, PHOTO_NAME, PhotoError, occurrencePhotos } from './photos.js';
import { notifyReporter, notifySubscribers } from './notify.js';
import { registerFeatures, activeCampaign, campaignName, newToken, forwardedWithDates, statusHistory, assetById } from './features.js';
import { ASSET_KINDS, assetKind } from './assets.js';
import { REJECTION_TYPES, rejectionType } from './rejections.js';
import { startJobs } from './jobs.js';
import { registerPartners, signalSummary, publicVerification, adminFlags, verificationsFor, markReviewed, verificationPhotoOwner } from './partners.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', config.trustProxy);
app.use(securityHeaders);

// ---------- Prefixo de caminho (praiadatocha.pt/tocha360 → mesma app) ----------
// Toda a interface usa caminhos relativos, por isso basta retirar o prefixo.
app.use((req, res, next) => {
  for (const base of config.basePaths) {
    if (req.path === base) {
      const q = req.originalUrl.slice(req.path.length);
      return res.redirect(301, base + '/' + q);
    }
    if (req.url.startsWith(base + '/')) {
      req.basePath = base;
      req.url = req.url.slice(base.length);
      break;
    }
  }
  next();
});

// ---------- Ficheiros estáticos (sem CDNs externos: tudo servido localmente) ----------
const vendor = (p) => path.join(root, 'node_modules', p);
app.use('/vendor/altcha', express.static(vendor('altcha/dist'), { maxAge: '30d' }));
app.use('/vendor/leaflet', express.static(vendor('leaflet/dist'), { maxAge: '30d' }));
// Tipografia: Young Serif (títulos) + Public Sans (texto e números), servida localmente (sem Google Fonts).
app.use('/vendor/fonts/young-serif', express.static(vendor('@fontsource/young-serif'), { maxAge: '30d' }));
app.use('/vendor/fonts/public-sans', express.static(vendor('@fontsource-variable/public-sans'), { maxAge: '30d' }));
app.use(express.static(path.join(root, 'public'), { extensions: ['html'] }));

const jsonSmall = express.json({ limit: '100kb' });
const jsonLarge = express.json({ limit: '8mb' });
app.use('/api', sameOriginJson);

// ---------- Utilitários ----------
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const areaError = () => `A localização tem de ficar ${areaDescription}.`;

// Fotografias enviadas pelo mesmo remetente nas últimas 24 h (ocorrências + pontos de erosão).
function photosFromSender(sender) {
  const since = new Date(Date.now() - 86400000).toISOString();
  const a = db.prepare("SELECT COALESCE(SUM(json_array_length(COALESCE(photos, '[]'))), 0) AS n FROM occurrences WHERE ip_hash = ? AND created_at > ?").get(sender, since).n;
  const b = db.prepare('SELECT COUNT(*) AS n FROM point_photos WHERE ip_hash = ? AND created_at > ?').get(sender, since).n;
  return a + b;
}

function getOcc(id) {
  const o = db.prepare('SELECT * FROM occurrences WHERE id = ?').get(Number(id));
  if (!o) throw new HttpError(404, 'Ocorrência não encontrada.');
  return o;
}

const photoUrl = (o) => photoPath(occurrencePhotos(o)[0]);

function dispatchesFor(id) {
  return db
    .prepare(
      `SELECT d.*, e.name AS entity_name, e.portal_url, e.instructions
       FROM dispatches d JOIN entities e ON e.id = d.entity_id
       WHERE d.occurrence_id = ? AND d.status != 'anulado' ORDER BY d.id`,
    )
    .all(id);
}

function publicView(o) {
  const forwarded = db
    .prepare(
      `SELECT DISTINCT e.name FROM dispatches d JOIN entities e ON e.id = d.entity_id
       WHERE d.occurrence_id = ? AND d.status IN ('enviado', 'simulado', 'submetido')`,
    )
    .all(o.id)
    .map((r) => r.name);
  return {
    id: o.id,
    ref: o.ref,
    title: o.title,
    category: o.category,
    description: o.description,
    proposal: o.proposal,
    status: o.status,
    latitude: o.latitude,
    longitude: o.longitude,
    createdAt: o.created_at,
    photo: photoUrl(o),
    photos: occurrencePhotos(o).map(photoPath),
    afterPhoto: photoPath(o.after_photo),
    resolvedAt: o.resolved_at,
    forwardedTo: forwarded,
    confirmations: o.confirmations,
    upvotes: o.upvotes,
    campaign: campaignName(o.campaign_id),
    approvedAt: o.approved_at,
    forwarded: forwardedWithDates(o.id),
    history: statusHistory(o.id),
    asset: assetLabel(o.asset_id),
    // "Ainda está lá?" (sinais ainda não revistos pela AMPT) e confirmação no local por um parceiro.
    signals: signalSummary(o.id),
    verified: publicVerification(o.id),
  };
}

function assetLabel(id) {
  const a = assetById(id);
  if (!a) return null;
  return `${assetKind(a.kind)?.label || a.kind}${a.ref ? ` nº ${a.ref}` : ''}`;
}

function adminView(o, { full = false } = {}) {
  const { ip_hash, ...rest } = o;
  const base = {
    ...rest,
    public: Boolean(o.public),
    photo: photoUrl(o),
    photos: occurrencePhotos(o).map(photoPath),
    afterPhoto: photoPath(o.after_photo),
    campaignName: campaignName(o.campaign_id),
    asset: assetLabel(o.asset_id),
    canBlockSender: Boolean(ip_hash),
    ...adminFlags(o.id),
  };
  if (!full) return base;
  return {
    ...base,
    verifications: verificationsFor(o.id),
    dispatches: dispatchesFor(o.id),
    suggestedEntities: suggestedEntityIds(o.category),
    message: buildMessage(o),
    history: db.prepare('SELECT at, actor, action, details FROM audit WHERE occurrence_id = ? ORDER BY id DESC LIMIT 50').all(o.id),
  };
}

// ---------- API pública ----------
app.get('/api/config', (req, res) => {
  res.json({
    center: config.center,
    // Área abrangida: freguesia da Tocha + margem (MultiPolygon [lng, lat])
    area: { freguesia: AREA.freguesia, margemKm: AREA.margemKm, freguesiaCoords: AREA.freguesiaCoords, areaCoords: AREA.areaCoords },
    // Todas as categorias, ordenadas pela época (as mais comuns primeiro).
    categories: categoriesInSeasonOrder(),
    season: season(),
    activeCampaign: activeCampaign(),
    retentionMonths: config.retentionMonths,
    assetKinds: ASSET_KINDS.map(({ osm, ...k }) => k),
    maxPhotos: config.photos.maxPerReport,
    statuses: STATUSES,
    priorities: PRIORITIES,
    orgName: config.orgName,
    contactEmail: config.contactEmail,
  });
});

app.get('/api/occurrences', (req, res) => {
  const rows = db
    .prepare("SELECT * FROM occurrences WHERE moderation = 'aprovada' AND public = 1 ORDER BY created_at DESC LIMIT 2000")
    .all();
  res.json({ rows: rows.map(publicView) });
});

// Desafio do captcha "Não sou um robô" (ALTCHA, sem serviços externos).
app.get('/api/altcha', rateLimit({ windowMs: 10 * 60 * 1000, max: 60 }), captchaChallenge);

app.post(
  '/api/reports',
  rateLimit({ windowMs: 60 * 60 * 1000, max: 10, message: 'Já enviou várias ocorrências na última hora. Tente mais tarde.' }),
  rateLimit({ windowMs: 24 * 60 * 60 * 1000, max: 25, message: 'Atingiu o limite diário de envios. Tente amanhã.' }),
  jsonLarge,
  (req, res, next) => {
    const b = req.body || {};
    // Campo-armadilha para robôs: invisível para pessoas. Finge sucesso.
    if (b.website) return res.status(201).json({ ok: true, ref: null });

    const v = {
      title: str(b.title, 120),
      category: str(b.category, 60),
      description: str(b.description, 3000),
      proposal: str(b.proposal, 1500),
      reporter_name: str(b.name, 100) || null,
      reporter_email: str(b.email, 200).toLowerCase() || null,
      latitude: Number(b.latitude),
      longitude: Number(b.longitude),
    };
    if (v.title.length < 3) return res.status(400).json({ error: 'Indique o assunto (pelo menos 3 caracteres).' });
    if (!CATEGORY_NAMES.includes(v.category)) return res.status(400).json({ error: 'Escolha o tipo de ocorrência.' });
    if (v.description.length < 5) return res.status(400).json({ error: 'Descreva o problema.' });
    if (v.reporter_email && !EMAIL_RE.test(v.reporter_email)) return res.status(400).json({ error: 'O email não parece válido.' });
    if (!Number.isFinite(v.latitude) || !Number.isFinite(v.longitude)) return res.status(400).json({ error: 'Marque a localização no mapa.' });
    if (!insideArea(v.latitude, v.longitude)) return res.status(400).json({ error: areaError() });
    if (b.consent !== true) return res.status(400).json({ error: 'Confirme que leu a informação sobre privacidade.' });
    const problem = contentProblem(v);
    if (problem) return res.status(400).json({ error: problem });

    const sender = ipHash(req);
    // Remetente bloqueado por spam: finge sucesso para não dar pistas.
    if (isBlocked(sender)) return res.status(201).json({ ok: true, ref: null });
    const dup = findDuplicate(sender, v.title);
    if (dup) return res.status(201).json({ ok: true, ref: dup.ref, token: dup.track_token, duplicate: true });
    const nPhotos = (Array.isArray(b.photos) ? b.photos : b.photo ? [b.photo] : []).length;
    if (nPhotos > config.photos.maxPerReport) return res.status(400).json({ error: `No máximo ${config.photos.maxPerReport} fotografias por reporte.` });
    if (nPhotos && photosFromSender(sender) + nPhotos > config.photos.dailyPerSender) {
      return res.status(429).json({ error: 'Atingiu o limite diário de fotografias. Envie o reporte sem fotografias ou tente amanhã.' });
    }
    if (pendingFromSender(sender) >= config.maxPendingPerSender || pendingCount() >= config.maxPending) {
      return res.status(429).json({ error: 'Há muitas ocorrências à espera de aprovação. Tente novamente mais tarde.' });
    }
    req.report = { v, sender };
    next();
  },
  requireCaptcha,
  async (req, res) => {
    const { v, sender } = req.report;
    const b = req.body;
    // Todas as fotografias são reprocessadas: sem metadados, Full HD no máximo, JPEG comprimido.
    const saved = await savePhotos(Array.isArray(b.photos) ? b.photos : b.photo ? [b.photo] : [], config.photos.maxPerReport);
    const photo = saved[0] || null;

    const user = auth.getUser(req);
    const t = nowIso();
    const token = newToken();
    const notify = b.notify === true && v.reporter_email ? 1 : 0;
    const camp = activeCampaign();
    const campaignId = camp && b.campaign === camp.id ? camp.id : null;
    const asset = Number.isInteger(b.asset) ? assetById(b.asset) : null;
    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO occurrences (created_at, updated_at, source, title, category, description, proposal,
          latitude, longitude, photo, photos, reporter_name, reporter_email, ip_hash, track_token, notify, campaign_id, asset_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(t, t, user ? 'ampt' : 'publico', v.title, v.category, v.description, v.proposal, v.latitude, v.longitude, photo, JSON.stringify(saved), v.reporter_name, v.reporter_email, sender, token, notify, campaignId, asset?.active ? asset.id : null);
    const id = Number(lastInsertRowid);
    const ref = makeRef(id, t);
    db.prepare('UPDATE occurrences SET ref = ? WHERE id = ?').run(ref, id);
    audit(user?.username ?? 'público', 'criada', id, { categoria: v.category });

    if (config.adminNotifyEmail) {
      sendMail({
        to: config.adminNotifyEmail,
        subject: `[${config.orgShort}] Nova ocorrência por aprovar: ${ref} · ${v.category}`,
        text: `Chegou uma nova ocorrência para moderação.\n\n${ref} · ${v.category}\n${v.title}\n\nAprovar ou rejeitar: ${config.publicUrl}/admin\n`,
      }).catch((e) => console.error('Aviso aos admins falhou:', e.message));
    }

    res.status(201).json({ ok: true, ref, token });
  },
);

app.get('/api/photos/:name', (req, res) => {
  const name = req.params.name;
  if (!PHOTO_NAME.test(name)) return res.sendStatus(404);
  const o = db.prepare('SELECT moderation, public FROM occurrences WHERE photo = ? OR after_photo = ? OR instr(photos, ?) > 0').get(name, name, `"${name}"`);
  const pp = o ? null : db.prepare('SELECT moderation FROM point_photos WHERE photo = ?').get(name);
  const vf = o || pp ? null : verificationPhotoOwner(name);
  if (!o && !pp && !vf) return res.sendStatus(404);
  const isPublic = o ? o.moderation === 'aprovada' && o.public === 1 : pp ? pp.moderation === 'aprovada' : false;
  if (!isPublic) {
    const u = auth.getUser(req);
    // Parceiros: só fotografias de ocorrências por aprovar/aprovadas e das suas próprias verificações.
    const ok = u?.role === 'admin' || (u?.role === 'parceiro' && (vf ? vf.partner_id === u.partnerId : o ? o.moderation !== 'rejeitada' : false));
    if (!ok) return res.sendStatus(404);
  }
  res.setHeader('Cache-Control', isPublic ? 'public, max-age=86400' : 'private, no-store');
  res.sendFile(path.join(uploadsDir, name));
});

// ---------- Sessão ----------
app.post(
  '/api/auth/login',
  rateLimit({ windowMs: 15 * 60 * 1000, max: 10, message: 'Demasiadas tentativas. Aguarde 15 minutos.' }),
  jsonSmall,
  requireCaptcha,
  (req, res) => {
    const user = auth.login(req.body?.username, req.body?.password);
    if (!user) return res.status(401).json({ error: 'Utilizador ou palavra-passe incorretos.' });
    auth.createSession(req, res, user.id);
    audit(user.username, 'login');
    res.json({ user: { username: user.username, name: user.name, role: user.role } });
  },
);

app.post('/api/auth/logout', jsonSmall, (req, res) => {
  auth.destroySession(req, res);
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  res.json({ user: auth.getUser(req) });
});

// ---------- API de administração ----------
const admin = express.Router();
admin.use(auth.requireAdmin, jsonSmall);

admin.get('/status', (req, res) => {
  const counts = db.prepare('SELECT moderation, COUNT(*) AS n FROM occurrences GROUP BY moderation').all();
  res.json({ mailSimulated, counts: Object.fromEntries(counts.map((c) => [c.moderation, c.n])), rejectionTypes: REJECTION_TYPES });
});

admin.get('/occurrences', (req, res) => {
  const rows = db.prepare('SELECT * FROM occurrences ORDER BY created_at DESC LIMIT 5000').all();
  res.json({ rows: rows.map((o) => adminView(o)) });
});

admin.get('/occurrences/:id', (req, res) => {
  res.json(adminView(getOcc(req.params.id), { full: true }));
});

const EDITABLE = {
  title: (v) => (str(v, 120).length >= 3 ? str(v, 120) : new HttpError(400, 'Assunto demasiado curto.')),
  category: (v) => (CATEGORY_NAMES.includes(v) ? v : new HttpError(400, 'Tipo inválido.')),
  description: (v) => str(v, 3000),
  proposal: (v) => str(v, 1500),
  priority: (v) => (v === '' || v == null ? null : PRIORITIES.includes(v) ? v : new HttpError(400, 'Prioridade inválida.')),
  measurements: (v) => str(v, 1000) || null,
  legal_reference: (v) => str(v, 500) || null,
  deadline: (v) => (v === '' || v == null ? null : /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : new HttpError(400, 'Prazo inválido.')),
  admin_notes: (v) => str(v, 3000) || null,
  status: (v) => (STATUSES.includes(v) ? v : new HttpError(400, 'Estado inválido.')),
  latitude: (v) => Number(v),
  longitude: (v) => Number(v),
  // Levantamento (evento) a que a ocorrência pertence; vazio = nenhum. Pode ser um já fechado.
  campaign_id: (v) => {
    if (v === '' || v == null) return null;
    const id = Number(v);
    return db.prepare('SELECT 1 FROM campaigns WHERE id = ?').get(id) ? id : new HttpError(400, 'Levantamento inválido.');
  },
};

admin.patch('/occurrences/:id', (req, res) => {
  const o = getOcc(req.params.id);
  const changes = {};
  for (const [k, fn] of Object.entries(EDITABLE)) {
    if (!(k in (req.body || {}))) continue;
    const val = fn(req.body[k]);
    if (val instanceof HttpError) throw val;
    changes[k] = val;
  }
  const lat = changes.latitude ?? o.latitude;
  const lng = changes.longitude ?? o.longitude;
  if (!insideArea(lat, lng)) throw new HttpError(400, areaError());
  const keys = Object.keys(changes).filter((k) => changes[k] !== o[k]);
  if (keys.includes('status')) {
    // Data de resolução (para os tempos de resposta por entidade).
    changes.resolved_at = changes.status === 'Resolvida' ? o.resolved_at || nowIso() : null;
    keys.push('resolved_at');
  }
  if (keys.length) {
    db.prepare(`UPDATE occurrences SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(
      ...keys.map((k) => changes[k]),
      nowIso(),
      o.id,
    );
    audit(req.user.username, 'editada', o.id, { campos: keys.filter((k) => k !== 'resolved_at') });
    if (keys.includes('status')) audit(req.user.username, 'estado alterado', o.id, { estado: changes.status });
  }
  // Mudar o estado responde aos sinais do público e às verificações dos parceiros.
  if (keys.includes('status')) markReviewed(o.id);
  const updated = getOcc(o.id);
  if (keys.includes('status') && updated.moderation === 'aprovada') notifyReporter(updated, 'estado');
  res.json(adminView(updated, { full: true }));
});

// Aprovar (e, opcionalmente, enviar logo às entidades escolhidas).
admin.post('/occurrences/:id/approve', async (req, res) => {
  const o = getOcc(req.params.id);
  if (o.moderation === 'aprovada') throw new HttpError(409, 'Esta ocorrência já está aprovada.');
  const publish = req.body?.public !== false;
  const entities = Array.isArray(req.body?.entities) ? req.body.entities.map(String) : [];
  db.prepare(
    "UPDATE occurrences SET moderation = 'aprovada', public = ?, approved_by = ?, approved_at = ?, rejected_reason = NULL, updated_at = ? WHERE id = ?",
  ).run(publish ? 1 : 0, req.user.username, nowIso(), nowIso(), o.id);
  audit(req.user.username, 'aprovada', o.id, { publica: publish });
  const results = entities.length ? await dispatchOccurrence(o.id, entities, req.user.username, uploadsDir) : [];
  const approved = getOcc(o.id);
  notifyReporter(approved, 'aprovada');
  notifyForwarded(approved, results);
  const followers = notifySubscribers(approved);
  if (followers) audit('sistema', `aviso enviado a ${followers} pessoa(s) que seguem esta zona`, o.id);
  res.json({ occurrence: adminView(getOcc(o.id), { full: true }), results });
});

// Avisa o autor das entidades para onde a ocorrência acabou de ser enviada.
function notifyForwarded(o, results) {
  const ok = results.filter((r) => ['enviado', 'simulado'].includes(r.status)).map((r) => getEntity(r.entityId)?.name).filter(Boolean);
  if (ok.length) notifyReporter(o, 'encaminhada', { entities: ok });
}

admin.post('/occurrences/:id/reject', (req, res) => {
  const o = getOcc(req.params.id);
  if (o.moderation === 'aprovada') throw new HttpError(409, 'Já foi aprovada. Para a esconder use "Retirar do público" ou o estado "Arquivada".');
  const spam = req.body?.spam === true;
  const type = spam ? null : rejectionType(req.body?.type);
  if (!spam && !type) throw new HttpError(400, 'Escolha o motivo da rejeição.');
  // Mensagem para o morador (pré-escrita pelo motivo e editável). Nota interna em separado.
  const message = spam ? null : str(req.body?.message, 1500) || type.message || null;
  if (!spam && type.id === 'outro' && !message) throw new HttpError(400, 'Escreva a mensagem para o morador.');
  const reason = str(req.body?.reason, 500) || (spam ? 'spam' : type.label);
  db.prepare(
    "UPDATE occurrences SET moderation = 'rejeitada', public = 0, rejected_reason = ?, rejection_type = ?, rejection_message = ?, updated_at = ? WHERE id = ?",
  ).run(reason, type?.id ?? 'spam', message, nowIso(), o.id);
  if (spam && o.ip_hash) blockSender(o.ip_hash, req.user.username);
  if (spam) {
    // Fotografias de spam não ficam guardadas.
    occurrencePhotos(o).forEach(removePhoto);
    db.prepare("UPDATE occurrences SET photo = NULL, photos = '[]' WHERE id = ?").run(o.id);
  }
  audit(req.user.username, spam ? 'rejeitada como spam (remetente bloqueado 30 dias)' : 'rejeitada', o.id);
  if (!spam) notifyReporter(getOcc(o.id), 'rejeitada');
  res.json(adminView(getOcc(o.id), { full: true }));
});

admin.post('/occurrences/:id/reopen', (req, res) => {
  const o = getOcc(req.params.id);
  if (o.moderation !== 'rejeitada') throw new HttpError(409, 'Só ocorrências rejeitadas podem voltar à moderação.');
  db.prepare("UPDATE occurrences SET moderation = 'pendente', rejected_reason = NULL, rejection_type = NULL, rejection_message = NULL, updated_at = ? WHERE id = ?").run(nowIso(), o.id);
  audit(req.user.username, 'reaberta', o.id);
  res.json(adminView(getOcc(o.id), { full: true }));
});

admin.post('/occurrences/:id/visibility', (req, res) => {
  const o = getOcc(req.params.id);
  const pub = req.body?.public === true;
  if (pub && o.moderation !== 'aprovada') throw new HttpError(409, 'Só ocorrências aprovadas podem ser públicas.');
  db.prepare('UPDATE occurrences SET public = ?, updated_at = ? WHERE id = ?').run(pub ? 1 : 0, nowIso(), o.id);
  audit(req.user.username, pub ? 'publicada' : 'retirada do público', o.id);
  res.json(adminView(getOcc(o.id), { full: true }));
});

admin.post('/occurrences/:id/dispatch', async (req, res) => {
  const entities = Array.isArray(req.body?.entities) ? req.body.entities.map(String) : [];
  if (!entities.length) throw new HttpError(400, 'Escolha pelo menos uma entidade.');
  const results = await dispatchOccurrence(Number(req.params.id), entities, req.user.username, uploadsDir, { resend: req.body?.resend === true });
  notifyForwarded(getOcc(req.params.id), results);
  res.json({ occurrence: adminView(getOcc(req.params.id), { full: true }), results });
});

admin.post('/occurrences/:id/anonymize', (req, res) => {
  const o = getOcc(req.params.id);
  db.prepare('UPDATE occurrences SET reporter_name = NULL, reporter_email = NULL, updated_at = ? WHERE id = ?').run(nowIso(), o.id);
  audit(req.user.username, 'dados do participante apagados', o.id);
  res.json(adminView(getOcc(o.id), { full: true }));
});

admin.delete('/occurrences/:id', (req, res) => {
  const o = getOcc(req.params.id);
  db.prepare('DELETE FROM occurrences WHERE id = ?').run(o.id);
  [...occurrencePhotos(o), o.after_photo].forEach(removePhoto);
  audit(req.user.username, 'apagada', o.id, { ref: o.ref });
  res.json({ ok: true });
});

admin.patch('/dispatches/:id', (req, res) => {
  const d = db.prepare('SELECT * FROM dispatches WHERE id = ?').get(Number(req.params.id));
  if (!d) throw new HttpError(404, 'Envio não encontrado.');
  const ext = str(req.body?.external_ref, 120) || null;
  let status = d.status;
  if (req.body?.status === 'submetido') {
    if (!['por_submeter', 'submetido'].includes(d.status)) throw new HttpError(409, 'Este envio não é manual.');
    status = 'submetido';
  }
  db.prepare('UPDATE dispatches SET status = ?, external_ref = ?, error = NULL, updated_at = ? WHERE id = ?').run(status, ext, nowIso(), d.id);
  const o = db.prepare('SELECT status FROM occurrences WHERE id = ?').get(d.occurrence_id);
  if (status === 'submetido' && o?.status === 'Nova') {
    db.prepare("UPDATE occurrences SET status = 'Encaminhada', updated_at = ? WHERE id = ?").run(nowIso(), d.occurrence_id);
  }
  audit(req.user.username, 'envio atualizado', d.occurrence_id, { entidade: d.entity_id, estado: status, referencia: ext });
  if (status === 'submetido' && d.status !== 'submetido') notifyReporter(getOcc(d.occurrence_id), 'encaminhada', { entities: [getEntity(d.entity_id)?.name].filter(Boolean) });
  res.json(adminView(getOcc(d.occurrence_id), { full: true }));
});

admin.post('/dispatches/:id/retry', async (req, res) => {
  const d = db.prepare('SELECT occurrence_id FROM dispatches WHERE id = ?').get(Number(req.params.id));
  const results = await retryDispatch(Number(req.params.id), req.user.username, uploadsDir);
  res.json({ occurrence: adminView(getOcc(d.occurrence_id), { full: true }), results });
});

// Entidades
function entityOut(e) {
  const { webhook_secret, ...rest } = e;
  return { ...rest, active: Boolean(e.active), hasSecret: Boolean(webhook_secret), ready: entityReady(e) };
}

function cleanEntity(b, existing) {
  const channel = ['email', 'portal', 'webhook'].includes(b.channel) ? b.channel : null;
  if (!channel) throw new HttpError(400, 'Canal inválido.');
  const name = str(b.name, 120);
  if (name.length < 2) throw new HttpError(400, 'Indique o nome da entidade.');
  const email = str(b.email, 300) || null;
  if (email && !email.split(/[,;]\s*/).every((x) => EMAIL_RE.test(x))) throw new HttpError(400, 'Email da entidade inválido (pode separar vários por vírgula).');
  const portal = str(b.portal_url, 500) || null;
  const webhook = str(b.webhook_url, 500) || null;
  for (const u of [portal, webhook]) if (u && !/^https:\/\//.test(u)) throw new HttpError(400, 'Os endereços têm de começar por https://');
  const categories = Array.isArray(b.categories) ? b.categories.filter((c) => CATEGORY_NAMES.includes(c)) : [];
  return {
    name,
    channel,
    email,
    portal_url: portal,
    webhook_url: webhook,
    webhook_secret: b.webhook_secret === undefined || b.webhook_secret === '' ? existing?.webhook_secret ?? null : str(b.webhook_secret, 200),
    instructions: str(b.instructions, 1000) || null,
    categories: JSON.stringify(categories),
    active: b.active === false ? 0 : 1,
    sort: Number.isFinite(Number(b.sort)) ? Number(b.sort) : existing?.sort ?? 100,
  };
}

admin.get('/entities', (req, res) => {
  res.json({ rows: listEntities({ includeInactive: true }).map(entityOut) });
});

admin.post('/entities', (req, res) => {
  const e = cleanEntity(req.body || {});
  let id = e.name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  if (!id) id = 'entidade';
  while (getEntity(id)) id += '-' + crypto.randomBytes(2).toString('hex');
  db.prepare(
    `INSERT INTO entities (id, name, channel, email, portal_url, webhook_url, webhook_secret, instructions, categories, active, sort)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, e.name, e.channel, e.email, e.portal_url, e.webhook_url, e.webhook_secret, e.instructions, e.categories, e.active, e.sort);
  audit(req.user.username, 'entidade criada', null, { entidade: id });
  res.status(201).json(entityOut(getEntity(id)));
});

admin.put('/entities/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM entities WHERE id = ?').get(req.params.id);
  if (!existing) throw new HttpError(404, 'Entidade não encontrada.');
  const e = cleanEntity(req.body || {}, existing);
  db.prepare(
    `UPDATE entities SET name = ?, channel = ?, email = ?, portal_url = ?, webhook_url = ?, webhook_secret = ?,
       instructions = ?, categories = ?, active = ?, sort = ? WHERE id = ?`,
  ).run(e.name, e.channel, e.email, e.portal_url, e.webhook_url, e.webhook_secret, e.instructions, e.categories, e.active, e.sort, existing.id);
  audit(req.user.username, 'entidade alterada', null, { entidade: existing.id });
  res.json(entityOut(getEntity(existing.id)));
});

registerFeatures({ app, admin, jsonSmall, jsonLarge, getOcc, adminView });
registerPartners({ app, admin, jsonSmall, jsonLarge, getOcc, adminView });
app.use('/api/admin', admin);

app.get('/admin', (req, res) => res.sendFile(path.join(root, 'public', 'admin.html')));

app.use('/api', (req, res) => res.status(404).json({ error: 'Não encontrado.' }));

// Erros
app.use((err, req, res, next) => {
  if (err instanceof HttpError || err instanceof PhotoError) return res.status(err.status).json({ error: err.message });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'O envio é demasiado grande (fotografia?).' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Pedido inválido.' });
  console.error(err);
  res.status(500).json({ error: 'Erro interno. Tente novamente.' });
});

const server = app.listen(config.port, config.host, () => {
  console.log(`TOCHA 360° a correr em ${config.publicUrl} (porta ${config.port})`);
  if (mailSimulated) console.log('Email em modo de teste: SMTP_HOST não definido, os emails ficam em data/outbox/.');
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM users').get();
  if (n === 0) console.log('Ainda não há administradores. Crie um com: npm run create-admin -- amptocha "Nome"');
  startJobs();
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}
