// Funcionalidades da fase 2 do Tocha 360:
//  - "Também vi isto" e "Dar prioridade" (votos);
//  - acompanhamento do reporte pelo morador (link pessoal);
//  - seguir uma zona (avisos por email, com confirmação);
//  - levantamentos (ex.: depois de um temporal) e relatório para as entidades;
//  - pontos fixos de fotografia da erosão;
//  - lembretes às entidades e indicadores para a AMPT;
//  - fotografia "depois" das ocorrências resolvidas.
import crypto from 'node:crypto';
import { db, nowIso, audit } from './db.js';
import { config } from './config.js';
import * as auth from './auth.js';
import { rateLimit } from './security.js';
import { requireCaptcha, ipHash, isBlocked } from './antispam.js';
import { insideArea, AREA, distanceM } from './geo.js';
import { HttpError, buildMessage, getEntity } from './dispatch.js';
import { sendMail } from './mailer.js';
import { savePhoto, removePhoto, photoUrl, occurrencePhotos } from './photos.js';
import { sendSubscriptionConfirmation, sendAdmin } from './notify.js';
import { indicators } from './stats.js';
import { ASSET_KINDS, ASSET_IDS, parseAssetFile } from './assets.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';


const TOKEN_RE = /^[a-f0-9]{32}$/;
export const newToken = () => crypto.randomBytes(16).toString('hex');
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RADII = [100, 250, 500, 1000];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function activeCampaign() {
  return db.prepare('SELECT id, name, description FROM campaigns WHERE active = 1 ORDER BY id DESC LIMIT 1').get() || null;
}

export function campaignName(id) {
  return id ? db.prepare('SELECT name FROM campaigns WHERE id = ?').get(id)?.name || null : null;
}

function voterHash(req) {
  return crypto
    .createHash('sha256')
    .update(`${ipHash(req)}|${req.headers['user-agent'] || ''}`)
    .digest('hex')
    .slice(0, 32);
}

function recount(id) {
  db.prepare(
    `UPDATE occurrences SET
       confirmations = (SELECT COUNT(*) FROM votes WHERE occurrence_id = ? AND kind = 'vi'),
       upvotes = (SELECT COUNT(*) FROM votes WHERE occurrence_id = ? AND kind = 'apoio')
     WHERE id = ?`,
  ).run(id, id, id);
  return db.prepare('SELECT confirmations, upvotes FROM occurrences WHERE id = ?').get(id);
}

function forwardedList(id) {
  return db
    .prepare(
      `SELECT e.name AS entity, MIN(d.created_at) AS at FROM dispatches d JOIN entities e ON e.id = d.entity_id
       WHERE d.occurrence_id = ? AND d.status IN ('enviado', 'simulado', 'submetido') GROUP BY e.id ORDER BY at`,
    )
    .all(id);
}

// Histórico público de uma ocorrência: entidades notificadas e mudanças de estado.
export function forwardedWithDates(id) {
  return forwardedList(id);
}
export function statusHistory(id) {
  return db
    .prepare("SELECT at, details FROM audit WHERE occurrence_id = ? AND action = 'estado alterado' ORDER BY id")
    .all(id)
    .map((a) => ({ status: JSON.parse(a.details || '{}').estado, at: a.at }))
    .filter((x) => x.status);
}

export function assetById(id) {
  return id ? db.prepare('SELECT * FROM assets WHERE id = ?').get(id) || null : null;
}

// Dados base do mapa, gerados pelos scripts: OpenStreetMap, Mapillary e o inventário no terreno da
// AMPT (inventario/*.csv). Entram uma vez; o que a AMPT retirar no painel fica inativo e não volta.
function seedSurveyAssets() {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
  const ins = db.prepare('INSERT OR IGNORE INTO assets (kind, lat, lng, ref, source, source_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const [file, source] of [['mobiliario-osm.json', 'osm'], ['mobiliario-mapillary.json', 'mapillary'], ['mobiliario-ampt.json', 'ampt']]) {
    const f = path.join(dir, file);
    if (!fs.existsSync(f)) continue;
    const { items } = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const i of items) {
      const r = ins.run(i.kind, i.lat, i.lng, i.ref ?? null, source, i[source], nowIso());
      if (r.changes && source === 'ampt') retireSurveyDuplicates(i.kind, i.lat, i.lng);
    }
    if (source === 'ampt') retireInsideAmptSurvey(items);
  }
}

