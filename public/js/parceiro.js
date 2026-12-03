/* global L */
// Página dos parceiros locais (Junta de Freguesia, associações de moradores): ver as ocorrências
// da zona e dizer à AMPT o que se encontrou no local. Não mostra dados de quem reportou e
// não muda o estado das ocorrências: a resposta vai para a AMPT, que decide.
import { h, api, fmtDate, field, alertBox, toast, fill, captchaWidget, withNums, resizePhoto, photoButtons } from './ui.js';
import { createMap, occurrenceMarker, categoryColor } from './map.js';
import { icon } from './icons.js';

const side = document.getElementById('side');
const mapFoot = document.getElementById('mapfoot');
const userBox = document.getElementById('user-box');
const state = { cfg: null, me: null, partner: null, results: {}, rows: [], m: null, layer: null, zone: null };

const MOD = { pendente: 'Por aprovar', aprovada: 'Publicada' };
const RESULT_HINT = {
  confirmada: 'Fui ao local e o problema está lá.',
  resolvida: 'Fui ao local e já foi resolvido.',
  nao_encontrada: 'Fui ao local e não encontrei o problema (ou não é como descrito).',
};
const RESULT_ICON = { confirmada: 'eye', resolvida: 'checkCircle', nao_encontrada: 'question' };

init().catch((e) => fill(side, alertBox(e.message)));

async function init() {
  state.cfg = await api('api/config');
  const { user } = await api('api/auth/me');
  if (!user) return renderLogin();
  if (user.role !== 'parceiro') return renderNotPartner();
  await boot();
}

function renderNotPartner() {
  document.body.dataset.auth = 'out';
  userBox.replaceChildren(h('a', { href: './' }, 'Ver mapa público'));
  fill(
    side,
    h('h1', { class: 'hero' }, 'Página dos parceiros'),
    h('p', {}, 'Tem sessão iniciada com uma conta da AMPT. Esta página é para os parceiros (Junta de Freguesia e associações).'),
    h('p', {}, h('a', { class: 'btn btn-primary', href: 'admin' }, 'Ir para a área AMPT'), ' ', h('button', { class: 'btn-link', onclick: logout }, 'Terminar sessão')),
  );
}

function renderLogin(error = '') {
  document.body.dataset.auth = 'out';
  userBox.replaceChildren(h('a', { href: './' }, 'Ver mapa público'));
  const u = h('input', { autocomplete: 'username', required: true, autocapitalize: 'none' });
  const p = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  let proof = null;
  const captcha = captchaWidget((payload) => {
    proof = payload;
  });
  const err = h('div', {}, alertBox(error));
  fill(
    side,
    h(
      'form',
      {
        class: 'form login',
        onsubmit: async (e) => {
          e.preventDefault();
          if (!proof) return fill(err, alertBox('Marque a caixa "Não sou um robô" e aguarde a verificação.'));
          try {
            const r = await api('api/auth/login', { method: 'POST', body: { username: u.value, password: p.value, altcha: proof } });
            if (r.user.role !== 'parceiro') return location.replace('admin');
            await boot();
          } catch (x) {
            renderLogin(x.message);
          }
        },
      },
      h('h1', { class: 'hero' }, 'Parceiros'),
      h('p', { class: 'muted' }, 'Para a Junta de Freguesia e as associações que ajudam a AMPT a confirmar ocorrências no local. O acesso é dado pela AMPT.'),
      field('Utilizador', u),
      field('Palavra-passe', p),
      captcha,
      err,
      h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Iniciar sessão'),
    ),
  );
  u.focus();
}

