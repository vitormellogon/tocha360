import { config } from './config.js';
import { clientIp } from './antispam.js';

const allowedOrigins = new Set([new URL(config.publicUrl).origin, ...config.extraOrigins]);

const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tile.openstreetmap.org https://server.arcgisonline.com",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  `frame-ancestors ${config.frameAncestors}`,
].join('; ');

// O service worker vai buscar mosaicos do mapa para os guardar: precisa de poder ligar-se a esses servidores.
const cspWorker = "default-src 'self'; connect-src 'self' https://tile.openstreetmap.org https://server.arcgisonline.com";

export function securityHeaders(req, res, next) {
  res.setHeader('Content-Security-Policy', req.path.endsWith('/sw.js') ? cspWorker : csp);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // O OpenStreetMap exige Referer nos pedidos de mosaicos: esta política envia só a origem.
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (config.secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
}

// Proteção CSRF: pedidos que alteram dados têm de ser JSON e da mesma origem.
export function sameOriginJson(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.has(origin)) {
    let host;
    try {
      host = new URL(origin).host;
    } catch {
      host = null;
    }
    if (host !== req.headers.host) return res.status(403).json({ error: 'Origem não autorizada.' });
  }
  if (req.method !== 'DELETE' && !req.is('application/json')) {
    return res.status(415).json({ error: 'Pedido inválido.' });
  }
  next();
}

export function rateLimit({ windowMs, max, message }) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = clientIp(req);
    let e = hits.get(key);
    if (!e || e.reset < now) {
      e = { count: 0, reset: now + windowMs };
      hits.set(key, e);
    }
    e.count += 1;
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    if (e.count > max) {
      res.setHeader('Retry-After', Math.ceil((e.reset - now) / 1000));
      return res.status(429).json({ error: message || 'Demasiados pedidos. Tente novamente mais tarde.' });
    }
    next();
  };
}
