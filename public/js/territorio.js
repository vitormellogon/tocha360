/* global L */
// Demonstração "Cantanhede 360": o concelho de Cantanhede dividido por freguesia,
// com uma margem de 2 km para além do limite. Não está ligada à app: o Tocha 360
// continua limitado à freguesia da Tocha.
import { h, api, fill } from './ui.js';
import { picker } from './picker.js';
import { occurrenceMarker, pickMarker } from './map.js';

const side = document.getElementById('side');
const mapFoot = document.getElementById('mapfoot');

const TINTS = ['#e2b74d', '#4f9bd9', '#7fb77e', '#e08a5b', '#9b8bd1']; // cores alternadas das freguesias

const state = { cfg: null, geo: null, fregs: [], limite: null, margem: null, km: 2, selected: null, probe: null, occ: [] };

// ---------- Geometria ----------
function inRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inMulti = (pt, mp) => mp.some((poly) => inRing(pt, poly[0]) && !poly.slice(1).some((hole) => inRing(pt, hole)));

// Onde fica um ponto: numa freguesia, na margem de 2 km, ou fora.
function locatePoint(lat, lng) {
  const pt = [lng, lat];
  const f = state.fregs.find((x) => inMulti(pt, x.coords));
  if (f) return { zona: 'freguesia', f };
  if (state.margem && inMulti(pt, state.margem)) return { zona: 'margem' };
  return { zona: 'fora' };
}

function areaKm2(mp) {
  const lat0 = (mp[0][0][0][1] * Math.PI) / 180;
  const kx = 111.32 * Math.cos(lat0);
  const ky = 110.57;
  const ringArea = (r) => {
    let s = 0;
    for (let i = 0; i < r.length - 1; i++) s += r[i][0] * kx * (r[i + 1][1] * ky) - r[i + 1][0] * kx * (r[i][1] * ky);
    return Math.abs(s / 2);
  };
  return mp.reduce((t, poly) => t + ringArea(poly[0]) - poly.slice(1).reduce((a, hl) => a + ringArea(hl), 0), 0);
}

const fmtKm2 = (n) => n.toLocaleString('pt-PT', { maximumFractionDigits: 1 });
const toLatLngs = (mp) => mp.map((poly) => poly.map((ring) => ring.map(([x, y]) => [y, x])));
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- Arranque ----------
init().catch((e) => fill(side, h('p', { class: 'alert alert-error' }, e.message)));

async function init() {
  const [cfg, geo] = await Promise.all([api('api/config'), api('data/territorio.geojson')]);
  state.cfg = cfg;
  state.geo = geo;
  let tint = 0;
  for (const f of geo.features) {
    const p = f.properties;
    if (p.grupo === 'limite-concelho') state.limite = f.geometry.coordinates;
    else if (p.grupo === 'margem') {
      state.margem = f.geometry.coordinates;
      state.km = p.km;
    } else if (p.grupo === 'concelho') {
      state.fregs.push({ ...p, coords: f.geometry.coordinates, area: areaKm2(f.geometry.coordinates), color: TINTS[tint++ % TINTS.length] });
    }
  }
  try {
    state.occ = (await api('api/occurrences')).rows;
  } catch {
    state.occ = [];
  }
  for (const o of state.occ) o.freg = locatePoint(o.latitude, o.longitude).f?.id || null;
  buildMap();
  render();
}

