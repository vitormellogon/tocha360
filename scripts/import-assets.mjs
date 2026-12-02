// Importa um ficheiro de equipamentos (CSV ou GeoJSON) sem passar pelo painel.
// Uso: node --env-file=.env scripts/import-assets.mjs <tipo> <ficheiro>   (ex.: candeeiro postes.csv)
import fs from 'node:fs';
import { importAssets } from '../server/features.js';
import { ASSET_IDS } from '../server/assets.js';

const [kind, file] = process.argv.slice(2);
if (!ASSET_IDS.includes(kind) || !file) {
  console.error(`Uso: node --env-file=.env scripts/import-assets.mjs <${ASSET_IDS.join('|')}> <ficheiro>`);
  process.exit(1);
}
const r = importAssets(kind, fs.readFileSync(file, 'utf8'), 'linha de comandos');
console.log(`Importados ${r.added}; ${r.outside} fora da área ou sem coordenadas; ${r.replaced} repetidos retirados.`);
