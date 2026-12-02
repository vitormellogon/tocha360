// Fotografias: todas passam pelo servidor antes de serem guardadas.
//  - só imagens verdadeiras (o ficheiro é descodificado; PDF, vídeo, documentos… são recusados);
//  - orientação corrigida e TODOS os metadados removidos (EXIF, GPS, modelo do telemóvel, data, XMP, perfil ICC);
//  - reduzidas a Full HD no máximo (1920×1080 na horizontal, 1080×1920 na vertical);
//  - recomprimidas em JPEG e limitadas em tamanho (por omissão 1 MB);
//  - espaço total limitado (por omissão 2 GB): acima disso deixam de ser aceites novas fotografias.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { config } from './config.js';

export const uploadsDir = path.join(config.dataDir, 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

export const PHOTO_NAME = /^[a-f0-9]{32}\.(jpg|png|webp)$/;

export class PhotoError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

sharp.cache(false);
sharp.concurrency(1);

// ---------- Espaço ocupado ----------
let usedBytes = null;
function scanUsage() {
  usedBytes = 0;
  for (const f of fs.readdirSync(uploadsDir)) {
    try {
      usedBytes += fs.statSync(path.join(uploadsDir, f)).size;
    } catch {
      /* apagado entretanto */
    }
  }
  return usedBytes;
}
export function storageUsage() {
  const bytes = usedBytes ?? scanUsage();
  return { bytes, files: fs.readdirSync(uploadsDir).length, limitBytes: config.photos.maxStorageMb * 1024 * 1024 };
}
setInterval(scanUsage, 30 * 60 * 1000).unref();

let storageFullHandler = null;
export const onStorageFull = (fn) => (storageFullHandler = fn);

// ---------- Processamento ----------
const DATA_URL = /^data:image\/(jpeg|jpg|png|webp|heic|heif|avif|gif);base64,([A-Za-z0-9+/=]+)$/;

/** Recebe uma fotografia (data URL), devolve o nome do ficheiro guardado. */
export async function savePhoto(dataUrl) {
  const m = DATA_URL.exec(String(dataUrl || ''));
  if (!m) throw new PhotoError(400, 'Só são aceites fotografias (JPEG, PNG, WebP ou HEIC).');
  const input = Buffer.from(m[2], 'base64');
  if (input.length < 100) throw new PhotoError(400, 'Fotografia inválida.');
  if (input.length > config.photos.maxInputMb * 1024 * 1024) throw new PhotoError(413, `Fotografia demasiado grande (máximo ${config.photos.maxInputMb} MB).`);
  const { bytes, limitBytes } = storageUsage();
  if (bytes >= limitBytes) {
    storageFullHandler?.();
    throw new PhotoError(507, 'De momento não é possível guardar mais fotografias. Envie o reporte sem fotografia; a AMPT já foi avisada.');
  }

  let meta;
  try {
    meta = await sharp(input, { limitInputPixels: 60_000_000, failOn: 'error' }).metadata();
  } catch {
    throw new PhotoError(400, 'Este ficheiro não é uma fotografia válida.');
  }
  if (!meta.width || !meta.height || (meta.pages && meta.pages > 1 && meta.format === 'gif')) {
    throw new PhotoError(400, 'Só são aceites fotografias (sem animações).');
  }
  // Orientação real (EXIF 5–8 = rodada 90°).
  const rotated = meta.orientation >= 5;
  const w = rotated ? meta.height : meta.width;
  const h = rotated ? meta.width : meta.height;
  const box = w >= h ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 };

  let out = null;
  for (const quality of [82, 74, 66, 58, 50]) {
    // Sem .withMetadata(): o sharp não copia EXIF, GPS, XMP, IPTC nem ICC para o ficheiro final.
    out = await sharp(input, { limitInputPixels: 60_000_000 })
      .rotate()
      .resize({ ...box, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality, mozjpeg: true, chromaSubsampling: '4:2:0' })
      .toBuffer();
    if (out.length <= config.photos.maxPhotoKb * 1024) break;
  }
  if (out.length > config.photos.maxPhotoKb * 1024) throw new PhotoError(413, 'Não foi possível comprimir a fotografia o suficiente. Experimente outra.');

  const name = crypto.randomBytes(16).toString('hex') + '.jpg';
  fs.writeFileSync(path.join(uploadsDir, name), out);
  if (usedBytes != null) usedBytes += out.length;
  return name;
}

/** Processa várias fotografias; se uma falhar, apaga as já guardadas e devolve o erro. */
export async function savePhotos(list, max) {
  const items = (Array.isArray(list) ? list : []).filter(Boolean);
  if (items.length > max) throw new PhotoError(400, `No máximo ${max} fotografias.`);
  const saved = [];
  try {
    for (const p of items) saved.push(await savePhoto(p));
  } catch (e) {
    saved.forEach(removePhoto);
    throw e;
  }
  return saved;
}

export function removePhoto(name) {
  if (!name || !PHOTO_NAME.test(name)) return;
  const file = path.join(uploadsDir, name);
  try {
    const { size } = fs.statSync(file);
    fs.rmSync(file, { force: true });
    if (usedBytes != null) usedBytes = Math.max(0, usedBytes - size);
  } catch {
    /* já não existe */
  }
}

export const photoUrl = (name) => (name ? `api/photos/${name}` : null);

/** Lista de fotografias de uma ocorrência (coluna photos em JSON, com compatibilidade com a antiga coluna photo). */
export function occurrencePhotos(o) {
  try {
    const arr = JSON.parse(o.photos || '[]');
    if (Array.isArray(arr) && arr.length) return arr.filter((n) => PHOTO_NAME.test(n));
  } catch {
    /* formato antigo */
  }
  return o.photo ? [o.photo] : [];
}
