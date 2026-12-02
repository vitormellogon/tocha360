// As 10 primeiras categorias vêm da demo tocha360.floot.app; as 4 últimas
// foram acrescentadas para encaminhar para INOVA, APA e ICNF.
export const CATEGORIES = [
  { name: 'Vias e pavimentos', color: '#b45309' },
  { name: 'Acessibilidade', color: '#2563eb' },
  { name: 'Segurança rodoviária', color: '#dc2626' },
  { name: 'Iluminação', color: '#ca8a04' },
  { name: 'Ambiente', color: '#15803d' },
  { name: 'Drenagem', color: '#0891b2' },
  { name: 'Património', color: '#9333ea' },
  { name: 'Mobiliário urbano', color: '#64748b' },
  { name: 'Estacionamento e mobilidade', color: '#475569' },
  { name: 'Propostas de melhoria', color: '#be185d' },
  { name: 'Resíduos e limpeza', color: '#65a30d' },
  { name: 'Água e saneamento', color: '#1e40af' },
  { name: 'Praia e litoral', color: '#0e7490' },
  { name: 'Dunas e floresta', color: '#166534' },
];

export const CATEGORY_NAMES = CATEGORIES.map((c) => c.name);

export const STATUSES = ['Nova', 'Encaminhada', 'Em resolução', 'Resolvida', 'Arquivada'];

export const PRIORITIES = ['P1', 'P2', 'P3', 'P4', 'P5'];

// Ordem sazonal: as mais frequentes de cada época aparecem primeiro. Nenhuma é escondida.
const SUMMER_FIRST = ['Resíduos e limpeza', 'Estacionamento e mobilidade', 'Praia e litoral', 'Segurança rodoviária', 'Água e saneamento'];
const WINTER_FIRST = ['Drenagem', 'Iluminação', 'Dunas e floresta', 'Vias e pavimentos', 'Praia e litoral'];

/** Época balnear (junho a setembro) ou inverno. */
export function season(date = new Date()) {
  const m = date.getMonth() + 1;
  return m >= 6 && m <= 9 ? 'verao' : 'inverno';
}

export function categoriesInSeasonOrder(date = new Date()) {
  const first = season(date) === 'verao' ? SUMMER_FIRST : WINTER_FIRST;
  return [...first.map((n) => CATEGORIES.find((c) => c.name === n)), ...CATEGORIES.filter((c) => !first.includes(c.name))];
}
