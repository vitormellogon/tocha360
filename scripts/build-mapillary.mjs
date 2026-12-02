// Gera server/data/mobiliario-mapillary.json: candeeiros, contentores e bancos que o Mapillary
// detetou automaticamente nas fotografias de rua, dentro da área do Tocha 360. Completa o
// OpenStreetMap, que está incompleto. O servidor junta-os ao mapa no arranque.
// Precisa do token de cliente do Mapillary (MLY|…) em MAPILLARY_TOKEN.
// Uso: node --env-file=.env scripts/build-mapillary.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSET_KINDS } from '../server/assets.js';

const TOKEN = process.env.MAPILLARY_TOKEN;
if (!TOKEN?.startsWith('MLY|')) throw new Error('Defina MAPILLARY_TOKEN (token de cliente do Mapillary, começa por MLY|).');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const area = JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'tocha360-area.json'), 'utf8'));
const OSM_FILE = path.join(root, 'server', 'data', 'mobiliario-osm.json');
const OUT = path.join(root, 'server', 'data', 'mobiliario-mapillary.json');

const classes = new Map();
for (const k of ASSET_KINDS) for (const v of k.mapillary || []) classes.set(v, k.id);
const LIMIT = 2000;
const STEP = 0.02; // graus; células com resultados a mais são divididas em quatro
const DEDUP_M = 8; // um equipamento a menos de 8 m de outro igual do OSM é o mesmo

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inside = (lat, lng) => area.areaCoords.some((p) => inRing(lng, lat, p[0]) && !p.slice(1).some((h) => inRing(lng, lat, h)));
const distM = (a, b) => {
  const dy = (a.lat - b.lat) * 111320;
  const dx = (a.lng - b.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dx, dy);
};

let [s, w, n, e] = [90, 180, -90, -180];
for (const poly of area.areaCoords) for (const ring of poly) for (const [lng, lat] of ring) [s, w, n, e] = [Math.min(s, lat), Math.min(w, lng), Math.max(n, lat), Math.max(e, lng)];

async function fetchCell(w0, s0, e0, n0, depth = 0) {
  const url = new URL('https://graph.mapillary.com/map_features');
  url.search = new URLSearchParams({
    access_token: TOKEN,
    fields: 'id,object_value,geometry,last_seen_at',
    bbox: [w0, s0, e0, n0].map((v) => v.toFixed(6)).join(','),
    object_values: [...classes.keys()].join(','),
    limit: String(LIMIT),
  });
  let j;
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { signal: AbortSignal.timeout(60000) });
    j = await r.json().catch(() => null);
    if (r.ok && j?.data) break;
    if (attempt >= 3) throw new Error(`Mapillary respondeu ${r.status}: ${JSON.stringify(j?.error?.message || j).slice(0, 200)}`);
    await new Promise((res) => setTimeout(res, 2000 * (attempt + 1)));
  }
  if (j.data.length < LIMIT || depth >= 4) return j.data;
  const mx = (w0 + e0) / 2;
  const my = (s0 + n0) / 2;
  const parts = [];
  for (const [a, b, c, d] of [[w0, s0, mx, my], [mx, s0, e0, my], [w0, my, mx, n0], [mx, my, e0, n0]]) parts.push(...(await fetchCell(a, b, c, d, depth + 1)));
  return parts;
}

const found = new Map();
let cells = 0;
for (let lat = s; lat < n; lat += STEP) {
  for (let lng = w; lng < e; lng += STEP) {
    for (const f of await fetchCell(lng, lat, Math.min(lng + STEP, e), Math.min(lat + STEP, n))) found.set(f.id, f);
    cells++;
  }
}

const osm = fs.existsSync(OSM_FILE) ? JSON.parse(fs.readFileSync(OSM_FILE, 'utf8')).items : [];
const items = [];
let outside = 0;
let duplicates = 0;
for (const f of found.values()) {
  const kind = classes.get(f.object_value);
  const [lng, lat] = f.geometry?.coordinates || [];
  if (!kind || !Number.isFinite(lat)) continue;
  if (!inside(lat, lng)) {
    outside++;
    continue;
  }
  const p = { lat, lng };
  if (osm.some((o) => o.kind === kind && distM(o, p) < DEDUP_M)) {
    duplicates++;
    continue;
  }
  items.push({ mapillary: String(f.id), kind, lat: +lat.toFixed(6), lng: +lng.toFixed(6), visto: f.last_seen_at ? new Date(f.last_seen_at).toISOString().slice(0, 10) : null });
}
items.sort((a, b) => a.kind.localeCompare(b.kind) || a.lat - b.lat);

fs.writeFileSync(OUT, JSON.stringify({ fonte: '© Mapillary (CC BY-SA 4.0), deteção automática', gerado: new Date().toISOString().slice(0, 10), items }));
const counts = {};
for (const i of items) counts[i.kind] = (counts[i.kind] || 0) + 1;
console.log(`${cells} células, ${found.size} deteções; ${outside} fora da área, ${duplicates} já no OSM.`);
console.log(`${items.length} equipamentos novos →`, counts);
