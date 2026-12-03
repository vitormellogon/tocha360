/* global L */
// Área AMPT — separador Parceiros: Junta de Freguesia e associações locais com acesso próprio
// (página /parceiro) para confirmarem no local as ocorrências da sua zona.
import { h, api, fmtDate, field, select, alertBox, toast, fill } from './ui.js';
import { pickMarker } from './map.js';
import { icon } from './icons.js';

// Encontradas no diretório de entidades da Câmara de Cantanhede e na página da Junta (dez. 2026).
// Contactos a confirmar com cada uma antes de lhes dar acesso.
const SUGGESTIONS = [
  { name: 'Junta de Freguesia da Tocha', kind: 'junta', email: 'junta.tocha@sapo.pt', zoneLabel: 'Toda a freguesia' },
  { name: 'Associação de Moradores da Caniceira', kind: 'associacao', email: 'amcaniceira@gmail.com', zoneLabel: 'Caniceira', lat: 40.34787, lng: -8.74863, radius: 1000 },
  { name: 'Centro Popular de Trabalhadores de Cochadas', kind: 'associacao', email: 'centroptcochadas@gmail.com', zoneLabel: 'Cochadas e Catarinões', lat: 40.36776, lng: -8.72767, radius: 1000 },
  { name: 'Associação para a Qualidade de Vida do Escoural e Barrins de Baixo', kind: 'associacao', email: 'apqv.escoural.barrins@gmail.com', zoneLabel: 'Escoural e Barrins de Baixo', lat: 40.33753, lng: -8.72941, radius: 1000 },
  { name: 'Associação de Moradores das Berlengas', kind: 'associacao', email: '', zoneLabel: 'Berlengas', lat: 40.3202, lng: -8.76869, radius: 1000 },
  { name: 'Associação de Moradores do Casal do João e Povoeiras', kind: 'associacao', email: '', zoneLabel: 'Casal do João e Povoeiras', lat: 40.32614, lng: -8.75207, radius: 1000 },
];

const radiusLabel = (m) => (m >= 1000 ? `${m / 1000} km` : `${m} m`);
const zoneText = (p) => (p.radius ? `${p.zoneLabel || 'Zona'} (raio de ${radiusLabel(p.radius)})` : `${p.zoneLabel || 'Toda a área do Tocha 360'}`);

