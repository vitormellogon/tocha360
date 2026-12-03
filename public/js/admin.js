/* global L */
import { h, api, fmtDate, field, select, alertBox, toast, download, toCsv, toKml, fill, captchaWidget, withNums, resizePhoto, photoButtons } from './ui.js';
import { createMap, occurrenceMarker, pickMarker, categoryColor } from './map.js';
import { picker, segmented } from './picker.js';
import { icon } from './icons.js';
import { renderIndicators, renderCampaigns, renderNotices, renderPoints, renderAssets } from './admin-extra.js';
import { renderPartners, renderVerification } from './admin-partners.js';

const side = document.getElementById('side');
const mapFoot = document.getElementById('mapfoot');
const userBox = document.getElementById('user-box');

const state = {
  cfg: null,
  me: null,
  m: null,
  layer: null,
  editMarker: null,
  rows: [],
  entities: [],
  mailSimulated: false,
  tab: 'pendentes',
  filters: { q: '', category: '', status: '', moderation: '', campaign: null },
  sort: 'recentes',
  mapPick: null,
  extraLayer: null,
  detail: null,
  draft: null,
  moving: false,
  busy: false,
  error: '',
};

const MODERATION = { pendente: 'Por aprovar', aprovada: 'Aprovada', rejeitada: 'Rejeitada' };
const CHANNEL = { email: 'Email', portal: 'Portal / manual', webhook: 'API (webhook)' };
const DISPATCH = {
  a_enviar: 'A enviar…',
  enviado: 'Enviado',
  simulado: 'Simulado (SMTP por configurar)',
  por_submeter: 'Por submeter no portal',
  submetido: 'Submetido',
  erro: 'Erro',
};

init().catch((e) => fill(side, alertBox(e.message)));

async function init() {
  state.cfg = await api('api/config');
  const { user } = await api('api/auth/me');
  if (!user) return renderLogin();
  // Parceiros (Junta, associações) têm a sua própria página.
  if (user.role === 'parceiro') return location.replace('parceiro');
  state.me = user;
  await boot();
}

// ---------------- Sessão ----------------

function renderLogin(error = '') {
  document.body.dataset.auth = 'out';
  userBox.replaceChildren(h('a', { href: './' }, 'Ver mapa público'));
  const u = h('input', { autocomplete: 'username', required: true, autocapitalize: 'none' });
  const p = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  let proof = null;
  const captcha = captchaWidget((payload) => {
    proof = payload;
  });
  fill(side,
    h(
      'form',
      {
        class: 'form login',
        onsubmit: async (e) => {
          e.preventDefault();
          if (!proof) return renderLoginError('Marque a caixa "Não sou um robô" e aguarde a verificação.');
          try {
            const r = await api('api/auth/login', { method: 'POST', body: { username: u.value, password: p.value, altcha: proof } });
            if (r.user.role === 'parceiro') return location.replace('parceiro');
            state.me = r.user;
            await boot();
          } catch (err) {
            renderLogin(err.message);
          }
        },
      },
      h('h1', { class: 'hero' }, 'Área AMPT'),
      h('p', { class: 'muted' }, 'Acesso reservado aos administradores da Associação.'),
      field('Utilizador', u),
      field('Palavra-passe', p),
      captcha,
      h('div', { id: 'login-error' }, alertBox(error)),
      h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Iniciar sessão'),
    ),
  );
  u.focus();
}

function renderLoginError(msg) {
  const box = document.getElementById('login-error');
  if (box) fill(box, alertBox(msg));
}

