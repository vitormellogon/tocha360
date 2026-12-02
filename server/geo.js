// Área abrangida pelo Tocha 360: a freguesia da Tocha + uma margem de 2 km.
// Gerada por scripts/build-territorio.mjs a partir dos limites oficiais (CAOP via OpenStreetMap).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data', 'tocha360-area.json');
export const AREA = JSON.parse(fs.readFileSync(file, 'utf8'));

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inMultiPolygon(lng, lat, mp) {
  return mp.some((poly) => inRing(lng, lat, poly[0]) && !poly.slice(1).some((hole) => inRing(lng, lat, hole)));
}

/** Dentro da área do Tocha 360 (freguesia + margem)? */
export function insideArea(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return inMultiPolygon(lng, lat, AREA.areaCoords);
}

/** Dentro da própria freguesia (sem a margem)? */
export function insideFreguesia(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && inMultiPolygon(lng, lat, AREA.freguesiaCoords);
}

const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;
/** Distância em metros entre dois pontos. */
export function distanceM(lat1, lng1, lat2, lng2) {
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export const areaDescription =`na freguesia da ${AREA.freguesia} ou a menos de ${AREA.margemKm} km dela`;
