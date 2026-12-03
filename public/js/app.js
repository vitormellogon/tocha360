/* global L */
// Tocha 360 — página pública.
import { h, api, fmtDate, field, alertBox, toast, resizePhoto, fill, captchaWidget, resetCaptcha, withNums, photoButtons } from './ui.js';
import { createMap, occurrenceMarker, pickMarker, locate, categoryColor, iconPin, radiusCircle, assetMarker } from './map.js';
import { timeline } from './timeline.js';
import { picker, segmented, tiles } from './picker.js';
import { icon } from './icons.js';
import { t, locale, translateDom, langToggle } from './i18n.js';
import { myReports, addMyReport, removeMyReport, hasVoted, markVoted, unmarkVoted, mySignal, setMySignal } from './store.js';
import { registerServiceWorker, enqueue, queued, flushQueue } from './offline.js';

const side = document.getElementById('side');
const mapFoot = document.getElementById('mapfoot');

// Versão em inglês: traduz o HTML estático e põe o botão PT / EN no cabeçalho.
translateDom();
document.querySelector('.header-nav')?.prepend(langToggle());
const CLOSED = ['Resolvida', 'Arquivada'];
const DUP_RADIUS_M = 80;

const state = {
  cfg: null,
  m: null,
  rows: [],
  notices: [],
  points: [],
  layer: null,
  extraLayer: null,
  pick: null,
  pickLayer: null,
  view: 'list',
  filters: { q: '', category: '', status: '' },
  sort: 'recentes',
  draft: null,
  photos: [],
  error: '',
  sending: false,
  follow: null,
  queueSize: 0,
  assets: [],
  assetLayer: null,
};

// Equipamentos (candeeiros, contentores…): só aparecem os da categoria escolhida, com o mapa aproximado.
const ASSET_ZOOM = 16;

const emptyDraft = () => ({
  title: '',
  category: '',
  description: '',
  proposal: '',
  name: '',
  email: '',
  notify: true,
  campaign: false,
  consent: false,
  website: '',
  asset: null,
});

