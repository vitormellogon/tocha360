/* global L */
// Mapa OpenStreetMap limitado à área do Tocha 360: a freguesia da Tocha + uma margem de 2 km.
import { iconMarkup } from './icons.js';

const toLatLngs = (mp) => mp.map((poly) => poly.map((ring) => ring.map(([x, y]) => [y, x])));

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inMulti = (lng, lat, mp) => mp.some((poly) => inRing(lng, lat, poly[0]) && !poly.slice(1).some((hl) => inRing(lng, lat, hl)));

export function createMap(el, cfg, { initialZoom = 'freguesia' } = {}) {
  const center = [cfg.center.lat, cfg.center.lng];
  const areaLL = toLatLngs(cfg.area.areaCoords);
  const area = L.latLngBounds(areaLL.flat(2));
  const limit = area.pad(0.06);

  const map = L.map(el, { maxBounds: limit, maxBoundsViscosity: 1.0, zoomSnap: 0.5 });

  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    attribution: 'Imagens: Esri, Maxar, Earthstar Geographics',
  });
  L.control.layers({ Mapa: osm, Satélite: sat }, null, { position: 'topright' }).addTo(map);
  L.control.scale({ imperial: false }).addTo(map);

  // Escurece tudo o que fica fora da área abrangida.
  const outer = limit.pad(2);
  L.polygon([[outer.getNorthWest(), outer.getNorthEast(), outer.getSouthEast(), outer.getSouthWest()], ...areaLL.map((p) => p[0])], {
    stroke: false,
    fillColor: '#072848',
    fillOpacity: 0.3,
    interactive: false,
  }).addTo(map);
  // Margem de 2 km (tracejado) e limite da freguesia da Tocha (linha contínua).
  L.polygon(areaLL, { color: '#072848', weight: 2, dashArray: '2 7', lineCap: 'round', fill: false, interactive: false }).addTo(map);
  L.polygon(toLatLngs(cfg.area.freguesiaCoords), { color: '#072848', weight: 2.4, opacity: 0.7, fill: false, interactive: false }).addTo(map);

  // Permite afastar até se ver toda a área, mas não mais do que isso.
  const fitMinZoom = () => map.setMinZoom(Math.max(9, Math.floor(map.getBoundsZoom(limit, false) * 2) / 2));
  // Abre a mostrar toda a freguesia da Tocha (ou um zoom fixo, se pedido).
  const freguesia = L.latLngBounds(toLatLngs(cfg.area.freguesiaCoords).flat(2));
  if (initialZoom === 'freguesia') map.fitBounds(freguesia, { padding: [12, 12] });
  else map.setView(center, initialZoom);
  fitMinZoom();
  new ResizeObserver(() => {
    map.invalidateSize();
    fitMinZoom();
  }).observe(el);

  const isInside = (lat, lng) => inMulti(lng, lat, cfg.area.areaCoords);

  return {
    map,
    center,
    isInside,
    showArea: () => map.fitBounds(area),
    showFreguesia: () => map.fitBounds(freguesia, { padding: [12, 12] }),
  };
}

export function categoryColor(cfg, name) {
  return cfg.categories.find((c) => c.name === name)?.color || '#555';
}

// Pino com o ícone da categoria. Por aprovar: contorno tracejado; rejeitada: cinzento.
export function occurrenceMarker(cfg, o, { pending = false, rejected = false } = {}) {
  const color = rejected ? '#9ca3af' : categoryColor(cfg, o.category);
  const cls = `pin${pending ? ' pin-pending' : ''}${rejected ? ' pin-rejected' : ''}`;
  return L.marker([o.latitude, o.longitude], {
    icon: L.divIcon({
      className: 'pin-wrap',
      html: `<span class="${cls}" style="--c:${color}"><span class="pin-ic">${iconMarkup(o.category, 16)}</span></span>`,
      iconSize: [34, 40],
      iconAnchor: [17, 38],
      tooltipAnchor: [0, -34],
    }),
    riseOnHover: true,
    alt: `${o.category}: ${o.title}`,
  });
}

export function pickMarker(latlng) {
  return L.circleMarker(latlng, { radius: 11, color: '#072848', weight: 3, fillColor: '#E2B74D', fillOpacity: 1 });
}

export function locate() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Este dispositivo não tem GPS disponível no navegador.'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) =>
        reject(
          new Error(
            e.code === 1
              ? 'Sem permissão para usar a localização. Autorize o GPS ou toque no mapa.'
              : 'GPS indisponível. Toque no mapa para marcar o local.',
          ),
        ),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
  });
}

// Pino genérico com ícone (avisos, pontos de fotografia).
export function iconPin(latlng, iconName, color, { cls = '', title = '' } = {}) {
  return L.marker(latlng, {
    icon: L.divIcon({
      className: 'pin-wrap',
      html: `<span class="pin ${cls}" style="--c:${color}"><span class="pin-ic">${iconMarkup(iconName, 16)}</span></span>`,
      iconSize: [34, 40],
      iconAnchor: [17, 38],
      tooltipAnchor: [0, -34],
    }),
    riseOnHover: true,
    alt: title,
  });
}

export function radiusCircle(latlng, m) {
  return L.circle(latlng, { radius: m, color: '#006dc8', weight: 2, fillColor: '#006dc8', fillOpacity: 0.12, interactive: false });
}

// Equipamento no mapa (só os da categoria escolhida): marcador quadrado com ícone.
export function assetMarker(a, kind) {
  const ic = { candeeiro: 'bulb', contentor: 'Resíduos e limpeza', ecoponto: 'Resíduos e limpeza', papeleira: 'Resíduos e limpeza', banco: 'Mobiliário urbano', mesa: 'Mobiliário urbano', bebedouro: 'Água e saneamento' }[a.kind] || 'pin';
  return L.marker([a.lat, a.lng], {
    icon: L.divIcon({
      className: 'asset-wrap',
      html: `<span class="asset asset-${a.kind}" style="--c:${kind?.color || '#ffd200'}">${iconMarkup(ic, 15)}</span>`,
      iconSize: [26, 30],
      iconAnchor: [13, 29],
      tooltipAnchor: [0, -26],
    }),
    alt: kind?.label || a.kind,
  });
}
