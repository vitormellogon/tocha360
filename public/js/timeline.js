// Percurso de uma ocorrência (usado no detalhe público e no acompanhamento do reporte).
// t: { createdAt, moderation, isPublic, approvedAt, forwarded:[{entity, at}], history:[{status, at}], status, resolvedAt }
import { h, fmtDate } from './ui.js';
import { icon } from './icons.js';
import { t as tr } from './i18n.js';

const LABEL = {
  Encaminhada: 'Encaminhada',
  'Em resolução': 'Em resolução pela entidade',
  Resolvida: 'Resolvida',
  Arquivada: 'Arquivada pela AMPT',
};

export function timeline(t) {
  const done = [{ title: 'Recebida', at: t.createdAt }];
  const next = [];
  const approved = t.moderation === 'aprovada';
  if (t.moderation === 'rejeitada') {
    done.push({ title: 'Não foi publicada', detail: t.rejectionMessage || 'A AMPT reviu o reporte e decidiu não o publicar.', note: Boolean(t.rejectionMessage) });
  } else if (approved) {
    done.push({ title: 'Aprovada pela AMPT', detail: t.isPublic !== false ? 'Publicada no mapa.' : null, at: t.approvedAt });
    for (const f of t.forwarded || []) done.push({ title: tr('Enviada a {entity}', { entity: f.entity }), at: f.at, kind: 'entity' });
    for (const s of t.history || []) if (s.status !== 'Nova') done.push({ title: LABEL[s.status] || tr('Estado: {status}', { status: tr(s.status) }), at: s.at });
    if (t.status === 'Resolvida' && !(t.history || []).some((s) => s.status === 'Resolvida')) done.push({ title: 'Resolvida', at: t.resolvedAt });
    if (!['Resolvida', 'Arquivada'].includes(t.status)) {
      next.push({ title: (t.forwarded || []).length ? 'A aguardar resolução pela entidade' : 'A aguardar encaminhamento pela AMPT' });
    }
  } else {
    next.push({ title: 'À espera de revisão pela AMPT', detail: 'Só depois de aprovada é publicada e enviada às entidades.' });
  }
  done.sort((a, b) => (a.at && b.at ? new Date(a.at) - new Date(b.at) : 0));

  const item = (e, isDone) =>
    h(
      'li',
      { class: isDone ? `done${e.kind === 'entity' ? ' entity' : ''}` : 'todo' },
      h('span', { class: 'tl-dot' }, isDone ? icon('check', 14) : null),
      h('div', {}, h('strong', {}, e.title), e.detail ? h('p', { class: e.note ? 'small tl-note' : 'small', style: { margin: 0 } }, e.detail) : null, e.at ? h('small', { class: 'muted' }, fmtDate(e.at)) : null),
    );
  return h('ol', { class: 'timeline' }, done.map((e) => item(e, true)), next.map((e) => item(e, false)));
}
