// Ícones de linha (24×24) para as categorias e a interface. Desenhados à mão, traço 1.8.
const P = {
  // Categorias
  'Vias e pavimentos': '<path d="M5 21 9 3M19 21 15 3M12 5v2M12 10.5v3M12 17v2.5"/>',
  Acessibilidade: '<circle cx="12" cy="4.5" r="1.6"/><path d="M12 7.5v5.5h4.5l2 5"/><path d="M8.6 10.6a5.5 5.5 0 1 0 6.8 8.2"/>',
  'Segurança rodoviária': '<path d="M12 3.5 2.8 19.5h18.4z"/><path d="M12 9.5v4.5M12 16.8v.2"/>',
  Iluminação: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.9 10.6c.6.6.9 1.4.9 2.4h6c0-1 .3-1.8.9-2.4A6 6 0 0 0 12 3z"/>',
  Ambiente: '<path d="M5 19.5C5 10.5 10.5 5 19.5 4.5 19.5 13.5 14 19 5 19.5z"/><path d="M5 19.5 13 11.5"/>',
  Drenagem: '<path d="M12 3s6.5 7.2 6.5 11.5a6.5 6.5 0 0 1-13 0C5.5 10.2 12 3 12 3z"/><path d="M9 15a3 3 0 0 0 3 3"/>',
  Património: '<path d="M12 3 3.5 7.5h17z"/><path d="M5.5 10v8M10 10v8M14 10v8M18.5 10v8M3 21h18M4 10h16"/>',
  'Mobiliário urbano': '<path d="M3 10.5h18M3 14.5h18M5.5 14.5v5M18.5 14.5v5M6 6.5h12v4H6z"/>',
  'Estacionamento e mobilidade': '<rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="M10 16.5v-9h3.2a2.7 2.7 0 0 1 0 5.4H10"/>',
  'Propostas de melhoria': '<path d="M4.5 5.5h15v10.5H10l-5.5 4.5z"/><path d="M12 8.5v5M9.5 11h5"/>',
  'Resíduos e limpeza': '<path d="M4 7h16M9.5 7V4.5h5V7M6 7l1.2 13.5h9.6L18 7M10 11v6M14 11v6"/>',
  'Água e saneamento': '<path d="M4 9.5h8.5a3.5 3.5 0 0 1 3.5 3.5v1.5"/><path d="M8 9.5V6.5M5 6.5h6M4 13h6"/><path d="M16 18.2c0 1-.7 1.8-1.5 1.8s-1.5-.8-1.5-1.8c0-1 1.5-2.7 1.5-2.7s1.5 1.7 1.5 2.7z"/>',
  'Praia e litoral': '<circle cx="16.5" cy="7" r="2.6"/><path d="M2.5 14.5c2.4 0 2.4-1.8 4.8-1.8s2.4 1.8 4.7 1.8 2.4-1.8 4.8-1.8 2.4 1.8 4.7 1.8"/><path d="M2.5 19c2.4 0 2.4-1.8 4.8-1.8s2.4 1.8 4.7 1.8 2.4-1.8 4.8-1.8 2.4 1.8 4.7 1.8"/>',
  'Dunas e floresta': '<path d="M12 3 6.5 10.5h3l-4 6h13l-4-6h3z"/><path d="M12 16.5V21"/>',
  // Interface
  chevron: '<path d="m6.5 9.5 5.5 5.5 5.5-5.5"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  pin: '<path d="M12 21s-6.5-6.2-6.5-11.2a6.5 6.5 0 0 1 13 0C18.5 14.8 12 21 12 21z"/><circle cx="12" cy="9.8" r="2.3"/>',
  layers: '<path d="m12 4 9 4.5-9 4.5-9-4.5z"/><path d="m3 13 9 4.5 9-4.5"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  up: '<path d="M12 19.5V5M5.5 11.5 12 5l6.5 6.5"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  megaphone: '<path d="M4 10v4h3l8 4.5v-13L7 10z"/><path d="M18 9.5a3.5 3.5 0 0 1 0 5M7 14l1.5 5h2.5l-1-4.5"/>',
  camera: '<path d="M4 8h3.5l1.5-2.5h6L16.5 8H20v11H4z"/><circle cx="12" cy="13.2" r="3.3"/>',
  storm: '<path d="M7 15.5A4.5 4.5 0 0 1 7.8 6.6 5.5 5.5 0 0 1 18.3 8.4 3.6 3.6 0 0 1 17.5 15.5"/><path d="m12.5 12.5-2 4h3l-2 4"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  wifiOff: '<path d="M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 4-2.6M19 13a10 10 0 0 0-2.4-1.8M2 9.5a15 15 0 0 1 4.5-3M22 9.5A15 15 0 0 0 11 5.5"/><circle cx="12" cy="20" r=".8"/>',
  back: '<path d="M14.5 6 8.5 12l6 6"/>',
  image: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="m4 17 5-4.5 3.5 3 3-2.5L20 16.5"/>',
  bulb: '<path d="M9 17.5h6M10 20.5h4"/><path d="M12 3.5a5.5 5.5 0 0 0-3.4 9.8c.5.5.9 1.4.9 2.2h5c0-.8.4-1.7.9-2.2A5.5 5.5 0 0 0 12 3.5z"/>',
  shield: '<path d="M12 3.2 5 6v5.6c0 4.3 3 7.7 7 9.2 4-1.5 7-4.9 7-9.2V6z"/><path d="m8.8 12.2 2.3 2.3 4.3-4.6"/>',
  checkCircle: '<circle cx="12" cy="12" r="8.5"/><path d="m8.3 12.3 2.6 2.6 4.9-5.2"/>',
  question: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.5"/><circle cx="12" cy="16.8" r=".6"/>',
  users: '<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M15.5 5.8a3 3 0 0 1 0 5.4M17.5 14.2a5.5 5.5 0 0 1 3 4.8"/>',
  sparkle: '<path d="M12 3.5 13.8 10.2 20.5 12l-6.7 1.8L12 20.5l-1.8-6.7L3.5 12l6.7-1.8z"/>',
};

export function iconMarkup(name, size = 20) {
  const body = P[name] || P.pin;
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

// Versão em elemento DOM (o conteúdo é fixo, definido acima, nunca vem do utilizador).
export function icon(name, size = 20) {
  const t = document.createElement('template');
  t.innerHTML = iconMarkup(name, size);
  return t.content.firstChild;
}