async function logout() {
  await api('api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
  location.reload();
}

function handleAuthError(e) {
  if (e.status === 401) {
    state.me = null;
    renderLogin('A sessão expirou. Inicie sessão novamente.');
    return true;
  }
  return false;
}

// ---------------- Arranque ----------------

async function boot() {
  document.body.dataset.auth = 'in';
  userBox.replaceChildren(
    h('span', { class: 'who' }, state.me.name || state.me.username),
    h('a', { href: './' }, 'Mapa público'),
    h('a', { href: 'territorio' }, 'Cantanhede 360 (demo)'),
    h('button', { class: 'linkish', onclick: logout }, 'Terminar sessão'),
  );
  if (!state.m) {
    state.m = createMap(document.getElementById('map'), state.cfg);
    state.extraLayer = L.layerGroup().addTo(state.m.map);
    state.layer = L.layerGroup().addTo(state.m.map);
    state.m.map.on('click', onMapClick);
  }
  await refresh();
  render();
}

async function refresh() {
  try {
    const [status, occ, ent] = await Promise.all([api('api/admin/status'), api('api/admin/occurrences'), api('api/admin/entities')]);
    state.mailSimulated = status.mailSimulated;
    state.rejectionTypes = status.rejectionTypes || [];
    state.rows = occ.rows;
    state.entities = ent.rows;
  } catch (e) {
    if (!handleAuthError(e)) state.error = e.message;
  }
}

function visibleRows() {
  if (state.tab === 'pendentes') return state.rows.filter((r) => r.moderation === 'pendente');
  if (state.tab === 'verificar') return state.rows.filter((r) => r.needsCheck);
  const { q, category, status, moderation, campaign } = state.filters;
  const qq = q.trim().toLowerCase();
  const rows = state.rows.filter(
    (r) =>
      (!category || r.category === category) &&
      (!status || r.status === status) &&
      (!moderation || r.moderation === moderation) &&
      (!campaign || r.campaign_id === campaign) &&
      (!qq || [r.ref, r.title, r.description, r.category, r.reporter_email, r.reporter_name].join(' ').toLowerCase().includes(qq)),
  );
  if (state.sort === 'apoiadas') rows.sort((a, b) => b.upvotes + b.confirmations - (a.upvotes + a.confirmations));
  return rows;
}

function drawMarkers() {
  state.layer.clearLayers();
  for (const r of visibleRows()) {
    occurrenceMarker(state.cfg, r, { pending: r.moderation === 'pendente', rejected: r.moderation === 'rejeitada' })
      .bindTooltip(`${r.ref} · ${r.title}`)
      .on('click', () => openDetail(r.id))
      .addTo(state.layer);
  }
}

function setFooter(text, kind) {
  mapFoot.replaceChildren(...(text ? [h('span', { class: kind ? `foot-${kind}` : null }, text)] : []));
}

function onMapClick(e) {
  if (state.mapPick) {
    const { lat, lng } = e.latlng;
    if (!state.m.isInside(lat, lng)) return setFooter('Fora da área do Tocha 360.', 'error');
    state.mapPick(+lat.toFixed(6), +lng.toFixed(6));
    return;
  }
  if (!state.moving || !state.draft) return;
  const { lat, lng } = e.latlng;
  if (!state.m.isInside(lat, lng)) return setFooter('Fora da área abrangida.', 'error');
  state.draft.latitude = +lat.toFixed(7);
  state.draft.longitude = +lng.toFixed(7);
  showEditMarker();
  setFooter(`Nova localização: ${lat.toFixed(6)}, ${lng.toFixed(6)} — clique em "Guardar alterações".`, 'ok');
  const la = document.getElementById('f-lat');
  const lo = document.getElementById('f-lng');
  if (la) la.value = state.draft.latitude;
  if (lo) lo.value = state.draft.longitude;
}

function showEditMarker() {
  state.editMarker?.remove();
  state.editMarker = state.draft ? pickMarker([state.draft.latitude, state.draft.longitude]).addTo(state.m.map) : null;
}

// ---------------- Listas ----------------

const EXTRA_TABS = {
  indicadores: renderIndicators,
  levantamentos: renderCampaigns,
  avisos: renderNotices,
  erosao: renderPoints,
  equipamentos: renderAssets,
  parceiros: renderPartners,
};

function extraCtx() {
  return {
    state,
    act,
    openDetail,
    setFooter,
    extraLayer: state.extraLayer,
    setMapPick: (fn) => {
      state.mapPick = fn;
      if (!fn) setFooter('');
    },
    showCampaign: (id) => {
      state.tab = 'todas';
      state.filters = { q: '', category: '', status: '', moderation: '', campaign: id };
      render();
    },
  };
}

function render() {
  state.detail = null;
  state.draft = null;
  state.moving = false;
  state.mapPick = null;
  state.extraLayer?.clearLayers();
  showEditMarker();
  drawMarkers();
  setFooter(state.tab === 'pendentes' ? 'Marcadores tracejados = por aprovar.' : 'Clique num marcador para abrir a ocorrência.');

  const pending = state.rows.filter((r) => r.moderation === 'pendente').length;
  const toCheck = state.rows.filter((r) => r.needsCheck).length;
  const tabs = h(
    'nav',
    { class: 'tabs', role: 'tablist' },
    [
      ['pendentes', `Por aprovar (${pending})`],
      ['verificar', `Para verificar (${toCheck})`],
      ['todas', 'Todas'],
      ['indicadores', 'Indicadores'],
      ['levantamentos', 'Levantamentos'],
      ['avisos', 'Avisos'],
      ['erosao', 'Erosão'],
      ['equipamentos', 'Equipamentos'],
      ['parceiros', 'Parceiros'],
      ['entidades', 'Entidades'],
    ].map(([id, label]) =>
      h(
        'button',
        {
          role: 'tab',
          'aria-selected': state.tab === id ? 'true' : 'false',
          class: state.tab === id ? 'tab active' : 'tab',
          onclick: () => {
            state.tab = id;
            render();
          },
        },
        label,
      ),
    ),
  );

  const banner = state.mailSimulated
    ? alertBox('Email em modo de teste: o SMTP não está configurado, por isso os emails às entidades ficam guardados no servidor (data/outbox) e não são enviados.', 'warn')
    : null;

  if (state.tab === 'entidades') {
    fill(side, tabs, banner, alertBox(state.error), renderEntities());
    return;
  }
  if (EXTRA_TABS[state.tab]) {
    const box = h('div', {});
    fill(side, tabs, banner, alertBox(state.error), box);
    EXTRA_TABS[state.tab](extraCtx(), box);
    return;
  }

  fill(side, 
    tabs,
    banner,
    alertBox(state.error),
    state.tab === 'todas'
      ? renderFilters()
      : state.tab === 'verificar'
        ? h('p', { class: 'small muted' }, 'Ocorrências em que o público diz que já não estão lá, ou com respostas de parceiros por rever. Nada muda sozinho: confirme e atualize o estado, ou marque como revisto.')
        : h('p', { class: 'small muted' }, 'Nada é publicado nem enviado às entidades sem aprovação.'),
    h('div', { id: 'list', class: 'list' }),
  );
  renderList();
}

function renderFilters() {
  const q = h('input', { type: 'search', value: state.filters.q, placeholder: 'Referência, assunto, email…', 'aria-label': 'Procurar' });
  const update = () => {
    drawMarkers();
    renderList();
  };
  q.addEventListener('input', () => {
    state.filters.q = q.value;
    update();
  });
  const set = (key) => (v) => {
    state.filters[key] = v;
    update();
  };
  const count = (key, val) => state.rows.filter((r) => r[key] === val).length;
  const campName = state.filters.campaign ? state.rows.find((r) => r.campaign_id === state.filters.campaign)?.campaignName || 'levantamento' : null;
  return h(
    'div',
    { class: 'filters' },
    campName
      ? h('p', { class: 'box', style: { margin: 0 } }, 'A mostrar só o levantamento ', h('strong', {}, campName), '. ', h('button', { type: 'button', class: 'btn-link', onclick: () => { state.filters.campaign = null; render(); } }, 'Mostrar todas'))
      : null,
    h('div', { class: 'field' }, q),
    segmented({
      label: 'Ordenar',
      scroll: false,
      value: state.sort,
      options: [
        { value: 'recentes', label: 'Mais recentes' },
        { value: 'apoiadas', label: 'Mais apoiadas' },
      ],
      onChange: (v) => {
        state.sort = v;
        update();
      },
    }).root,
    segmented({
      label: 'Moderação',
      value: state.filters.moderation,
      options: [{ value: '', label: 'Todas', count: state.rows.length }, ...Object.entries(MODERATION).map(([v, l]) => ({ value: v, label: l, count: count('moderation', v) }))],
      onChange: set('moderation'),
    }).root,
    picker({
      label: 'Tipo de problema',
      value: state.filters.category,
      options: [
        { value: '', label: 'Todos os tipos', count: state.rows.length },
        ...state.cfg.categories.map((c) => ({ value: c.name, label: c.name, icon: c.name, color: c.color, count: count('category', c.name) })),
      ],
      onChange: set('category'),
    }).root,
    segmented({
      label: 'Estado',
      value: state.filters.status,
      options: [{ value: '', label: 'Todos', count: state.rows.length }, ...state.cfg.statuses.map((v) => ({ value: v, label: v, count: count('status', v) }))],
      onChange: set('status'),
    }).root,
    h(
      'div',
      { class: 'actions' },
      h('button', { class: 'btn', onclick: () => exportRows('csv') }, 'Exportar CSV'),
      h('button', { class: 'btn', onclick: () => exportRows('kml') }, 'Exportar KML'),
    ),
  );
}

function renderList() {
  const list = document.getElementById('list');
  if (!list) return;
  const rows = visibleRows();
  list.replaceChildren(
    ...(rows.length
      ? rows.map((r) =>
          h(
            'button',
            { class: 'item', onclick: () => openDetail(r.id) },
            h('span', { class: 'item-ic', style: { '--c': categoryColor(state.cfg, r.category) } }, icon(r.category, 18)),
            h(
              'span',
              { class: 'item-body' },
              h('strong', {}, r.title),
              h('small', {}, `${r.ref} · ${MODERATION[r.moderation]} · ${r.status} · ${r.category}`),
              h('small', {}, fmtDate(r.created_at), r.public ? ' · Público' : '', r.campaignName ? ` · ${r.campaignName}` : ''),
              r.confirmations || r.upvotes ? h('span', { class: 'counts' }, h('span', {}, icon('eye', 14), r.confirmations), h('span', {}, icon('up', 14), r.upvotes)) : null,
              flagLine(r),
            ),
          ),
        )
      : [h('p', { class: 'muted' }, state.tab === 'pendentes' ? 'Não há ocorrências por aprovar. 🎉' : state.tab === 'verificar' ? 'Nada para verificar.' : 'Sem resultados.')]),
  );
}

const RESULT_SHORT = { confirmada: 'parceiro confirmou', resolvida: 'parceiro diz resolvida', nao_encontrada: 'parceiro não encontrou' };
function flagLine(r) {
  const gone = (r.signals?.resolvida || 0) + (r.signals?.nao_existe || 0);
  const bits = [
    gone ? h('span', { class: 'flag flag-gone' }, icon('checkCircle', 13), `${gone} dizem que já não está lá`) : null,
    ...(r.partnerResults || []).map((x) => h('span', { class: 'flag flag-partner' }, icon('shield', 13), RESULT_SHORT[x] || x)),
    r.openRequests ? h('span', { class: 'flag' }, icon('clock', 13), 'à espera de parceiro') : null,
  ].filter(Boolean);
  return bits.length ? h('span', { class: 'flags' }, bits) : null;
}

function exportRows(kind) {
  const rows = visibleRows();
  if (kind === 'kml') return download('tocha360.kml', toKml(rows), 'application/vnd.google-earth.kml+xml');
  download(
    'tocha360.csv',
    toCsv(rows, [
      ['Referência', (r) => r.ref],
      ['Data', (r) => r.created_at],
      ['Assunto', (r) => r.title],
      ['Categoria', (r) => r.category],
      ['Moderação', (r) => MODERATION[r.moderation]],
      ['Estado', (r) => r.status],
      ['Prioridade', (r) => r.priority],
      ['Descrição', (r) => r.description],
      ['Sugestão', (r) => r.proposal],
      ['Latitude', (r) => r.latitude],
      ['Longitude', (r) => r.longitude],
      ['Público', (r) => (r.public ? 'sim' : 'não')],
    ]),
    'text/csv;charset=utf-8',
  );
}

// ---------------- Detalhe / moderação ----------------

async function openDetail(id) {
  try {
    const [detail, camps, partners] = await Promise.all([api(`api/admin/occurrences/${id}`), api('api/admin/campaigns'), api('api/admin/partners').catch(() => ({ rows: [] }))]);
    state.detail = detail;
    state.campaigns = camps.rows;
    state.partners = partners.rows;
    state.draft = pickDraft(state.detail);
    state.moving = false;
    state.error = '';
    state.m.map.setView([state.detail.latitude, state.detail.longitude], 18);
    showEditMarker();
    renderDetail();
  } catch (e) {
    if (!handleAuthError(e)) toast(e.message, 'error');
  }
}

const DRAFT_KEYS = ['title', 'category', 'description', 'proposal', 'priority', 'measurements', 'legal_reference', 'deadline', 'admin_notes', 'status', 'campaign_id', 'latitude', 'longitude'];
function pickDraft(o) {
  return Object.fromEntries(DRAFT_KEYS.map((k) => [k, o[k] ?? '']));
}

function dirty() {
  return DRAFT_KEYS.some((k) => String(state.draft[k] ?? '') !== String(state.detail[k] ?? ''));
}

async function act(fn, okMsg) {
  if (state.busy) return;
  state.busy = true;
  state.error = '';
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    return r;
  } catch (e) {
    if (!handleAuthError(e)) {
      state.error = e.message;
      toast(e.message, 'error');
    }
  } finally {
    state.busy = false;
  }
}

