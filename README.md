# TOCHA 360° — Observatório da Tocha

Plataforma da **AMPT – Associação de Moradores da Praia da Tocha** para recolher, validar e encaminhar ocorrências (iluminação, lixo, vias, dunas, etc.).

- **Moradores** marcam o local no mapa (ou com o GPS do telemóvel), descrevem o problema e juntam uma fotografia.
- **Administradores da AMPT** revêem cada ocorrência e só depois a aprovam, publicam e enviam às entidades.
- **Entidades** (E-REDES, INOVA, Junta de Freguesia da Tocha, Câmara Municipal de Cantanhede, APA, ICNF, GNR-SEPNA, …) recebem a ocorrência pelo canal de cada uma.

O mapa usa OpenStreetMap e está limitado à **freguesia da Tocha mais uma margem de 2 km**. Os limites são os oficiais (CAOP, via OpenStreetMap). A área exterior fica escurecida e o servidor recusa pontos fora dela. Para atualizar os limites ou mudar a margem, use `node scripts/build-territorio.mjs` (constantes `AREA_FREGUESIA` e `AREA_MARGEM_KM`).

Há também uma página de demonstração em `/territorio` ("Cantanhede 360"): o concelho de Cantanhede por freguesia, com margem de 2 km. Serve só para mostrar uma possível versão futura e não altera a aplicação.

## Regra principal: nada sai sem aprovação

| Passo | Quem | O que acontece |
|---|---|---|
| 1. Reporte | Morador | Fica **por aprovar**. Não é público e não é enviado a ninguém. |
| 2. Moderação | Admin AMPT | Corrige o texto, a localização e a avaliação técnica (prioridade, medições, referência legal, prazo). |
| 3. Aprovar e enviar | Admin AMPT | Escolhe as entidades (pré-selecionadas pela categoria) e confirma. Só então a ocorrência é publicada e enviada. |
| 4. Acompanhamento | Admin AMPT | Regista o nº do pedido de cada entidade e atualiza o estado (Encaminhada, Em resolução, Resolvida). |

O servidor recusa qualquer envio de uma ocorrência que não esteja aprovada (erro 409), mesmo que alguém chame a API diretamente.

## Funcionalidades para moradores

- **Reportar** com fotografia (no telemóvel, "Tirar fotografia" abre logo a câmara), GPS e tipo de problema. As categorias aparecem todas, por ordem de época: no verão primeiro lixo, estacionamento e praia; no inverno drenagem, iluminação e dunas.
- **"Também vi isto"** (confirma que o problema existe) e **"Dar prioridade"** (apoio, mesmo sem ter visto). Um voto de cada tipo por pessoa. Ao reportar, a app mostra o que já foi reportado a menos de 80 m para evitar duplicados.
- **Acompanhar o reporte:** link pessoal com o percurso (recebida, aprovada, entidades notificadas, mudanças de estado, resolvida) e emails opcionais em cada passo. Os links ficam em "Os meus reportes" no próprio telemóvel.
- **Percurso público** no detalhe de cada ocorrência: entidades notificadas e estados, com datas.
- **Seguir uma zona:** email quando é publicada uma ocorrência perto de um ponto (100 m a 1 km). Com confirmação por email e link para cancelar.
- **Avisos da AMPT** (obras, eventos, limpezas, cortes de estrada), na lista e no mapa.
- **Levantamentos** (ex.: depois de um temporal): aviso na página pública e relatório imprimível para enviar à APA, Câmara, ICNF.
- **Pontos de fotografia da costa:** a mesma fotografia tirada ao longo do tempo para acompanhar a erosão.
- **"O que já se resolveu"** (`/resolvidas`), com antes e depois. Versão para embutir em praiadatocha.pt: `/resolvidas?embed=1`.
- **Sem rede:** a app abre com o mapa já visto e os reportes ficam em fila até haver ligação.

- **Versão em inglês:** botão PT / EN no cabeçalho (ou `?lang=en`). Abre em inglês por omissão quando o navegador não está em português. A tradução está em `public/js/i18n.js`: o código continua em português e cada frase é traduzida ao ser mostrada. Ao acrescentar texto novo, junte a frase ao dicionário `EN`. A área AMPT, os emails e o que as pessoas escrevem ficam em português. A política de privacidade em inglês é `public/privacy.html` (manter igual à portuguesa).

## Para a AMPT

- **Indicadores:** tempo médio de resposta por entidade, pedidos sem resposta há mais de 15 dias (com botão "Insistir"), mais apoiadas, por tipo e por mês.
- **Resumo diário** por email (`ADMIN_NOTIFY_EMAIL`) com o que está por aprovar e os pedidos em atraso.
- **Apagamento automático** dos dados de contacto 12 meses depois de a ocorrência ser resolvida, arquivada ou recusada (`RETENTION_MONTHS`).

