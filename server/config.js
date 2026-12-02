import path from 'node:path';

const env = process.env;

const publicUrl = (env.PUBLIC_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/+$/, '');

export const config = {
  port: Number(env.PORT || 3000),
  publicUrl,
  secureCookies: publicUrl.startsWith('https://'),
  dataDir: path.resolve(env.DATA_DIR || 'data'),

  // Ponto de referência (Praia da Tocha); o mapa abre a mostrar toda a freguesia. A área abrangida (freguesia da Tocha + 2 km)
  // está em server/data/tocha360-area.json, gerada por scripts/build-territorio.mjs.
  center: {
    lat: Number(env.CENTER_LAT || 40.329),
    lng: Number(env.CENTER_LNG || -8.839),
  },

  // Interface de rede. Use 127.0.0.1 quando a app só deve ser acedida por um túnel.
  host: env.HOST || '0.0.0.0',

  // Número de proxies à frente da app (ex.: 1 com Caddy/Nginx). 0 = nenhum.
  trustProxy: Number(env.TRUST_PROXY || 0),

  // Outros endereços que servem a mesma app (ex.: https://praiadatocha.pt para /tocha360).
  extraOrigins: (env.EXTRA_ORIGINS || '')
    .split(/[,\s]+/)
    .filter(Boolean)
    .map((u) => new URL(u).origin),

  // Prefixos de caminho aceites (praiadatocha.pt/tocha360 → app).
  basePaths: (env.BASE_PATHS ?? '/tocha360')
    .split(/[,\s]+/)
    .filter(Boolean)
    .map((p) => '/' + p.replace(/^\/+|\/+$/g, '')),

  // Túnel Cloudflare (demo): confiar no cabeçalho CF-Connecting-IP. Usar só com HOST=127.0.0.1.
  trustCloudflare: env.TRUST_CLOUDFLARE === '1',
  // CloudFront (praiadatocha.pt/tocha360): segredo enviado pelo CloudFront no cabeçalho X-Origin-Verify.
  cdnSecret: env.CDN_SECRET || '',

  // Anti-spam
  captcha: {
    enabled: env.CAPTCHA !== 'off',
    cost: Number(env.CAPTCHA_COST || 2000),
    counterMax: Number(env.CAPTCHA_COUNTER_MAX || 5000),
  },
  maxPending: Number(env.MAX_PENDING || 300),
  // Fotografias (ver server/photos.js)
  photos: {
    maxPerReport: Number(env.MAX_PHOTOS_PER_REPORT || 5),
    maxPhotoKb: Number(env.MAX_PHOTO_KB || 1024), // tamanho máximo de cada fotografia já comprimida
    maxInputMb: Number(env.MAX_PHOTO_INPUT_MB || 6), // tamanho máximo do ficheiro recebido
    maxStorageMb: Number(env.MAX_STORAGE_MB || 2048), // espaço total para fotografias
    dailyPerSender: Number(env.MAX_PHOTOS_PER_DAY || 25), // fotografias por remetente em 24 h
    rejectedKeepDays: Number(env.REJECTED_PHOTO_DAYS || 30), // fotografias de ocorrências recusadas apagadas ao fim de N dias
  },
  // Dados pessoais dos participantes apagados N meses depois de a ocorrência ser resolvida/arquivada/rejeitada.
  retentionMonths: Number(env.RETENTION_MONTHS || 12),
  // Pedidos às entidades sem resposta há mais de N dias aparecem como "a aguardar" e no resumo diário.
  reminderDays: Number(env.REMINDER_DAYS || 15),
  maxPendingPerSender: Number(env.MAX_PENDING_PER_SENDER || 10),

  orgName: env.ORG_NAME || 'AMPT – Associação de Moradores da Praia da Tocha',
  orgShort: env.ORG_SHORT || 'AMPT',
  contactEmail: env.CONTACT_EMAIL || '',

  // Email. Sem SMTP_HOST, os emails ficam guardados em data/outbox (modo de teste).
  smtp: {
    host: env.SMTP_HOST || '',
    port: Number(env.SMTP_PORT || 587),
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
  },
  mailFrom: env.MAIL_FROM || 'AMPT <nao-responder@localhost>',
  mailReplyTo: env.MAIL_REPLY_TO || '',
  // Recebe um aviso sempre que chega uma ocorrência nova para aprovar.
  adminNotifyEmail: env.ADMIN_NOTIFY_EMAIL || '',

  // Sites que podem embutir a app num iframe (ex.: praiadatocha.pt/reportar).
  frameAncestors: env.FRAME_ANCESTORS || "'self' https://praiadatocha.pt https://www.praiadatocha.pt",
};