async function saveDraft({ silent = false } = {}) {
  if (!dirty()) return state.detail;
  const o = await api(`api/admin/occurrences/${state.detail.id}`, { method: 'PATCH', body: state.draft });
  state.detail = o;
  state.draft = pickDraft(o);
  if (!silent) toast('Alterações guardadas.');
  return o;
}

async function afterChange(o) {
  if (o) {
    state.detail = o;
    state.draft = pickDraft(o);
  }
  await refresh();
  drawMarkers();
  showEditMarker();
  renderDetail();
}

function renderDetail() {
  const o = state.detail;
  const d = state.draft;
  const bind = (k) => (e) => {
    d[k] = e.target.value;
  };

  const header = h(
    'div',
    {},
    h('button', { class: 'btn btn-back', onclick: render }, icon('back', 18), 'Voltar à lista'),
    h('p', { class: 'eyebrow' }, `${o.ref} · ${o.source === 'ampt' ? 'Registada pela AMPT' : 'Reportada por morador'} · ${fmtDate(o.created_at)}`),
    h('h2', { class: 'detail-title' }, withNums(o.title)),
    h(
      'p',
      {},
      h('span', { class: `chip mod-${o.moderation}` }, MODERATION[o.moderation]),
      ' ',
      h('span', { class: 'chip' }, o.status),
      ' ',
      o.public ? h('span', { class: 'chip chip-ok' }, 'Público') : h('span', { class: 'chip' }, 'Não público'),
      o.campaignName ? [' ', h('span', { class: 'chip' }, icon('storm', 14), o.campaignName)] : null,
    ),
    o.confirmations || o.upvotes
      ? h('p', { class: 'counts big' }, h('span', { title: 'Também viram' }, icon('eye', 16), `${o.confirmations} também viram`), h('span', { title: 'Dão prioridade' }, icon('up', 16), `${o.upvotes} dão prioridade`))
      : null,
  );

  const reporter = h(
    'div',
    { class: 'box' },
    h('strong', {}, 'Participante'),
    h('p', { class: 'small' }, `Nome: ${o.reporter_name || '—'}`, h('br'), `Email: ${o.reporter_email || '—'}`),
    o.reporter_email ? h('p', { class: 'small' }, o.notify ? 'Pediu avisos por email: recebe um email quando a ocorrência é aprovada, encaminhada ou muda de estado.' : 'Não pediu avisos por email.') : null,
    h('p', { class: 'small muted' }, `Estes dados nunca são enviados às entidades e são apagados automaticamente ${state.cfg.retentionMonths || 12} meses depois de a ocorrência ser resolvida ou arquivada.`),
  );

  const editForm = h(
    'div',
    { class: 'form' },
    h('h3', {}, 'Conteúdo e avaliação técnica'),
    (o.photos || []).length
      ? h('div', { class: 'gallery' }, o.photos.map((src, i) => h('figure', {}, h('a', { href: src, target: '_blank', rel: 'noopener' }, h('img', { src, alt: `Fotografia ${i + 1}` })))))
      : null,
    field('Assunto', h('input', { value: d.title, maxlength: 120, oninput: bind('title') })),
    picker({
      label: 'Tipo de problema',
      value: d.category,
      options: state.cfg.categories.map((c) => ({ value: c.name, label: c.name, icon: c.name, color: c.color })),
      onChange: (v) => {
        d.category = v;
      },
    }).root,
    field('Descrição', h('textarea', { rows: 4, oninput: bind('description') }, d.description)),
    field('Sugestão', h('textarea', { rows: 2, oninput: bind('proposal') }, d.proposal)),
    segmented({
      label: 'Prioridade (P1 = mais urgente)',
      value: d.priority || '',
      scroll: false,
      options: [{ value: '', label: '—' }, ...state.cfg.priorities.map((p) => ({ value: p, label: p }))],
      onChange: (v) => {
        d.priority = v;
      },
    }).root,
    field('Prazo', h('input', { type: 'date', value: d.deadline || '', onchange: bind('deadline') })),
    field('Medições', h('input', { value: d.measurements || '', oninput: bind('measurements'), placeholder: 'Ex.: buraco 60×40 cm, 10 cm de profundidade' })),
    field('Referência legal', h('input', { value: d.legal_reference || '', oninput: bind('legal_reference') })),
    segmented({
      label: 'Estado',
      value: d.status,
      options: state.cfg.statuses.map((v) => ({ value: v, label: v })),
      onChange: (v) => {
        d.status = v;
      },
    }).root,
    field(
      'Levantamento (evento)',
      select(
        [['', 'Nenhum'], ...(state.campaigns || []).map((c) => [String(c.id), c.active ? `${c.name} (aberto)` : `${c.name} (fechado)`])],
        String(d.campaign_id ?? ''),
        { onchange: bind('campaign_id') },
      ),
      'Use "Nenhum" se o problema não tiver nada a ver com o evento.',
    ),
    field('Notas internas (só AMPT)', h('textarea', { rows: 2, oninput: bind('admin_notes') }, d.admin_notes || '')),
    h(
      'div',
      { class: 'row2' },
      field('Latitude', h('input', { id: 'f-lat', type: 'number', step: 'any', value: d.latitude, oninput: (e) => (d.latitude = Number(e.target.value)) })),
      field('Longitude', h('input', { id: 'f-lng', type: 'number', step: 'any', value: d.longitude, oninput: (e) => (d.longitude = Number(e.target.value)) })),
    ),
    h(
      'div',
      { class: 'actions' },
      h(
        'button',
        {
          class: state.moving ? 'btn btn-active' : 'btn',
          onclick: () => {
            state.moving = !state.moving;
            setFooter(state.moving ? 'Clique no mapa para mudar a localização.' : 'Mudança de localização desligada.');
            renderDetail();
          },
        },
        state.moving ? 'A mudar localização… (clique no mapa)' : 'Mudar localização no mapa',
      ),
      h(
        'button',
        {
          class: 'btn btn-primary',
          onclick: async () => {
            const r = await act(() => saveDraft());
            if (r) afterChange(r);
          },
        },
        'Guardar alterações',
      ),
    ),
  );

  fill(side, 
    header,
    alertBox(state.error),
    o.moderation === 'pendente' || o.moderation === 'rejeitada' ? renderApproval(o) : renderForwarding(o),
    o.moderation === 'rejeitada' || !o.signals
      ? null
      : renderVerification(o, {
          partners: state.partners,
          act,
          afterChange,
          setStatus: async (status) => {
            d.status = status;
            const r = await act(() => saveDraft({ silent: true }), `Estado: ${status}.`);
            if (r) afterChange(r);
          },
        }),
    editForm,
    renderAfterPhoto(o),
    reporter,
    renderDanger(o),
    renderHistory(o),
  );
}

