// Versão em inglês da app pública. O código continua a escrever o texto em português e esta camada
// traduz na altura de o mostrar: h() (ui.js) passa por t() todo o texto e os atributos legíveis
// (placeholder, title, aria-label, alt), e translateDom() traduz o HTML estático das páginas.
// Frases com valores usam marcadores: t('Enviada a {entity}', { entity }).
// A área AMPT (admin) fica sempre em português. Os dados que as pessoas escrevem não são traduzidos.

const STORE_KEY = 'tocha360-lang';

function detect() {
  // A área AMPT e a página dos parceiros ficam sempre em português.
  if (/\/(admin|parceiro)/.test(location.pathname)) return 'pt';
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (q === 'pt' || q === 'en') {
      localStorage.setItem(STORE_KEY, q);
      return q;
    }
    const saved = localStorage.getItem(STORE_KEY);
    if (saved === 'pt' || saved === 'en') return saved;
  } catch {
    /* sem armazenamento: segue o idioma do navegador */
  }
  return (navigator.language || 'pt').toLowerCase().startsWith('pt') ? 'pt' : 'en';
}

export const lang = detect();
export const isEn = lang === 'en';
export const locale = isEn ? 'en-GB' : 'pt-PT';

export function setLang(l) {
  try {
    localStorage.setItem(STORE_KEY, l);
  } catch {
    /* ignora */
  }
  const u = new URL(location.href);
  u.searchParams.delete('lang');
  if (l === 'en') u.searchParams.set('lang', 'en');
  else u.searchParams.set('lang', 'pt');
  location.replace(u.toString());
}

const fillVars = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m)) : s);

export function t(s, vars) {
  if (typeof s !== 'string') return s;
  if (!isEn) return fillVars(s, vars);
  if (Object.hasOwn(EN, s)) return fillVars(EN[s], vars);
  // espaços à volta (pedaços de frase ao lado de links ou ícones)
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
  if ((m[1] || m[3]) && Object.hasOwn(EN, m[2])) return m[1] + fillVars(EN[m[2]], vars) + m[3];
  for (const [re, rep] of PATTERNS) if (re.test(s)) return s.replace(re, rep);
  return fillVars(s, vars);
}

const HREFS = { 'privacidade.html': 'privacy.html', './privacidade.html': './privacy.html' };
export const tHref = (v) => (isEn && Object.hasOwn(HREFS, v) ? HREFS[v] : v);

const ATTRS = ['placeholder', 'title', 'aria-label', 'alt', 'content'];
/** Traduz o HTML estático de uma página (cabeçalho, botões do mapa, títulos). */
export function translateDom(root = document) {
  document.documentElement.lang = isEn ? 'en' : 'pt-PT';
  if (!isEn) return;
  document.title = t(document.title);
  const meta = document.querySelector('meta[name="description"]');
  if (meta) meta.setAttribute('content', t(meta.getAttribute('content')));
  const walker = document.createTreeWalker(root.body || root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) if (n.nodeValue.trim()) n.nodeValue = t(n.nodeValue);
  for (const el of (root.body || root).querySelectorAll('[placeholder],[title],[aria-label],[alt],a[href]')) {
    for (const a of ATTRS) if (el.hasAttribute(a) && a !== 'content') el.setAttribute(a, t(el.getAttribute(a)));
    if (el.tagName === 'A') el.setAttribute('href', tHref(el.getAttribute('href')));
  }
}

/** Botão PT / EN para o cabeçalho. */
export function langToggle() {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'lang-toggle';
  b.lang = isEn ? 'pt' : 'en';
  b.textContent = isEn ? 'PT' : 'EN';
  b.title = isEn ? 'Ver em português' : 'View in English';
  b.setAttribute('aria-label', b.title);
  b.addEventListener('click', () => setLang(isEn ? 'pt' : 'en'));
  return b;
}

const PATTERNS = [
  [/^(\d+) ocorrências$/, '$1 reports'],
  [/^(\d+) fotografias$/, '$1 photos'],
  [/^Escolha um ponto na freguesia da (.+) ou a menos de ([\d.,]+) km dela\.$/, 'Choose a point in the parish of $1 or within $2 km of it.'],
  [/^No máximo (\d+) fotografias por reporte\.$/, 'At most $1 photos per report.'],
  [/^No máximo (\d+) fotografias\.$/, 'At most $1 photos.'],
  [/^Fotografia demasiado grande \(máximo (\d+) MB\)\.$/, 'Photo too large (maximum $1 MB).'],
  [/^Erro (\d+)$/, 'Error $1'],
];