### Equipamentos no mapa (candeeiros, contentores, bancos…)

Só aparecem quando o morador escolhe a categoria (ex.: Iluminação mostra os candeeiros). Os dados base estão em `server/data/` e entram no arranque:

| Fonte | Ficheiro | Para atualizar |
|---|---|---|
| OpenStreetMap | `mobiliario-osm.json` | `node scripts/build-mobiliario.mjs` |
| Mapillary (deteção automática nas fotografias de rua) | `mobiliario-mapillary.json` | `node --env-file=.env scripts/build-mapillary.mjs` (precisa de `MAPILLARY_TOKEN`) |
| Inventário no terreno da AMPT | `mobiliario-ampt.json`, a partir de `inventario/` (KMZ do Google My Maps, CSV ou GeoJSON) | `node scripts/build-inventario.mjs` |

O inventário da AMPT tem prioridade: dentro da zona que cobre (o contorno dos seus pontos de cada tipo, mais 25 m), os equipamentos desse tipo do OpenStreetMap e do Mapillary são retirados em cada arranque, para não haver postes em duplicado; fora dela, só os que estejam a menos de 8 m de um ponto da AMPT. Para acrescentar um levantamento, ponha o ficheiro (KMZ/KML, ou CSV com `latitude`/`longitude` ou `WKT`) em `inventario/`, junte-o à lista `FICHEIROS` do script (num KMZ, indique os nomes dos pontos a usar) e volte a gerar. No painel (separador Equipamentos) também se pode marcar no mapa, retirar ou importar ficheiros.

## Como cada entidade é notificada

| Canal | Funcionamento | Usar para |
|---|---|---|
| **Email** | A app envia um email com o texto, a localização, o link do mapa e a fotografia em anexo. | Junta, Câmara, INOVA, APA, ICNF |
| **Portal / manual** | A app prepara o texto. O admin clica em "Copiar texto", abre o portal da entidade, submete o pedido e regista o nº do pedido. | **E-REDES** (iluminação pública), linha SOS Ambiente (GNR-SEPNA) |
| **API (webhook)** | A app faz `POST` JSON para o URL da entidade, com assinatura HMAC opcional no cabeçalho `X-AMPT-Signature`. | Uma entidade que forneça uma API |

> **E-REDES:** que saibamos, a E-REDES não tem uma API pública para criar pedidos a partir de plataformas de terceiros. Por isso vem configurada como "Portal / manual". Se a E-REDES ou a Câmara disponibilizarem um email dedicado ou uma API para a Associação, basta mudar o canal no separador **Entidades**, sem alterar código.

**O nome e o email do morador nunca são enviados às entidades nem publicados.**

Os contactos das entidades vêm **vazios de propósito**. Confirme-os junto de cada entidade e preencha-os na área de administração (separador **Entidades**). Uma entidade de email sem endereço fica com o envio marcado como erro e pode ser reenviada depois de configurada.

## Experimentar no computador

Requer Node.js 22.13 ou superior.

```bash
npm install
npm run create-admin -- amptocha "AMPT"   # pede a palavra-passe (mín. 10 caracteres)
npm start                                  # http://localhost:3000
```

- Mapa público: `http://localhost:3000`
- Área AMPT: `http://localhost:3000/admin`

Sem `SMTP_HOST` configurado, os emails **não são enviados**. Ficam guardados em `data/outbox/*.eml` (podem ser abertos no Mail/Outlook) e a área de administração mostra um aviso de "modo de teste".

## Pôr em produção

A app fica disponível em **https://tocha360.praiadatocha.pt** e em **https://praiadatocha.pt/tocha360**. Os passos para quem gere o domínio e o site atual (servidor, DNS, CloudFront, email, cópias de segurança) estão em **[INSTALACAO.md](INSTALACAO.md)**.

## Demonstração temporária (sem servidor)

Para pôr pessoas a testar antes da instalação definitiva, pode abrir-se um túnel Cloudflare gratuito a partir de um computador:

```bash
brew install cloudflared
cloudflared tunnel --url http://127.0.0.1:3000            # mostra um endereço https://….trycloudflare.com
PUBLIC_URL=https://….trycloudflare.com HOST=127.0.0.1 TRUST_CLOUDFLARE=1 npm start
```

Limitações:
- só funciona enquanto o computador estiver ligado e acordado;
- o endereço muda sempre que o túnel é reiniciado;
- não há garantia de disponibilidade.

Serve apenas para demonstração.

## Proteção contra spam