function entityCheckbox(e, checked, onChange) {
  const warn = !e.ready ? (e.channel === 'email' ? 'sem email configurado' : 'sem URL configurado') : null;
  return h(
    'label',
    { class: 'check entity' },
    h('input', { type: 'checkbox', checked, onchange: onChange }),
    h(
      'span',
      {},
      h('strong', {}, e.name),
      ' ',
      h('small', { class: 'muted' }, CHANNEL[e.channel]),
      warn ? h('small', { class: 'warn-text' }, ` · ${warn}`) : null,
    ),
  );
}

function renderApproval(o) {
  const active = state.entities.filter((e) => e.active);
  const chosen = new Set(o.suggestedEntities);
  let publish = true;
  const reason = h('input', { maxlength: 500, placeholder: 'Nota interna (opcional, só a AMPT vê)' });
  // Rejeição: motivo + mensagem pré-escrita (editável) para o morador.
  const types = state.rejectionTypes || [];
  let rejType = null;
  const rejMsg = h('textarea', { rows: 5, maxlength: 1500, placeholder: 'Escolha um motivo para ver a mensagem sugerida.' });
  const rejPanel = h(
    'div',
    { class: 'reject-panel', hidden: true },
    h('h3', {}, 'Rejeitar'),
    picker({
      label: 'Motivo',
      placeholder: 'Escolha o motivo…',
      options: types.map((t) => ({ value: t.id, label: t.label })),
      onChange: (v) => {
        rejType = v;
        const t = types.find((x) => x.id === v);
        // Só substitui o texto se ainda não foi editado (ou se estava vazio).
        if (!rejMsg.dataset.edited || !rejMsg.value.trim()) {
          rejMsg.value = t?.message || '';
          rejMsg.dataset.edited = '';
        }
        rejMsg.focus();
      },
    }).root,
    field('Mensagem para o morador', rejMsg, o.reporter_email && o.notify ? `Aparece no acompanhamento do reporte e é enviada por email para ${o.reporter_email}.` : 'Aparece no acompanhamento do reporte. O morador não pediu avisos por email.'),
    field('Nota interna', reason),
    h(
      'div',
      { class: 'actions', style: { margin: 0 } },
      h('button', { type: 'button', class: 'btn btn-danger', onclick: () => reject() }, o.reporter_email && o.notify ? 'Rejeitar e avisar o morador' : 'Rejeitar'),
      h('button', { type: 'button', class: 'btn-link', onclick: () => { rejPanel.hidden = true; } }, 'Cancelar'),
    ),
  );
  rejMsg.addEventListener('input', () => (rejMsg.dataset.edited = '1'));

  const approve = async () => {
    const names = active.filter((e) => chosen.has(e.id)).map((e) => e.name);
    const msg = names.length
      ? `Aprovar ${o.ref}${publish ? ' e publicar no mapa' : ''}, e enviar para:\n\n• ${names.join('\n• ')}\n\nConfirma?`
      : `Aprovar ${o.ref}${publish ? ' e publicar no mapa' : ''} sem enviar a nenhuma entidade?`;
    if (!confirm(msg)) return;
    const r = await act(async () => {
      await saveDraft({ silent: true });
      return api(`api/admin/occurrences/${o.id}/approve`, { method: 'POST', body: { public: publish, entities: [...chosen] } });
    });
    if (!r) return renderDetail();
    const errors = r.results.filter((x) => x.status === 'erro');
    const manual = r.results.filter((x) => x.status === 'por_submeter').length;
    const resultMsg = errors.length
      ? `Aprovada, mas ${errors.length} envio(s) falharam. Veja abaixo.`
      : manual
        ? `Aprovada. Falta submeter ${manual} pedido(s) no portal da entidade (ver abaixo).`
        : r.results.length
          ? 'Aprovada e encaminhada.'
          : 'Aprovada.';
    toast(resultMsg, errors.length ? 'error' : 'ok');
    afterChange(r.occurrence);
  };

  const reject = async () => {
    if (!rejType) return toast('Escolha o motivo da rejeição.', 'error');
    if (!rejMsg.value.trim()) return toast('Escreva a mensagem para o morador.', 'error');
    const r = await act(
      () => api(`api/admin/occurrences/${o.id}/reject`, { method: 'POST', body: { type: rejType, message: rejMsg.value, reason: reason.value } }),
      o.reporter_email && o.notify ? 'Rejeitada. O morador foi avisado por email.' : 'Ocorrência rejeitada.',
    );
    if (r) afterChange(r);
  };

  const rejectSpam = async () => {
    if (!confirm(`Marcar ${o.ref} como SPAM?\n\nÉ rejeitada e o remetente fica bloqueado durante 30 dias (os envios dele são ignorados).`)) return;
    const r = await act(
      () => api(`api/admin/occurrences/${o.id}/reject`, { method: 'POST', body: { reason: reason.value, spam: true } }),
      'Marcada como spam. Remetente bloqueado 30 dias.',
    );
    if (r) afterChange(r);
  };

  const reopen = async () => {
    const r = await act(() => api(`api/admin/occurrences/${o.id}/reopen`, { method: 'POST', body: {} }), 'Voltou a "Por aprovar".');
    if (r) afterChange(r);
  };

  return h(
    'section',
    { class: 'box box-approval' },
    h('h3', {}, o.moderation === 'rejeitada' ? 'Rejeitada' : 'Aprovação'),
    o.moderation === 'rejeitada'
      ? h(
          'div',
          {},
          h('p', { class: 'small' }, `Motivo: ${(types.find((t) => t.id === o.rejection_type) || {}).label || o.rejected_reason || '—'}`),
          o.rejection_message ? h('p', { class: 'small tl-note' }, o.rejection_message) : null,
          o.rejected_reason && o.rejected_reason !== (types.find((t) => t.id === o.rejection_type) || {}).label ? h('p', { class: 'small muted' }, `Nota interna: ${o.rejected_reason}`) : null,
        )
      : null,
    h('p', { class: 'small' }, 'Reveja e corrija o conteúdo abaixo. Nada é publicado nem enviado antes de clicar em "Aprovar".'),
    h(
      'label',
      { class: 'check' },
      h('input', { type: 'checkbox', checked: true, onchange: (e) => (publish = e.target.checked) }),
      h('span', {}, 'Tornar pública no mapa'),
    ),
    h(
      'fieldset',
      {},
      h('legend', {}, 'Notificar as entidades'),
      h('p', { class: 'small muted' }, `Sugeridas para "${o.category}". Pode mudar a escolha.`),
      active.map((e) =>
        entityCheckbox(e, chosen.has(e.id), (ev) => {
          if (ev.target.checked) chosen.add(e.id);
          else chosen.delete(e.id);
        }),
      ),
    ),
    h(
      'div',
      { class: 'actions' },
      h('button', { class: 'btn btn-primary', onclick: approve, disabled: state.busy }, 'Aprovar e enviar'),
      o.moderation === 'pendente' ? h('button', { class: 'btn btn-danger', onclick: () => { rejPanel.hidden = false; rejPanel.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, disabled: state.busy }, 'Rejeitar…') : null,
      o.moderation === 'pendente' && o.canBlockSender
        ? h('button', { class: 'btn', onclick: rejectSpam, disabled: state.busy, title: 'Rejeita e bloqueia o remetente 30 dias' }, 'É spam')
        : null,
      o.moderation === 'rejeitada' ? h('button', { class: 'btn', onclick: reopen }, 'Voltar a "Por aprovar"') : null,
    ),
    o.moderation === 'pendente' ? rejPanel : null,
  );
}

// Fotografia "depois": aparece na página "O que já se resolveu" ao lado da original.
function renderAfterPhoto(o) {
  if (o.status !== 'Resolvida' && !o.afterPhoto) return null;
  const input = photoButtons(async ([f]) => {
    {
      try {
        const photo = await resizePhoto(f);
        const r = await act(() => api(`api/admin/occurrences/${o.id}/after-photo`, { method: 'POST', body: { photo } }), 'Fotografia "depois" guardada.');
        if (r) afterChange(r);
      } catch (err) {
        toast(err.message, 'error');
      }
    }
  });
  return h(
    'section',
    { class: 'box' },
    h('h3', {}, 'Fotografia depois de resolvido'),
    o.afterPhoto
      ? h('div', { class: 'before-after' }, o.photo ? h('figure', {}, h('img', { src: o.photo, alt: 'Antes' }), h('figcaption', {}, 'Antes')) : null, h('figure', {}, h('img', { src: o.afterPhoto, alt: 'Depois' }), h('figcaption', {}, 'Depois')))
      : h('p', { class: 'small' }, 'Junte uma fotografia do local já resolvido. Aparece em "O que já se resolveu", ao lado da original.'),
    field(o.afterPhoto ? 'Substituir fotografia' : 'Fotografia', input),
    o.afterPhoto
      ? h('button', { type: 'button', class: 'btn-link', onclick: async () => { const r = await act(() => api(`api/admin/occurrences/${o.id}/after-photo`, { method: 'POST', body: {} }), 'Fotografia removida.'); if (r) afterChange(r); } }, 'Remover fotografia "depois"')
      : null,
  );
}

function renderForwarding(o) {
  const already = new Set(o.dispatches.map((d) => d.entity_id));
  const others = state.entities.filter((e) => e.active && !already.has(e.id));
  const extra = new Set();

  const dispatchItems = o.dispatches.map((d) => {
    const ref = h('input', { value: d.external_ref || '', placeholder: 'Nº do pedido / ticket da entidade', maxlength: 120 });
    const saveRef = async (status) => {
      const r = await act(
        () => api(`api/admin/dispatches/${d.id}`, { method: 'PATCH', body: { external_ref: ref.value, status } }),
        status === 'submetido' ? 'Marcado como submetido.' : 'Referência guardada.',
      );
      if (r) afterChange(r);
    };
    const retry = async () => {
      const r = await act(() => api(`api/admin/dispatches/${d.id}/retry`, { method: 'POST', body: {} }));
      if (r) {
        toast(r.results.some((x) => x.status === 'erro') ? 'O envio voltou a falhar.' : 'Reenviado.', r.results.some((x) => x.status === 'erro') ? 'error' : 'ok');
        afterChange(r.occurrence);
      }
    };
    return h(
      'li',
      { class: `dispatch d-${d.status}` },
      h('div', {}, h('strong', {}, d.entity_name), ' ', h('span', { class: `chip d-chip-${d.status}` }, DISPATCH[d.status] || d.status)),
      h('small', { class: 'muted' }, `${CHANNEL[d.channel]} · ${fmtDate(d.updated_at)} · ${d.created_by || ''}`),
      d.external_ref ? h('small', {}, `Nº do pedido: ${d.external_ref}`) : null,
      d.error ? h('small', { class: 'warn-text' }, d.error) : null,
      ['enviado', 'simulado', 'submetido'].includes(d.status) && !['Resolvida', 'Arquivada'].includes(o.status)
        ? h(
            'div',
            { class: 'inline', style: { alignItems: 'center' } },
            h('small', { class: 'muted', style: { flex: 1 } }, `Enviado há ${Math.floor((Date.now() - new Date(d.created_at)) / 86400000)} dias${d.reminders ? ` · ${d.reminders} lembrete(s), o último em ${fmtDate(d.last_reminder_at)}` : ''}`),
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-small',
                onclick: async () => {
                  const r = await act(() => api(`api/admin/dispatches/${d.id}/remind`, { method: 'POST', body: {} }));
                  if (r) {
                    toast(r.sent ? `Lembrete enviado a ${d.entity_name}.` : 'Registado. Contacte a entidade pelo portal ou telefone.');
                    afterChange(r.occurrence);
                  }
                },
              },
              d.channel === 'email' ? 'Insistir' : 'Registar contacto',
            ),
          )
        : null,
      d.status === 'por_submeter'
        ? h(
            'div',
            { class: 'manual' },
            d.instructions ? h('p', { class: 'small' }, d.instructions) : null,
            h(
              'div',
              { class: 'actions' },
              h(
                'button',
                {
                  class: 'btn',
                  onclick: async () => {
                    try {
                      await navigator.clipboard.writeText(o.message);
                      toast('Texto copiado. Cole-o no portal da entidade.');
                    } catch {
                      toast('Não foi possível copiar automaticamente. Selecione o texto abaixo.', 'error');
                    }
                  },
                },
                'Copiar texto',
              ),
              d.portal_url ? h('a', { class: 'btn', href: d.portal_url, target: '_blank', rel: 'noopener' }, 'Abrir portal ↗') : null,
            ),
            h('details', {}, h('summary', {}, 'Ver texto a submeter'), h('pre', { class: 'message' }, o.message)),
            ref,
            h('button', { class: 'btn btn-primary', onclick: () => saveRef('submetido') }, 'Marcar como submetido'),
          )
        : null,
      ['enviado', 'simulado', 'submetido'].includes(d.status)
        ? h('div', { class: 'inline' }, ref, h('button', { class: 'btn', onclick: () => saveRef() }, 'Guardar nº'))
        : null,
      d.status === 'erro' ? h('button', { class: 'btn', onclick: retry }, 'Tentar novamente') : null,
    );
  });

  const sendMore = async () => {
    if (!extra.size) return toast('Escolha pelo menos uma entidade.', 'error');
    const names = others.filter((e) => extra.has(e.id)).map((e) => e.name);
    if (!confirm(`Enviar ${o.ref} para:\n\n• ${names.join('\n• ')}\n\nConfirma?`)) return;
    const r = await act(() => api(`api/admin/occurrences/${o.id}/dispatch`, { method: 'POST', body: { entities: [...extra] } }));
    if (r) {
      toast('Enviado.');
      afterChange(r.occurrence);
    }
  };

  const toggleVisibility = async () => {
    const r = await act(
      () => api(`api/admin/occurrences/${o.id}/visibility`, { method: 'POST', body: { public: !o.public } }),
      o.public ? 'Retirada do mapa público.' : 'Publicada no mapa.',
    );
    if (r) afterChange(r);
  };

  return h(
    'section',
    { class: 'box' },
    h('h3', {}, 'Encaminhamento'),
    h('p', { class: 'small muted' }, `Aprovada por ${o.approved_by || '—'} em ${fmtDate(o.approved_at)}.`),
    o.dispatches.length ? h('ul', { class: 'dispatches' }, dispatchItems) : h('p', { class: 'small' }, 'Ainda não foi enviada a nenhuma entidade.'),
    others.length
      ? h(
          'details',
          {},
          h('summary', {}, 'Enviar para outra entidade'),
          others.map((e) =>
            entityCheckbox(e, false, (ev) => {
              if (ev.target.checked) extra.add(e.id);
              else extra.delete(e.id);
            }),
          ),
          h('button', { class: 'btn btn-primary', onclick: sendMore }, 'Enviar'),
        )
      : null,
    h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: toggleVisibility }, o.public ? 'Retirar do público' : 'Publicar no mapa')),
  );
}

