// Emails para moradores: acompanhamento do próprio reporte e avisos de zonas seguidas.
// Nunca incluem dados de outras pessoas. Todos têm forma de deixar de os receber.
import { db } from './db.js';
import { config } from './config.js';
import { sendMail } from './mailer.js';
import { distanceM } from './geo.js';

const url = (q) => `${config.publicUrl}/${q}`;
export const trackUrl = (o) => url(`?acompanhar=${o.track_token}`);
const sign = `\n\n${config.orgName}${config.contactEmail ? `\n${config.contactEmail}` : ''}`;

function send(to, subject, text) {
  return sendMail({ to, subject: `[${config.orgShort}] ${subject}`, text: text + sign }).catch((e) => console.error('Email falhou:', e.message));
}

const EVENTS = {
  aprovada: (o) => ({
    subject: `O seu reporte ${o.ref} foi aprovado`,
    text: `Obrigado! A AMPT reviu o seu reporte "${o.title}"${o.public ? ' e já está visível no mapa' : ''}.`,
  }),
  encaminhada: (o, x) => ({
    subject: `O seu reporte ${o.ref} foi encaminhado`,
    text: `O seu reporte "${o.title}" foi encaminhado para: ${x.entities.join(', ')}.`,
  }),
  estado: (o) => ({
    subject: `O seu reporte ${o.ref} está agora: ${o.status}`,
    text:
      o.status === 'Resolvida'
        ? `Boas notícias: o problema que reportou ("${o.title}") foi dado como resolvido. Obrigado por ajudar a cuidar da Tocha.`
        : `O estado do seu reporte "${o.title}" mudou para: ${o.status}.`,
  }),
  rejeitada: (o) => ({
    subject: `O seu reporte ${o.ref} não foi publicado`,
    text: `A AMPT reviu o seu reporte "${o.title}" e não o publicou.\n\n${
      o.rejection_message || 'Pode acontecer por já existir um reporte igual, por estar fora da área do Tocha 360, ou por não ser um problema do espaço público.'
    }\n\nSe tiver dúvidas, responda a este email.`,
  }),
};

/** Avisa o autor do reporte, se ele pediu para ser avisado. */
export function notifyReporter(o, event, extra = {}) {
  if (!o || !o.notify || !o.reporter_email || !o.track_token || !EVENTS[event]) return;
  const m = EVENTS[event](o, extra);
  send(
    o.reporter_email,
    m.subject,
    `${m.text}\n\nAcompanhe o seu reporte: ${trackUrl(o)}\n\nPara deixar de receber estes emails, abra o link acima e escolha "Deixar de receber emails".`,
  );
}

/** Avisa quem segue uma zona que inclui esta ocorrência (uma só vez por ocorrência). */
export function notifySubscribers(o) {
  if (!o || o.moderation !== 'aprovada' || !o.public || o.subs_notified) return 0;
  db.prepare('UPDATE occurrences SET subs_notified = 1 WHERE id = ?').run(o.id);
  const subs = db.prepare('SELECT * FROM subscriptions WHERE confirmed = 1').all();
  let n = 0;
  for (const s of subs) {
    if (distanceM(s.lat, s.lng, o.latitude, o.longitude) > s.radius_m) continue;
    n += 1;
    send(
      s.email,
      `Nova ocorrência perto de ${s.label || 'si'}: ${o.title}`,
      `Foi publicada uma ocorrência a menos de ${s.radius_m} m de ${s.label || 'o ponto que segue'}:\n\n${o.category}: ${o.title}\n\nVer no mapa: ${url(`?o=${o.id}`)}\n\nDeixar de seguir esta zona: ${url(`?subscricao=${s.token}&acao=cancelar`)}`,
    );
  }
  return n;
}

export function sendSubscriptionConfirmation(s) {
  return send(
    s.email,
    'Confirme que quer seguir uma zona da Tocha',
    `Pediu para receber avisos de ocorrências a menos de ${s.radius_m} m de ${s.label || 'um ponto no mapa'}.\n\nPara confirmar, abra: ${url(`?subscricao=${s.token}&acao=confirmar`)}\n\nSe não foi você, ignore este email: sem confirmação, o pedido é apagado ao fim de 7 dias.`,
  );
}

export function sendAdmin(subject, text) {
  if (!config.adminNotifyEmail) return null;
  return send(config.adminNotifyEmail, subject, text);
}
