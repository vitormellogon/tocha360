// Memória local deste dispositivo (só para conveniência: nunca é enviada ao servidor).
//  - "Os meus reportes": links de acompanhamento dos reportes feitos aqui;
//  - votos já dados, para não repetir.
const KEY = 'tocha360';

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
}
function write(d) {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    /* modo privado ou armazenamento bloqueado */
  }
}

export const myReports = () => read().reports || [];

export function addMyReport(r) {
  const d = read();
  d.reports = [r, ...(d.reports || []).filter((x) => x.token !== r.token)].slice(0, 30);
  write(d);
}

export function removeMyReport(token) {
  const d = read();
  d.reports = (d.reports || []).filter((x) => x.token !== token);
  write(d);
}

export const hasVoted = (id, kind) => Boolean((read().votes || {})[`${id}:${kind}`]);

export function markVoted(id, kind) {
  const d = read();
  d.votes = { ...(d.votes || {}), [`${id}:${kind}`]: Date.now() };
  write(d);
}

// "Ainda está lá?": a opção escolhida neste dispositivo (resolvida / nao_existe), ou nenhuma.
export const mySignal = (id) => (read().signals || {})[id] || null;

export function setMySignal(id, kind) {
  const d = read();
  const signals = { ...(d.signals || {}) };
  if (kind) signals[id] = kind;
  else delete signals[id];
  d.signals = signals;
  write(d);
}

export function unmarkVoted(id, kind) {
  const d = read();
  const votes = { ...(d.votes || {}) };
  delete votes[`${id}:${kind}`];
  d.votes = votes;
  write(d);
}