function renderDanger(o) {
  const anonymize = async () => {
    if (!confirm('Apagar o nome e o email do participante desta ocorrência?')) return;
    const r = await act(() => api(`api/admin/occurrences/${o.id}/anonymize`, { method: 'POST', body: {} }), 'Dados do participante apagados.');
    if (r) afterChange(r);
  };
  const remove = async () => {
    if (!confirm(`Apagar definitivamente ${o.ref} (incluindo a fotografia)? Não pode ser desfeito.`)) return;
    const r = await act(() => api(`api/admin/occurrences/${o.id}`, { method: 'DELETE' }), 'Ocorrência apagada.');
    if (r) {
      await refresh();
      render();
    }
  };
  return h(
    'details',
    { class: 'box danger' },
    h('summary', {}, 'Proteção de dados'),
    h('p', { class: 'small' }, 'Use em pedidos de apagamento (RGPD).'),
    h(
      'div',
      { class: 'actions' },
      h('button', { class: 'btn', onclick: anonymize, disabled: !o.reporter_email && !o.reporter_name }, 'Apagar dados do participante'),
      h('button', { class: 'btn btn-danger', onclick: remove }, 'Apagar ocorrência'),
    ),
  );
}

function renderHistory(o) {
  return h(
    'details',
    { class: 'box' },
    h('summary', {}, 'Histórico'),
    h(
      'ul',
      { class: 'history' },
      o.history.map((a) => h('li', {}, h('small', {}, `${fmtDate(a.at)} · ${a.actor || '—'} · ${a.action}`, a.details ? ` · ${summarize(a.details)}` : ''))),
    ),
  );
}

