// Cópia de segurança consistente da base de dados + fotografias.
// Uso: npm run backup   (cria data/backups/AAAA-MM-DD/)
// Copie depois essa pasta para fora do servidor (ex.: outro disco, S3 na UE).
import fs from 'node:fs';
import path from 'node:path';
import { backup } from 'node:sqlite';
import { db } from '../server/db.js';
import { config } from '../server/config.js';

const stamp = new Date().toISOString().slice(0, 10);
const dir = path.join(config.dataDir, 'backups', stamp);
fs.mkdirSync(dir, { recursive: true });

await backup(db, path.join(dir, 'tocha360.db'));
const uploads = path.join(config.dataDir, 'uploads');
if (fs.existsSync(uploads)) fs.cpSync(uploads, path.join(dir, 'uploads'), { recursive: true });

// Mantém só as 14 cópias mais recentes.
const all = fs.readdirSync(path.join(config.dataDir, 'backups')).sort();
for (const old of all.slice(0, Math.max(0, all.length - 14))) {
  fs.rmSync(path.join(config.dataDir, 'backups', old), { recursive: true, force: true });
}
console.log(`Cópia criada em ${dir}`);
db.close();