async function logout() {
  await api('api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
  location.replace('parceiro');
}

function authError(e) {
  if (e.status === 401) {
    renderLogin('A sessão expirou. Inicie sessão novamente.');
    return true;
  }
  return false;
}

async function boot() {
  const me = await api('api/parceiro/me');
  state.me = me.user;
  state.partner = me.partner;
  state.results = me.results;
  document.body.dataset.auth = 'in';
  document.getElementById('brand-sub').textContent = state.partner.name;
  userBox.replaceChildren(
    h('span', { class: 'who' }, state.me.name || state.me.username),
    h('a', { href: './' }, 'Mapa público'),
    h('button', { class: 'linkish', onclick: logout }, 'Terminar sessão'),
  );
  if (!state.m) {
    state.m = createMap(document.getElementById('map'), state.cfg);
    state.layer = L.layerGroup().addTo(state.m.map);
  }
  state.zone?.remove();
  const p = state.partner;
  if (p.radius) {
    state.zone = L.circle([p.lat, p.lng], { radius: p.radius, color: '#0e7490', weight: 1.5, fillOpacity: 0.05, interactive: false }).addTo(state.m.map);
    state.m.map.fitBounds(state.zone.getBounds(), { padding: [20, 20] });
  }
  await load();
  const open = Number(new URLSearchParams(location.search).get('o'));
  const row = open && state.rows.find((r) => r.id === open);
  if (row) showDetail(row);
  else renderList();
}

async function load() {
  try {
    state.rows = (await api('api/parceiro/occurrences')).rows;
  } catch (e) {
    if (!authError(e)) toast(e.message, 'error');
  }
}

function drawMarkers(rows) {
  state.layer.clearLayers();
  for (const r of rows) {
    occurrenceMarker(state.cfg, r, { pending: r.moderation === 'pendente' })
      .bindTooltip(r.title)
      .on('click', () => showDetail(r))
      .addTo(state.layer);
  }
}

const setUrl = (q) => history.replaceState(null, '', q ? `?${q}` : location.pathname);

function item(r) {
  const gone = (r.signals?.resolvida || 0) + (r.signals?.nao_existe || 0);
  return h(
    'button',
    { class: 'item', onclick: () => showDetail(r) },
    h('span', { class: 'item-ic', style: { '--c': categoryColor(state.cfg, r.category) } }, icon(r.category, 18)),
    h(
      'span',
      { class: 'item-body' },
      h('strong', {}, r.title),
      h('small', {}, `${r.category} · ${r.moderation === 'pendente' ? 'por aprovar' : r.status} · ${fmtDate(r.createdAt)}`),
      h(
        'span',
        { class: 'flags' },
        r.request ? h('span', { class: 'flag flag-gone' }, icon('megaphone', 13), 'A AMPT pede-vos para verificar') : null,
        gone ? h('span', { class: 'flag flag-gone' }, icon('checkCircle', 13), `${gone} dizem que já não está lá`) : null,
        r.confirmations ? h('span', { class: 'flag' }, icon('eye', 13), `${r.confirmations} também viram`) : null,
        r.lastResult ? h('span', { class: 'flag flag-partner' }, icon('shield', 13), `Respondeu: ${r.lastResult.resultLabel}`) : null,
      ),
    ),
  );
}

function renderList() {
  setUrl('');
  drawMarkers(state.rows);
  mapFoot.replaceChildren(h('span', {}, 'Marcadores tracejados = ainda por aprovar pela AMPT.'));
  const requested = state.rows.filter((r) => r.request);
  const rest = state.rows.filter((r) => !r.request);
  const toCheck = rest.filter((r) => !r.lastResult);
  const done = rest.filter((r) => r.lastResult);
  const section = (title, rows, hint) => (rows.length ? [h('h2', {}, title), hint ? h('p', { class: 'small muted' }, hint) : null, h('div', { class: 'list' }, rows.map(item))] : []);
  const p = state.partner;
  fill(
    side,
    h('h1', { class: 'hero' }, p.name),
    h(
      'p',
      { class: 'small' },
      p.radius ? `Zona: ${p.zoneLabel || 'à volta do ponto marcado'} (raio de ${p.radius >= 1000 ? `${p.radius / 1000} km` : `${p.radius} m`}). ` : 'Zona: toda a área do Tocha 360. ',
      'Abra uma ocorrência, vá ao local e diga à AMPT o que encontrou. A AMPT decide o que fazer; nada muda sozinho.',
    ),
    ...section('Pedidos da AMPT', requested, 'A AMPT pediu-vos especificamente para confirmar estas.'),
    ...section('Na vossa zona', toCheck),
    ...section('Já responderam', done, 'Pode responder outra vez se a situação mudar.'),
    state.rows.length ? null : h('p', { class: 'muted' }, 'Não há ocorrências abertas na vossa zona. Obrigado!'),
  );
}

function showDetail(r) {
  setUrl(`o=${r.id}`);
  drawMarkers([r]);
  state.m.map.setView([r.latitude, r.longitude], 18);
  mapFoot.replaceChildren(h('span', {}, `${r.latitude.toFixed(5)}, ${r.longitude.toFixed(5)}`));
  const s = r.signals || { resolvida: 0, nao_existe: 0 };
  const gone = s.resolvida + s.nao_existe;
  let result = null;
  let photo = null;
  const note = h('textarea', { rows: 3, maxlength: 1500, placeholder: 'O que viu no local (opcional; obrigatório em "Não encontrado")' });
  const err = h('div', {});
  const preview = h('div', {});
  const choices = h('div', { class: 'votes', role: 'radiogroup', 'aria-label': 'O que encontrou no local' });
  const drawChoices = () =>
    fill(
      choices,
      Object.entries(state.results).map(([k, label]) =>
        h(
          'button',
          { type: 'button', role: 'radio', 'aria-checked': result === k ? 'true' : 'false', class: `vote${result === k ? ' done' : ''}`, onclick: () => ((result = k), drawChoices()) },
          h('span', { class: 'vote-ic' }, icon(result === k ? 'check' : RESULT_ICON[k], 20)),
          h('span', { class: 'vote-text' }, h('strong', {}, label), h('small', {}, RESULT_HINT[k])),
        ),
      ),
    );
  drawChoices();
  const photoBox = photoButtons(async ([file]) => {
    try {
      photo = await resizePhoto(file);
      fill(preview, h('figure', { class: 'photo-figure' }, h('img', { src: photo, alt: 'Fotografia do local' }), h('button', { type: 'button', class: 'btn-link', onclick: () => ((photo = null), fill(preview)) }, 'Retirar fotografia')));
    } catch (e) {
      fill(err, alertBox(e.message));
    }
  });
  const send = async (e) => {
    e.preventDefault();
    if (!result) return fill(err, alertBox('Escolha o que encontrou no local.'));
    const btn = e.submitter;
    if (btn) btn.disabled = true;
    try {
      const updated = await api(`api/parceiro/occurrences/${r.id}/verify`, { method: 'POST', body: { result, note: note.value, photo } });
      state.rows = state.rows.map((x) => (x.id === r.id ? updated : x));
      toast('Resposta enviada à AMPT. Obrigado!');
      showDetail(updated);
    } catch (x) {
      if (!authError(x)) fill(err, alertBox(x.message));
      if (btn) btn.disabled = false;
    }
  };
  const maps = `https://www.google.com/maps/search/?api=1&query=${r.latitude},${r.longitude}`;
  fill(
    side,
    h('button', { class: 'btn btn-back', onclick: () => { load().then(renderList); } }, icon('back', 18), 'Voltar à lista'),
    h('p', { class: 'eyebrow' }, `${r.ref} · ${fmtDate(r.createdAt)}`),
    h('h2', { class: 'detail-title' }, withNums(r.title)),
    h(
      'div',
      { class: 'chips' },
      h('span', { class: 'chip chip-cat', style: { '--c': categoryColor(state.cfg, r.category) } }, icon(r.category, 15), r.category),
      h('span', { class: 'chip' }, r.moderation === 'pendente' ? MOD.pendente : r.status),
    ),
    r.request
      ? h('div', { class: 'box box-approval' }, h('strong', {}, 'A AMPT pede-vos para confirmar esta ocorrência.'), r.request.requestNote ? h('p', { class: 'pre' }, r.request.requestNote) : null, h('small', { class: 'muted' }, `Pedido em ${fmtDate(r.request.requestedAt)}`))
      : null,
    r.photos.length ? h('div', { class: 'gallery' }, r.photos.map((src, i) => h('figure', {}, h('a', { href: src, target: '_blank', rel: 'noopener' }, h('img', { src, alt: `Fotografia ${i + 1}` }))))) : h('p', { class: 'small muted' }, 'Sem fotografias.'),
    h('p', { class: 'pre' }, r.description),
    h('p', { class: 'small' }, gone ? `${gone} pessoa(s) do público dizem que já não está lá. ` : '', r.confirmations ? `${r.confirmations} pessoa(s) confirmaram que viram.` : ''),
    h('p', {}, h('a', { class: 'btn btn-small', href: maps, target: '_blank', rel: 'noopener' }, icon('pin', 16), 'Como chegar')),
    r.lastResult
      ? h('p', { class: 'verified-line' }, icon('shield', 16), h('span', {}, `Já responderam "${r.lastResult.resultLabel}" em ${fmtDate(r.lastResult.verifiedAt)}${r.lastResult.verifiedBy ? ` (${r.lastResult.verifiedBy})` : ''}.`))
      : null,
    h(
      'form',
      { class: 'form box', onsubmit: send },
      h('h3', {}, r.lastResult ? 'Responder outra vez' : 'O que encontrou no local?'),
      choices,
      field('Nota', note),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Fotografia (opcional)'), photoBox, preview),
      err,
      h('button', { type: 'submit', class: 'btn btn-primary btn-block' }, 'Enviar à AMPT'),
      h('p', { class: 'small muted' }, 'A resposta só chega à AMPT. No mapa público aparece apenas "Confirmado no local por ', state.partner.name, '" quando o problema existe.'),
    ),
  );
}