function summarize(json) {
  try {
    return Object.entries(JSON.parse(json))
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
      .join('; ');
  } catch {
    return '';
  }
}

// ---------------- Entidades ----------------

function renderEntities() {
  const wrap = h('div', {});
  const intro = h(
    'div',
    { class: 'box' },
    h('h3', {}, 'Entidades e encaminhamento'),
    h(
      'p',
      { class: 'small' },
      'Cada categoria sugere automaticamente as entidades que a têm marcada. Canais: ',
      h('strong', {}, 'Email'),
      ' (envio automático), ',
      h('strong', {}, 'Portal / manual'),
      ' (a app prepara o texto e regista o nº do pedido, ex.: E-REDES) e ',
      h('strong', {}, 'API'),
      ' (se a entidade disponibilizar um webhook).',
    ),
    h('button', { class: 'btn', onclick: () => wrap.prepend(entityForm(null)) }, '+ Nova entidade'),
  );
  wrap.append(...state.entities.map((e) => entityForm(e)));
  return h('div', {}, intro, wrap);
}

function entityForm(e) {
  const isNew = !e;
  const v = e
    ? { ...e, webhook_secret: '' }
    : { name: '', channel: 'email', email: '', portal_url: '', webhook_url: '', webhook_secret: '', instructions: '', categories: [], active: true, sort: 100 };
  const cats = new Set(v.categories);
  const bind = (k) => (ev) => {
    v[k] = ev.target.type === 'checkbox' ? ev.target.checked : ev.target.value;
  };
  let errBox = h('div', {});

  const save = async (ev) => {
    ev.preventDefault();
    const body = { ...v, categories: [...cats] };
    const r = await act(() =>
      isNew ? api('api/admin/entities', { method: 'POST', body }) : api(`api/admin/entities/${e.id}`, { method: 'PUT', body }),
    );
    if (r) {
      toast('Entidade guardada.');
      await refresh();
      render();
    } else {
      fill(errBox, alertBox(state.error));
    }
  };

  return h(
    'form',
    { class: `box form entity-form${v.active ? '' : ' inactive'}`, onsubmit: save },
    h('h3', {}, isNew ? 'Nova entidade' : v.name, !isNew && !e.ready ? h('small', { class: 'warn-text' }, ' · contacto por configurar') : null),
    field('Nome', h('input', { value: v.name, required: true, oninput: bind('name') })),
    h(
      'div',
      { class: 'row2' },
      field('Canal', select(Object.entries(CHANNEL), v.channel, { onchange: bind('channel') })),
      field('Ordem', h('input', { type: 'number', value: v.sort, oninput: bind('sort') })),
    ),
    field('Email(s)', h('input', { value: v.email || '', oninput: bind('email'), placeholder: 'geral@entidade.pt' }), 'Canal Email. Vários separados por vírgula.'),
    field('Portal (URL)', h('input', { value: v.portal_url || '', oninput: bind('portal_url'), placeholder: 'https://…' }), 'Canal Portal: link para registar o pedido.'),
    field('Webhook (URL)', h('input', { value: v.webhook_url || '', oninput: bind('webhook_url'), placeholder: 'https://…' }), 'Canal API: recebe um POST JSON.'),
    field(
      'Segredo do webhook',
      h('input', { type: 'password', value: '', oninput: bind('webhook_secret'), placeholder: e?.hasSecret ? '•••••• (deixe vazio para manter)' : '' }),
      'Opcional: assina os pedidos (cabeçalho X-AMPT-Signature).',
    ),
    field('Instruções internas', h('textarea', { rows: 2, oninput: bind('instructions') }, v.instructions || '')),
    h(
      'fieldset',
      {},
      h('legend', {}, 'Categorias sugeridas para esta entidade'),
      h(
        'div',
        { class: 'cat-grid' },
        state.cfg.categories.map((c) =>
          h(
            'label',
            { class: 'check' },
            h('input', {
              type: 'checkbox',
              checked: cats.has(c.name),
              onchange: (ev) => (ev.target.checked ? cats.add(c.name) : cats.delete(c.name)),
            }),
            h('span', {}, c.name),
          ),
        ),
      ),
    ),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: v.active, onchange: bind('active') }), h('span', {}, 'Ativa')),
    errBox,
    h('div', { class: 'actions' }, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Guardar entidade')),
  );
}
