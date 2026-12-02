// Funcionamento sem rede:
//  - regista o service worker (guarda a app e os mosaicos do mapa já vistos);
//  - guarda os reportes feitos sem rede numa fila (IndexedDB) e envia-os quando a rede voltar.
// O captcha (prova de trabalho) é resolvido automaticamente no momento do envio.
import { captchaWidget } from './ui.js';

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').catch(() => {
    /* sem service worker: a app funciona na mesma, só não fica disponível sem rede */
  });
}

const DB = 'tocha360';
const STORE = 'fila';

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(out?.result ?? out);
    t.onerror = () => reject(t.error);
  });
}

export async function enqueue(payload) {
  return tx('readwrite', (s) => s.add({ payload, savedAt: new Date().toISOString() }));
}

export async function queued() {
  try {
    return await tx('readonly', (s) => s.getAll());
  } catch {
    return [];
  }
}

async function remove(id) {
  return tx('readwrite', (s) => s.delete(id));
}

/** Resolve o captcha sem interação (widget invisível). */
export function solveCaptcha(timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    const holder = document.createElement('div');
    holder.className = 'hp';
    holder.setAttribute('aria-hidden', 'true');
    document.body.append(holder);
    const done = () => {
      clearTimeout(timer);
      holder.remove();
    };
    const w = captchaWidget((proof) => {
      if (proof) {
        done();
        resolve(proof);
      }
    });
    holder.append(w);
    const timer = setTimeout(() => {
      done();
      reject(new Error('Não foi possível fazer a verificação automática.'));
    }, timeoutMs);
    customElements.whenDefined('altcha-widget').then(() => setTimeout(() => w.verify?.(), 50));
  });
}

let flushing = false;
/**
 * Tenta enviar a fila. send(payload) faz o pedido; devolve o resultado.
 * Pára ao primeiro erro de rede; um erro do servidor (ex.: dados inválidos) retira o item da fila.
 */
export async function flushQueue({ send, onSent, onRejected }) {
  if (flushing || !navigator.onLine) return 0;
  flushing = true;
  let sent = 0;
  try {
    for (const item of await queued()) {
      try {
        const altcha = await solveCaptcha();
        const result = await send({ ...item.payload, altcha });
        await remove(item.id);
        sent += 1;
        onSent?.(result, item);
      } catch (e) {
        if (!e.status) break; // sem rede: tenta mais tarde
        await remove(item.id);
        onRejected?.(e, item);
      }
    }
  } finally {
    flushing = false;
  }
  return sent;
}
