// Equipamentos mostrados no mapa SÓ quando a categoria correspondente está escolhida
// (no filtro da lista ou no tipo de problema do formulário). Ex.: Iluminação → candeeiros.
export const ASSET_KINDS = [
  { id: 'candeeiro', label: 'Candeeiro', category: 'Iluminação', title: 'Candeeiro apagado', color: '#ffd200', osm: { highway: 'street_lamp' }, mapillary: ['object--street-light'] },
  { id: 'contentor', label: 'Contentor do lixo', category: 'Resíduos e limpeza', title: 'Contentor cheio ou danificado', color: '#65a30d', osm: { amenity: 'waste_disposal' }, mapillary: ['object--trash-can'] },
  { id: 'ecoponto', label: 'Ecoponto', category: 'Resíduos e limpeza', title: 'Ecoponto cheio ou danificado', color: '#16a34a', osm: { amenity: 'recycling' } },
  { id: 'papeleira', label: 'Papeleira', category: 'Resíduos e limpeza', title: 'Papeleira cheia ou danificada', color: '#84cc16', osm: { amenity: 'waste_basket' } },
  { id: 'banco', label: 'Banco', category: 'Mobiliário urbano', title: 'Banco danificado', color: '#64748b', osm: { amenity: 'bench' }, mapillary: ['object--bench'] },
  { id: 'mesa', label: 'Mesa de piquenique', category: 'Mobiliário urbano', title: 'Mesa de piquenique danificada', color: '#78716c', osm: { leisure: 'picnic_table' } },
  { id: 'bebedouro', label: 'Bebedouro', category: 'Água e saneamento', title: 'Bebedouro avariado', color: '#1e40af', osm: { amenity: 'drinking_water' } },
];
export const ASSET_IDS = ASSET_KINDS.map((k) => k.id);
export const assetKind = (id) => ASSET_KINDS.find((k) => k.id === id) || null;

// Lê um ficheiro CSV (colunas latitude/longitude e, opcionalmente, ref) ou GeoJSON de pontos.
export function parseAssetFile(text) {
  const t = String(text || '').trim();
  if (t.startsWith('{')) {
    const g = JSON.parse(t);
    return (g.features || [])
      .filter((f) => f.geometry?.type === 'Point')
      .map((f) => ({ lng: Number(f.geometry.coordinates[0]), lat: Number(f.geometry.coordinates[1]), ref: f.properties?.ref ?? f.properties?.id ?? f.properties?.numero ?? null }));
  }
  const lines = t.split(/\r?\n/).filter((l) => l.trim());
  const sep = (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ';' : ',';
  const head = lines[0].split(sep).map((h) => h.trim().toLowerCase().replace(/^"|"$/g, ''));
  const col = (...names) => head.findIndex((h) => names.includes(h));
  const iLat = col('lat', 'latitude', 'y');
  const iLng = col('lng', 'lon', 'long', 'longitude', 'x');
  const iWkt = col('wkt', 'geometry', 'geometria', 'geom'); // ex.: POINT (-8.84 40.33), exportado do QGIS ou Google My Maps
  const iRef = col('ref', 'id', 'numero', 'número', 'nº', 'n', 'codigo', 'código');
  if ((iLat < 0 || iLng < 0) && iWkt < 0) throw new Error('O ficheiro tem de ter colunas "latitude" e "longitude" (ou uma coluna "WKT" com POINT).');
  return lines.slice(1).map((l) => {
    const c = l.split(sep).map((x) => x.trim().replace(/^"|"$/g, ''));
    const ref = iRef >= 0 ? c[iRef] || null : null;
    if (iLat >= 0 && iLng >= 0) return { lat: Number(c[iLat].replace(',', '.')), lng: Number(c[iLng].replace(',', '.')), ref };
    const m = /POINT\s*Z?\s*\(\s*(-?[\d.]+)\s+(-?[\d.]+)/i.exec(c[iWkt] || '');
    return { lng: m ? Number(m[1]) : NaN, lat: m ? Number(m[2]) : NaN, ref };
  });
}