// ---------- Mapa ----------
function buildMap() {
  const margemBounds = L.latLngBounds(toLatLngs(state.margem).flat(2));
  const map = L.map('map', { maxBounds: margemBounds.pad(0.2), maxBoundsViscosity: 1, zoomSnap: 0.5, minZoom: 9 });
  state.map = map;
  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · limites: CAOP/DGT via OSM',
  }).addTo(map);
  const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    attribution: 'Imagens: Esri, Maxar, Earthstar Geographics',
  });
  L.control.layers({ Mapa: osm, Satélite: sat }, null, { position: 'topright' }).addTo(map);

  // Fora da margem: escurecido.
  const outer = margemBounds.pad(3);
  L.polygon([[outer.getNorthWest(), outer.getNorthEast(), outer.getSouthEast(), outer.getSouthWest()], ...toLatLngs(state.margem).map((p) => p[0])], {
    stroke: false,
    fillColor: '#072848',
    fillOpacity: 0.32,
    interactive: false,
  }).addTo(map);
  // Margem de 2 km: linha tracejada.
  L.polygon(toLatLngs(state.margem), { color: '#072848', weight: 2, dashArray: '2 7', lineCap: 'round', fill: false, interactive: false }).addTo(map);

  state.fregLayer = L.layerGroup().addTo(map);
  state.polys = new Map();
  for (const f of state.fregs) {
    const poly = L.polygon(toLatLngs(f.coords), styleFor(f))
      .on('mouseover', () => poly.setStyle({ fillOpacity: styleFor(f).fillOpacity + 0.12 }))
      .on('mouseout', () => poly.setStyle(styleFor(f)))
      .addTo(state.fregLayer);
    state.polys.set(f.id, poly);
    L.marker(f.label, {
      interactive: false,
      icon: L.divIcon({ className: 'freg-label concelho', html: `<span>${escapeHtml(f.name)}</span>`, iconSize: null }),
    }).addTo(map);
  }
  L.polygon(toLatLngs(state.limite), { color: '#072848', weight: 3.2, fill: false, interactive: false }).addTo(map);

  const occLayer = L.layerGroup().addTo(map);
  for (const o of state.occ) occurrenceMarker(state.cfg, o).bindTooltip(o.title, { direction: 'top' }).addTo(occLayer);

  const fitAll = () => map.fitBounds(margemBounds, { padding: [8, 8] });
  fitAll();
  document.getElementById('btn-all').addEventListener('click', fitAll);
  map.on('zoomend', updateLabels);
  map.on('click', (e) => probe(e.latlng.lat, e.latlng.lng));
  new ResizeObserver(() => map.invalidateSize()).observe(document.getElementById('map'));
  updateLabels();
}

function styleFor(f) {
  const sel = state.selected === f.id;
  return { color: '#072848', weight: sel ? 3 : 1.2, opacity: sel ? 1 : 0.55, fillColor: f.color, fillOpacity: sel ? 0.38 : 0.14 };
}

function updateLabels() {
  state.map.getContainer().classList.toggle('labels-concelho', state.map.getZoom() >= 10.5);
}

function select(id, { zoom = true } = {}) {
  const prev = state.selected;
  state.selected = id || null;
  for (const fid of [prev, state.selected]) {
    const f = state.fregs.find((x) => x.id === fid);
    if (f) state.polys.get(fid)?.setStyle(styleFor(f));
  }
  if (state.selected) {
    const poly = state.polys.get(state.selected);
    poly?.bringToFront();
    if (zoom && poly) state.map.fitBounds(poly.getBounds(), { padding: [30, 30], maxZoom: 14 });
  }
  render();
}

function probe(lat, lng) {
  const r = locatePoint(lat, lng);
  state.probe = { lat, lng, ...r };
  state.probeMarker?.remove();
  state.probeMarker = pickMarker([lat, lng]).addTo(state.map);
  if (r.zona === 'freguesia') {
    setFooter(`Freguesia de ${r.f.name}`, 'ok');
    select(r.f.id, { zoom: false });
  } else {
    setFooter(r.zona === 'margem' ? `Margem de ${state.km} km: aceite` : 'Fora da área: seria recusado', r.zona === 'margem' ? 'ok' : 'error');
    render();
  }
}

function setFooter(text, kind) {
  mapFoot.replaceChildren(...(text ? [h('span', { class: kind ? `foot-${kind}` : null }, text)] : []));
}

