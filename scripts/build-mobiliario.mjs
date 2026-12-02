// Gera server/data/mobiliario-osm.json: equipamentos do OpenStreetMap dentro da área do Tocha 360
// (postes de iluminação, contentores, ecopontos, papeleiras, bancos, mesas, bebedouros).
// O servidor junta-os ao mapa no arranque. Uso: node scripts/build-mobiliario.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSET_KINDS } from '../server/assets.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const area = JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'tocha360-area.json'), 'utf8'));
const OUT = path.join(root, 'server', 'data', 'mobiliario-osm.json');
const MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];

let [s, w, n, e] = [90, 180, -90, -180];
for (const poly of area.areaCoords) for (const ring of poly) for (const [lng, lat] of ring) [s, w, n, e] = [Math.min(s, lat), Math.min(w, lng), Math.max(n, lat), Math.max(e, lng)];
const bbox = [s, w, n, e].map((v) => v.toFixed(5)).join(',');
const filters = ASSET_KINDS.map((k) => Object.entries(k.osm).map(([key, val]) => `node["${key}"="${val}"](${bbox});`).join('')).join('');
const query = `[out:json][timeout:120];(${filters});out;`;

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

let data = null;
for (const url of MIRRORS) {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'User-Agent': 'tocha360/1.0', 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(query), signal: AbortSignal.timeout(180000) });
    const t = await r.text();
    if (t.startsWith('{')) {
      data = JSON.parse(t);
      break;
    }
    console.warn(`${url}: ocupado`);
  } catch (err) {
    console.warn(`${url}: ${err.message}`);
  }
}
if (!data) throw new Error('Nenhum servidor Overpass respondeu. Tente mais tarde.');

const items = [];
for (const el of data.elements) {
  const kind = ASSET_KINDS.find((k) => Object.entries(k.osm).every(([key, val]) => el.tags?.[key] === val));
  if (!kind || !inside(el.lat, el.lon)) continue;
  items.push({ osm: String(el.id), kind: kind.id, lat: +el.lat.toFixed(6), lng: +el.lon.toFixed(6), ref: el.tags.ref || null });
}
fs.writeFileSync(OUT, JSON.stringify({ fonte: '© contribuidores OpenStreetMap (ODbL)', gerado: new Date().toISOString().slice(0, 10), items }));
const counts = {};
for (const i of items) counts[i.kind] = (counts[i.kind] || 0) + 1;
console.log(`${items.length} equipamentos →`, counts);