| Camada | O que faz |
|---|---|
| Moderação | Nada é publicado nem enviado sem aprovação de um admin. |
| Captcha "Não sou um robô" (ALTCHA) | Prova de trabalho resolvida no navegador em cerca de 1 s. Alojado no próprio servidor: sem Google, sem cookies, sem dados para terceiros. Cada prova só vale uma vez e expira em 15 min. Também protege o login. |
| Limites | 10 envios por hora e 25 por dia por IP. Máximo de 10 por aprovar por remetente e de 300 por aprovar no total. 10 tentativas de login a cada 15 min. |
| Filtros | Campo-armadilha invisível, recusa de texto com vários links ou HTML e deteção de reenvios repetidos. |
| "É spam" | Na moderação, rejeita a ocorrência e bloqueia o remetente durante 30 dias. Os envios dele passam a ser ignorados em silêncio. |

Para isto, a app guarda apenas um *hash* do IP (pseudónimo, não reversível sem o segredo do servidor), que é apagado ao fim de 30 dias.

## Fotografias e armazenamento

Todas as fotografias passam pelo servidor ([server/photos.js](server/photos.js), com a biblioteca `sharp`):

- **só imagens verdadeiras:** o ficheiro é descodificado; PDF, vídeos, documentos ou ficheiros disfarçados são recusados. No telemóvel, a galeria só mostra fotografias;
- **sem metadados:** é removido tudo (EXIF, localização GPS, modelo do telemóvel, data, autor, XMP, perfil de cor). Fica só a imagem;
- **Full HD no máximo** (1920×1080 na horizontal, 1080×1920 na vertical), orientação corrigida e recomprimida em JPEG;
- **até 5 fotografias por reporte** (tiradas na hora ou escolhidas da galeria), cada uma com **1 MB no máximo já comprimida**. O telemóvel já as reduz antes de enviar, o que poupa dados móveis.

Limites contra uso excessivo de espaço (todos ajustáveis no `.env`):

| Regra | Por omissão | Variável |
|---|---|---|
| Fotografias por reporte | 5 | `MAX_PHOTOS_PER_REPORT` |
| Tamanho de cada fotografia guardada | 1 MB | `MAX_PHOTO_KB` |
| Tamanho máximo do ficheiro recebido | 6 MB | `MAX_PHOTO_INPUT_MB` |
| Fotografias por remetente em 24 h | 25 | `MAX_PHOTOS_PER_DAY` |
| Espaço total para fotografias (acima disso, avisa a AMPT e deixa de aceitar) | 2 GB | `MAX_STORAGE_MB` |
| Fotografias de ocorrências recusadas apagadas ao fim de | 30 dias | `REJECTED_PHOTO_DAYS` |

Além disso, as fotografias de reportes marcados como spam são apagadas de imediato, e uma tarefa automática apaga ficheiros sem dono (por exemplo, de envios interrompidos) e qualquer ficheiro que não seja uma fotografia. O espaço ocupado aparece nos **Indicadores**.

## Segurança e RGPD (o que já está feito)

- Dados num servidor que a AMPT escolhe na UE. Mapas, letras e bibliotecas são servidos localmente, sem Google Fonts nem CDNs.
- Fotografias reduzidas no telemóvel antes do envio, o que remove os metadados EXIF e GPS da câmara. As fotografias de ocorrências não aprovadas só são visíveis para admins.
- Palavras-passe guardadas com `scrypt`, sessões com cookie `HttpOnly` e `SameSite=Strict` que expiram ao fim de 12 h, proteção CSRF (só JSON da mesma origem) e limite de tentativas de login.
- Limite de envios por IP e campo-armadilha contra robôs.
- Cabeçalhos de segurança (CSP, HSTS, nosniff, Permissions-Policy).
- Na ficha de cada ocorrência, "Apagar dados do participante" e "Apagar ocorrência" servem para pedidos de apagamento. Há histórico de ações (sem dados pessoais).

**Antes de abrir ao público:**

- [ ] Completar `public/privacidade.html` (campos `[ ]`: NIPC, email, prazo de conservação, fornecedor de alojamento).
- [ ] Confirmar e preencher os contactos de cada entidade (separador **Entidades**).
- [ ] Configurar o SMTP e testar o envio de um email real para um endereço da AMPT.
- [ ] Usar palavras-passe fortes e criar uma conta por administrador (não partilhar a mesma).

## Estrutura

```
server/            API (Express + SQLite nativo do Node)
  index.js         rotas públicas e de administração
  dispatch.js      envio às entidades (email / portal / webhook)
  categories.js    categorias, estados e prioridades
  entities-default.js  entidades iniciais (só na 1.ª execução)
public/            interface (HTML + JavaScript sem build)
  index.html       mapa público e formulário de reporte
  admin.html       área AMPT: moderação, envio e entidades
  privacidade.html informação RGPD (rascunho a completar)
scripts/           create-admin.js, backup.js, build-*.mjs (dados base), import-assets.mjs
inventario/        levantamentos no terreno da AMPT (KMZ, CSV ou GeoJSON)
```

As categorias são as da demo tocha360.floot.app, mais quatro: Resíduos e limpeza, Água e saneamento, Praia e litoral, Dunas e floresta. Para as mudar, edite `server/categories.js`.
