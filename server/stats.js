// Indicadores para a AMPT: tempos de resposta por entidade e pedidos sem resposta.
import { db } from './db.js';
import { config } from './config.js';
import { storageUsage } from './photos.js';

const DAY = 86400000;
const days = (a, b) => (new Date(b) - new Date(a)) / DAY;
const CLOSED = ['Resolvida', 'Arquivada'];

// Um "pedido" = primeira vez que uma ocorrência foi enviada a uma entidade (com sucesso).
function requests() {
  return db
    .prepare(
      `SELECT d.id AS dispatch_id, d.entity_id, e.name AS entity_name, d.channel, d.created_at AS sent_at,
              d.reminders, d.last_reminder_at, d.external_ref,
              o.id AS occurrence_id, o.ref, o.title, o.category, o.status, o.resolved_at, o.upvotes, o.confirmations
       FROM dispatches d
       JOIN entities e ON e.id = d.entity_id
       JOIN occurrences o ON o.id = d.occurrence_id
       WHERE d.status IN ('enviado', 'simulado', 'submetido')
       ORDER BY d.created_at`,
    )
    .all();
}

/** Pedidos sem resposta há mais de N dias (contando desde o envio ou o último lembrete). */
export function overdueRequests(limitDays = config.reminderDays) {
  const now = new Date().toISOString();
  return requests()
    .filter((r) => !CLOSED.includes(r.status))
    .map((r) => ({ ...r, waitingDays: Math.floor(days(r.sent_at, now)), sinceLast: days(r.last_reminder_at || r.sent_at, now) }))
    .filter((r) => r.sinceLast >= limitDays)
    .sort((a, b) => b.waitingDays - a.waitingDays);
}

export function indicators() {
  const now = new Date().toISOString();
  const reqs = requests();
  const byEntity = new Map();
  for (const r of reqs) {
    const e = byEntity.get(r.entity_id) || { entity: r.entity_name, total: 0, resolved: 0, open: 0, overdue: 0, sumDays: 0 };
    e.total += 1;
    if (r.status === 'Resolvida' && r.resolved_at) {
      e.resolved += 1;
      e.sumDays += Math.max(0, days(r.sent_at, r.resolved_at));
    } else if (!CLOSED.includes(r.status)) {
      e.open += 1;
      if (days(r.last_reminder_at || r.sent_at, now) >= config.reminderDays) e.overdue += 1;
    }
    byEntity.set(r.entity_id, e);
  }
  const entities = [...byEntity.values()]
    .map(({ sumDays, ...e }) => ({ ...e, avgDays: e.resolved ? Math.round((sumDays / e.resolved) * 10) / 10 : null }))
    .sort((a, b) => b.total - a.total);

  const approved = db.prepare("SELECT category, status, created_at, upvotes, confirmations FROM occurrences WHERE moderation = 'aprovada'").all();
  const byCategory = {};
  for (const o of approved) byCategory[o.category] = (byCategory[o.category] || 0) + 1;

  const months = [];
  const d = new Date();
  d.setDate(1);
  for (let i = 11; i >= 0; i--) {
    const m = new Date(d.getFullYear(), d.getMonth() - i, 1);
    months.push({ key: `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`, count: 0 });
  }
  const all = db.prepare('SELECT created_at FROM occurrences').all();
  for (const o of all) {
    const k = o.created_at.slice(0, 7);
    const m = months.find((x) => x.key === k);
    if (m) m.count += 1;
  }

  const totals = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(moderation = 'pendente') AS pending,
              SUM(status = 'Resolvida') AS resolved,
              SUM(moderation = 'aprovada' AND status NOT IN ('Resolvida', 'Arquivada')) AS open
       FROM occurrences`,
    )
    .get();
  const subs = db.prepare('SELECT COUNT(*) AS n FROM subscriptions WHERE confirmed = 1').get().n;
  const topSupported = db
    .prepare(
      `SELECT id, ref, title, category, status, upvotes, confirmations FROM occurrences
       WHERE moderation = 'aprovada' AND status NOT IN ('Resolvida', 'Arquivada') AND (upvotes + confirmations) > 0
       ORDER BY (upvotes + confirmations) DESC, created_at DESC LIMIT 5`,
    )
    .all();

  return {
    reminderDays: config.reminderDays,
    totals: { ...totals, subscribers: subs },
    entities,
    overdue: overdueRequests(),
    byCategory,
    months,
    topSupported,
    storage: storageUsage(),
  };
}
