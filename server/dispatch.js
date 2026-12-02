import path from 'node:path';
import crypto from 'node:crypto';
import { db, nowIso, audit } from './db.js';
import { config } from './config.js';
import { sendMail } from './mailer.js';
import { occurrencePhotos } from './photos.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Estados de um envio a uma entidade
export const DISPATCH_DONE = ['enviado', 'simulado', 'por_submeter', 'submetido'];

export function getEntity(id) {
  const e = db.prepare('SELECT * FROM entities WHERE id = ?').get(id);
  return e ? { ...e, categories: JSON.parse(e.categories || '[]') } : null;
}

export function listEntities({ includeInactive = false } = {}) {
  return db
    .prepare(`SELECT * FROM entities ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY sort, name`)
    .all()
    .map((e) => ({ ...e, categories: JSON.parse(e.categories || '[]') }));
}

export function suggestedEntityIds(category) {
  return listEntities()
    .filter((e) => e.categories.includes(category))
    .map((e) => e.id);
}

export function entityReady(e) {
  if (e.channel === 'email') return Boolean(e.email);
  if (e.channel === 'webhook') return Boolean(e.webhook_url);
  return true; // portal: o admin submete manualmente
}

const fmtDate = (iso) =>
  new Date(iso).toLocaleString('pt-PT', { timeZone: 'Europe/Lisbon', dateStyle: 'short', timeStyle: 'short' });

function equipmentLine(o) {
  if (!o.asset_id) return null;
  const a = db.prepare('SELECT kind, ref FROM assets WHERE id = ?').get(o.asset_id);
  if (!a) return null;
  const names = { candeeiro: 'Candeeiro / poste de iluminação', contentor: 'Contentor do lixo', ecoponto: 'Ecoponto', papeleira: 'Papeleira', banco: 'Banco', mesa: 'Mesa de piquenique', bebedouro: 'Bebedouro' };
  return `Equipamento: ${names[a.kind] || a.kind}${a.ref ? ` nº ${a.ref}` : ''}`;
}

// Texto enviado às entidades. Nunca inclui o nome nem o email do participante.
export function buildMessage(o) {
  const lat = o.latitude.toFixed(6);
  const lng = o.longitude.toFixed(6);
  return [
    `Ocorrência ${o.ref} — ${o.category}`,
    '',
    `Assunto: ${o.title}`,
    `Descrição: ${o.description || '—'}`,
    o.proposal ? `Sugestão: ${o.proposal}` : null,
    o.priority ? `Prioridade (avaliação ${config.orgShort}): ${o.priority}` : null,
    o.measurements ? `Medições: ${o.measurements}` : null,
    o.legal_reference ? `Referência legal: ${o.legal_reference}` : null,
    o.deadline ? `Prazo sugerido: ${o.deadline}` : null,
    '',
    equipmentLine(o),
    `Localização (GPS): ${lat}, ${lng}`,
    `Mapa: https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=19/${lat}/${lng}`,
    `Registada em: ${fmtDate(o.created_at)}`,
    o.public ? `Página pública: ${config.publicUrl}/?o=${o.id}` : null,
    '',
    `Esta ocorrência foi reportada por um morador e validada pela ${config.orgName}.`,
    'Agradecemos que nos indiquem o número de registo atribuído, respondendo a esta mensagem.',
    config.contactEmail ? `Contacto: ${config.contactEmail}` : null,
  ]
    .filter((l) => l !== null)
    .join('\n');
}

function setDispatch(id, status, { externalRef, error } = {}) {
  db.prepare('UPDATE dispatches SET status = ?, external_ref = COALESCE(?, external_ref), error = ?, updated_at = ? WHERE id = ?').run(
    status,
    externalRef ?? null,
    error ?? null,
    nowIso(),
    id,
  );
}

