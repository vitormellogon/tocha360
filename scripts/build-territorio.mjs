// Gera public/data/territorio.geojson para a demonstração "Cantanhede 360":
// as freguesias do concelho de Cantanhede, o limite do concelho e uma margem de 2 km à volta.
//
// Fonte: limites administrativos do OpenStreetMap (© contribuidores OSM, ODbL),
// que em Portugal derivam da CAOP (Direção-Geral do Território).
//
// Uso:
//   node scripts/build-territorio.mjs                 # descarrega do Overpass
//   node scripts/build-territorio.mjs geom.json       # usa um ficheiro já descarregado (out geom)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import buffer from '@turf/buffer';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'public', 'data', 'territorio.geojson');
// Área do Tocha 360: a freguesia da Tocha + margem (usada pelo servidor e pelo mapa).
const OUT_AREA = path.join(root, 'server', 'data', 'tocha360-area.json');
const AREA_FREGUESIA = 'Tocha';
const AREA_MARGEM_KM = 2;
const MUNICIPIO = 'Cantanhede';
const TOLERANCE = 0.00012; // ~12 m: simplificação dos contornos
const MARGEM_KM = 2; // margem para além do limite do concelho
const MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];

async function overpass(query) {
  for (const url of MIRRORS) {
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'User-Agent': 'tocha360-territorio/1.0', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(query),
        signal: AbortSignal.timeout(300000),
      });
      const text = await r.text();
      if (text.startsWith('{')) return JSON.parse(text);
      console.warn(`${url}: resposta inválida (${text.slice(0, 80).replace(/\s+/g, ' ')}…)`);
    } catch (e) {
      console.warn(`${url}: ${e.message}`);
    }
  }
  throw new Error('Nenhum servidor Overpass respondeu. Tente mais tarde ou passe um ficheiro.');
}

async function download() {
  const q = `[out:json][timeout:240];
rel["boundary"="administrative"]["admin_level"="7"]["name"="${MUNICIPIO}"]->.m;
way(r.m)->.mw;
rel(bw.mw)["boundary"="administrative"]["admin_level"="8"]->.touch;
.m map_to_area->.ma;
rel(area.ma)["boundary"="administrative"]["admin_level"="8"]->.inner;
(.touch;.inner;.m;);
out geom;`;
  return overpass(q);
}

// ---------- Geometria ----------
const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

function assembleRings(ways) {
  const pool = ways.map((w) => w.map((p) => [p.lon, p.lat]));
  const rings = [];
  while (pool.length) {
    let ring = pool.shift();
    let guard = 0;
    while (!same(ring[0], ring[ring.length - 1]) && guard++ < 10000) {
      const end = ring[ring.length - 1];
      const i = pool.findIndex((w) => same(w[0], end) || same(w[w.length - 1], end));
      if (i < 0) break;
      let w = pool.splice(i, 1)[0];
      if (!same(w[0], end)) w = w.slice().reverse();
      ring = ring.concat(w.slice(1));
    }
    if (!same(ring[0], ring[ring.length - 1])) ring.push(ring[0]);
    if (ring.length >= 4) rings.push(ring);
  }
  return rings;
}

function simplify(points, tol) {
  if (points.length <= 4) return points;
  const sq = tol * tol;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let max = 0;
    let idx = -1;
    const [x1, y1] = points[a];
    const [x2, y2] = points[b];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const [x, y] = points[i];
      let t = len ? ((x - x1) * dx + (y - y1) * dy) / len : 0;
      t = Math.max(0, Math.min(1, t));
      const ex = x1 + t * dx - x;
      const ey = y1 + t * dy - y;
      const d = ex * ex + ey * ey;
      if (d > max) {
        max = d;
        idx = i;
      }
    }
    if (max > sq && idx > 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  const out = points.filter((_, i) => keep[i]).map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)]);
  return out.length >= 4 ? out : points;
}

function ringArea(r) {
  let s = 0;
  for (let i = 0; i < r.length - 1; i++) s += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
  return s / 2;
}

function inRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function toMultiPolygon(rel) {
  const outer = assembleRings(rel.members.filter((m) => m.type === 'way' && m.role !== 'inner' && m.geometry).map((m) => m.geometry));
  const inner = assembleRings(rel.members.filter((m) => m.type === 'way' && m.role === 'inner' && m.geometry).map((m) => m.geometry));
  const polys = outer.map((o) => [o]);
  for (const h of inner) {
    const owner = polys.find((p) => inRing(h[0], p[0]));
    if (owner) owner.push(h);
  }
  return polys.map((p) => p.map((r) => simplify(r, TOLERANCE)));
}

// "Ponto interior" para o rótulo: centro do maior anel, corrigido para dentro do polígono.
function labelPoint(mp) {
  const ring = mp.map((p) => p[0]).sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)))[0];
  let cx = 0;
  let cy = 0;
  let a = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const f = ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
    cx += (ring[i][0] + ring[i + 1][0]) * f;
    cy += (ring[i][1] + ring[i + 1][1]) * f;
    a += f;
  }
  let c = [cx / (3 * a), cy / (3 * a)];
  if (!inRing(c, ring)) {
    // procura numa grelha o ponto interior mais próximo do centróide
    const xs = ring.map((p) => p[0]);
    const ys = ring.map((p) => p[1]);
    let best = null;
    for (let i = 1; i < 30; i++)
      for (let j = 1; j < 30; j++) {
        const p = [Math.min(...xs) + ((Math.max(...xs) - Math.min(...xs)) * i) / 30, Math.min(...ys) + ((Math.max(...ys) - Math.min(...ys)) * j) / 30];
        if (inRing(p, ring)) {
          const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2;
          if (!best || d < best.d) best = { p, d };
        }
      }
    if (best) c = best.p;
  }
  return [+c[1].toFixed(5), +c[0].toFixed(5)]; // [lat, lng]
}