// Onde a AMPT fez o levantamento no terreno, ele substitui por completo o OpenStreetMap e o Mapillary
// (as posições destes vêm desviadas 10 a 50 m e criavam postes em duplicado ou triplicado).
// Zona do levantamento = contorno (envolvente convexa) dos pontos de cada tipo, mais 25 m.
const SURVEY_MARGIN_M = 25;
function retireInsideAmptSurvey(items) {
  const byKind = new Map();
  for (const i of items) byKind.set(i.kind, [...(byKind.get(i.kind) || []), i]);
  for (const [kind, pts] of byKind) {
    if (pts.length < 3) continue;
    const lat0 = pts[0].lat;
    const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
    const ky = 111320;
    const xy = (p) => [p.lng * kx, p.lat * ky];
    const hull = convexHull(pts.map(xy));
    const rows = db.prepare("SELECT id, lat, lng FROM assets WHERE active = 1 AND kind = ? AND source IN ('osm', 'mapillary')").all(kind);
    for (const a of rows) {
      const p = xy(a);
      if (insidePolygon(p, hull) || distToPolygon(p, hull) <= SURVEY_MARGIN_M) db.prepare('UPDATE assets SET active = 0 WHERE id = ?').run(a.id);
    }
  }
}
function convexHull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper = [];
  for (const q of p.reverse()) {
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}
function insidePolygon([x, y], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function distToPolygon([x, y], poly) {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j];
    const [bx, by] = poly[i];
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return best;
}

// O inventário da AMPT é mais fiável do que os levantamentos automáticos: um equipamento igual do
// OpenStreetMap ou do Mapillary a menos de 8 m é o mesmo e fica inativo.
function retireSurveyDuplicates(kind, lat, lng) {
  const d = 0.0001;
  const rows = db
    .prepare("SELECT id, lat, lng FROM assets WHERE active = 1 AND kind = ? AND source IN ('osm', 'mapillary') AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?")
    .all(kind, lat - d, lat + d, lng - d * 1.3, lng + d * 1.3)
    .filter((a) => distanceM(a.lat, a.lng, lat, lng) < 8);
  for (const a of rows) db.prepare('UPDATE assets SET active = 0 WHERE id = ?').run(a.id);
  return rows.length;
}

// Importa um ficheiro de equipamentos (CSV ou GeoJSON). O inventário importado é mais fiável do que
// os levantamentos automáticos: um equipamento igual do OSM ou do Mapillary a menos de 8 m é retirado.
export function importAssets(kind, text, username) {
  let items;
  try {
    items = parseAssetFile(text);
  } catch (e) {
    throw new HttpError(400, e.message.startsWith('O ficheiro') ? e.message : 'Não foi possível ler o ficheiro (CSV ou GeoJSON).');
  }
  const ins = db.prepare(
    `INSERT INTO assets (kind, lat, lng, ref, source, source_id, created_at) VALUES (?, ?, ?, ?, 'importado', ?, ?)
     ON CONFLICT(source, source_id) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, ref = excluded.ref, kind = excluded.kind, active = 1`,
  );
  let added = 0;
  let outside = 0;
  let replaced = 0;
  for (const i of items) {
    if (!Number.isFinite(i.lat) || !Number.isFinite(i.lng) || !insideArea(i.lat, i.lng)) {
      outside += 1;
      continue;
    }
    ins.run(kind, i.lat, i.lng, i.ref ? String(i.ref).slice(0, 40) : null, `${kind}:${i.ref || `${i.lat.toFixed(6)},${i.lng.toFixed(6)}`}`, nowIso());
    added += 1;
    replaced += retireSurveyDuplicates(kind, i.lat, i.lng);
  }
  audit(username, `importados ${added} equipamentos (${kind})${replaced ? `, ${replaced} duplicados retirados` : ''}`);
  return { added, outside, replaced };
}