export async function renderPartners(ctx, box, editing = null) {
  let data;
  try {
    data = await api('api/admin/partners');
  } catch (e) {
    return fill(box, alertBox(e.message));
  }
  const accessUrl = `${location.origin}${location.pathname.replace(/admin\/?$/, '')}parceiro`;
  const v = editing ? { ...editing } : { name: '', kind: 'associacao', email: '', zoneLabel: '', lat: null, lng: null, radius: null, seePending: true, active: true };
  let marker = null;

  const drawZones = () => {
    ctx.extraLayer.clearLayers();
    for (const p of data.rows.filter((x) => x.active && x.radius)) {
      L.circle([p.lat, p.lng], { radius: p.radius, color: '#0e7490', weight: 1.5, fillOpacity: 0.06 }).bindTooltip(p.name).addTo(ctx.extraLayer);
    }
    marker?.remove();
    marker = null;
    if (v.lat != null) {
      marker = pickMarker([v.lat, v.lng]).addTo(ctx.extraLayer);
      if (v.radius) L.circle([v.lat, v.lng], { radius: v.radius, color: '#e2b74d', weight: 2, fillOpacity: 0.08 }).addTo(ctx.extraLayer);
    }
  };

  const name = h('input', { value: v.name, maxlength: 120, placeholder: 'Ex.: Associação de Moradores da Caniceira' });
  const email = h('input', { value: v.email || '', maxlength: 300, placeholder: 'Recebe os pedidos de verificação' });
  const zoneLabel = h('input', { value: v.zoneLabel || '', maxlength: 120, placeholder: 'Ex.: Caniceira' });
  const kind = select(Object.entries(data.kinds), v.kind, { onchange: (e) => (v.kind = e.target.value) });
  const radius = select([['', 'Toda a área (sem zona)'], ...data.radii.map((r) => [String(r), `Raio de ${radiusLabel(r)}`])], v.radius ? String(v.radius) : '', {
    onchange: (e) => {
      v.radius = e.target.value ? Number(e.target.value) : null;
      if (v.radius && v.lat == null) ctx.setFooter('Clique no mapa para marcar o centro da zona.', 'ok');
      drawZones();
    },
  });
  const pending = h('input', { type: 'checkbox', checked: v.seePending, onchange: (e) => (v.seePending = e.target.checked) });
  const loc = h('span', { class: 'small muted' }, v.lat != null ? `Centro: ${v.lat.toFixed(5)}, ${v.lng.toFixed(5)}` : 'Sem centro marcado');
  const err = h('div', {});

  const pickCenter = () => {
    ctx.setFooter('Clique no mapa para marcar o centro da zona.', 'ok');
    ctx.setMapPick((lat, lng) => {
      v.lat = lat;
      v.lng = lng;
      if (!v.radius) {
        v.radius = 1000;
        radius.value = '1000';
      }
      loc.textContent = `Centro: ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      drawZones();
    });
  };

  const save = async (e) => {
    e.preventDefault();
    const payload = {
      name: name.value,
      kind: v.kind,
      email: email.value,
      zoneLabel: zoneLabel.value,
      lat: v.radius ? v.lat : null,
      lng: v.radius ? v.lng : null,
      radius: v.radius && v.lat != null ? v.radius : null,
      seePending: v.seePending,
      active: v.active,
    };
    if (v.radius && v.lat == null) return fill(err, alertBox('Marque o centro da zona no mapa, ou escolha "Toda a área".'));
    try {
      if (editing?.id) await api(`api/admin/partners/${editing.id}`, { method: 'PUT', body: payload });
      else await api('api/admin/partners', { method: 'POST', body: payload });
      ctx.setMapPick(null);
      toast(editing?.id ? 'Parceiro atualizado.' : 'Parceiro criado. Falta dar-lhe um acesso.');
      renderPartners(ctx, box);
    } catch (e2) {
      fill(err, alertBox(e2.message));
    }
  };

  const showPassword = (r) => {
    fill(
      box.querySelector(`#pw-${r.partner.id}`),
      h(
        'div',
        { class: 'alert alert-ok pw-once' },
        h('strong', {}, 'Acesso pronto. Envie estes dados ao parceiro (a palavra-passe só aparece agora):'),
        h('p', { class: 'mono-ish' }, `Endereço: ${accessUrl}`, h('br'), `Utilizador: ${r.username}`, h('br'), `Palavra-passe: ${r.password}`),
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-small',
            onclick: async () => {
              const text = `Acesso de parceiro ao Tocha 360\nEndereço: ${accessUrl}\nUtilizador: ${r.username}\nPalavra-passe: ${r.password}`;
              try {
                await navigator.clipboard.writeText(text);
                toast('Dados copiados.');
              } catch {
                window.prompt('Copie os dados:', text);
              }
            },
          },
          'Copiar dados de acesso',
        ),
      ),
    );
  };

  const addUser = (p) => {
    const u = h('input', { maxlength: 40, placeholder: 'ex.: caniceira.maria', autocapitalize: 'none' });
    const n = h('input', { maxlength: 100, placeholder: 'Nome da pessoa' });
    const e2 = h('div', {});
    return h(
      'form',
      {
        class: 'form inline-form',
        onsubmit: async (ev) => {
          ev.preventDefault();
          try {
            const r = await api(`api/admin/partners/${p.id}/users`, { method: 'POST', body: { username: u.value, name: n.value } });
            data.rows = data.rows.map((x) => (x.id === p.id ? r.partner : x));
            renderList();
            showPassword(r);
          } catch (x) {
            fill(e2, alertBox(x.message));
          }
        },
      },
      h('div', { class: 'row2' }, field('Utilizador', u), field('Nome', n)),
      e2,
      h('button', { type: 'submit', class: 'btn btn-small btn-ocean' }, 'Criar acesso'),
    );
  };

  const userRow = (p, u) =>
    h(
      'li',
      { class: u.active ? null : 'muted' },
      h('strong', {}, u.username),
      u.name && u.name !== u.username ? ` (${u.name})` : '',
      u.active ? '' : ' · desativado',
      ' ',
      h(
        'button',
        {
          type: 'button',
          class: 'btn-link',
          onclick: async () => {
            if (!confirm(`Gerar uma nova palavra-passe para ${u.username}? A antiga deixa de funcionar.`)) return;
            const r = await ctx.act(() => api(`api/admin/partner-users/${u.id}/reset`, { method: 'POST', body: {} }));
            if (!r) return;
            data.rows = data.rows.map((x) => (x.id === p.id ? r.partner : x));
            renderList();
            showPassword(r);
          },
        },
        'Nova palavra-passe',
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'btn-link',
          onclick: async () => {
            const r = await ctx.act(() => api(`api/admin/partner-users/${u.id}/active`, { method: 'POST', body: { active: !u.active } }), u.active ? 'Acesso desativado.' : 'Acesso reativado.');
            if (!r) return;
            data.rows = data.rows.map((x) => (x.id === p.id ? r : x));
            renderList();
          },
        },
        u.active ? 'Desativar' : 'Reativar',
      ),
    );

  const list = h('div', {});
  const renderList = () =>
    fill(
      list,
      data.rows.length ? h('h2', {}, 'Parceiros') : null,
      data.rows.map((p) =>
        h(
          'div',
          { class: `box partner-row${p.active ? '' : ' off'}` },
          h('div', {}, h('strong', {}, p.name), ' ', h('span', { class: 'chip' }, p.kindLabel), p.active ? null : [' ', h('span', { class: 'chip' }, 'Desativado')]),
          h('p', { class: 'small muted', style: { margin: '4px 0' } }, zoneText(p), p.email ? ` · ${p.email}` : ' · sem email (não recebe pedidos por email)', p.seePending ? '' : ' · só vê ocorrências aprovadas'),
          h('p', { class: 'small', style: { margin: '4px 0' } }, `${p.done} verificação(ões) feita(s)`, p.pendingRequests ? ` · ${p.pendingRequests} pedido(s) por responder` : ''),
          p.users.length ? h('ul', { class: 'small user-list' }, p.users.map((u) => userRow(p, u))) : h('p', { class: 'small warn-text' }, 'Ainda sem acesso: crie um abaixo.'),
          h('div', { id: `pw-${p.id}` }),
          p.active ? addUser(p) : null,
          h(
            'div',
            { class: 'actions', style: { margin: '6px 0 0' } },
            h('button', { type: 'button', class: 'btn btn-small', onclick: () => renderPartners(ctx, box, p) }, 'Editar'),
            p.radius ? h('button', { type: 'button', class: 'btn-link', onclick: () => ctx.state.m.map.setView([p.lat, p.lng], 14) }, 'Ver zona no mapa') : null,
            h(
              'button',
              {
                type: 'button',
                class: 'btn-link',
                onclick: async () => {
                  if (p.active && !confirm(`Desativar ${p.name}? As pessoas deste parceiro deixam de conseguir entrar.`)) return;
                  await ctx.act(() => api(`api/admin/partners/${p.id}`, { method: 'PUT', body: { ...p, active: !p.active } }), p.active ? 'Parceiro desativado.' : 'Parceiro reativado.');
                  renderPartners(ctx, box);
                },
              },
              p.active ? 'Desativar' : 'Reativar',
            ),
          ),
        ),
      ),
    );

  const existing = new Set(data.rows.map((p) => p.name.toLowerCase()));
  const suggestions = SUGGESTIONS.filter((s) => !existing.has(s.name.toLowerCase()));

  fill(
    box,
    h(
      'p',
      { class: 'small' },
      'A Junta e as associações de cada lugar podem confirmar no local as ocorrências da sua zona (ex.: Cochadas, Caniceira), sem a AMPT ter de lá ir. ',
      'Entram em ',
      h('a', { href: 'parceiro', target: '_blank', rel: 'noopener' }, 'parceiro'),
      ', veem as ocorrências da zona (sem nomes nem emails de quem reportou) e respondem "O problema existe", "Já está resolvido" ou "Não encontrado". ',
      'Não aprovam nem mudam o estado: a AMPT recebe a resposta e decide.',
    ),
    editing?.id || !suggestions.length
      ? null
      : h(
          'div',
          { class: 'box' },
          h('h3', {}, 'Sugestões'),
          h('p', { class: 'small muted', style: { margin: '0 0 8px' } }, 'Contactos encontrados no diretório da Câmara de Cantanhede e no site da Junta. Confirme-os antes de dar acesso.'),
          h(
            'div',
            { class: 'chips' },
            suggestions.map((s) => h('button', { type: 'button', class: 'chip chip-btn', onclick: () => renderPartners(ctx, box, { ...s, seePending: true, active: true }) }, icon('users', 14), s.zoneLabel)),
          ),
        ),
    h(
      'form',
      { class: 'form box', onsubmit: save },
      h('h3', {}, editing?.id ? `Editar ${editing.name}` : editing ? 'Novo parceiro (sugestão)' : 'Novo parceiro'),
      field('Nome', name),
      field('Tipo', kind),
      field('Email', email, 'Recebe um aviso quando a AMPT pede uma verificação. Pode separar vários por vírgula.'),
      field('Nome da zona', zoneLabel),
      field('Zona', radius, 'Só vê as ocorrências dentro da zona (e as que a AMPT lhe pedir).'),
      h('div', { class: 'field' }, loc, h('div', { class: 'actions', style: { margin: '4px 0 0' } }, h('button', { type: 'button', class: 'btn btn-small', onclick: pickCenter }, 'Marcar centro no mapa'))),
      h('label', { class: 'check' }, pending, ' Pode ver ocorrências ainda por aprovar (ajuda a confirmar antes de publicar)'),
      err,
      h(
        'div',
        { class: 'actions' },
        h('button', { type: 'submit', class: 'btn btn-primary' }, editing?.id ? 'Guardar' : 'Criar parceiro'),
        editing ? h('button', { type: 'button', class: 'btn-link', onclick: () => { ctx.setMapPick(null); renderPartners(ctx, box); } }, 'Cancelar') : null,
      ),
    ),
    list,
  );
  renderList();
  drawZones();
  if (v.lat != null) ctx.state.m.map.setView([v.lat, v.lng], 14);
}