const slug = (s) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// ---------- Principal ----------
const data = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) : await download();
const rels = data.elements.filter((e) => e.type === 'relation' && e.members);
const munis = rels.filter((r) => r.tags.admin_level === '7').map((r) => ({ name: r.tags.name, mp: toMultiPolygon(r) }));
const fregs = rels.filter((r) => r.tags.admin_level === '8');
if (!munis.find((m) => m.name === MUNICIPIO)) throw new Error(`Concelho ${MUNICIPIO} não encontrado nos dados.`);

const features = [];
for (const r of fregs) {
  const mp = toMultiPolygon(r);
  if (!mp.length) continue;
  const label = labelPoint(mp);
  const pt = [label[1], label[0]];
  const muni = munis.find((m) => m.mp.some((p) => inRing(pt, p[0]) && !p.slice(1).some((h) => inRing(pt, h))));
  const municipio = muni?.name || r.tags['is_in:municipality'] || '?';
  if (municipio !== MUNICIPIO) continue; // só as freguesias do concelho
  features.push({
    type: 'Feature',
    properties: {
      id: slug(`${municipio}-${r.tags.name}`),
      name: r.tags.name,
      municipio,
      grupo: municipio === MUNICIPIO ? 'concelho' : 'vizinha',
      label,
      osm: r.id,
    },
    geometry: { type: 'MultiPolygon', coordinates: mp },
  });
}
features.sort((a, b) => (a.properties.grupo === b.properties.grupo ? 0 : a.properties.grupo === 'concelho' ? -1 : 1) || a.properties.municipio.localeCompare(b.properties.municipio, 'pt') || a.properties.name.localeCompare(b.properties.name, 'pt'));

const cant = munis.find((m) => m.name === MUNICIPIO);
features.push({
  type: 'Feature',
  properties: { id: 'concelho-' + slug(MUNICIPIO), name: MUNICIPIO, grupo: 'limite-concelho' },
  geometry: { type: 'MultiPolygon', coordinates: cant.mp },
});

// Margem de 2 km à volta do concelho (a área aceite inclui o concelho e esta faixa).
const buf = buffer({ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: cant.mp } }, MARGEM_KM, { units: 'kilometers', steps: 16 });
const bufMp = buf.geometry.type === 'Polygon' ? [buf.geometry.coordinates] : buf.geometry.coordinates;
features.push({
  type: 'Feature',
  properties: { id: 'margem-' + slug(MUNICIPIO), name: `Margem de ${MARGEM_KM} km`, grupo: 'margem', km: MARGEM_KM },
  geometry: { type: 'MultiPolygon', coordinates: bufMp.map((p) => p.map((r) => simplify(r, TOLERANCE * 2))) },
});

const fc = {
  type: 'FeatureCollection',
  properties: {
    fonte: 'Limites administrativos © contribuidores OpenStreetMap (ODbL), derivados da CAOP/DGT',
    gerado: new Date().toISOString().slice(0, 10),
  },
  features,
};
// ---------- Área do Tocha 360 ----------
const tocha = features.find((f) => f.properties.grupo === 'concelho' && f.properties.name === AREA_FREGUESIA);
if (!tocha) throw new Error(`Freguesia ${AREA_FREGUESIA} não encontrada.`);
const tb = buffer(tocha, AREA_MARGEM_KM, { units: 'kilometers', steps: 16 });
const tbMp = tb.geometry.type === 'Polygon' ? [tb.geometry.coordinates] : tb.geometry.coordinates;
const area = {
  fonte: 'Limites © contribuidores OpenStreetMap (ODbL), derivados da CAOP/DGT',
  gerado: new Date().toISOString().slice(0, 10),
  freguesia: AREA_FREGUESIA,
  municipio: MUNICIPIO,
  margemKm: AREA_MARGEM_KM,
  // MultiPolygon [lng, lat]
  freguesiaCoords: tocha.geometry.coordinates,
  areaCoords: tbMp.map((p) => p.map((r) => simplify(r, TOLERANCE))),
};
fs.mkdirSync(path.dirname(OUT_AREA), { recursive: true });
fs.writeFileSync(OUT_AREA, JSON.stringify(area));
console.log(`→ ${path.relative(root, OUT_AREA)}: ${AREA_FREGUESIA} + ${AREA_MARGEM_KM} km (${(fs.statSync(OUT_AREA).size / 1024).toFixed(0)} KB)`);

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(fc));
const c = features.filter((f) => f.properties.grupo === 'concelho');
console.log(`${c.length} freguesias de ${MUNICIPIO}: ${c.map((f) => f.properties.name).join(', ')}`);
console.log(`+ limite do concelho e margem de ${MARGEM_KM} km`);
console.log(`→ ${path.relative(root, OUT)} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