const slug = (s) =>
  String(s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');

const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;
function distanceM(a, b) {
  const x = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

init().catch((e) => fill(side, alertBox(e.message)));

// ================= Arranque =================
async function init() {
  registerServiceWorker();
  state.cfg = await api('api/config');
  state.m = createMap(document.getElementById('map'), state.cfg);
  state.assetLayer = L.layerGroup();
  state.extraLayer = L.layerGroup().addTo(state.m.map);
  state.layer = L.layerGroup().addTo(state.m.map);
  state.m.map.on('click', onMapClick);
  state.m.map.on('zoomend', () => drawAssets());
  document.getElementById('btn-gps').addEventListener('click', useGps);
  document.getElementById('btn-area').addEventListener('click', () => state.m.showArea());
  window.addEventListener('online', () => trySendQueue());
  await load();
  state.queueSize = (await queued()).length;
  if (state.queueSize) trySendQueue();
  route();
}

async function load() {
  const [occ, notices, points, assets] = await Promise.allSettled([api('api/occurrences'), api('api/notices'), api('api/photo-points'), api('api/assets')]);
  if (occ.status === 'fulfilled') state.rows = occ.value.rows;
  else state.error = occ.reason.message;
  state.notices = notices.status === 'fulfilled' ? notices.value.rows : [];
  state.points = points.status === 'fulfilled' ? points.value.rows : [];
  state.assets = assets.status === 'fulfilled' ? assets.value.rows : [];
  drawMarkers();
  drawExtras();
}

// ================= Equipamentos da categoria escolhida =================
const assetKind = (id) => state.cfg.assetKinds?.find((k) => k.id === id);
const assetName = (a, kind) => (a.ref ? t('{label} nº {ref}', { label: t(kind?.label || a.kind), ref: a.ref }) : t(kind?.label || a.kind));
const kindsFor = (category) => (state.cfg.assetKinds || []).filter((k) => k.category === category);

function activeCategory() {
  if (state.view === 'form') return state.draft?.category || '';
  if (state.view === 'list') return state.filters.category || '';
  return '';
}

function drawAssets() {
  if (!state.assetLayer) return;
  state.assetLayer.clearLayers();
  const kinds = kindsFor(activeCategory());
  if (!kinds.length) return state.assetLayer.remove();
  const ids = new Set(kinds.map((k) => k.id));
  for (const a of state.assets.filter((x) => ids.has(x.kind))) {
    const kind = assetKind(a.kind);
    assetMarker(a, kind)
      .bindTooltip(assetName(a, kind), { direction: 'top' })
      .on('click', () => onAssetClick(a))
      .addTo(state.assetLayer);
  }
  const zoomOk = state.m.map.getZoom() >= ASSET_ZOOM;
  if (zoomOk) state.assetLayer.addTo(state.m.map);
  else state.assetLayer.remove();
  const label = kinds.map((k) => t(k.label).toLowerCase()).join(', ');
  if (!zoomOk && state.view === 'form') setFooter(t('Aproxime o mapa para ver: {label}.', { label }));
}

function onAssetClick(a) {
  if (state.view === 'form') return chooseAsset(a);
  const kind = assetKind(a.kind);
  L.popup({ closeButton: true, className: 'asset-popup' })
    .setLatLng([a.lat, a.lng])
    .setContent(
      h(
        'div',
        {},
        h('strong', {}, assetName(a, kind)),
        h('button', { type: 'button', class: 'btn btn-primary btn-small', onclick: () => { state.m.map.closePopup(); openForm({ asset: a }); } }, 'Reportar um problema aqui'),
      ),
    )
    .openOn(state.m.map);
}

// No formulário: tocar num equipamento marca o local e sugere o assunto.
function chooseAsset(a) {
  const d = state.draft;
  const kind = assetKind(a.kind);
  d.asset = a;
  if (kind) {
    d.category = kind.category;
    if (!d.title.trim()) d.title = t(kind.title);
  }
  state.pick = [a.lat, a.lng];
  renderForm();
  setPick(a.lat, a.lng);
  setFooter(t('{label} escolhido.', { label: t(kind?.label || 'Equipamento') }), 'ok');
}

function renderAssetBox() {
  const box = document.getElementById('asset-box');
  if (!box) return;
  const d = state.draft;
  const kinds = kindsFor(d?.category);
  if (d?.asset && !kinds.some((k) => k.id === d.asset.kind)) d.asset = null;
  if (!kinds.length) return box.replaceChildren();
  if (!d.asset) {
    const names = kinds.map((k) => t(k.label).toLowerCase());
    const list = names.length > 1 ? t('{a} ou {b}', { a: names.slice(0, -1).join(', '), b: names[names.length - 1] }) : names[0];
    return fill(box, h('p', { class: 'hint', style: { margin: 0 } }, icon('pin', 14), ' ' + t('Se o problema for num {list}, toque nele no mapa (aproxime para os ver).', { list })));
  }
  const kind = assetKind(d.asset.kind);
  fill(
    box,
    h(
      'div',
      { class: 'asset-chosen' },
      h('span', { class: 'asset', style: { '--c': kind?.color || '#ffd200' } }, icon(d.asset.kind === 'candeeiro' ? 'bulb' : kind?.category || 'pin', 15)),
      h('span', { style: { flex: 1 } }, h('strong', {}, `${kind?.label || d.asset.kind}${d.asset.ref ? ` nº ${d.asset.ref}` : ''}`), h('small', { class: 'muted', style: { display: 'block' } }, 'O local e o equipamento vão no reporte.')),
      h('button', { type: 'button', class: 'btn-link', onclick: () => { d.asset = null; renderAssetBox(); } }, 'Remover'),
    ),
  );
}

function route() {
  const q = new URLSearchParams(location.search);
  if (q.get('acompanhar')) return showTrack(q.get('acompanhar'));
  if (q.get('subscricao')) return subscriptionAction(q.get('subscricao'), q.get('acao'));
  if (q.get('seguir') !== null) return openFollow();
  if (q.get('ponto')) {
    const p = state.points.find((x) => String(x.id) === q.get('ponto'));
    if (p) return showPoint(p);
  }
  const id = q.get('o');
  const target = id && state.rows.find((r) => String(r.id) === id);
  if (target) return showDetail(target);
  render();
}

function setUrl(query) {
  history.replaceState(null, '', query ? `?${query}` : location.pathname);
}

// ================= Mapa =================
function filtered() {
  const { q, category, status } = state.filters;
  const qq = q.trim().toLowerCase();
  const rows = state.rows.filter(
    (r) =>
      (!category || r.category === category) &&
      (!status || r.status === status) &&
      (!qq || [r.ref, r.title, r.description, r.category, r.status].join(' ').toLowerCase().includes(qq)),
  );
  if (state.sort === 'apoiadas') rows.sort((a, b) => b.upvotes + b.confirmations - (a.upvotes + a.confirmations));
  return rows;
}

function drawMarkers() {
  state.layer.clearLayers();
  state.markers = new Map();
  for (const r of filtered()) {
    const m = occurrenceMarker(state.cfg, r)
      .bindTooltip(r.title, { direction: 'top' })
      .on('click', () => {
        if (!['form', 'follow'].includes(state.view)) showDetail(r);
      })
      .addTo(state.layer);
    state.markers.set(r.id, m);
  }
}

function drawExtras() {
  state.extraLayer.clearLayers();
  for (const n of state.notices.filter((x) => x.lat != null)) {
    iconPin([n.lat, n.lng], 'megaphone', '#072848', { cls: 'pin-notice', title: n.title })
      .bindTooltip(`${t(n.kind)}: ${n.title}`, { direction: 'top' })
      .on('click', () => {
        if (!['form', 'follow'].includes(state.view)) showNotice(n);
      })
      .addTo(state.extraLayer);
  }
  for (const p of state.points) {
    iconPin([p.lat, p.lng], 'camera', '#0e7490', { cls: 'pin-point', title: p.name })
      .bindTooltip(t('Ponto de fotografia: {name}', { name: p.name }), { direction: 'top' })
      .on('click', () => {
        if (!['form', 'follow'].includes(state.view)) showPoint(p);
      })
      .addTo(state.extraLayer);
  }
}

function highlight(id, on) {
  state.markers?.get(id)?.getElement()?.classList.toggle('hot', on);
}

function applyFilters() {
  drawMarkers();
  drawAssets();
  renderListOnly();
}

function setFooter(text, kind) {
  mapFoot.replaceChildren(...(text ? [h('span', { class: kind ? `foot-${kind}` : null }, text)] : []));
}

function outsideMessage() {
  return t('Fora da área do Tocha 360. Escolha um ponto na freguesia da {freguesia} ou a menos de {km} km dela.', { freguesia: state.cfg.area.freguesia, km: state.cfg.area.margemKm });
}

function onMapClick(e) {
  if (state.view === 'form') {
    if (setPick(e.latlng.lat, e.latlng.lng) && state.draft.asset) {
      state.draft.asset = null;
      renderAssetBox();
    }
  } else if (state.view === 'follow') setFollowPoint(e.latlng.lat, e.latlng.lng);
}

function setPick(lat, lng, { center = false } = {}) {
  if (!state.m.isInside(lat, lng)) {
    setFooter(outsideMessage(), 'error');
    return false;
  }
  state.pick = [lat, lng];
  state.pickLayer?.remove();
  state.pickLayer = pickMarker(state.pick).addTo(state.m.map);
  if (center) state.m.map.setView(state.pick, 18);
  setFooter('Local marcado. Pode ajustar tocando noutro ponto.', 'ok');
  const loc = document.getElementById('loc-value');
  if (loc) loc.value = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  renderDuplicates();
  return true;
}

async function useGps() {
  setFooter('A obter localização GPS…');
  try {
    const p = await locate();
    if (state.view === 'form') {
      if (setPick(p.lat, p.lng, { center: true })) setFooter(t('Local marcado pelo GPS (precisão ±{m} m). Pode ajustar tocando no mapa.', { m: Math.round(p.accuracy) }), 'ok');
    } else if (state.view === 'follow') {
      setFollowPoint(p.lat, p.lng, { center: true });
    } else {
      if (!state.m.isInside(p.lat, p.lng)) return setFooter('Está fora da área do Tocha 360.', 'error');
      state.m.map.setView([p.lat, p.lng], 17);
      setFooter(t('A sua posição (precisão ±{m} m).', { m: Math.round(p.accuracy) }));
    }
  } catch (e) {
    setFooter(e.message, 'error');
  }
}

function clearPickLayers() {
  state.pickLayer?.remove();
  state.pickLayer = null;
  state.followLayer?.remove();
  state.followLayer = null;
}

function setView(view) {
  state.view = view;
  document.body.dataset.view = view;
  drawAssets();
}

// ================= Lista =================
function render() {
  setView('list');
  clearPickLayers();
  setFooter('');
  setUrl('');

  const rows = filtered();
  const open = state.rows.filter((r) => !CLOSED.includes(r.status)).length;
  const resolved = state.rows.filter((r) => r.status === 'Resolvida').length;

  const q = h('input', { type: 'search', value: state.filters.q, placeholder: 'Assunto, referência…', 'aria-label': 'Procurar ocorrências' });
  q.addEventListener('input', () => {
    state.filters.q = q.value;
    applyFilters();
  });
  const countBy = (key, val) => state.rows.filter((r) => r[key] === val).length;
  const typePicker = picker({
    label: 'Tipo de problema',
    value: state.filters.category,
    options: [
      { value: '', label: 'Todos os tipos', count: state.rows.length },
      ...state.cfg.categories.map((c) => ({ value: c.name, label: c.name, icon: c.name, color: c.color, count: countBy('category', c.name) })),
    ],
    onChange: (v) => {
      state.filters.category = v;
      applyFilters();
    },
  });
  const statusSeg = segmented({
    label: 'Estado',
    value: state.filters.status,
    options: [{ value: '', label: 'Todos', count: state.rows.length }, ...state.cfg.statuses.map((s) => ({ value: s, label: s, count: countBy('status', s) }))],
    onChange: (v) => {
      state.filters.status = v;
      applyFilters();
    },
  });
  const sortSeg = segmented({
    label: 'Ordenar',
    scroll: false,
    value: state.sort,
    options: [
      { value: 'recentes', label: 'Mais recentes' },
      { value: 'apoiadas', label: 'Mais apoiadas' },
    ],
    onChange: (v) => {
      state.sort = v;
      applyFilters();
    },
  });

  const camp = state.cfg.activeCampaign;
  fill(
    side,
    h('h1', { class: 'hero' }, 'Cuidar da Tocha, ponto a ponto'),
    h('p', { class: 'lead' }, 'Da praia à vila, das dunas à mata: viu um candeeiro apagado, lixo acumulado ou um passadiço partido? Marque-o no mapa. A AMPT verifica cada caso e encaminha-o para quem o pode resolver.'),
    camp
      ? h(
          'div',
          { class: 'box campaign' },
          h('span', { class: 'campaign-ic' }, icon('storm', 22)),
          h(
            'div',
            {},
            h('p', { class: 'eyebrow', style: { margin: 0 } }, 'Levantamento em curso'),
            h('h3', {}, camp.name),
            camp.description ? h('p', { class: 'small' }, camp.description) : null,
            h('button', { type: 'button', class: 'btn btn-ocean btn-small', onclick: () => openForm({ campaign: true }) }, 'Reportar estragos'),
          ),
        )
      : null,
    h('button', { class: 'btn btn-primary btn-block', onclick: () => openForm() }, 'Reportar um problema'),
    h(
      'div',
      { class: 'quick' },
      h('button', { type: 'button', class: 'quick-btn', onclick: openFollow }, icon('bell', 18), 'Seguir uma zona'),
      h('a', { class: 'quick-btn', href: 'resolvidas' }, icon('sparkle', 18), 'O que já se resolveu'),
    ),
    state.queueSize ? queueBox() : null,
    alertBox(state.error),
    myReportsBox(),
    noticesBox(),
    h(
      'div',
      { class: 'stats' },
      h('div', {}, h('b', {}, state.rows.length), h('small', {}, 'no mapa')),
      h('div', {}, h('b', {}, open), h('small', {}, 'por resolver')),
      h('div', {}, h('b', {}, resolved), h('small', {}, 'resolvidas')),
    ),
    h('div', { class: 'filters' }, h('div', { class: 'field' }, q), typePicker.root, statusSeg.root, sortSeg.root),
    h(
      'div',
      { class: 'list-head' },
      h('h2', { id: 'list-title' }, listTitle(rows.length)),
      h('button', { type: 'button', class: 'btn-link', id: 'clear-filters', hidden: true, onclick: clearFilters }, 'Limpar filtros'),
    ),
    h('div', { id: 'list', class: 'list' }),
    pointsBox(),
    h(
      'footer',
      { class: 'site-foot' },
      h('p', {}, 'O Tocha 360 é uma plataforma desenvolvida e gerida pela ', h('strong', {}, 'AMPT – Associação de Moradores da Praia da Tocha'), ', responsável pelo tratamento dos dados.'),
      h('p', {}, h('a', { href: 'https://www.praiadatocha.pt/', target: '_blank', rel: 'noopener' }, 'praiadatocha.pt'), ' · ', h('a', { href: 'privacidade.html' }, 'Privacidade'), ' · ', h('a', { href: 'resolvidas' }, 'O que já se resolveu')),
    ),
  );
  renderListOnly();
  loadMyReportStatuses();
}

function clearFilters() {
  state.filters = { q: '', category: '', status: '' };
  render();
}

const listTitle = (n) => (n === 1 ? '1 ocorrência' : `${n} ocorrências`);

function counts(r) {
  const gone = (r.signals?.resolvida || 0) + (r.signals?.nao_existe || 0);
  if (!r.confirmations && !r.upvotes && !gone && !r.verified) return null;
  return h(
    'span',
    { class: 'counts' },
    r.verified ? h('span', { class: 'count-verified', title: t('Confirmado no local por {who}', { who: r.verified.by }) }, icon('shield', 14)) : null,
    r.confirmations ? h('span', { title: 'Pessoas que também viram' }, icon('eye', 14), r.confirmations) : null,
    r.upvotes ? h('span', { title: 'Pessoas que dão prioridade' }, icon('up', 14), r.upvotes) : null,
    gone ? h('span', { class: 'count-gone', title: 'Pessoas que dizem que já não está lá' }, icon('checkCircle', 14), gone) : null,
  );
}

function renderListOnly() {
  const rows = filtered();
  const title = document.getElementById('list-title');
  const active = Boolean(state.filters.q.trim() || state.filters.category || state.filters.status);
  if (title) title.textContent = active ? t('{n} de {total}', { n: rows.length, total: t(listTitle(state.rows.length)) }) : t(listTitle(rows.length));
  const clear = document.getElementById('clear-filters');
  if (clear) clear.hidden = !active;
  const list = document.getElementById('list');
  if (!list) return;
  list.replaceChildren(
    ...(rows.length
      ? rows.map((r) =>
          h(
            'button',
            {
              class: 'item',
              onclick: () => showDetail(r),
              onmouseenter: () => highlight(r.id, true),
              onmouseleave: () => highlight(r.id, false),
              onfocus: () => highlight(r.id, true),
              onblur: () => highlight(r.id, false),
            },
            h('span', { class: 'item-ic', style: { '--c': categoryColor(state.cfg, r.category) } }, icon(r.category, 18)),
            h(
              'span',
              { class: 'item-body' },
              h('strong', {}, r.title),
              h('small', {}, `${t(r.category)}, ${fmtDate(r.createdAt)}`),
              h('span', { class: 'item-meta' }, h('span', { class: `chip status-${slug(r.status)}` }, r.status), counts(r)),
            ),
          ),
        )
      : [h('p', { class: 'muted' }, state.rows.length ? 'Nenhuma ocorrência corresponde à pesquisa.' : 'Ainda não há ocorrências no mapa. Seja o primeiro a reportar.')]),
  );
}

function queueBox() {
  return h(
    'div',
    { class: 'box queue' },
    icon('wifiOff', 20),
    h('div', {}, h('strong', {}, state.queueSize === 1 ? '1 reporte à espera de rede' : t('{n} reportes à espera de rede', { n: state.queueSize })), h('p', { class: 'small', style: { margin: 0 } }, 'É enviado automaticamente quando houver ligação.')),
    h('button', { type: 'button', class: 'btn btn-small', onclick: () => trySendQueue(true) }, 'Enviar agora'),
  );
}

function myReportsBox() {
  const mine = myReports();
  if (!mine.length) return null;
  return h(
    'div',
    { class: 'box mine' },
    h('h3', {}, 'Os meus reportes'),
    h(
      'ul',
      { class: 'mine-list' },
      mine.slice(0, 6).map((m) =>
        h(
          'li',
          {},
          h(
            'button',
            { type: 'button', class: 'mine-row', onclick: () => showTrack(m.token) },
            h('span', { class: 'mine-title' }, m.title),
            h('span', { class: 'chip', 'data-token': m.token }, '…'),
          ),
        ),
      ),
    ),
    h('p', { class: 'small muted', style: { margin: '6px 0 0' } }, 'Guardados só neste dispositivo.'),
  );
}

async function loadMyReportStatuses() {
  for (const m of myReports().slice(0, 6)) {
    const chip = side.querySelector(`[data-token="${m.token}"]`);
    if (!chip) continue;
    try {
      const tk = await api(`api/track/${m.token}`);
      const label = tk.moderation === 'pendente' ? 'Por aprovar' : tk.moderation === 'rejeitada' ? 'Não publicado' : tk.status;
      chip.textContent = t(label);
      chip.className = `chip status-${slug(tk.moderation === 'aprovada' ? tk.status : tk.moderation)}`;
    } catch (e) {
      if (e.status === 404) removeMyReport(m.token);
      chip.textContent = e.status ? '—' : t('sem rede');
    }
  }
}

function noticesBox() {
  if (!state.notices.length) return null;
  return h(
    'section',
    { class: 'notices' },
    h('h2', {}, 'Avisos da AMPT'),
    state.notices.slice(0, 4).map((n) =>
      h(
        'button',
        { type: 'button', class: 'notice', onclick: () => showNotice(n) },
        h('span', { class: 'notice-ic' }, icon('megaphone', 18)),
        h('span', { class: 'item-body' }, h('small', { class: 'notice-kind' }, `${t(n.kind)} · ${dateRange(n)}`), h('strong', {}, n.title)),
      ),
    ),
  );
}

function pointsBox() {
  if (!state.points.length) return null;
  return h(
    'section',
    { class: 'points' },
    h('h2', {}, 'Acompanhar a costa'),
    h('p', { class: 'small muted' }, 'Pontos fixos onde se tira a mesma fotografia ao longo do tempo, para ver a evolução das dunas e da praia.'),
    state.points.map((p) =>
      h(
        'button',
        { type: 'button', class: 'notice', onclick: () => showPoint(p) },
        h('span', { class: 'notice-ic point' }, icon('camera', 18)),
        h('span', { class: 'item-body' }, h('strong', {}, p.name), h('small', {}, p.photos.length === 1 ? '1 fotografia' : `${p.photos.length} fotografias`)),
      ),
    ),
  );
}

const fmtDay = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
const dateRange = (n) => (n.ends_on && n.ends_on !== n.starts_on ? t('{a} a {b}', { a: fmtDay(n.starts_on), b: fmtDay(n.ends_on) }) : fmtDay(n.starts_on));

// ================= Detalhe =================
function showDetail(r) {
  setView('detail');
  clearPickLayers();
  state.m.map.setView([r.latitude, r.longitude], 18);
  setFooter('');
  setUrl(`o=${r.id}`);
  const closed = CLOSED.includes(r.status);
  fill(
    side,
    h('button', { class: 'btn btn-back', onclick: render }, icon('back', 18), 'Voltar à lista'),
    h('p', { class: 'eyebrow' }, r.ref),
    h('h2', { class: 'detail-title' }, withNums(r.title)),
    h(
      'div',
      { class: 'chips' },
      h('span', { class: 'chip chip-cat', style: { '--c': categoryColor(state.cfg, r.category) } }, icon(r.category, 15), r.category),
      h('span', { class: `chip status-${slug(r.status)}` }, r.status),
      r.campaign ? h('span', { class: 'chip' }, icon('storm', 14), r.campaign) : null,
    ),
    r.verified
      ? h('p', { class: 'verified-line' }, icon('shield', 16), h('span', {}, t('Confirmado no local por {who}, {date}', { who: r.verified.by, date: fmtDate(r.verified.at) })))
      : null,
    r.afterPhoto && r.photo
      ? h(
          'div',
          { class: 'before-after' },
          h('figure', {}, h('img', { src: r.photo, alt: 'Antes', loading: 'lazy' }), h('figcaption', {}, 'Antes')),
          h('figure', {}, h('img', { src: r.afterPhoto, alt: 'Depois', loading: 'lazy' }), h('figcaption', {}, 'Depois')),
        )
      : r.photo
        ? h(
            'figure',
            { class: 'photo-figure' },
            h('img', { src: r.photo, alt: t('Fotografia: {title}', { title: r.title }), loading: 'lazy' }),
            h('figcaption', {}, h('strong', {}, r.category), h('span', {}, t('Registada em {date}', { date: fmtDate(r.createdAt) }))),
          )
        : h('p', { class: 'small muted' }, `Registada em ${fmtDate(r.createdAt)}`),
    (r.photos || []).length > 1
      ? h('div', { class: 'gallery' }, r.photos.slice(1).map((src, i) => h('figure', {}, h('a', { href: src, target: '_blank', rel: 'noopener' }, h('img', { src, alt: `Fotografia ${i + 2}`, loading: 'lazy' })))))
      : null,
    h('p', { class: 'pre' }, r.description),
    r.asset ? h('p', { class: 'small' }, icon('pin', 14), ' ' + t('Equipamento: {asset}', { asset: r.asset })) : null,
    closed ? null : voteBox(r),
    closed || !r.signals ? null : stillThereBox(r),
    r.proposal ? h('div', { class: 'box' }, h('h3', {}, 'Sugestão do morador'), h('p', { class: 'pre' }, r.proposal)) : null,
    h('section', { class: 'box' }, h('h3', {}, 'Percurso'), timeline({ ...r, moderation: 'aprovada', isPublic: true })),
    h('button', { type: 'button', class: 'btn-link', onclick: () => copyLink(`?o=${r.id}`) }, icon('link', 16), ' Copiar link desta ocorrência'),
  );
}

function voteBox(r) {
  const btn = (kind, ic, label, hint, count) => {
    const done = hasVoted(r.id, kind);
    return h(
      'button',
      {
        type: 'button',
        class: `vote${done ? ' done' : ''}`,
        'aria-pressed': done ? 'true' : 'false',
        onclick: () => (done ? unvote(r, kind) : vote(r, kind)),
      },
      h('span', { class: 'vote-ic' }, icon(done ? 'check' : ic, 20)),
      h('span', { class: 'vote-text' }, h('strong', {}, done ? (kind === 'vi' ? 'Confirmou que viu' : 'Deu prioridade') : label), h('small', {}, done ? 'Toque outra vez para retirar' : hint)),
      h('span', { class: 'vote-count', id: `count-${kind}` }, count),
    );
  };
  return h(
    'div',
    { class: 'votes' },
    btn('vi', 'eye', 'Também vi isto', 'Confirma que o problema existe', r.confirmations),
    btn('apoio', 'up', 'Dar prioridade', 'Acha que deve ser resolvido depressa', r.upvotes),
  );
}

// "Ainda está lá?" (como no Waze): um sinal por pessoa. Não muda o estado nem tira a ocorrência
// do mapa; avisa a AMPT para ir confirmar (ou lembra que já foi resolvido e ainda não foi marcado).
function stillThereBox(r) {
  const mine = mySignal(r.id);
  const s = r.signals || { resolvida: 0, nao_existe: 0 };
  const opt = (kind, ic, label) =>
    h(
      'button',
      {
        type: 'button',
        class: `still-opt${mine === kind ? ' on' : ''}`,
        'aria-pressed': mine === kind ? 'true' : 'false',
        onclick: () => signal(r, mine === kind ? null : kind),
      },
      icon(mine === kind ? 'check' : ic, 16),
      h('span', {}, label),
      s[kind] ? h('span', { class: 'still-n' }, s[kind]) : null,
    );
  return h(
    'section',
    { class: 'still' },
    h('h3', {}, 'Passou por lá? Ainda está assim?'),
    h('div', { class: 'still-opts' }, opt('resolvida', 'checkCircle', 'Já foi resolvido'), opt('nao_existe', 'question', 'Não encontrei')),
    h('p', { class: 'small muted' }, mine ? 'Obrigado. A AMPT vai confirmar no local. Toque outra vez para retirar.' : 'Não muda o estado da ocorrência: só avisa a AMPT para ir confirmar.'),
  );
}

async function signal(r, kind) {
  try {
    const res = kind
      ? await api(`api/occurrences/${r.id}/signal`, { method: 'POST', body: { kind } })
      : await api(`api/occurrences/${r.id}/signal`, { method: 'DELETE' });
    r.signals = res.signals;
    setMySignal(r.id, kind);
    toast(kind ? 'Obrigado. A AMPT vai confirmar.' : 'Resposta retirada.');
    showDetail(r);
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function vote(r, kind, { after } = {}) {
  try {
    const res = await api(`api/occurrences/${r.id}/vote`, { method: 'POST', body: { kind } });
    r.confirmations = res.confirmations;
    r.upvotes = res.upvotes;
    markVoted(r.id, kind);
    toast(res.already ? 'Já tinha registado isto antes.' : kind === 'vi' ? 'Obrigado por confirmar.' : 'Obrigado pelo apoio.');
    if (after) after();
    else showDetail(r);
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function unvote(r, kind) {
  try {
    const res = await api(`api/occurrences/${r.id}/vote/${kind}`, { method: 'DELETE' });
    r.confirmations = res.confirmations;
    r.upvotes = res.upvotes;
    unmarkVoted(r.id, kind);
    toast(kind === 'vi' ? 'Confirmação retirada.' : 'Prioridade retirada.');
    showDetail(r);
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function copyLink(query) {
  const url = `${location.origin}${location.pathname}${query}`;
  try {
    await navigator.clipboard.writeText(url);
    toast('Link copiado.');
  } catch {
    window.prompt(t('Copie o link:'), url);
  }
}

function showNotice(n) {
  setView('notice');
  clearPickLayers();
  if (n.lat != null) state.m.map.setView([n.lat, n.lng], 17);
  fill(
    side,
    h('button', { class: 'btn btn-back', onclick: render }, icon('back', 18), 'Voltar à lista'),
    h('p', { class: 'eyebrow' }, t('Aviso da AMPT · {kind}', { kind: t(n.kind) })),
    h('h2', { class: 'detail-title' }, withNums(n.title)),
    h('p', { class: 'chips' }, h('span', { class: 'chip' }, icon('clock', 14), dateRange(n))),
    n.body ? h('p', { class: 'pre' }, n.body) : null,
  );
}

// ================= Ponto de fotografia (erosão) =================
function showPoint(p) {
  setView('point');
  clearPickLayers();
  state.m.map.setView([p.lat, p.lng], 17);
  setUrl(`ponto=${p.id}`);
  const photos = [...p.photos];
  const first = photos[0];
  const last = photos[photos.length - 1];
  let upload = null;
  let proof = null;
  const note = h('input', { maxlength: 300, placeholder: 'Opcional: ex. maré baixa, depois do temporal' });
  const file = photoButtons(async ([f]) => {
    try {
      upload = await resizePhoto(f);
      prev.replaceChildren(h('img', { class: 'photo', src: upload, alt: 'Pré-visualização' }));
    } catch (err) {
      fill(prev, alertBox(err.message));
    }
  });
  const prev = h('div', {});
  const err = h('div', {});
  const captcha = captchaWidget((x) => {
    proof = x;
  });
  const send = async (ev) => {
    ev.preventDefault();
    if (!upload) return fill(err, alertBox('Escolha uma fotografia.'));
    if (!proof) return fill(err, alertBox('Marque a caixa "Não sou um robô" e aguarde a verificação.'));
    try {
      await api(`api/photo-points/${p.id}/photos`, { method: 'POST', body: { photo: upload, note: note.value, altcha: proof } });
      toast('Fotografia enviada. Fica visível depois de aprovada.');
      showPoint(p);
    } catch (e2) {
      proof = null;
      resetCaptcha(captcha);
      fill(err, alertBox(e2.message));
    }
  };
  fill(
    side,
    h('button', { class: 'btn btn-back', onclick: render }, icon('back', 18), 'Voltar à lista'),
    h('p', { class: 'eyebrow' }, 'Ponto de fotografia da costa'),
    h('h2', { class: 'detail-title' }, withNums(p.name)),
    p.instructions ? h('div', { class: 'box' }, h('h3', {}, 'Como tirar a fotografia'), h('p', { class: 'pre', style: { margin: 0 } }, p.instructions)) : null,
    photos.length >= 2
      ? h(
          'div',
          { class: 'before-after' },
          h('figure', {}, h('img', { src: first.url, alt: 'Primeira fotografia', loading: 'lazy' }), h('figcaption', {}, fmtDate(first.at))),
          h('figure', {}, h('img', { src: last.url, alt: 'Fotografia mais recente', loading: 'lazy' }), h('figcaption', {}, fmtDate(last.at))),
        )
      : null,
    photos.length
      ? h(
          'div',
          {},
          h('h3', {}, photos.length === 1 ? '1 fotografia' : t('{n} fotografias, da mais recente para a mais antiga', { n: photos.length })),
          h(
            'div',
            { class: 'gallery' },
            photos
              .slice()
              .reverse()
              .map((x) => h('figure', {}, h('a', { href: x.url, target: '_blank', rel: 'noopener' }, h('img', { src: x.url, alt: t('Fotografia de {date}', { date: fmtDate(x.at) }), loading: 'lazy' })), h('figcaption', {}, fmtDate(x.at), x.note ? ` · ${x.note}` : ''))),
          ),
        )
      : h('p', { class: 'muted' }, 'Ainda não há fotografias deste ponto. Seja o primeiro.'),
    h(
      'form',
      { class: 'form box', onsubmit: send, novalidate: true },
      h('h3', {}, 'Enviar uma fotografia deste ponto'),
      field('Fotografia', file, 'Siga as indicações acima para que as fotografias sejam comparáveis.'),
      prev,
      field('Nota', note),
      captcha,
      err,
      h('button', { type: 'submit', class: 'btn btn-primary' }, 'Enviar fotografia'),
    ),
  );
}

// ================= Formulário de reporte =================
function openForm({ campaign, asset } = {}) {
  setView('form');
  state.draft = state.draft || emptyDraft();
  if (campaign) state.draft.campaign = true;
  state.error = '';
  setFooter('Toque no mapa para marcar o local do problema, ou use o botão GPS.');
  if (asset) return chooseAsset(asset);
  if (state.pick) setPick(...state.pick);
  renderForm();
}

function renderForm() {
  const d = state.draft;
  const bind = (key) => (e) => {
    d[key] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  };
  const preview = h('div', { id: 'photo-preview' });
  state.captcha = null;
  state.captchaEl = captchaWidget((payload) => {
    state.captcha = payload;
  });
  const camp = state.cfg.activeCampaign;

  const form = h(
    'form',
    { class: 'form', novalidate: true, onsubmit: submit },
    h('button', { type: 'button', class: 'btn btn-back', onclick: render }, icon('back', 18), 'Voltar ao mapa'),
    h('h1', { class: 'hero', style: { marginBottom: '0' } }, 'Reportar um problema'),
    h('p', { class: 'lead' }, 'A AMPT revê cada envio antes de o publicar e de o enviar à entidade responsável.'),

    h('h2', { class: 'form-step' }, 'Onde é?'),
    field(
      'Local',
      h(
        'div',
        { class: 'loc' },
        h('input', { id: 'loc-value', readonly: true, value: state.pick ? state.pick.map((n) => n.toFixed(5)).join(', ') : '', placeholder: 'Toque no mapa' }),
        h('button', { type: 'button', class: 'btn btn-ocean', onclick: useGps }, 'Usar GPS'),
      ),
      'Toque no mapa para marcar o local exato, ou use a localização do telemóvel.',
    ),

    h('h2', { class: 'form-step' }, 'O que se passa?'),
    tiles({
      label: 'Tipo de problema',
      value: d.category,
      options: state.cfg.categories.map((c) => ({ value: c.name, label: c.name, icon: c.name, color: c.color })),
      onChange: (v) => {
        d.category = v;
        renderDuplicates();
        renderAssetBox();
        drawAssets();
      },
    }).root,
    h('div', { id: 'asset-box' }),
    h('div', { id: 'dup-box' }),
    field('Assunto', h('input', { value: d.title, maxlength: 120, required: true, oninput: bind('title'), placeholder: 'Ex.: Candeeiro apagado junto ao parque' })),
    field('Descrição', h('textarea', { rows: 4, maxlength: 3000, required: true, oninput: bind('description'), placeholder: 'Desde quando? Há perigo para quem passa?' }, d.description)),
    field('Fotografias (opcional)', photoButtons(onPhotoFiles, { multiple: true }), 'Ajudam muito. Pode tirar ou escolher várias. Evite pessoas e matrículas.'),
    preview,
    field('Sugestão (opcional)', h('textarea', { rows: 2, maxlength: 1500, oninput: bind('proposal') }, d.proposal), 'O que propõe para resolver?'),
    camp
      ? h(
          'label',
          { class: 'check box-check' },
          h('input', { type: 'checkbox', checked: d.campaign, onchange: bind('campaign') }),
          h('span', {}, 'Faz parte do levantamento ', h('strong', {}, camp.name)),
        )
      : null,

    h('h2', { class: 'form-step' }, 'Quer acompanhar?'),
    h('p', { class: 'small muted', style: { margin: '0' } }, 'Opcional. Só a AMPT vê estes dados: nunca são publicados nem enviados às entidades.'),
    h(
      'div',
      { class: 'row2' },
      field('Nome', h('input', { value: d.name, maxlength: 100, autocomplete: 'name', oninput: bind('name') })),
      field('Email', h('input', { type: 'email', value: d.email, maxlength: 200, autocomplete: 'email', oninput: bind('email') })),
    ),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: d.notify, onchange: bind('notify') }), h('span', {}, 'Avisem-me por email quando o reporte for aprovado, encaminhado ou resolvido.')),
    h('div', { class: 'hp', 'aria-hidden': 'true' }, h('label', {}, 'Website', h('input', { tabindex: '-1', autocomplete: 'off', value: d.website, oninput: bind('website') }))),
    h(
      'label',
      { class: 'check' },
      h('input', { type: 'checkbox', checked: d.consent, onchange: bind('consent') }),
      h('span', {}, 'Li a ', h('a', { href: 'privacidade.html', target: '_blank' }, 'informação sobre privacidade'), ' e confirmo que a fotografia não identifica pessoas.'),
    ),
    state.captchaEl,
    h('div', { id: 'form-error' }),
    h('div', { class: 'actions' }, h('button', { id: 'btn-submit', type: 'submit', class: 'btn btn-primary btn-block' }, 'Enviar para aprovação')),
  );
  fill(side, form);
  side.scrollTop = 0;
  renderDuplicates();
  renderPhotoPreview();
  renderAssetBox();
  drawAssets();
}

// "Já foi reportado aqui perto?": evita duplicados e convida a confirmar o existente.
function renderDuplicates() {
  const box = document.getElementById('dup-box');
  if (!box) return;
  if (!state.pick) return box.replaceChildren();
  const near = state.rows
    .filter((r) => !CLOSED.includes(r.status))
    .map((r) => ({ r, d: distanceM(state.pick, [r.latitude, r.longitude]) }))
    .filter((x) => x.d <= DUP_RADIUS_M)
    .sort((a, b) => (b.r.category === state.draft.category) - (a.r.category === state.draft.category) || a.d - b.d)
    .slice(0, 3);
  if (!near.length) return box.replaceChildren();
  fill(
    box,
    h(
      'div',
      { class: 'box dup' },
      h('h3', {}, 'Já foi reportado aqui perto?'),
      h('p', { class: 'small', style: { margin: '0 0 8px' } }, 'Se for o mesmo problema, basta confirmar. Ajuda a mostrar a urgência e evita repetições.'),
      near.map(({ r, d }) =>
        h(
          'div',
          { class: 'dup-row' },
          h('span', { class: 'item-ic', style: { '--c': categoryColor(state.cfg, r.category) } }, icon(r.category, 16)),
          h('span', { class: 'item-body' }, h('strong', {}, r.title), h('small', {}, t('{category}, a {m} m', { category: t(r.category), m: Math.round(d) }) + (r.confirmations ? t(', {n} já viram', { n: r.confirmations }) : ''))),
          hasVoted(r.id, 'vi')
            ? h('span', { class: 'chip chip-ok' }, 'Já confirmou')
            : h(
                'button',
                {
                  type: 'button',
                  class: 'btn btn-small btn-ocean',
                  onclick: () =>
                    vote(r, 'vi', {
                      after: () => {
                        state.draft = null;
                        state.photos = [];
                        state.pick = null;
                        showDetail(r);
                      },
                    }),
                },
                'É este: também vi',
              ),
        ),
      ),
    ),
  );
}

function showFormError(msg) {
  const box = document.getElementById('form-error');
  if (!box) return;
  fill(box, alertBox(msg));
  if (msg) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function setSending(on) {
  state.sending = on;
  const btn = document.getElementById('btn-submit');
  if (btn) {
    btn.disabled = on;
    btn.textContent = t(on ? 'A enviar…' : 'Enviar para aprovação');
  }
}

// Várias fotografias por reporte (câmara ou galeria), reduzidas a Full HD no telemóvel.
const maxPhotos = () => state.cfg.maxPhotos || 5;

function renderPhotoPreview() {
  const box = document.getElementById('photo-preview');
  if (!box) return;
  const n = state.photos.length;
  fill(
    box,
    n
      ? h(
          'div',
          { class: 'thumbs' },
          state.photos.map((src, i) =>
            h(
              'figure',
              { class: 'thumb' },
              h('img', { src, alt: t('Fotografia {n}', { n: i + 1 }) }),
              h('button', { type: 'button', class: 'thumb-del', 'aria-label': t('Remover fotografia {n}', { n: i + 1 }), onclick: () => { state.photos.splice(i, 1); renderPhotoPreview(); } }, icon('close', 14)),
            ),
          ),
        )
      : null,
    h('p', { class: 'hint', style: { margin: '6px 0 0' } }, n ? t('{n} de {max} fotografias.', { n, max: maxPhotos() }) : t('Até {max} fotografias.', { max: maxPhotos() })),
  );
}

async function onPhotoFiles(files) {
  const box = document.getElementById('photo-preview');
  const room = maxPhotos() - state.photos.length;
  if (room <= 0) return toast(t('Já tem {max} fotografias, o máximo.', { max: maxPhotos() }), 'error');
  if (files.length > room) toast(t('Só cabem mais {room}. As restantes foram ignoradas.', { room }), 'error');
  box?.append(h('p', { class: 'small muted', id: 'photo-wait' }, 'A preparar as fotografias…'));
  const errors = [];
  for (const f of files.slice(0, room)) {
    try {
      state.photos.push(await resizePhoto(f));
    } catch (err) {
      errors.push(err.message);
    }
  }
  renderPhotoPreview();
  if (errors.length) document.getElementById('photo-preview')?.append(alertBox(errors[0]));
}

function reportPayload() {
  const d = state.draft;
  return {
    title: d.title,
    category: d.category,
    description: d.description,
    proposal: d.proposal,
    name: d.name,
    email: d.email,
    notify: Boolean(d.notify && d.email.trim()),
    campaign: d.campaign && state.cfg.activeCampaign ? state.cfg.activeCampaign.id : null,
    consent: d.consent,
    website: d.website,
    latitude: state.pick[0],
    longitude: state.pick[1],
    photos: state.photos,
    asset: d.asset?.id ?? null,
  };
}

async function submit(e) {
  e.preventDefault();
  const d = state.draft;
  const missing = !state.pick
    ? 'Marque a localização no mapa (ou use o GPS).'
    : !d.category
      ? 'Escolha o tipo de problema.'
      : d.title.trim().length < 3
        ? 'Indique o assunto.'
        : d.description.trim().length < 5
          ? 'Descreva o problema.'
          : !d.consent
            ? 'Confirme que leu a informação sobre privacidade.'
            : '';
  if (missing) return showFormError(missing);
  if (state.sending) return;
  const payload = reportPayload();

  // Sem rede: guarda para enviar mais tarde (o captcha é feito no momento do envio).
  if (!navigator.onLine) return saveOffline(payload);
  if (!state.captcha) return showFormError('Marque a caixa "Não sou um robô" e aguarde a verificação.');

  setSending(true);
  showFormError('');
  try {
    const r = await api('api/reports', { method: 'POST', body: { ...payload, altcha: state.captcha } });
    afterSent(r, payload);
  } catch (err) {
    setSending(false);
    if (!err.status) return saveOffline(payload);
    state.captcha = null;
    resetCaptcha(state.captchaEl);
    showFormError(err.message);
  }
}

function afterSent(r, payload) {
  if (r.token) addMyReport({ token: r.token, ref: r.ref, title: payload.title, at: new Date().toISOString() });
  state.draft = null;
  state.photos = [];
  state.pick = null;
  setSending(false);
  showThanks(r);
}

async function saveOffline(payload) {
  try {
    await enqueue(payload);
    state.queueSize = (await queued()).length;
    state.draft = null;
    state.photos = [];
    state.pick = null;
    setView('thanks');
    clearPickLayers();
    fill(
      side,
      h(
        'div',
        { class: 'thanks' },
        h('h2', {}, 'Guardado'),
        h('p', { class: 'lead' }, 'Está sem rede. O reporte ficou guardado neste telemóvel e é enviado automaticamente quando houver ligação.'),
        h('p', { class: 'small muted' }, 'Não feche a página antes de haver rede, ou volte a abri-la mais tarde.'),
        h('div', { class: 'actions' }, h('button', { class: 'btn btn-primary', onclick: () => openForm() }, 'Reportar outro'), h('button', { class: 'btn btn-ghost', onclick: render }, 'Ver o mapa')),
      ),
    );
  } catch {
    showFormError('Sem rede e não foi possível guardar o reporte neste dispositivo. Tente mais tarde.');
  }
}

async function trySendQueue(manual = false) {
  const sent = await flushQueue({
    send: (payload) => api('api/reports', { method: 'POST', body: payload }),
    onSent: (r, item) => {
      if (r.token) addMyReport({ token: r.token, ref: r.ref, title: item.payload.title, at: item.savedAt });
      toast(r.ref ? t('Reporte enviado: {ref}.', { ref: r.ref }) : t('Reporte enviado.'));
    },
    onRejected: (e, item) => toast(t('Não foi possível enviar "{title}": {error}', { title: item.payload.title, error: t(e.message) }), 'error'),
  });
  state.queueSize = (await queued()).length;
  if (manual && !sent) toast(navigator.onLine ? 'Não foi possível enviar agora. Tentaremos de novo.' : 'Ainda sem rede.', 'error');
  if (sent && state.view === 'list') {
    await load();
    render();
  }
}

function showThanks(r) {
  setView('thanks');
  clearPickLayers();
  toast('Ocorrência enviada para aprovação.');
  fill(
    side,
    h(
      'div',
      { class: 'thanks' },
      h('h2', {}, 'Obrigado!'),
      h('p', { class: 'lead' }, r.duplicate ? 'Já tínhamos recebido este reporte. Pode acompanhá-lo aqui.' : 'Recebemos o seu reporte. Um membro da AMPT vai revê-lo em breve.'),
      r.ref ? h('p', {}, h('span', { class: 'ref' }, r.ref)) : null,
      r.token
        ? h(
            'div',
            { class: 'box' },
            h('h3', {}, 'Acompanhe o seu reporte'),
            h('p', { class: 'small', style: { margin: '0 0 8px' } }, 'Guardámo-lo em "Os meus reportes" neste dispositivo. Guarde também o link, para o abrir noutro lado.'),
            h(
              'div',
              { class: 'actions', style: { margin: 0 } },
              h('button', { type: 'button', class: 'btn btn-ocean btn-small', onclick: () => showTrack(r.token) }, 'Ver estado'),
              h('button', { type: 'button', class: 'btn btn-small', onclick: () => copyLink(`?acompanhar=${r.token}`) }, icon('link', 16), 'Copiar link'),
            ),
          )
        : null,
      h('div', { class: 'actions' }, h('button', { class: 'btn btn-primary', onclick: () => openForm() }, 'Reportar outro problema'), h('button', { class: 'btn btn-ghost', onclick: render }, 'Ver o mapa')),
    ),
  );
}

// ================= Acompanhamento =================
async function showTrack(token) {
  setView('track');
  clearPickLayers();
  setUrl(`acompanhar=${token}`);
  fill(side, h('p', { class: 'muted' }, 'A carregar…'));
  let tk;
  try {
    tk = await api(`api/track/${token}`);
  } catch (e) {
    return fill(side, h('button', { class: 'btn btn-back', onclick: render }, icon('back', 18), 'Voltar ao mapa'), alertBox(e.message));
  }
  const saved = myReports().some((m) => m.token === token);
  fill(
    side,
    h('button', { class: 'btn btn-back', onclick: render }, icon('back', 18), 'Voltar ao mapa'),
    h('p', { class: 'eyebrow' }, tk.ref),
    h('h2', { class: 'detail-title' }, withNums(tk.title)),
    h('div', { class: 'chips' }, h('span', { class: 'chip chip-cat', style: { '--c': categoryColor(state.cfg, tk.category) } }, icon(tk.category, 15), tk.category), tk.campaign ? h('span', { class: 'chip' }, icon('storm', 14), tk.campaign) : null),
    timeline(tk),
    tk.confirmations || tk.upvotes ? h('p', { class: 'small' }, t('{c} pessoa(s) também viram, {u} deram prioridade.', { c: tk.confirmations, u: tk.upvotes })) : null,
    h(
      'div',
      { class: 'actions' },
      tk.publicId ? h('button', { type: 'button', class: 'btn btn-ocean', onclick: () => { const r = state.rows.find((x) => x.id === tk.publicId); if (r) showDetail(r); } }, 'Ver no mapa') : null,
      saved
        ? null
        : h('button', { type: 'button', class: 'btn', onclick: () => { addMyReport({ token, ref: tk.ref, title: tk.title, at: tk.createdAt }); toast('Guardado em "Os meus reportes".'); showTrack(token); } }, 'Guardar neste dispositivo'),
      h('button', { type: 'button', class: 'btn', onclick: () => copyLink(`?acompanhar=${token}`) }, icon('link', 16), 'Copiar link'),
    ),
    tk.emailUpdates
      ? h(
          'p',
          { class: 'small muted' },
          'Está a receber avisos por email. ',
          h('button', { type: 'button', class: 'btn-link', onclick: async () => { await api(`api/track/${token}/stop`, { method: 'POST', body: {} }); toast('Deixou de receber emails sobre este reporte.'); showTrack(token); } }, 'Deixar de receber emails'),
        )
      : null,
  );
}

// ================= Seguir uma zona =================
function openFollow() {
  setView('follow');
  clearPickLayers();
  setUrl('seguir');
  state.follow = state.follow || { lat: null, lng: null, radius: 250, label: '', email: '', consent: false, website: '' };
  setFooter('Toque no mapa no centro da zona que quer seguir (por exemplo, a sua casa).');
  renderFollow();
  if (state.follow.lat != null) setFollowPoint(state.follow.lat, state.follow.lng);
}

function setFollowPoint(lat, lng, { center = false } = {}) {
  if (!state.m.isInside(lat, lng)) return setFooter(outsideMessage(), 'error');
  Object.assign(state.follow, { lat, lng });
  state.followLayer?.remove();
  state.followLayer = L.layerGroup([radiusCircle([lat, lng], state.follow.radius), pickMarker([lat, lng])]).addTo(state.m.map);
  if (center) state.m.map.setView([lat, lng], 16);
  setFooter('Zona marcada. Pode ajustar tocando noutro ponto.', 'ok');
  const loc = document.getElementById('follow-loc');
  if (loc) loc.value = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

function renderFollow() {
  const f = state.follow;
  const bind = (k) => (e) => {
    f[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  };
  let proof = null;
  const captcha = captchaWidget((x) => {
    proof = x;
  });
  const err = h('div', {});
  const send = async (ev) => {
    ev.preventDefault();
    const miss = f.lat == null ? 'Toque no mapa para escolher a zona.' : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim()) ? 'Indique um email válido.' : !f.consent ? 'Confirme que leu a informação sobre privacidade.' : !proof ? 'Marque a caixa "Não sou um robô" e aguarde a verificação.' : '';
    if (miss) return fill(err, alertBox(miss));
    try {
      await api('api/subscriptions', { method: 'POST', body: { email: f.email.trim(), label: f.label, latitude: f.lat, longitude: f.lng, radius: f.radius, consent: true, website: f.website, altcha: proof } });
      const email = f.email.trim();
      state.follow = null;
      clearPickLayers();
      fill(
        side,
        h('div', { class: 'thanks' }, h('h2', {}, 'Falta confirmar'), h('p', { class: 'lead' }, t('Enviámos um email para {email}. Abra o link desse email para começar a receber avisos.', { email })), h('div', { class: 'actions' }, h('button', { class: 'btn btn-back', onclick: render }, icon('back', 18), 'Voltar ao mapa'))),
      );
    } catch (e2) {
      proof = null;
      resetCaptcha(captcha);
      fill(err, alertBox(e2.message));
    }
  };
  fill(
    side,
    h(
      'form',
      { class: 'form', onsubmit: send, novalidate: true },
      h('button', { type: 'button', class: 'btn btn-back', onclick: render }, icon('back', 18), 'Voltar ao mapa'),
      h('h1', { class: 'hero', style: { marginBottom: 0 } }, 'Seguir uma zona'),
      h('p', { class: 'lead' }, 'Receba um email quando for publicada uma ocorrência perto de sua casa, mesmo quando não está na Tocha.'),
      field('Centro da zona', h('div', { class: 'loc' }, h('input', { id: 'follow-loc', readonly: true, value: f.lat != null ? `${f.lat.toFixed(5)}, ${f.lng.toFixed(5)}` : '', placeholder: 'Toque no mapa' }), h('button', { type: 'button', class: 'btn btn-ocean', onclick: useGps }, 'Usar GPS'))),
      segmented({
        label: 'Avisar num raio de',
        scroll: false,
        value: String(f.radius),
        options: [100, 250, 500, 1000].map((m) => ({ value: String(m), label: m < 1000 ? `${m} m` : '1 km' })),
        onChange: (v) => {
          f.radius = Number(v);
          if (f.lat != null) setFollowPoint(f.lat, f.lng);
        },
      }).root,
      field('Nome da zona (opcional)', h('input', { value: f.label, maxlength: 60, placeholder: 'Ex.: A minha casa, Rua do Norte', oninput: bind('label') })),
      field('Email', h('input', { type: 'email', value: f.email, maxlength: 200, autocomplete: 'email', oninput: bind('email') }), 'Vai receber um email para confirmar. Pode cancelar a qualquer momento.'),
      h('div', { class: 'hp', 'aria-hidden': 'true' }, h('label', {}, 'Website', h('input', { tabindex: '-1', autocomplete: 'off', oninput: bind('website') }))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.consent, onchange: bind('consent') }), h('span', {}, 'Li a ', h('a', { href: 'privacidade.html', target: '_blank' }, 'informação sobre privacidade'), '.')),
      captcha,
      err,
      h('button', { type: 'submit', class: 'btn btn-primary btn-block' }, 'Seguir esta zona'),
    ),
  );
}

async function subscriptionAction(token, action) {
  setView('track');
  fill(side, h('p', { class: 'muted' }, 'Um momento…'));
  try {
    if (action === 'cancelar') {
      await api(`api/subscriptions/${token}/cancel`, { method: 'POST', body: {} });
      fill(side, h('div', { class: 'thanks' }, h('h2', {}, 'Cancelado'), h('p', { class: 'lead' }, 'Deixou de seguir esta zona. Não vai receber mais emails sobre ela.'), h('button', { class: 'btn btn-ghost', onclick: render }, 'Ver o mapa')));
    } else {
      const s = await api(`api/subscriptions/${token}/confirm`, { method: 'POST', body: {} });
      state.followLayer = L.layerGroup([radiusCircle([s.latitude, s.longitude], s.radius), pickMarker([s.latitude, s.longitude])]).addTo(state.m.map);
      state.m.map.setView([s.latitude, s.longitude], 16);
      fill(side, h('div', { class: 'thanks' }, h('h2', {}, 'Confirmado'), h('p', { class: 'lead' }, t('Vai receber um email quando for publicada uma ocorrência a menos de {r} m de {place}.', { r: s.radius, place: s.label || t('este ponto') })), h('button', { class: 'btn btn-ghost', onclick: render }, 'Ver o mapa')));
    }
  } catch (e) {
    fill(side, alertBox(e.message), h('button', { class: 'btn btn-ghost', onclick: render }, 'Ver o mapa'));
  }
  setUrl('');
}