const EN = {
  // ---------- página e cabeçalho ----------
  'Tocha 360 · Observatório da Tocha': 'Tocha 360 · Tocha Observatory',
  'Observatório da Tocha': 'Tocha Observatory',
  'Observatório da Tocha: marque no mapa o que precisa de atenção, da praia à vila. Uma plataforma da AMPT, que verifica cada caso e o encaminha para quem o pode resolver.':
    'Tocha Observatory: mark on the map what needs attention, from the beach to the village. A platform run by AMPT, which checks every case and passes it on to whoever can fix it.',
  'Área AMPT': 'AMPT login',
  'Mapa da Tocha': 'Map of Tocha',
  'Ir para a minha localização': 'Go to my location',
  'Ver toda a área abrangida': 'See the whole area covered',
  'Área': 'Area',
  'A carregar…': 'Loading…',
  'O que já se resolveu · Tocha 360': 'What has been fixed · Tocha 360',
  'Problemas da Tocha reportados pelos moradores e já resolvidos, com fotografias de antes e depois. Uma plataforma da AMPT.':
    'Problems in Tocha reported by residents and already fixed, with before and after photos. A platform run by AMPT.',

  // ---------- lista ----------
  'Cuidar da Tocha, ponto a ponto': 'Caring for Tocha, point by point',
  'Da praia à vila, das dunas à mata: viu um candeeiro apagado, lixo acumulado ou um passadiço partido? Marque-o no mapa. A AMPT verifica cada caso e encaminha-o para quem o pode resolver.':
    'From the beach to the village, from the dunes to the woods: spotted a streetlight out, rubbish piling up or a broken boardwalk? Mark it on the map. AMPT checks every case and passes it on to whoever can fix it.',
  'Levantamento em curso': 'Survey in progress',
  'Reportar estragos': 'Report damage',
  'Reportar um problema': 'Report a problem',
  'Seguir uma zona': 'Follow an area',
  'O que já se resolveu': 'What has been fixed',
  'no mapa': 'on the map',
  'por resolver': 'still open',
  'resolvidas': 'fixed',
  'Assunto, referência…': 'Subject, reference…',
  'Procurar ocorrências': 'Search reports',
  'Tipo de problema': 'Type of problem',
  'Todos os tipos': 'All types',
  'Estado': 'Status',
  'Todos': 'All',
  'Ordenar': 'Sort',
  'Mais recentes': 'Newest',
  'Mais apoiadas': 'Most supported',
  'Limpar filtros': 'Clear filters',
  'O Tocha 360 é uma plataforma desenvolvida e gerida pela': 'Tocha 360 is a platform developed and run by',
  'AMPT – Associação de Moradores da Praia da Tocha': "AMPT – Associação de Moradores da Praia da Tocha (Praia da Tocha Residents' Association)",
  ', responsável pelo tratamento dos dados.': ', which is responsible for processing the data.',
  'Privacidade': 'Privacy',
  '1 ocorrência': '1 report',
  '{n} de {total}': '{n} of {total}',
  'Pessoas que também viram': 'People who also saw it',
  'Pessoas que dão prioridade': 'People who gave it priority',
  'Nenhuma ocorrência corresponde à pesquisa.': 'No reports match your search.',
  'Ainda não há ocorrências no mapa. Seja o primeiro a reportar.': 'There are no reports on the map yet. Be the first to report one.',
  '1 reporte à espera de rede': '1 report waiting for a connection',
  '{n} reportes à espera de rede': '{n} reports waiting for a connection',
  'É enviado automaticamente quando houver ligação.': 'It is sent automatically when you are back online.',
  'Enviar agora': 'Send now',
  'Os meus reportes': 'My reports',
  'Guardados só neste dispositivo.': 'Saved on this device only.',
  'Por aprovar': 'Awaiting approval',
  'Não publicado': 'Not published',
  'sem rede': 'offline',
  'Avisos da AMPT': 'AMPT notices',
  'Aviso da AMPT · {kind}': 'AMPT notice · {kind}',
  '{a} a {b}': '{a} to {b}',
  'Acompanhar a costa': 'Watching the coast',
  'Pontos fixos onde se tira a mesma fotografia ao longo do tempo, para ver a evolução das dunas e da praia.':
    'Fixed spots where the same photo is taken over time, to see how the dunes and the beach change.',
  '1 fotografia': '1 photo',
  'Ponto de fotografia: {name}': 'Photo point: {name}',

  // ---------- equipamentos ----------
  '{label} nº {ref}': '{label} no. {ref}',
  'Aproxime o mapa para ver: {label}.': 'Zoom in on the map to see: {label}.',
  'Reportar um problema aqui': 'Report a problem here',
  '{label} escolhido.': '{label} selected.',
  'Equipamento': 'Equipment',
  '{a} ou {b}': '{a} or {b}',
  'Se o problema for num {list}, toque nele no mapa (aproxime para os ver).': 'If the problem is with a {list}, tap it on the map (zoom in to see them).',
  'O local e o equipamento vão no reporte.': 'The location and the equipment are included in the report.',
  'Remover': 'Remove',
  Candeeiro: 'Streetlight',
  'Contentor do lixo': 'Rubbish container',
  Ecoponto: 'Recycling bin',
  Papeleira: 'Litter bin',
  Banco: 'Bench',
  'Mesa de piquenique': 'Picnic table',
  Bebedouro: 'Drinking fountain',
  'Candeeiro apagado': 'Streetlight out',
  'Contentor cheio ou danificado': 'Rubbish container full or damaged',
  'Ecoponto cheio ou danificado': 'Recycling bin full or damaged',
  'Papeleira cheia ou danificada': 'Litter bin full or damaged',
  'Banco danificado': 'Damaged bench',
  'Mesa de piquenique danificada': 'Damaged picnic table',
  'Bebedouro avariado': 'Drinking fountain not working',

  // ---------- mapa e localização ----------
  'Fora da área do Tocha 360. Escolha um ponto na freguesia da {freguesia} ou a menos de {km} km dela.':
    'Outside the Tocha 360 area. Choose a point in the parish of {freguesia} or within {km} km of it.',
  'Local marcado. Pode ajustar tocando noutro ponto.': 'Location marked. You can adjust it by tapping somewhere else.',
  'A obter localização GPS…': 'Getting GPS location…',
  'Local marcado pelo GPS (precisão ±{m} m). Pode ajustar tocando no mapa.': 'Location set by GPS (accuracy ±{m} m). You can adjust it by tapping the map.',
  'Está fora da área do Tocha 360.': 'You are outside the Tocha 360 area.',
  'A sua posição (precisão ±{m} m).': 'Your position (accuracy ±{m} m).',
  'Este dispositivo não tem GPS disponível no navegador.': 'This device has no GPS available in the browser.',
  'Sem permissão para usar a localização. Autorize o GPS ou toque no mapa.': 'No permission to use your location. Allow GPS or tap the map.',
  'GPS indisponível. Toque no mapa para marcar o local.': 'GPS unavailable. Tap the map to mark the location.',
  'Imagens: Esri, Maxar, Earthstar Geographics': 'Imagery: Esri, Maxar, Earthstar Geographics',

  // ---------- detalhe ----------
  'Voltar à lista': 'Back to the list',
  Antes: 'Before',
  Depois: 'After',
  'Fotografia: {title}': 'Photo: {title}',
  'Registada em {date}': 'Reported on {date}',
  'Fotografia {n}': 'Photo {n}',
  'Equipamento: {asset}': 'Equipment: {asset}',
  'Sugestão do morador': "Resident's suggestion",
  Percurso: 'Progress',
  'Copiar link desta ocorrência': 'Copy link to this report',
  'Confirmou que viu': 'You confirmed you saw it',
  'Deu prioridade': 'You gave it priority',
  'Também vi isto': 'I saw this too',
  'Confirma que o problema existe': 'Confirm the problem exists',
  'Dar prioridade': 'Give priority',
  'Acha que deve ser resolvido depressa': 'You think it should be fixed soon',
  'Já tinha registado isto antes.': 'You had already registered this.',
  'Obrigado por confirmar.': 'Thanks for confirming.',
  'Obrigado pelo apoio.': 'Thanks for your support.',
  'Toque outra vez para retirar': 'Tap again to undo',
  'Confirmação retirada.': 'Confirmation removed.',
  'Prioridade retirada.': 'Priority removed.',
  'Passou por lá? Ainda está assim?': 'Been there? Is it still like this?',
  'Já foi resolvido': "It's been fixed",
  'Não encontrei': "I couldn't find it",
  'Não muda o estado da ocorrência: só avisa a AMPT para ir confirmar.': "This doesn't change the report's status: it just tells AMPT to go and check.",
  'Obrigado. A AMPT vai confirmar no local. Toque outra vez para retirar.': 'Thanks. AMPT will check on site. Tap again to undo.',
  'Obrigado. A AMPT vai confirmar.': 'Thanks. AMPT will check.',
  'Resposta retirada.': 'Answer removed.',
  'Confirmado no local por {who}, {date}': 'Checked on site by {who}, {date}',
  'Confirmado no local por {who}': 'Checked on site by {who}',
  'Pessoas que dizem que já não está lá': "People who say it's no longer there",
  'Link copiado.': 'Link copied.',
  'Copie o link:': 'Copy the link:',

  // ---------- pontos de fotografia da costa ----------
  'Opcional: ex. maré baixa, depois do temporal': 'Optional: e.g. low tide, after the storm',
  'Pré-visualização': 'Preview',
  'Escolha uma fotografia.': 'Choose a photo.',
  'Marque a caixa "Não sou um robô" e aguarde a verificação.': 'Tick the "I\'m not a robot" box and wait for the check.',
  'Fotografia enviada. Fica visível depois de aprovada.': 'Photo sent. It will be visible once approved.',
  'Ponto de fotografia da costa': 'Coastal photo point',
  'Como tirar a fotografia': 'How to take the photo',
  'Primeira fotografia': 'First photo',
  'Fotografia mais recente': 'Latest photo',
  '{n} fotografias, da mais recente para a mais antiga': '{n} photos, newest first',
  'Fotografia de {date}': 'Photo from {date}',
  'Ainda não há fotografias deste ponto. Seja o primeiro.': 'There are no photos of this spot yet. Be the first.',
  'Enviar uma fotografia deste ponto': 'Send a photo of this spot',
  Fotografia: 'Photo',
  'Siga as indicações acima para que as fotografias sejam comparáveis.': 'Follow the instructions above so the photos can be compared.',
  Nota: 'Note',
  'Enviar fotografia': 'Send photo',

  // ---------- formulário ----------
  'Toque no mapa para marcar o local do problema, ou use o botão GPS.': 'Tap the map to mark where the problem is, or use the GPS button.',
  'Voltar ao mapa': 'Back to the map',
  '← Voltar ao mapa': '← Back to the map',
  'A AMPT revê cada envio antes de o publicar e de o enviar à entidade responsável.': 'AMPT reviews every submission before publishing it and sending it to the body responsible.',
  'Onde é?': 'Where is it?',
  Local: 'Location',
  'Toque no mapa': 'Tap the map',
  'Usar GPS': 'Use GPS',
  'Toque no mapa para marcar o local exato, ou use a localização do telemóvel.': "Tap the map to mark the exact spot, or use your phone's location.",
  'O que se passa?': "What's wrong?",
  Assunto: 'Subject',
  'Ex.: Candeeiro apagado junto ao parque': 'E.g. Streetlight out next to the car park',
  Descrição: 'Description',
  'Desde quando? Há perigo para quem passa?': 'Since when? Is it dangerous for people passing by?',
  'Fotografias (opcional)': 'Photos (optional)',
  'Ajudam muito. Pode tirar ou escolher várias. Evite pessoas e matrículas.': 'They help a lot. You can take or choose several. Avoid people and number plates.',
  'Sugestão (opcional)': 'Suggestion (optional)',
  'O que propõe para resolver?': 'What do you suggest to fix it?',
  'Faz parte do levantamento': 'Part of the survey',
  'Quer acompanhar?': 'Want to follow it?',
  'Opcional. Só a AMPT vê estes dados: nunca são publicados nem enviados às entidades.': 'Optional. Only AMPT sees these details: they are never published or sent to other bodies.',
  Nome: 'Name',
  Email: 'Email',
  'Avisem-me por email quando o reporte for aprovado, encaminhado ou resolvido.': 'Email me when the report is approved, forwarded or fixed.',
  Website: 'Website',
  'Li a': 'I have read the',
  'informação sobre privacidade': 'privacy information',
  'e confirmo que a fotografia não identifica pessoas.': 'and confirm the photo does not identify anyone.',
  'Enviar para aprovação': 'Send for approval',
  'Já foi reportado aqui perto?': 'Already reported nearby?',
  'Se for o mesmo problema, basta confirmar. Ajuda a mostrar a urgência e evita repetições.': "If it's the same problem, just confirm it. It shows how urgent it is and avoids duplicates.",
  '{category}, a {m} m': '{category}, {m} m away',
  ', {n} já viram': ', {n} saw it',
  'Já confirmou': 'Already confirmed',
  'É este: também vi': "That's it: I saw it too",
  'A enviar…': 'Sending…',
  'Remover fotografia {n}': 'Remove photo {n}',
  '{n} de {max} fotografias.': '{n} of {max} photos.',
  'Até {max} fotografias.': 'Up to {max} photos.',
  'Já tem {max} fotografias, o máximo.': 'You already have {max} photos, the maximum.',
  'Só cabem mais {room}. As restantes foram ignoradas.': 'Only {room} more fit. The rest were left out.',
  'A preparar as fotografias…': 'Preparing the photos…',
  'Marque a localização no mapa (ou use o GPS).': 'Mark the location on the map (or use GPS).',
  'Escolha o tipo de problema.': 'Choose the type of problem.',
  'Indique o assunto.': 'Enter a subject.',
  'Descreva o problema.': 'Describe the problem.',
  'Confirme que leu a informação sobre privacidade.': 'Confirm that you have read the privacy information.',
  Guardado: 'Saved',
  'Está sem rede. O reporte ficou guardado neste telemóvel e é enviado automaticamente quando houver ligação.':
    "You're offline. The report has been saved on this phone and will be sent automatically when you're back online.",
  'Não feche a página antes de haver rede, ou volte a abri-la mais tarde.': 'Keep the page open until you have a connection, or open it again later.',
  'Reportar outro': 'Report another',
  'Ver o mapa': 'See the map',
  'Sem rede e não foi possível guardar o reporte neste dispositivo. Tente mais tarde.': "You're offline and the report could not be saved on this device. Please try again later.",
  'Reporte enviado.': 'Report sent.',
  'Reporte enviado: {ref}.': 'Report sent: {ref}.',
  'Não foi possível enviar "{title}": {error}': 'Could not send "{title}": {error}',
  'Não foi possível enviar agora. Tentaremos de novo.': "Couldn't send right now. We'll try again.",
  'Ainda sem rede.': 'Still offline.',
  'Ocorrência enviada para aprovação.': 'Report sent for approval.',
  'Obrigado!': 'Thank you!',
  'Já tínhamos recebido este reporte. Pode acompanhá-lo aqui.': 'We had already received this report. You can follow it here.',
  'Recebemos o seu reporte. Um membro da AMPT vai revê-lo em breve.': 'We have received your report. A member of AMPT will review it shortly.',
  'Acompanhe o seu reporte': 'Follow your report',
  'Guardámo-lo em "Os meus reportes" neste dispositivo. Guarde também o link, para o abrir noutro lado.':
    'We saved it under "My reports" on this device. Keep the link too, to open it elsewhere.',
  'Ver estado': 'See status',
  'Copiar link': 'Copy link',
  'Reportar outro problema': 'Report another problem',

  // ---------- acompanhamento ----------
  '{c} pessoa(s) também viram, {u} deram prioridade.': '{c} people also saw it, {u} gave it priority.',
  'Ver no mapa': 'See on the map',
  'Guardado em "Os meus reportes".': 'Saved under "My reports".',
  'Guardar neste dispositivo': 'Save on this device',
  'Está a receber avisos por email.': 'You are getting email updates.',
  'Deixou de receber emails sobre este reporte.': 'You will no longer get emails about this report.',
  'Deixar de receber emails': 'Stop emails',
  Recebida: 'Received',
  'Não foi publicada': 'Not published',
  'A AMPT reviu o reporte e decidiu não o publicar.': 'AMPT reviewed the report and decided not to publish it.',
  'Aprovada pela AMPT': 'Approved by AMPT',
  'Publicada no mapa.': 'Published on the map.',
  'Enviada a {entity}': 'Sent to {entity}',
  'Estado: {status}': 'Status: {status}',
  'Em resolução pela entidade': 'Being fixed by the responsible body',
  'Arquivada pela AMPT': 'Archived by AMPT',
  'A aguardar resolução pela entidade': 'Waiting to be fixed by the responsible body',
  'A aguardar encaminhamento pela AMPT': 'Waiting for AMPT to forward it',
  'À espera de revisão pela AMPT': 'Waiting for review by AMPT',
  'Só depois de aprovada é publicada e enviada às entidades.': 'It is only published and sent on once approved.',

  // ---------- seguir uma zona ----------
  'Toque no mapa no centro da zona que quer seguir (por exemplo, a sua casa).': 'Tap the map at the centre of the area you want to follow (your home, for example).',
  'Zona marcada. Pode ajustar tocando noutro ponto.': 'Area marked. You can adjust it by tapping somewhere else.',
  'Toque no mapa para escolher a zona.': 'Tap the map to choose the area.',
  'Indique um email válido.': 'Enter a valid email address.',
  'Falta confirmar': 'Confirmation needed',
  'Enviámos um email para {email}. Abra o link desse email para começar a receber avisos.': 'We sent an email to {email}. Open the link in it to start getting updates.',
  'Receba um email quando for publicada uma ocorrência perto de sua casa, mesmo quando não está na Tocha.':
    "Get an email when a report is published near your home, even when you're not in Tocha.",
  'Centro da zona': 'Centre of the area',
  'Avisar num raio de': 'Notify me within',
  'Nome da zona (opcional)': 'Name of the area (optional)',
  'Ex.: A minha casa, Rua do Norte': 'E.g. My house, Rua do Norte',
  'Vai receber um email para confirmar. Pode cancelar a qualquer momento.': "You'll get an email to confirm. You can cancel at any time.",
  'Seguir esta zona': 'Follow this area',
  'Um momento…': 'One moment…',
  Cancelado: 'Cancelled',
  'Deixou de seguir esta zona. Não vai receber mais emails sobre ela.': "You've stopped following this area. You won't get any more emails about it.",
  Confirmado: 'Confirmed',
  'Vai receber um email quando for publicada uma ocorrência a menos de {r} m de {place}.': "You'll get an email when a report is published within {r} m of {place}.",
  'este ponto': 'this spot',

  // ---------- resolvidas ----------
  'Resolvido na Tocha': 'Fixed in Tocha',
  'Resolvido em {date}, {days} dias depois de reportado.': 'Fixed on {date}, {days} days after it was reported.',
  'Reportado em {date}.': 'Reported on {date}.',
  'Tratado por: {who}.': 'Handled by: {who}.',
  'Um problema reportado pelos moradores e encaminhado pela AMPT já foi resolvido.': 'One problem reported by residents and forwarded by AMPT has already been fixed.',
  '{n} problemas reportados pelos moradores e encaminhados pela AMPT já foram resolvidos.': '{n} problems reported by residents and forwarded by AMPT have already been fixed.',
  'Ainda não há problemas resolvidos registados. Os primeiros aparecem aqui assim que forem tratados.': 'No fixed problems have been recorded yet. The first ones will appear here as soon as they are dealt with.',
  'Ver todos': 'See all',

  // ---------- componentes ----------
  'Escolha…': 'Choose…',
  'Procurar…': 'Search…',
  'Procurar em {label}': 'Search {label}',
  Fechar: 'Close',
  'Sem resultados.': 'No results.',
  'Tirar fotografia': 'Take a photo',
  'Escolher da galeria': 'Choose from gallery',
  'Escolher fotografias': 'Choose photos',
  'Escolher fotografia': 'Choose photo',
  'Sem ligação ao servidor. Verifique a rede e tente novamente.': 'No connection to the server. Check your network and try again.',
  '"{name}" não é uma fotografia. Só são aceites fotografias (JPEG, PNG, WebP ou HEIC).': '"{name}" is not a photo. Only photos are accepted (JPEG, PNG, WebP or HEIC).',
  'Não foi possível ler esta imagem. Experimente outra fotografia.': "This image couldn't be read. Try another photo.",
  'Não foi possível fazer a verificação automática.': 'The automatic check could not be completed.',

  // ---------- tipos, estados, avisos ----------
  'Vias e pavimentos': 'Roads and pavements',
  Acessibilidade: 'Accessibility',
  'Segurança rodoviária': 'Road safety',
  Iluminação: 'Street lighting',
  Ambiente: 'Environment',
  Drenagem: 'Drainage',
  Património: 'Heritage',
  'Mobiliário urbano': 'Street furniture',
  'Estacionamento e mobilidade': 'Parking and getting around',
  'Propostas de melhoria': 'Ideas for improvement',
  'Resíduos e limpeza': 'Rubbish and cleaning',
  'Água e saneamento': 'Water and sewage',
  'Praia e litoral': 'Beach and coast',
  'Dunas e floresta': 'Dunes and woodland',
  Nova: 'New',
  Encaminhada: 'Forwarded',
  'Em resolução': 'Being fixed',
  Resolvida: 'Fixed',
  Arquivada: 'Archived',
  Obras: 'Works',
  Evento: 'Event',
  Limpeza: 'Clean-up',
  'Corte de estrada': 'Road closure',
  Aviso: 'Notice',

  // ---------- mensagens do servidor ----------
  'A verificação "Não sou um robô" falhou ou expirou. Volte a marcar a caixa e envie de novo.': 'The "I\'m not a robot" check failed or expired. Tick the box again and resend.',
  'Assunto demasiado curto.': 'Subject too short.',
  'Atingiu o limite diário de envios. Tente amanhã.': "You've reached today's limit for submissions. Please try tomorrow.",
  'Atingiu o limite diário de fotografias. Envie o reporte sem fotografias ou tente amanhã.': "You've reached today's photo limit. Send the report without photos or try tomorrow.",
  'Demasiados envios. Tente mais tarde.': 'Too many submissions. Please try later.',
  'Demasiados pedidos. Tente mais tarde.': 'Too many requests. Please try later.',
  'Demasiados votos. Tente mais tarde.': 'Too many votes. Please try later.',
  'Distância inválida.': 'Invalid distance.',
  'Erro interno. Tente novamente.': 'Internal error. Please try again.',
  'Escolha o tipo de ocorrência.': 'Choose the type of problem.',
  'Este email já segue 5 zonas. Cancele uma antes de juntar outra.': 'This email already follows 5 areas. Cancel one before adding another.',
  'Esta ocorrência já está fechada.': 'This report is already closed.',
  'Este pedido já não existe. Pode fazer um novo.': 'This request no longer exists. You can make a new one.',
  'Fotografia não encontrada.': 'Photo not found.',
  'Há muitas ocorrências à espera de aprovação. Tente novamente mais tarde.': 'There are many reports waiting for approval. Please try again later.',
  'Indique o assunto (pelo menos 3 caracteres).': 'Enter a subject (at least 3 characters).',
  'Já enviou várias ocorrências na última hora. Tente mais tarde.': "You've sent several reports in the last hour. Please try later.",
  'Marque a localização no mapa.': 'Mark the location on the map.',
  'Não encontrado.': 'Not found.',
  'Não encontrámos este reporte.': "We couldn't find this report.",
  'Não encontrámos este reporte. Confirme o link.': "We couldn't find this report. Check the link.",
  'O email não parece válido.': "The email address doesn't look valid.",
  'O envio é demasiado grande (fotografia?).': 'The submission is too large (a photo?).',
  'Ocorrência não encontrada.': 'Report not found.',
  'Origem não autorizada.': 'Origin not allowed.',
  'Pedido inválido.': 'Invalid request.',
  'Ponto não encontrado.': 'Spot not found.',
  'Voto inválido.': 'Invalid vote.',
  'Só são aceites fotografias (JPEG, PNG, WebP ou HEIC).': 'Only photos are accepted (JPEG, PNG, WebP or HEIC).',
  'Fotografia inválida.': 'Invalid photo.',
  'De momento não é possível guardar mais fotografias. Envie o reporte sem fotografia; a AMPT já foi avisada.': "We can't store more photos right now. Send the report without a photo; AMPT has been notified.",
  'Este ficheiro não é uma fotografia válida.': 'This file is not a valid photo.',
  'Só são aceites fotografias (sem animações).': 'Only still photos are accepted (no animations).',
  'Não foi possível comprimir a fotografia o suficiente. Experimente outra.': "The photo couldn't be compressed enough. Try another one.",
};