// ---------- Detalhe de uma ocorrência: verificação no local ----------

const RESULT_CLASS = { confirmada: 'chip-ok', resolvida: 'chip-ok', nao_encontrada: 'chip-warn' };

export function renderVerification(o, { partners, act, afterChange, setStatus }) {
  const s = o.signals || { resolvida: 0, nao_existe: 0 };
  const gone = s.resolvida + s.nao_existe;
  const results = (o.verifications || []).filter((v) => v.result);
  const open = (o.verifications || []).filter((v) => !v.result);
  const active = (partners || []).filter((p) => p.active && p.users.some((u) => u.active));
  const choice = select([['', 'Escolher parceiro…'], ...active.map((p) => [String(p.id), p.name])], '', {});
  const note = h('input', { maxlength: 600, placeholder: 'Nota para o parceiro (opcional)' });
  const closed = ['Resolvida', 'Arquivada'].includes(o.status);

  return h(
    'section',
    { class: `box verify-box${o.needsCheck ? ' attention' : ''}` },
    h('h3', {}, icon('shield', 18), ' Verificação no local'),
    gone
      ? h(
          'p',
          { class: 'small' },
          h('strong', {}, `${gone} pessoa(s) dizem que já não está lá`),
          ` (${s.resolvida} "já foi resolvido", ${s.nao_existe} "não encontrei"; último em ${fmtDate(s.last)}).`,
          ' Não muda nada sozinho: confirme no local ou peça a um parceiro.',
        )
      : h('p', { class: 'small muted' }, 'Sem sinais do público por rever.'),
    results.length
      ? h(
          'ul',
          { class: 'verif-list' },
          results.map((v) =>
            h(
              'li',
              { class: v.reviewedAt ? 'muted' : null },
              h('span', { class: `chip ${RESULT_CLASS[v.result] || ''}` }, v.resultLabel),
              ' ',
              h('strong', {}, v.partner),
              ` · ${fmtDate(v.verifiedAt)}${v.verifiedBy ? ` · ${v.verifiedBy}` : ''}${v.reviewedAt ? ' · revisto' : ''}`,
              v.note ? h('p', { class: 'small pre' }, v.note) : null,
              v.photo ? h('a', { href: v.photo, target: '_blank', rel: 'noopener' }, h('img', { class: 'verif-photo', src: v.photo, alt: `Fotografia de ${v.partner}` })) : null,
            ),
          ),
        )
      : null,
    open.length
      ? h(
          'ul',
          { class: 'verif-list' },
          open.map((v) =>
            h(
              'li',
              {},
              h('span', { class: 'chip' }, icon('clock', 13), 'À espera'),
              ' ',
              h('strong', {}, v.partner),
              ` · pedido em ${fmtDate(v.requestedAt)} por ${v.requestedBy}`,
              ' ',
              h('button', { type: 'button', class: 'btn-link', onclick: async () => afterChange(await act(() => api(`api/admin/verifications/${v.id}`, { method: 'DELETE' }), 'Pedido cancelado.')) }, 'Cancelar pedido'),
            ),
          ),
        )
      : null,
    o.moderation !== 'rejeitada'
      ? active.length
        ? h(
            'div',
            { class: 'verify-ask' },
            h('div', { class: 'row2' }, field('Pedir verificação a', choice), field('Nota', note)),
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-small btn-ocean',
                onclick: async () => {
                  if (!choice.value) return toast('Escolha o parceiro.', 'error');
                  afterChange(await act(() => api(`api/admin/occurrences/${o.id}/verification-request`, { method: 'POST', body: { partner: Number(choice.value), note: note.value } }), 'Pedido enviado ao parceiro.'));
                },
              },
              'Pedir verificação',
            ),
          )
        : h('p', { class: 'small muted' }, 'Para pedir a alguém que vá ao local, crie um parceiro com acesso no separador "Parceiros".')
      : null,
    o.needsCheck
      ? h(
          'div',
          { class: 'actions' },
          !closed && (s.resolvida || results.some((v) => v.result === 'resolvida' && !v.reviewedAt))
            ? h('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: () => setStatus('Resolvida') }, 'Confirmei: marcar como resolvida')
            : null,
          h(
            'button',
            { type: 'button', class: 'btn btn-small', onclick: async () => afterChange(await act(() => api(`api/admin/occurrences/${o.id}/reviewed`, { method: 'POST', body: {} }), 'Marcado como revisto.')) },
            'Já vi: continua como está',
          ),
        )
      : null,
  );
}
