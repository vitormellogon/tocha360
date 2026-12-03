// Tarefas automáticas (correm no arranque e a cada 6 horas):
//  - apagar dados pessoais ao fim do prazo prometido na página de privacidade (RGPD);
//  - apagar pedidos de "seguir zona" nunca confirmados;
//  - enviar à AMPT um resumo diário (ocorrências por aprovar e pedidos sem resposta).
import { db, nowIso, audit, getMeta, setMeta } from './db.js';
import { config } from './config.js';
import { overdueRequests } from './stats.js';
import { sendAdmin } from './notify.js';
import fs from 'node:fs';
import path from 'node:path';
import { verificationPhotos } from './partners.js';
import { uploadsDir, removePhoto, occurrencePhotos, onStorageFull, storageUsage, PHOTO_NAME } from './photos.js';

const DAY = 86400000;

export function purgePersonalData() {
  const cutoff = new Date(Date.now() - config.retentionMonths * 30.44 * DAY).toISOString();
  const rows = db
    .prepare(
      `SELECT id FROM occurrences
       WHERE (reporter_email IS NOT NULL OR reporter_name IS NOT NULL)
         AND ((status IN ('Resolvida', 'Arquivada') AND COALESCE(resolved_at, updated_at) < ?)
              OR (moderation = 'rejeitada' AND updated_at < ?))`,
    )
    .all(cutoff, cutoff);
  for (const r of rows) {
    db.prepare('UPDATE occurrences SET reporter_name = NULL, reporter_email = NULL, notify = 0 WHERE id = ?').run(r.id);
    audit('sistema', `dados do participante apagados (prazo de ${config.retentionMonths} meses)`, r.id);
  }
  // Pseudónimos de IP usados nos votos e nas fotografias: só são precisos durante pouco tempo.
  const short = new Date(Date.now() - 90 * DAY).toISOString();
  db.prepare('UPDATE votes SET voter_hash = NULL WHERE voter_hash IS NOT NULL AND created_at < ?').run(short);
  // "Ainda está lá?": ao fim de 90 dias o sinal (e o seu pseudónimo) é apagado; já não diz nada sobre o local.
  db.prepare('DELETE FROM signals WHERE created_at < ?').run(short);
  db.prepare('UPDATE point_photos SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND created_at < ?').run(new Date(Date.now() - 30 * DAY).toISOString());
  // Zonas seguidas nunca confirmadas.
  db.prepare('DELETE FROM subscriptions WHERE confirmed = 0 AND created_at < ?').run(new Date(Date.now() - 7 * DAY).toISOString());
  return rows.length;
}

// Armazenamento: só ficam fotografias que fazem falta.
export function cleanPhotos() {
  let removed = 0;
  // 1) Fotografias de ocorrências recusadas, ao fim de N dias.
  const cutoff = new Date(Date.now() - config.photos.rejectedKeepDays * DAY).toISOString();
  for (const o of db.prepare("SELECT * FROM occurrences WHERE moderation = 'rejeitada' AND updated_at < ? AND (photo IS NOT NULL OR (photos IS NOT NULL AND photos != '[]'))").all(cutoff)) {
    const list = occurrencePhotos(o);
    list.forEach(removePhoto);
    removed += list.length;
    db.prepare("UPDATE occurrences SET photo = NULL, photos = '[]' WHERE id = ?").run(o.id);
  }
  // 2) Ficheiros órfãos (sem nenhuma ocorrência ou ponto associado), com mais de 6 horas.
  const used = new Set();
  for (const o of db.prepare('SELECT photo, photos, after_photo FROM occurrences').all()) {
    for (const p of occurrencePhotos(o)) used.add(p);
    if (o.photo) used.add(o.photo);
    if (o.after_photo) used.add(o.after_photo);
  }
  for (const x of db.prepare('SELECT photo FROM point_photos').all()) used.add(x.photo);
  for (const x of verificationPhotos()) used.add(x);
  const old = Date.now() - 6 * 3600000;
  for (const f of fs.readdirSync(uploadsDir)) {
    if (used.has(f)) continue;
    const full = path.join(uploadsDir, f);
    try {
      if (fs.statSync(full).mtimeMs > old) continue;
      if (PHOTO_NAME.test(f)) removePhoto(f);
      else fs.rmSync(full, { force: true }); // qualquer outro ficheiro não tem lugar aqui
      removed += 1;
    } catch {
      /* já não existe */
    }
  }
  return removed;
}

// Aviso à AMPT (no máximo uma vez por dia) quando o espaço para fotografias enche.
onStorageFull(() => {
  const last = getMeta('storage_full_at');
  if (last && Date.now() - new Date(last).getTime() < DAY) return;
  setMeta('storage_full_at', nowIso());
  const u = storageUsage();
  sendAdmin('Espaço para fotografias cheio', `O Tocha 360 deixou de aceitar fotografias: ${(u.bytes / 1048576).toFixed(0)} MB usados de ${(u.limitBytes / 1048576).toFixed(0)} MB.\n\nAumente MAX_STORAGE_MB no servidor ou apague ocorrências antigas.`);
});

export function dailyDigest({ force = false } = {}) {
  if (!config.adminNotifyEmail) return false;
  const last = getMeta('digest_at');
  if (!force && last && Date.now() - new Date(last).getTime() < 23 * 3600000) return false;
  const pending = db.prepare("SELECT COUNT(*) AS n FROM occurrences WHERE moderation = 'pendente'").get().n;
  const photos = db.prepare("SELECT COUNT(*) AS n FROM point_photos WHERE moderation = 'pendente'").get().n;
  const overdue = overdueRequests();
  setMeta('digest_at', nowIso());
  if (!pending && !photos && !overdue.length) return false;
  const lines = [
    pending ? `• ${pending} ocorrência(s) por aprovar.` : null,
    photos ? `• ${photos} fotografia(s) de pontos de erosão por aprovar.` : null,
    overdue.length ? `• ${overdue.length} pedido(s) às entidades sem resposta há mais de ${config.reminderDays} dias:` : null,
    ...overdue.slice(0, 20).map((r) => `   – ${r.ref} (${r.entity_name}, há ${r.waitingDays} dias): ${r.title}`),
  ].filter(Boolean);
  sendAdmin('Resumo diário do Tocha 360', `${lines.join('\n')}\n\nÁrea AMPT: ${config.publicUrl}/admin`);
  return true;
}

export function startJobs() {
  const run = () => {
    try {
      const n = purgePersonalData();
      if (n) console.log(`RGPD: dados pessoais apagados em ${n} ocorrência(s).`);
      const f = cleanPhotos();
      if (f) console.log(`Armazenamento: ${f} ficheiro(s) desnecessário(s) apagado(s).`);
      dailyDigest();
    } catch (e) {
      console.error('Tarefa automática falhou:', e);
    }
  };
  run();
  setInterval(run, 6 * 3600000).unref();
}
