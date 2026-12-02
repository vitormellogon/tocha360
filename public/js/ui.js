import { icon } from './icons.js';
import { t, tHref, locale, isEn } from './i18n.js';

const TEXT_ATTRS = new Set(['placeholder', 'title', 'aria-label', 'alt']);

// Pequenos utilitários de interface (sem bibliotecas). Todo o texto vindo
// do servidor é inserido como texto, nunca como HTML.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = Boolean(v);
    else if (k === 'style' && typeof v === 'object') {
      for (const [prop, val] of Object.entries(v)) {
        if (prop.startsWith('--')) el.style.setProperty(prop, val);
        else el.style[prop] = val;
      }
    }
    else if (TEXT_ATTRS.has(k)) el.setAttribute(k, t(String(v)));
    else if (k === 'href') el.setAttribute(k, tHref(String(v)));
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : typeof c === 'string' ? t(c) : String(c));
  }
  return el;
}

export async function api(url, { method = 'GET', body } = {}) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(url, opts);
  } catch {
    throw new Error('Sem ligação ao servidor. Verifique a rede e tente novamente.');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* sem corpo JSON */
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Erro ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const fmtDate = (iso) =>
  iso ? new Date(iso).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' }) : '—';

export function field(label, control, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control, hint ? h('small', { class: 'hint' }, hint) : null);
}

export function select(options, value, attrs = {}) {
  return h(
    'select',
    attrs,
    options.map((o) => {
      const [val, text] = Array.isArray(o) ? o : [o, o];
      return h('option', { value: val, selected: val === value ? true : null }, text);
    }),
  );
}

export function alertBox(msg, kind = 'error') {
  return msg ? h('p', { class: `alert alert-${kind}`, role: kind === 'error' ? 'alert' : 'status' }, msg) : null;
}

let toastTimer;
export function toast(msg, kind = 'ok') {
  let el = document.getElementById('toast');
  if (!el) {
    el = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.append(el);
  }
  el.className = `toast toast-${kind} show`;
  el.textContent = t(msg);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4000);
}

// Reduz a fotografia no próprio telemóvel antes de enviar: Full HD no máximo
// (1920×1080 na horizontal, 1080×1920 na vertical), JPEG. A recompressão remove os metadados
// (EXIF, GPS, modelo do telemóvel). O servidor volta a fazer o mesmo, por segurança.
export const PHOTO_TYPES = 'image/jpeg,image/png,image/webp,image/heic,image/heif';
export function isPhotoFile(file) {
  return /^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type) || (!file.type && /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name));
}

export async function resizePhoto(file, quality = 0.8) {
  if (!isPhotoFile(file)) throw new Error(t('"{name}" não é uma fotografia. Só são aceites fotografias (JPEG, PNG, WebP ou HEIC).', { name: file.name }));
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Não foi possível ler esta imagem. Experimente outra fotografia.'));
      i.src = url;
    });
    const w = img.naturalWidth;
    const hgt = img.naturalHeight;
    const [bw, bh] = w >= hgt ? [1920, 1080] : [1080, 1920];
    const scale = Math.min(1, bw / w, bh / hgt);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(hgt * scale);
    const c2d = canvas.getContext('2d');
    c2d.fillStyle = '#fff';
    c2d.fillRect(0, 0, canvas.width, canvas.height);
    c2d.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function toCsv(rows, columns) {
  const cell = (v) => '"' + String(v ?? '').replace(/^[=+@-]/, "'$&").replace(/"/g, '""') + '"';
  return '﻿' + [columns.map((c) => c[0]).join(';'), ...rows.map((r) => columns.map((c) => cell(c[1](r))).join(';'))].join('\n');
}

export function toKml(rows) {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
  return (
    '<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>' +
    rows
      .map(
        (r) =>
          `<Placemark><name>${esc(r.ref + ' · ' + r.title)}</name><description>${esc(r.category + ' · ' + r.status + '\n' + (r.description || ''))}</description><Point><coordinates>${r.longitude},${r.latitude},0</coordinates></Point></Placemark>`,
      )
      .join('') +
    '</Document></kml>'
  );
}

// Substitui o conteúdo de um elemento, ignorando valores vazios (null/false).
export function fill(el, ...children) {
  el.replaceChildren(...children.flat(Infinity).filter((c) => c != null && c !== false));
}

// Captcha "Não sou um robô" (ALTCHA, alojado no nosso servidor).
// onChange recebe a prova quando a verificação termina, ou null.
export function captchaWidget(onChange) {
  const w = document.createElement('altcha-widget');
  w.setAttribute('challenge', 'api/altcha');
  w.setAttribute('language', isEn ? 'en' : 'pt-pt');
  w.setAttribute('auto', 'onfocus');
  w.setAttribute('name', 'altcha');
  w.className = 'captcha';
  w.addEventListener('statechange', (e) => onChange(e.detail?.state === 'verified' ? e.detail.payload : null));
  return w;
}

export function resetCaptcha(w) {
  try {
    w?.reset?.();
  } catch {
    /* widget ainda a carregar */
  }
}

// Títulos em Young Serif: os algarismos passam para Public Sans (classe .num).
export function withNums(text) {
  return String(text ?? '')
    .split(/(\d[\d.,:/-]*)/)
    .filter(Boolean)
    .map((part) => (/^\d/.test(part) ? h('span', { class: 'num' }, part) : part));
}

// Botões de fotografia: no telemóvel, "Tirar fotografia" abre logo a câmara dentro da app;
// "Escolher da galeria" usa uma fotografia já tirada.
export const isTouch = () => window.matchMedia?.('(pointer: coarse)').matches;
export function photoButtons(onFiles, { multiple = false } = {}) {
  const input = (capture) =>
    h('input', {
      type: 'file',
      // A câmara abre com image/*; na galeria só aparecem fotografias (sem vídeos nem documentos).
      accept: capture ? 'image/*' : PHOTO_TYPES,
      capture: capture ? 'environment' : null,
      multiple: !capture && multiple ? true : null,
      class: 'visually-hidden',
      onchange: (e) => {
        const files = [...(e.target.files || [])];
        e.target.value = '';
        if (files.length) onFiles(files);
      },
    });
  const touch = isTouch();
  return h(
    'div',
    { class: 'photo-btns' },
    touch ? h('label', { class: 'btn btn-ocean' }, icon('camera', 18), multiple ? 'Tirar fotografia' : 'Tirar fotografia', input(true)) : null,
    h('label', { class: 'btn' }, icon('image', 18), touch ? (multiple ? 'Escolher da galeria' : 'Escolher da galeria') : multiple ? 'Escolher fotografias' : 'Escolher fotografia', input(false)),
  );
}