async function perform(dispatchId, o, entity, uploadsDir) {
  try {
    if (entity.channel === 'email') {
      if (!entity.email) throw new Error('Email da entidade por configurar (separador Entidades).');
      const attachments = occurrencePhotos(o).map((p, i) => ({ filename: `${o.ref}-${i + 1}${path.extname(p)}`, path: path.join(uploadsDir, p) }));
      const r = await sendMail({
        to: entity.email,
        subject: `[${config.orgShort}] ${o.ref} · ${o.category} · ${o.title}`,
        text: buildMessage(o),
        attachments,
      });
      setDispatch(dispatchId, r.simulated ? 'simulado' : 'enviado');
    } else if (entity.channel === 'portal') {
      setDispatch(dispatchId, 'por_submeter');
    } else if (entity.channel === 'webhook') {
      if (!entity.webhook_url?.startsWith('https://')) throw new Error('URL do webhook por configurar (tem de começar por https://).');
      const body = JSON.stringify({
        ref: o.ref,
        category: o.category,
        title: o.title,
        description: o.description,
        proposal: o.proposal,
        priority: o.priority,
        latitude: o.latitude,
        longitude: o.longitude,
        createdAt: o.created_at,
        photoUrls: o.public ? occurrencePhotos(o).map((p) => `${config.publicUrl}/api/photos/${p}`) : [],
        source: config.orgName,
      });
      const headers = { 'Content-Type': 'application/json' };
      if (entity.webhook_secret) {
        headers['X-AMPT-Signature'] = 'sha256=' + crypto.createHmac('sha256', entity.webhook_secret).update(body).digest('hex');
      }
      const r = await fetch(entity.webhook_url, { method: 'POST', headers, body, signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`O serviço da entidade respondeu HTTP ${r.status}.`);
      let ext = null;
      try {
        const j = await r.json();
        ext = j.ticket ?? j.reference ?? j.id ?? null;
      } catch {
        /* resposta sem JSON */
      }
      setDispatch(dispatchId, 'enviado', { externalRef: ext == null ? null : String(ext) });
    } else {
      throw new Error(`Canal desconhecido: ${entity.channel}`);
    }
  } catch (e) {
    setDispatch(dispatchId, 'erro', { error: String(e.message || e) });
  }
}

/**
 * Envia uma ocorrência às entidades indicadas.
 * Regra principal: só ocorrências APROVADAS por um administrador podem ser enviadas.
 */
export async function dispatchOccurrence(occurrenceId, entityIds, actor, uploadsDir, { resend = false } = {}) {
  const o = db.prepare('SELECT * FROM occurrences WHERE id = ?').get(occurrenceId);
  if (!o) throw new HttpError(404, 'Ocorrência não encontrada.');
  if (o.moderation !== 'aprovada') {
    throw new HttpError(409, 'A ocorrência tem de ser aprovada por um administrador antes de ser enviada a qualquer entidade.');
  }

  const results = [];
  for (const entityId of [...new Set(entityIds)]) {
    const entity = getEntity(entityId);
    if (!entity || !entity.active) {
      results.push({ entityId, status: 'erro', error: 'Entidade desconhecida ou inativa.' });
      continue;
    }
    const existing = db
      .prepare(`SELECT id FROM dispatches WHERE occurrence_id = ? AND entity_id = ? AND status IN (${DISPATCH_DONE.map(() => '?').join(',')})`)
      .get(o.id, entityId, ...DISPATCH_DONE);
    if (existing && !resend) {
      results.push({ entityId, skipped: true });
      continue;
    }
    const t = nowIso();
    const { lastInsertRowid } = db
      .prepare('INSERT INTO dispatches (occurrence_id, entity_id, channel, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(o.id, entityId, entity.channel, 'a_enviar', actor, t, t);
    const id = Number(lastInsertRowid);
    await perform(id, o, entity, uploadsDir);
    const d = db.prepare('SELECT status, error FROM dispatches WHERE id = ?').get(id);
    audit(actor, 'envio', o.id, { entidade: entity.name, estado: d.status });
    results.push({ entityId, id, status: d.status, error: d.error });
  }

  // "por_submeter" ainda não conta: só passa a Encaminhada quando o admin regista o pedido no portal.
  if (results.some((r) => ['enviado', 'simulado'].includes(r.status)) && o.status === 'Nova') {
    db.prepare("UPDATE occurrences SET status = 'Encaminhada', updated_at = ? WHERE id = ?").run(nowIso(), o.id);
  }
  return results;
}

export async function retryDispatch(dispatchId, actor, uploadsDir) {
  const d = db.prepare('SELECT * FROM dispatches WHERE id = ?').get(dispatchId);
  if (!d) throw new HttpError(404, 'Envio não encontrado.');
  if (d.status !== 'erro') throw new HttpError(409, 'Só é possível repetir envios com erro.');
  db.prepare("UPDATE dispatches SET status = 'anulado', updated_at = ? WHERE id = ?").run(nowIso(), d.id);
  return dispatchOccurrence(d.occurrence_id, [d.entity_id], actor, uploadsDir, { resend: true });
}