export function registerFeatures({ app, admin, jsonSmall, jsonLarge, getOcc, adminView }) {

  seedSurveyAssets();

  // ================= Equipamentos (só da categoria escolhida) =================
  app.get('/api/assets', (req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ kinds: ASSET_KINDS.map(({ osm, mapillary, ...k }) => k), rows: db.prepare('SELECT id, kind, lat, lng, ref FROM assets WHERE active = 1').all() });
  });

  // ================= Votos =================
  app.post('/api/occurrences/:id/vote', rateLimit({ windowMs: 3600000, max: 60, message: 'Demasiados votos. Tente mais tarde.' }), jsonSmall, (req, res) => {
    const kind = req.body?.kind;
    if (!['vi', 'apoio'].includes(kind)) throw new HttpError(400, 'Voto inválido.');
    const o = db.prepare("SELECT * FROM occurrences WHERE id = ? AND moderation = 'aprovada' AND public = 1").get(Number(req.params.id));
    if (!o) throw new HttpError(404, 'Ocorrência não encontrada.');
    if (['Resolvida', 'Arquivada'].includes(o.status)) throw new HttpError(409, 'Esta ocorrência já está fechada.');
    if (isBlocked(ipHash(req))) return res.json({ confirmations: o.confirmations, upvotes: o.upvotes, already: true });
    const r = db.prepare('INSERT OR IGNORE INTO votes (occurrence_id, kind, voter_hash, created_at) VALUES (?, ?, ?, ?)').run(o.id, kind, voterHash(req), nowIso());
    res.json({ ...recount(o.id), already: r.changes === 0 });
  });

  // Retirar o próprio voto (ex.: tocou sem querer). Identifica a pessoa pelo mesmo pseudónimo do voto.
  app.delete('/api/occurrences/:id/vote/:kind', rateLimit({ windowMs: 3600000, max: 60, message: 'Demasiados votos. Tente mais tarde.' }), (req, res) => {
    const { kind } = req.params;
    if (!['vi', 'apoio'].includes(kind)) throw new HttpError(400, 'Voto inválido.');
    const o = db.prepare("SELECT * FROM occurrences WHERE id = ? AND moderation = 'aprovada' AND public = 1").get(Number(req.params.id));
    if (!o) throw new HttpError(404, 'Ocorrência não encontrada.');
    if (['Resolvida', 'Arquivada'].includes(o.status)) throw new HttpError(409, 'Esta ocorrência já está fechada.');
    const r = db.prepare('DELETE FROM votes WHERE occurrence_id = ? AND kind = ? AND voter_hash = ?').run(o.id, kind, voterHash(req));
    res.json({ ...recount(o.id), removed: r.changes > 0 });
  });

  // ================= Acompanhamento =================
  const byToken = (t) => (TOKEN_RE.test(t) ? db.prepare('SELECT * FROM occurrences WHERE track_token = ?').get(t) : null);

  app.get('/api/track/:token', rateLimit({ windowMs: 600000, max: 120 }), (req, res) => {
    const o = byToken(req.params.token);
    if (!o) throw new HttpError(404, 'Não encontrámos este reporte. Confirme o link.');
    res.json({
      ref: o.ref,
      title: o.title,
      category: o.category,
      createdAt: o.created_at,
      moderation: o.moderation,
      isPublic: Boolean(o.public),
      status: o.status,
      approvedAt: o.approved_at,
      resolvedAt: o.resolved_at,
      forwarded: o.moderation === 'aprovada' ? forwardedList(o.id) : [],
      history: statusHistory(o.id),
      rejectionMessage: o.moderation === 'rejeitada' ? o.rejection_message : null,
      confirmations: o.confirmations,
      upvotes: o.upvotes,
      emailUpdates: Boolean(o.notify && o.reporter_email),
      publicId: o.moderation === 'aprovada' && o.public ? o.id : null,
      campaign: campaignName(o.campaign_id),
    });
  });

  app.post('/api/track/:token/stop', jsonSmall, (req, res) => {
    const o = byToken(req.params.token);
    if (!o) throw new HttpError(404, 'Não encontrámos este reporte.');
    db.prepare('UPDATE occurrences SET notify = 0 WHERE id = ?').run(o.id);
    audit('participante', 'deixou de receber emails', o.id);
    res.json({ ok: true });
  });

  // ================= Seguir uma zona =================
  app.post(
    '/api/subscriptions',
    rateLimit({ windowMs: 3600000, max: 6, message: 'Demasiados pedidos. Tente mais tarde.' }),
    jsonSmall,
    (req, res, next) => {
      const b = req.body || {};
      if (b.website) return res.status(201).json({ ok: true });
      const s = {
        email: str(b.email, 200).toLowerCase(),
        label: str(b.label, 60) || null,
        lat: Number(b.latitude),
        lng: Number(b.longitude),
        radius_m: Number(b.radius),
      };
      if (!EMAIL_RE.test(s.email)) throw new HttpError(400, 'Indique um email válido.');
      if (!insideArea(s.lat, s.lng)) throw new HttpError(400, `Escolha um ponto na freguesia da ${AREA.freguesia} ou a menos de ${AREA.margemKm} km dela.`);
      if (!RADII.includes(s.radius_m)) throw new HttpError(400, 'Distância inválida.');
      if (b.consent !== true) throw new HttpError(400, 'Confirme que leu a informação sobre privacidade.');
      const n = db.prepare('SELECT COUNT(*) AS n FROM subscriptions WHERE email = ?').get(s.email).n;
      if (n >= 5) throw new HttpError(429, 'Este email já segue 5 zonas. Cancele uma antes de juntar outra.');
      req.sub = s;
      next();
    },
    requireCaptcha,
    (req, res) => {
      const s = { ...req.sub, token: newToken() };
      db.prepare('INSERT INTO subscriptions (email, label, lat, lng, radius_m, token, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        s.email,
        s.label,
        s.lat,
        s.lng,
        s.radius_m,
        s.token,
        nowIso(),
      );
      sendSubscriptionConfirmation(s);
      res.status(201).json({ ok: true });
    },
  );

  const subByToken = (t) => (TOKEN_RE.test(t) ? db.prepare('SELECT * FROM subscriptions WHERE token = ?').get(t) : null);
  app.post('/api/subscriptions/:token/confirm', jsonSmall, (req, res) => {
    const s = subByToken(req.params.token);
    if (!s) throw new HttpError(404, 'Este pedido já não existe. Pode fazer um novo.');
    db.prepare('UPDATE subscriptions SET confirmed = 1, confirmed_at = COALESCE(confirmed_at, ?) WHERE id = ?').run(nowIso(), s.id);
    res.json({ ok: true, label: s.label, radius: s.radius_m, latitude: s.lat, longitude: s.lng });
  });
  app.post('/api/subscriptions/:token/cancel', jsonSmall, (req, res) => {
    const s = subByToken(req.params.token);
    if (s) db.prepare('DELETE FROM subscriptions WHERE id = ?').run(s.id);
    res.json({ ok: true });
  });

  // ================= Pontos de erosão (público) =================
  app.get('/api/photo-points', (req, res) => {
    const points = db.prepare('SELECT id, name, instructions, lat, lng FROM photo_points WHERE active = 1 ORDER BY name').all();
    const photos = db.prepare("SELECT point_id, photo, note, created_at FROM point_photos WHERE moderation = 'aprovada' ORDER BY created_at").all();
    res.json({
      rows: points.map((p) => ({
        ...p,
        photos: photos.filter((x) => x.point_id === p.id).map((x) => ({ url: photoUrl(x.photo), note: x.note, at: x.created_at })),
      })),
    });
  });

  app.post(
    '/api/photo-points/:id/photos',
    rateLimit({ windowMs: 3600000, max: 10, message: 'Demasiados envios. Tente mais tarde.' }),
    jsonLarge,
    (req, res, next) => {
      const p = db.prepare('SELECT * FROM photo_points WHERE id = ? AND active = 1').get(Number(req.params.id));
      if (!p) throw new HttpError(404, 'Ponto não encontrado.');
      if (!req.body?.photo) throw new HttpError(400, 'Escolha uma fotografia.');
      if (req.body?.website) return res.status(201).json({ ok: true });
      req.point = p;
      next();
    },
    requireCaptcha,
    async (req, res) => {
      const sender = ipHash(req);
      if (isBlocked(sender)) return res.status(201).json({ ok: true });
      const photo = await savePhoto(req.body.photo);
      db.prepare('INSERT INTO point_photos (point_id, photo, note, ip_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(
        req.point.id,
        photo,
        str(req.body.note, 300) || null,
        sender,
        nowIso(),
      );
      sendAdmin(`Nova fotografia do ponto "${req.point.name}"`, `Chegou uma fotografia para aprovar.\n\nÁrea AMPT: ${config.publicUrl}/admin`);
      res.status(201).json({ ok: true });
    },
  );

  // ================= Avisos da AMPT =================
  app.get('/api/notices', (req, res) => {
    const today = new Date().toISOString().slice(0, 10);
    res.json({ rows: db.prepare('SELECT id, kind, title, body, lat, lng, starts_on, ends_on FROM notices WHERE starts_on <= ? AND (ends_on IS NULL OR ends_on >= ?) ORDER BY starts_on DESC').all(today, today) });
  });

  // ================= Administração =================
  admin.get('/indicators', (req, res) => res.json(indicators()));

  admin.post('/dispatches/:id/remind', async (req, res) => {
    const d = db.prepare('SELECT * FROM dispatches WHERE id = ?').get(Number(req.params.id));
    if (!d) throw new HttpError(404, 'Envio não encontrado.');
    if (!['enviado', 'simulado', 'submetido'].includes(d.status)) throw new HttpError(409, 'Só é possível insistir em pedidos já enviados.');
    const o = getOcc(d.occurrence_id);
    const e = getEntity(d.entity_id);
    const waited = Math.floor((Date.now() - new Date(d.created_at).getTime()) / 86400000);
    let sent = false;
    if (d.channel === 'email' && e?.email) {
      await sendMail({
        to: e.email,
        subject: `[${config.orgShort}] Lembrete: ${o.ref} · ${o.category} · ${o.title}`,
        text: `Enviámos esta ocorrência há ${waited} dias e ainda não temos informação sobre o seu tratamento. Agradecemos uma atualização, respondendo a esta mensagem.${d.external_ref ? `\nO vosso número de registo: ${d.external_ref}.` : ''}\n\n---\n\n${buildMessage(o)}`,
      });
      sent = true;
    }
    db.prepare('UPDATE dispatches SET reminders = reminders + 1, last_reminder_at = ?, updated_at = ? WHERE id = ?').run(nowIso(), nowIso(), d.id);
    audit(req.user.username, sent ? 'lembrete enviado à entidade' : 'lembrete registado (contacto manual)', o.id, { entidade: e?.name });
    res.json({ occurrence: adminView(getOcc(o.id), { full: true }), sent });
  });

  // Fotografia "depois" (resolvida). Corpo grande: rota no app, antes do router de admin.
  app.post('/api/admin/occurrences/:id/after-photo', auth.requireAdmin, jsonLarge, async (req, res) => {
    const o = getOcc(req.params.id);
    const name = req.body?.photo ? await savePhoto(req.body.photo) : null;
    removePhoto(o.after_photo);
    db.prepare('UPDATE occurrences SET after_photo = ?, updated_at = ? WHERE id = ?').run(name, nowIso(), o.id);
    audit(req.user.username, name ? 'fotografia "depois" adicionada' : 'fotografia "depois" removida', o.id);
    res.json(adminView(getOcc(o.id), { full: true }));
  });

  // ---- Levantamentos ----
  const campaignRows = () =>
    db
      .prepare(
        `SELECT c.*, (SELECT COUNT(*) FROM occurrences o WHERE o.campaign_id = c.id) AS total,
                (SELECT COUNT(*) FROM occurrences o WHERE o.campaign_id = c.id AND o.moderation = 'pendente') AS pending
         FROM campaigns c ORDER BY c.id DESC`,
      )
      .all();
  admin.get('/campaigns', (req, res) => res.json({ rows: campaignRows() }));
  admin.post('/campaigns', (req, res) => {
    const name = str(req.body?.name, 100);
    if (name.length < 3) throw new HttpError(400, 'Dê um nome ao levantamento.');
    const active = req.body?.active !== false;
    if (active) db.prepare('UPDATE campaigns SET active = 0, closed_at = COALESCE(closed_at, ?) WHERE active = 1').run(nowIso());
    db.prepare('INSERT INTO campaigns (name, description, active, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(
      name,
      str(req.body?.description, 600) || null,
      active ? 1 : 0,
      req.user.username,
      nowIso(),
    );
    audit(req.user.username, `levantamento criado: ${name}`);
    res.status(201).json({ rows: campaignRows() });
  });
  admin.put('/campaigns/:id', (req, res) => {
    const c = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(Number(req.params.id));
    if (!c) throw new HttpError(404, 'Levantamento não encontrado.');
    const active = req.body?.active === true;
    if (active) db.prepare('UPDATE campaigns SET active = 0, closed_at = COALESCE(closed_at, ?) WHERE active = 1 AND id != ?').run(nowIso(), c.id);
    db.prepare('UPDATE campaigns SET name = ?, description = ?, active = ?, closed_at = ? WHERE id = ?').run(
      str(req.body?.name, 100) || c.name,
      req.body?.description === undefined ? c.description : str(req.body.description, 600) || null,
      active ? 1 : 0,
      active ? null : c.closed_at || nowIso(),
      c.id,
    );
    audit(req.user.username, `levantamento ${active ? 'aberto' : 'fechado'}: ${c.name}`);
    res.json({ rows: campaignRows() });
  });

  // Relatório imprimível de um levantamento (para enviar à APA, Câmara, ICNF…).
  app.get('/admin/levantamento/:id', (req, res) => {
    if (!auth.getUser(req)) return res.redirect('../../admin');
    const c = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(Number(req.params.id));
    if (!c) return res.status(404).send('Levantamento não encontrado.');
    const rows = db.prepare("SELECT * FROM occurrences WHERE campaign_id = ? AND moderation != 'rejeitada' ORDER BY category, created_at").all(c.id);
    const byCat = {};
    for (const o of rows) byCat[o.category] = (byCat[o.category] || 0) + 1;
    const fmt = (iso) => (iso ? new Date(iso).toLocaleString('pt-PT', { timeZone: 'Europe/Lisbon', dateStyle: 'short', timeStyle: 'short' }) : '—');
    const base = req.basePath ? `${req.basePath}/` : '/';
    res.send(`<!doctype html><html lang="pt-PT"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(c.name)} · Relatório</title>
<link rel="stylesheet" href="${base}vendor/fonts/public-sans/index.css"><link rel="stylesheet" href="${base}vendor/fonts/young-serif/latin-400.css">
<style>
body{font:14px/1.5 'Public Sans Variable',system-ui,sans-serif;color:#173a5e;margin:0;padding:32px;max-width:1000px}
h1{font:400 30px 'Young Serif',Georgia,serif;color:#072848;margin:0 0 4px}h2{color:#072848;font-size:17px;margin:26px 0 8px}
.meta{color:#587390;margin:0 0 18px}table{width:100%;border-collapse:collapse}th,td{text-align:left;vertical-align:top;padding:8px;border-bottom:1px solid #e6dcc0}
th{font-size:12px;color:#587390}img{width:120px;height:90px;object-fit:cover;border-radius:6px}.num{font-variant-numeric:tabular-nums}
.sum{display:flex;flex-wrap:wrap;gap:8px 20px;padding:0;list-style:none}.sum b{color:#0056a2}
@media print{body{padding:0}a{color:inherit;text-decoration:none}.noprint{display:none}}
</style></head><body>
<p class="noprint"><a href="${base}admin">← Área AMPT</a></p>
<h1>${esc(c.name)}</h1>
<p class="meta">Levantamento do Tocha 360 · ${esc(config.orgName)} · ${rows.length} ocorrência(s) · gerado em ${fmt(nowIso())}</p>
${c.description ? `<p>${esc(c.description)}</p>` : ''}
<h2>Resumo por tipo</h2><ul class="sum">${Object.entries(byCat)
      .map(([k, v]) => `<li>${esc(k)}: <b class="num">${v}</b></li>`)
      .join('')}</ul>
<h2>Ocorrências</h2>
<table><thead><tr><th>Ref.</th><th>Fotografia</th><th>Tipo e descrição</th><th>Local</th><th>Estado</th></tr></thead><tbody>
${rows
  .map(
    (o) => `<tr><td class="num">${esc(o.ref)}<br><small>${fmt(o.created_at)}</small></td>
<td>${occurrencePhotos(o).map((p) => `<img src="${base}api/photos/${esc(p)}" alt="">`).join(' ') || '—'}</td>
<td><b>${esc(o.category)}</b>: ${esc(o.title)}<br><small>${esc(o.description)}</small>${o.measurements ? `<br><small>Medições: ${esc(o.measurements)}</small>` : ''}</td>
<td class="num"><a href="https://www.openstreetmap.org/?mlat=${o.latitude}&amp;mlon=${o.longitude}#map=19/${o.latitude}/${o.longitude}">${o.latitude.toFixed(5)}, ${o.longitude.toFixed(5)}</a></td>
<td>${esc(o.status)}${o.moderation === 'pendente' ? '<br><small>por aprovar</small>' : ''}${o.confirmations || o.upvotes ? `<br><small>${o.confirmations} confirmações, ${o.upvotes} apoios</small>` : ''}</td></tr>`,
  )
  .join('')}
</tbody></table>
<p class="meta" style="margin-top:20px">Dados pessoais dos participantes não incluídos.</p>
</body></html>`);
  });

  // ---- Avisos ----
  const KINDS = ['Obras', 'Evento', 'Limpeza', 'Corte de estrada', 'Aviso'];
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const cleanNotice = (b) => {
    const n = {
      kind: KINDS.includes(b?.kind) ? b.kind : 'Aviso',
      title: str(b?.title, 120),
      body: str(b?.body, 1500) || null,
      lat: b?.latitude == null || b?.latitude === '' ? null : Number(b.latitude),
      lng: b?.longitude == null || b?.longitude === '' ? null : Number(b.longitude),
      starts_on: DATE_RE.test(b?.starts_on) ? b.starts_on : new Date().toISOString().slice(0, 10),
      ends_on: DATE_RE.test(b?.ends_on) ? b.ends_on : null,
    };
    if (n.title.length < 3) throw new HttpError(400, 'Dê um título ao aviso.');
    if (n.lat != null && !insideArea(n.lat, n.lng)) throw new HttpError(400, 'O local do aviso tem de ficar dentro da área do Tocha 360.');
    if (n.ends_on && n.ends_on < n.starts_on) throw new HttpError(400, 'A data de fim é anterior à de início.');
    return n;
  };
  const noticeRows = () => db.prepare('SELECT * FROM notices ORDER BY starts_on DESC, id DESC LIMIT 200').all();
  admin.get('/notices', (req, res) => res.json({ rows: noticeRows(), kinds: KINDS }));
  admin.post('/notices', (req, res) => {
    const n = cleanNotice(req.body);
    db.prepare('INSERT INTO notices (kind, title, body, lat, lng, starts_on, ends_on, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      n.kind, n.title, n.body, n.lat, n.lng, n.starts_on, n.ends_on, req.user.username, nowIso(),
    );
    audit(req.user.username, `aviso publicado: ${n.title}`);
    res.status(201).json({ rows: noticeRows(), kinds: KINDS });
  });
  admin.put('/notices/:id', (req, res) => {
    const cur = db.prepare('SELECT * FROM notices WHERE id = ?').get(Number(req.params.id));
    if (!cur) throw new HttpError(404, 'Aviso não encontrado.');
    const n = cleanNotice(req.body);
    db.prepare('UPDATE notices SET kind = ?, title = ?, body = ?, lat = ?, lng = ?, starts_on = ?, ends_on = ? WHERE id = ?').run(
      n.kind, n.title, n.body, n.lat, n.lng, n.starts_on, n.ends_on, cur.id,
    );
    res.json({ rows: noticeRows(), kinds: KINDS });
  });
  admin.delete('/notices/:id', (req, res) => {
    db.prepare('DELETE FROM notices WHERE id = ?').run(Number(req.params.id));
    audit(req.user.username, 'aviso apagado');
    res.json({ rows: noticeRows(), kinds: KINDS });
  });

  // ---- Equipamentos ----
  const assetCounts = () => db.prepare('SELECT kind, source, COUNT(*) AS n FROM assets WHERE active = 1 GROUP BY kind, source').all();
  admin.get('/assets', (req, res) => res.json({ counts: assetCounts() }));
  admin.post('/assets', (req, res) => {
    const kind = req.body?.kind;
    const lat = Number(req.body?.latitude);
    const lng = Number(req.body?.longitude);
    if (!ASSET_IDS.includes(kind)) throw new HttpError(400, 'Tipo de equipamento inválido.');
    if (!insideArea(lat, lng)) throw new HttpError(400, 'O equipamento tem de ficar dentro da área do Tocha 360.');
    db.prepare("INSERT INTO assets (kind, lat, lng, ref, source, created_at) VALUES (?, ?, ?, ?, 'ampt', ?)").run(kind, lat, lng, str(req.body?.ref, 40) || null, nowIso());
    audit(req.user.username, `equipamento adicionado: ${kind}`);
    res.status(201).json({ counts: assetCounts() });
  });
  admin.delete('/assets/:id', (req, res) => {
    db.prepare('UPDATE assets SET active = 0 WHERE id = ?').run(Number(req.params.id));
    audit(req.user.username, 'equipamento removido do mapa');
    res.json({ counts: assetCounts() });
  });
  app.post('/api/admin/assets/import', auth.requireAdmin, jsonLarge, (req, res) => {
    const kind = req.body?.kind;
    if (!ASSET_IDS.includes(kind)) throw new HttpError(400, 'Escolha o tipo de equipamento do ficheiro.');
    const { added, outside, replaced } = importAssets(kind, req.body?.text, req.user.username);
    res.json({ added, outside, replaced, counts: assetCounts() });
  });

  // ---- Pontos de erosão ----
  const pointRows = () =>
    db
      .prepare(
        `SELECT p.*, (SELECT COUNT(*) FROM point_photos x WHERE x.point_id = p.id AND x.moderation = 'aprovada') AS approved,
                (SELECT COUNT(*) FROM point_photos x WHERE x.point_id = p.id AND x.moderation = 'pendente') AS pending
         FROM photo_points p ORDER BY p.name`,
      )
      .all();
  const cleanPoint = (b) => {
    const p = { name: str(b?.name, 80), instructions: str(b?.instructions, 400) || null, lat: Number(b?.latitude), lng: Number(b?.longitude) };
    if (p.name.length < 3) throw new HttpError(400, 'Dê um nome ao ponto.');
    if (!insideArea(p.lat, p.lng)) throw new HttpError(400, 'O ponto tem de ficar dentro da área do Tocha 360.');
    return p;
  };
  admin.get('/photo-points', (req, res) => {
    const pending = db
      .prepare(
        `SELECT x.id, x.photo, x.note, x.created_at, p.name AS point_name FROM point_photos x JOIN photo_points p ON p.id = x.point_id
         WHERE x.moderation = 'pendente' ORDER BY x.created_at`,
      )
      .all()
      .map((x) => ({ ...x, url: photoUrl(x.photo) }));
    res.json({ rows: pointRows(), pending });
  });
  admin.post('/photo-points', (req, res) => {
    const p = cleanPoint(req.body);
    db.prepare('INSERT INTO photo_points (name, instructions, lat, lng, created_at) VALUES (?, ?, ?, ?, ?)').run(p.name, p.instructions, p.lat, p.lng, nowIso());
    audit(req.user.username, `ponto de erosão criado: ${p.name}`);
    res.status(201).json({ rows: pointRows() });
  });
  admin.put('/photo-points/:id', (req, res) => {
    const cur = db.prepare('SELECT * FROM photo_points WHERE id = ?').get(Number(req.params.id));
    if (!cur) throw new HttpError(404, 'Ponto não encontrado.');
    const p = cleanPoint({ name: cur.name, instructions: cur.instructions, latitude: cur.lat, longitude: cur.lng, ...req.body });
    db.prepare('UPDATE photo_points SET name = ?, instructions = ?, lat = ?, lng = ?, active = ? WHERE id = ?').run(
      p.name,
      p.instructions,
      p.lat,
      p.lng,
      req.body?.active === false ? 0 : 1,
      cur.id,
    );
    res.json({ rows: pointRows() });
  });
  admin.post('/point-photos/:id/moderate', (req, res) => {
    const x = db.prepare('SELECT * FROM point_photos WHERE id = ?').get(Number(req.params.id));
    if (!x) throw new HttpError(404, 'Fotografia não encontrada.');
    const action = req.body?.action;
    if (action === 'aprovar') db.prepare("UPDATE point_photos SET moderation = 'aprovada' WHERE id = ?").run(x.id);
    else if (action === 'rejeitar') {
      db.prepare('DELETE FROM point_photos WHERE id = ?').run(x.id);
      removePhoto(x.photo);
    } else throw new HttpError(400, 'Ação inválida.');
    audit(req.user.username, `fotografia de ponto de erosão ${action === 'aprovar' ? 'aprovada' : 'rejeitada'}`);
    res.json({ ok: true });
  });
}
