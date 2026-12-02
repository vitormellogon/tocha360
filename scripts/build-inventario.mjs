// Gera server/data/mobiliario-ampt.json a partir do inventário no terreno da AMPT (pasta inventario/).
// O servidor junta-o ao mapa no arranque, tal como o OpenStreetMap e o Mapillary. Dentro da zona do
// levantamento, os equipamentos desses levantamentos automáticos são retirados (sem duplicados).
// Ficheiros aceites: KMZ/KML (ex.: exportado do Google My Maps), CSV com "latitude"/"longitude" ou
// "WKT" (POINT), ou GeoJSON de pontos. Para acrescentar um: põe-o em inventario/ e junta-o a FICHEIROS.
// Uso: node scripts/build-inventario.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { parseAssetFile, ASSET_IDS } from '../server/assets.js';

// "nomes": num KMZ, só entram os pontos com estes nomes (um " x" no fim marca avaria e é ignorado).
const FICHEIROS = [{ file: 'iluminacao-praia-da-tocha.kmz', kind: 'candeeiro', nomes: ['Bola', 'Luz 1', 'Luz 2', 'Luz 3', 'Projetor'] }];

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'server', 'data', 'mobiliario-ampt.json');

// Lê o doc.kml de dentro de um KMZ (um ZIP), sem dependências.
function kmlFromKmz(buf) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('KMZ inválido');
  let p = buf.readUInt32LE(eocd + 16);
  const total = buf.readUInt16LE(eocd + 10);
  for (let i = 0; i < total; i++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    if (name.toLowerCase().endsWith('.kml')) {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      return (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8');
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error('O KMZ não tem nenhum ficheiro .kml');
}

function pointsFromKml(kml, nomes) {
  const out = [];
  let skipped = 0;
  for (const [, pm] of kml.matchAll(/<Placemark[\s>]([\s\S]*?)<\/Placemark>/g)) {
    const name = (/<name>([\s\S]*?)<\/name>/.exec(pm)?.[1] || '').trim();
    const base = name.replace(/\s+x$/i, '').trim();
    const c = /<Point>[\s\S]*?<coordinates>\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)/.exec(pm);
    if (!c || (nomes && !nomes.includes(base))) {
      skipped++;
      continue;
    }
    out.push({ lng: Number(c[1]), lat: Number(c[2]), ref: null });
  }
  return { rows: out, skipped };
}

const items = [];
const seen = new Set();
for (const { file, kind, nomes } of FICHEIROS) {
  if (!ASSET_IDS.includes(kind)) throw new Error(`${file}: tipo desconhecido "${kind}"`);
  const full = path.join(root, 'inventario', file);
  const ext = path.extname(file).toLowerCase();
  let rows;
  let skipped = 0;
  if (ext === '.kmz' || ext === '.kml') ({ rows, skipped } = pointsFromKml(ext === '.kmz' ? kmlFromKmz(fs.readFileSync(full)) : fs.readFileSync(full, 'utf8'), nomes));
  else rows = parseAssetFile(fs.readFileSync(full, 'utf8'));
  let n = 0;
  for (const r of rows) {
    if (!Number.isFinite(r.lat) || !Number.isFinite(r.lng)) {
      skipped++;
      continue;
    }
    const lat = +r.lat.toFixed(7);
    const lng = +r.lng.toFixed(7);
    const id = `${kind}:${r.ref || `${lat},${lng}`}`;
    if (seen.has(id)) continue;
    seen.add(id);
    items.push({ ampt: id, kind, lat, lng, ref: r.ref || null });
    n++;
  }
  console.log(`${file}: ${n} ${kind}${skipped ? ` (${skipped} pontos de outro tipo ou sem coordenadas ignorados)` : ''}`);
}
fs.writeFileSync(OUT, JSON.stringify({ fonte: 'Levantamento no terreno da AMPT', gerado: new Date().toISOString().slice(0, 10), items }));
console.log(`${items.length} equipamentos → ${path.relative(root, OUT)}`);
