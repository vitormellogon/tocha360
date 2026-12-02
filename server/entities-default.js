// Entidades criadas na primeira execução. Os contactos ficam por preencher
// de propósito: confirme-os junto de cada entidade e preencha-os no separador
// "Entidades" da área de administração. Uma entidade de email sem endereço
// nunca recebe nada (o envio fica marcado com erro).
//
// Canais:
//   email   – a app envia um email com a ocorrência e a fotografia.
//   portal  – a entidade só aceita pedidos no seu próprio portal/linha
//             (ex.: E-REDES). A app prepara o texto, o admin submete-o no
//             portal e regista o número do pedido.
//   webhook – integração por API (HTTP POST JSON), se a entidade a fornecer.
export const DEFAULT_ENTITIES = [
  {
    id: 'eredes',
    name: 'E-REDES',
    channel: 'portal',
    portal_url: 'https://www.e-redes.pt',
    instructions:
      'Avarias de iluminação pública: registar o pedido no portal da E-REDES (ou pela linha de avarias) e copiar aqui o número do pedido.',
    categories: ['Iluminação'],
    sort: 10,
  },
  {
    id: 'inova',
    name: 'INOVA – Empresa Municipal (Cantanhede)',
    channel: 'email',
    instructions: 'Resíduos, limpeza urbana, água e saneamento.',
    categories: ['Resíduos e limpeza', 'Água e saneamento'],
    sort: 20,
  },
  {
    id: 'ersuc',
    name: 'ERSUC – Resíduos Sólidos do Centro',
    channel: 'email',
    instructions: 'Ecopontos (recolha seletiva): recolha, ecopontos cheios, danificados ou em falta.',
    categories: ['Resíduos e limpeza'],
    sort: 25,
  },
  {
    id: 'jf-tocha',
    name: 'Junta de Freguesia da Tocha',
    channel: 'email',
    instructions: 'Arruamentos, espaços públicos e pequenas intervenções locais.',
    categories: ['Vias e pavimentos', 'Mobiliário urbano', 'Resíduos e limpeza', 'Acessibilidade', 'Propostas de melhoria'],
    sort: 30,
  },
  {
    id: 'cm-cantanhede',
    name: 'Câmara Municipal de Cantanhede',
    channel: 'email',
    instructions: 'Vias municipais, sinalização, drenagem pluvial, estacionamento, património e equipamentos.',
    categories: [
      'Vias e pavimentos',
      'Acessibilidade',
      'Segurança rodoviária',
      'Drenagem',
      'Património',
      'Mobiliário urbano',
      'Estacionamento e mobilidade',
      'Ambiente',
      'Propostas de melhoria',
    ],
    sort: 40,
  },
  {
    id: 'apa',
    name: 'APA – Agência Portuguesa do Ambiente (ARH Centro)',
    channel: 'email',
    instructions: 'Orla costeira, erosão, praia e domínio hídrico.',
    categories: ['Praia e litoral'],
    sort: 50,
  },
  {
    id: 'icnf',
    name: 'ICNF – Conservação da Natureza e Florestas',
    channel: 'email',
    instructions: 'Dunas, mata e perímetro florestal.',
    categories: ['Dunas e floresta'],
    sort: 60,
  },
  {
    id: 'gnr-sepna',
    name: 'GNR – SEPNA (ambiente)',
    channel: 'portal',
    instructions:
      'Infrações ambientais (ex.: despejos ilegais, abate de árvores, construção em duna). Contactar a linha SOS Ambiente e Território e registar aqui a referência.',
    categories: [],
    sort: 70,
  },
];