// ---------- Painel ----------
function render() {
  const count = (id) => state.occ.filter((o) => o.freg === id).length;
  const totalArea = state.fregs.reduce((t, f) => t + f.area, 0);
  const margemArea = areaKm2(state.margem);

  const fregPicker = picker({
    label: 'Freguesia',
    searchable: true,
    placeholder: 'Escolha uma freguesia…',
    value: state.selected || '',
    options: state.fregs.map((f) => ({ value: f.id, label: f.name, color: f.color, count: count(f.id) || null })),
    onChange: (v) => select(v),
  });
  const sel = state.fregs.find((f) => f.id === state.selected);

  fill(
    side,
    h('p', { class: 'demo-flag' }, 'Demonstração · ainda não está em uso'),
    h('h1', { class: 'hero' }, 'Cantanhede 360'),
    h(
      'p',
      { class: 'lead' },
      `Uma ideia para o futuro: alargar o Tocha 360 a todo o concelho de Cantanhede, com ${state.fregs.length} freguesias (${fmtKm2(totalArea)} km²) e uma margem de ${state.km} km para além do limite. Para já, o Tocha 360 continua a cobrir só a freguesia da Tocha.`,
    ),
    h(
      'div',
      { class: 'stats' },
      h('div', {}, h('b', {}, state.fregs.length), h('small', {}, 'freguesias')),
      h('div', {}, h('b', {}, fmtKm2(totalArea)), h('small', {}, 'km² de concelho')),
      h('div', {}, h('b', {}, fmtKm2(margemArea)), h('small', {}, `km² com a margem`)),
    ),
    h('div', { class: 'filters' }, fregPicker.root),
    sel ? fregCard(sel, count(sel.id)) : h('p', { class: 'small muted', style: { marginTop: '14px' } }, 'Escolha uma freguesia, ou toque no mapa para ver se um reporte nesse ponto seria aceite e a que freguesia ficaria atribuído.'),
    state.probe ? probeCard(state.probe) : null,
    h('div', { class: 'list-head' }, h('h2', {}, 'Freguesias do concelho')),
    h(
      'div',
      { class: 'freg-list' },
      state.fregs.map((f) =>
        h(
          'button',
          { type: 'button', class: `freg-row${f.id === state.selected ? ' on' : ''}`, onclick: () => select(f.id) },
          h('span', { class: 'opt-dot', style: { background: f.color } }),
          h('span', { class: 'freg-name' }, f.name),
          h('span', { class: 'freg-meta' }, `${fmtKm2(f.area)} km²`),
          count(f.id) ? h('span', { class: 'seg-count' }, count(f.id)) : null,
        ),
      ),
    ),
    legend(),
    h('p', { class: 'small muted', style: { marginTop: '18px' } }, `Limites: ${state.geo.properties.fonte} (${state.geo.properties.gerado}). Áreas aproximadas.`),
  );
}

function fregCard(f, n) {
  return h(
    'div',
    { class: 'box freg-card', style: { '--c': f.color } },
    h('p', { class: 'eyebrow' }, 'Freguesia do concelho de Cantanhede'),
    h('h2', { class: 'detail-title' }, f.name),
    h(
      'div',
      { class: 'stats' },
      h('div', {}, h('b', {}, fmtKm2(f.area)), h('small', {}, 'km²')),
      h('div', {}, h('b', {}, n), h('small', {}, n === 1 ? 'ocorrência' : 'ocorrências')),
    ),
    h('p', { class: 'small muted' }, `Encaminhamento previsto: Junta de Freguesia de ${f.name} e Câmara Municipal de Cantanhede.`),
    h(
      'div',
      { class: 'actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => select(f.id) }, 'Centrar no mapa'),
      h('button', { type: 'button', class: 'btn-link', onclick: () => select(null, { zoom: false }) }, 'Limpar'),
    ),
  );
}

function probeCard(p) {
  const msg =
    p.zona === 'freguesia'
      ? `Seria aceite e atribuído à freguesia de ${p.f.name}.`
      : p.zona === 'margem'
        ? `Fica fora do concelho, mas dentro da margem de ${state.km} km: seria aceite, sem freguesia de Cantanhede atribuída.`
        : `Fica a mais de ${state.km} km do concelho: o reporte seria recusado.`;
  return h(
    'div',
    { class: `box probe probe-${p.zona}` },
    h('h3', {}, 'Ponto tocado no mapa'),
    h('p', { class: 'small', style: { margin: 0 } }, `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`),
    h('p', { style: { margin: '6px 0 0' } }, msg),
  );
}

function legend() {
  return h(
    'div',
    { class: 'legend' },
    h('h3', {}, 'Legenda'),
    h('p', {}, h('span', { class: 'lg lg-limite' }), 'Limite do concelho de Cantanhede'),
    h('p', {}, h('span', { class: 'lg lg-freg' }), 'Freguesia'),
    h('p', {}, h('span', { class: 'lg lg-margem' }), `Margem de ${state.km} km (reportes aceites)`),
    h('p', {}, h('span', { class: 'lg lg-fora' }), 'Fora da área'),
  );
}
