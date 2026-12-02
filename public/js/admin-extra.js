/* global L */
// Área AMPT — separadores Indicadores, Levantamentos, Avisos e Erosão.
import { h, api, fmtDate, field, alertBox, toast, fill, download, toCsv } from './ui.js';
import { iconPin, pickMarker, assetMarker } from './map.js';
import { segmented } from './picker.js';
import { icon } from './icons.js';

const pct = (n, max) => `${max ? Math.max(4, Math.round((n / max) * 100)) : 0}%`;

// ================= Indicadores =================
export async function renderIndicators(ctx, box) {
  fill(box, h('p', { class: 'muted' }, 'A calcular…'));
  let d;
  try {
    d = await api('api/admin/indicators');
  } catch (e) {
    return fill(box, alertBox(e.message));
  }
  const t = d.totals;
  const maxCat = Math.max(1, ...Object.values(d.byCategory));
  const maxMonth = Math.max(1, ...d.months.map((m) => m.count));
  const monthLabel = (k) => new Date(`${k}-15`).toLocaleDateString('pt-PT', { month: 'short' }).replace('.', '');

  const remind = async (r) => {
    const res = await ctx.act(() => api(`api/admin/dispatches/${r.dispatch_id}/remind`, { method: 'POST', body: {} }));
    if (res) {
      toast(res.sent ? `Lembrete enviado a ${r.entity_name}.` : `Registado. Contacte ${r.entity_name} pelo portal ou telefone.`);
      renderIndicators(ctx, box);
    }
  };

  fill(
    box,
    h(
      'div',
      { class: 'stats' },
      h('div', {}, h('b', {}, t.total || 0), h('small', {}, 'ocorrências')),
      h('div', {}, h('b', {}, t.open || 0), h('small', {}, 'abertas')),
      h('div', {}, h('b', {}, t.resolved || 0), h('small', {}, 'resolvidas')),
      h('div', {}, h('b', {}, t.subscribers || 0), h('small', {}, 'seguem zonas')),
    ),

    h('h2', {}, 'Tempo de resposta por entidade'),
    d.entities.length
      ? h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            { class: 'tbl' },
            h('thead', {}, h('tr', {}, h('th', {}, 'Entidade'), h('th', { class: 'n' }, 'Enviadas'), h('th', { class: 'n' }, 'Resolvidas'), h('th', { class: 'n' }, 'Média (dias)'), h('th', { class: 'n' }, 'Sem resposta'))),
            h(
              'tbody',
              {},
              d.entities.map((e) =>
                h(
                  'tr',
                  {},
                  h('td', {}, e.entity),
                  h('td', { class: 'n' }, e.total),
                  h('td', { class: 'n' }, e.resolved),
                  h('td', { class: 'n' }, e.avgDays ?? '—'),
                  h('td', { class: e.overdue ? 'n warn-text' : 'n' }, e.overdue ? `${e.overdue} > ${d.reminderDays} d` : '0'),
                ),
              ),
            ),
          ),
        )
      : h('p', { class: 'small muted' }, 'Ainda não há ocorrências enviadas a entidades.'),
    h('p', { class: 'small muted' }, 'Média = dias entre o envio à entidade e a ocorrência ser marcada como Resolvida.'),

    h('h2', {}, `À espera de resposta há mais de ${d.reminderDays} dias`),
    d.overdue.length
      ? h(
          'ul',
          { class: 'dispatches' },
          d.overdue.map((r) =>
            h(
              'li',
              { class: 'dispatch d-erro' },
              h('div', {}, h('strong', {}, r.entity_name), ' ', h('span', { class: 'chip d-chip-erro' }, `há ${r.waitingDays} dias`)),
              h('button', { type: 'button', class: 'btn-link', onclick: () => ctx.openDetail(r.occurrence_id) }, `${r.ref} · ${r.title}`),
              h('small', { class: 'muted' }, r.reminders ? `${r.reminders} lembrete(s), o último em ${fmtDate(r.last_reminder_at)}` : 'Ainda sem lembretes'),
              h('div', { class: 'actions', style: { margin: '6px 0 0' } }, h('button', { type: 'button', class: 'btn btn-small btn-ocean', onclick: () => remind(r) }, r.channel === 'email' ? 'Insistir por email' : 'Registar contacto')),
            ),
          ),
        )
      : h('p', { class: 'small muted' }, 'Nenhum pedido em atraso.'),

    d.topSupported.length ? h('h2', {}, 'Mais apoiadas pelos moradores') : null,
    d.topSupported.length
      ? h(
          'div',
          { class: 'list' },
          d.topSupported.map((o) =>
            h('button', { type: 'button', class: 'item', onclick: () => ctx.openDetail(o.id) }, h('span', { class: 'item-body' }, h('strong', {}, o.title), h('small', {}, `${o.ref} · ${o.category} · ${o.status}`), h('span', { class: 'counts' }, h('span', {}, icon('eye', 14), o.confirmations), h('span', {}, icon('up', 14), o.upvotes)))),
          ),
        )
      : null,

    h('h2', {}, 'Ocorrências aprovadas por tipo'),
    h(
      'div',
      { class: 'bars' },
      Object.entries(d.byCategory)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => h('div', { class: 'bar-row' }, h('span', { class: 'bar-label' }, k), h('span', { class: 'bar' }, h('span', { class: 'bar-fill', style: { width: pct(v, maxCat) } })), h('span', { class: 'bar-n' }, v))),
    ),

    h('h2', {}, 'Reportes por mês (últimos 12)'),
    h(
      'div',
      { class: 'cols', role: 'img', 'aria-label': d.months.map((m) => `${monthLabel(m.key)}: ${m.count}`).join(', ') },
      d.months.map((m) => h('div', { class: 'col' }, h('span', { class: 'col-n' }, m.count || ''), h('span', { class: 'col-bar', style: { height: pct(m.count, maxMonth) } }), h('span', { class: 'col-l' }, monthLabel(m.key)))),
    ),
  );
}

// ================= Levantamentos =================
export async function renderCampaigns(ctx, box) {
  let rows = [];
  try {
    rows = (await api('api/admin/campaigns')).rows;
  } catch (e) {
    return fill(box, alertBox(e.message));
  }
  const name = h('input', { maxlength: 100, placeholder: 'Ex.: Temporal de 12 de novembro' });
  const desc = h('textarea', { rows: 2, maxlength: 600, placeholder: 'O que pedir aos moradores (aparece na página pública).' });
  const err = h('div', {});
  const create = async (e) => {
    e.preventDefault();
    try {
      await api('api/admin/campaigns', { method: 'POST', body: { name: name.value, description: desc.value, active: true } });
      toast('Levantamento aberto. Já aparece na página pública.');
      renderCampaigns(ctx, box);
    } catch (e2) {
      fill(err, alertBox(e2.message));
    }
  };
  const toggle = async (c) => {
    const r = await ctx.act(() => api(`api/admin/campaigns/${c.id}`, { method: 'PUT', body: { active: !c.active } }), c.active ? 'Levantamento fechado.' : 'Levantamento reaberto.');
    if (r) renderCampaigns(ctx, box);
  };
  const exportCsv = (c) => {
    const occ = ctx.state.rows.filter((o) => o.campaign_id === c.id && o.moderation !== 'rejeitada');
    download(
      `levantamento-${c.id}.csv`,
      toCsv(occ, [
        ['Referência', (o) => o.ref],
        ['Data', (o) => o.created_at],
        ['Tipo', (o) => o.category],
        ['Assunto', (o) => o.title],
        ['Descrição', (o) => o.description],
        ['Medições', (o) => o.measurements],
        ['Estado', (o) => o.status],
        ['Latitude', (o) => o.latitude],
        ['Longitude', (o) => o.longitude],
        ['Confirmações', (o) => o.confirmations],
        ['Apoios', (o) => o.upvotes],
      ]),
      'text/csv;charset=utf-8',
    );
  };
  fill(
    box,
    h('p', { class: 'small' }, 'Depois de um temporal (ou noutra situação), abra um levantamento: aparece um aviso na página pública a pedir aos moradores que reportem estragos, e os reportes ficam agrupados num relatório pronto a enviar à APA, Câmara, ICNF…'),
    h('form', { class: 'form box', onsubmit: create }, h('h3', {}, 'Abrir um levantamento'), field('Nome', name), field('Pedido aos moradores', desc), err, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Abrir levantamento')),
    rows.length ? h('h2', {}, 'Levantamentos') : null,
    rows.map((c) =>
      h(
        'div',
        { class: `box campaign-row${c.active ? ' on' : ''}` },
        h('div', {}, h('strong', {}, c.name), ' ', c.active ? h('span', { class: 'chip chip-ok' }, 'Aberto') : h('span', { class: 'chip' }, 'Fechado')),
        h('p', { class: 'small muted', style: { margin: '4px 0' } }, `${c.total} ocorrência(s)${c.pending ? `, ${c.pending} por aprovar` : ''} · aberto em ${fmtDate(c.created_at)}${c.closed_at ? ` · fechado em ${fmtDate(c.closed_at)}` : ''}`),
        h(
          'div',
          { class: 'actions', style: { margin: '6px 0 0' } },
          h('button', { type: 'button', class: 'btn btn-small', onclick: () => ctx.showCampaign(c.id) }, 'Ver ocorrências'),
          h('a', { class: 'btn btn-small btn-ocean', href: `admin/levantamento/${c.id}`, target: '_blank', rel: 'noopener' }, 'Relatório para imprimir'),
          h('button', { type: 'button', class: 'btn btn-small', onclick: () => exportCsv(c) }, 'CSV'),
          h('button', { type: 'button', class: 'btn-link', onclick: () => toggle(c) }, c.active ? 'Fechar' : 'Reabrir'),
        ),
      ),
    ),
  );
}

// ================= Avisos =================
export async function renderNotices(ctx, box, editing = null) {
  let data;
  try {
    data = await api('api/admin/notices');
  } catch (e) {
    return fill(box, alertBox(e.message));
  }
  const today = new Date().toISOString().slice(0, 10);
  const v = editing ? { ...editing } : { kind: 'Aviso', title: '', body: '', lat: null, lng: null, starts_on: today, ends_on: '' };
  let marker = null;

  const drawAll = () => {
    ctx.extraLayer.clearLayers();
    for (const n of data.rows.filter((x) => x.lat != null)) iconPin([n.lat, n.lng], 'megaphone', '#072848', { title: n.title }).bindTooltip(n.title).addTo(ctx.extraLayer);
  };
  drawAll();
  const showLoc = () => {
    marker?.remove();
    marker = v.lat != null ? pickMarker([v.lat, v.lng]).addTo(ctx.extraLayer) : null;
    loc.textContent = v.lat != null ? `${v.lat.toFixed(5)}, ${v.lng.toFixed(5)}` : 'Sem local no mapa';
  };
  const loc = h('span', { class: 'small muted' });
  const title = h('input', { value: v.title, maxlength: 120, placeholder: 'Ex.: Limpeza de praia no sábado' });
  const body = h('textarea', { rows: 3, maxlength: 1500 }, v.body || '');
  const starts = h('input', { type: 'date', value: v.starts_on });
  const ends = h('input', { type: 'date', value: v.ends_on || '' });
  const err = h('div', {});
  const kindSeg = segmented({ label: 'Tipo', value: v.kind, options: data.kinds.map((k) => ({ value: k, label: k })), onChange: (k) => (v.kind = k) });

  const save = async (e) => {
    e.preventDefault();
    const payload = { kind: v.kind, title: title.value, body: body.value, latitude: v.lat, longitude: v.lng, starts_on: starts.value, ends_on: ends.value };
    try {
      if (editing) await api(`api/admin/notices/${editing.id}`, { method: 'PUT', body: payload });
      else await api('api/admin/notices', { method: 'POST', body: payload });
      ctx.setMapPick(null);
      toast(editing ? 'Aviso atualizado.' : 'Aviso publicado.');
      renderNotices(ctx, box);
    } catch (e2) {
      fill(err, alertBox(e2.message));
    }
  };
  const del = async (n) => {
    if (!confirm(`Apagar o aviso "${n.title}"?`)) return;
    await ctx.act(() => api(`api/admin/notices/${n.id}`, { method: 'DELETE' }), 'Aviso apagado.');
    renderNotices(ctx, box);
  };
  const active = (n) => n.starts_on <= today && (!n.ends_on || n.ends_on >= today);

  fill(
    box,
    h(
      'form',
      { class: 'form box', onsubmit: save },
      h('h3', {}, editing ? 'Editar aviso' : 'Novo aviso'),
      kindSeg.root,
      field('Título', title),
      field('Texto', body),
      h('div', { class: 'row2' }, field('De', starts), field('Até (opcional)', ends)),
      h(
        'div',
        { class: 'field' },
        h('span', { class: 'field-label' }, 'Local no mapa (opcional)'),
        loc,
        h(
          'div',
          { class: 'actions', style: { margin: '4px 0 0' } },
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-small',
              onclick: () => {
                ctx.setFooter('Clique no mapa para marcar o local do aviso.', 'ok');
                ctx.setMapPick((lat, lng) => {
                  v.lat = lat;
                  v.lng = lng;
                  showLoc();
                });
              },
            },
            'Marcar no mapa',
          ),
          h('button', { type: 'button', class: 'btn-link', onclick: () => { v.lat = null; v.lng = null; showLoc(); } }, 'Sem local'),
        ),
      ),
      err,
      h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'btn btn-primary' }, editing ? 'Guardar' : 'Publicar aviso'), editing ? h('button', { type: 'button', class: 'btn-link', onclick: () => renderNotices(ctx, box) }, 'Cancelar') : null),
    ),
    data.rows.length ? h('h2', {}, 'Avisos') : null,
    data.rows.map((n) =>
      h(
        'div',
        { class: 'box' },
        h('div', {}, h('span', { class: 'chip' }, n.kind), ' ', active(n) ? h('span', { class: 'chip chip-ok' }, 'Visível') : h('span', { class: 'chip' }, n.starts_on > today ? 'Agendado' : 'Terminado')),
        h('strong', { style: { display: 'block', marginTop: '6px' } }, n.title),
        h('small', { class: 'muted' }, `${n.starts_on}${n.ends_on ? ` a ${n.ends_on}` : ''}${n.lat != null ? ' · com local no mapa' : ''}`),
        h('div', { class: 'actions', style: { margin: '6px 0 0' } }, h('button', { type: 'button', class: 'btn btn-small', onclick: () => renderNotices(ctx, box, n) }, 'Editar'), h('button', { type: 'button', class: 'btn-link', onclick: () => del(n) }, 'Apagar')),
      ),
    ),
  );
  showLoc();
}

// ================= Erosão (pontos de fotografia) =================
export async function renderPoints(ctx, box) {
  let data;
  try {
    data = await api('api/admin/photo-points');
  } catch (e) {
    return fill(box, alertBox(e.message));
  }
  ctx.extraLayer.clearLayers();
  for (const p of data.rows) iconPin([p.lat, p.lng], 'camera', '#0e7490', { title: p.name }).bindTooltip(p.name).addTo(ctx.extraLayer);

  const v = { lat: null, lng: null };
  let marker = null;
  const loc = h('span', { class: 'small muted' }, 'Clique em "Marcar no mapa" e depois no local exato.');
  const name = h('input', { maxlength: 80, placeholder: 'Ex.: Duna junto ao passadiço norte' });
  const instr = h('textarea', { rows: 3, maxlength: 400, placeholder: 'Ex.: De pé no último degrau do passadiço, virado para norte, com o poste à esquerda.' });
  const err = h('div', {});
  const create = async (e) => {
    e.preventDefault();
    try {
      await api('api/admin/photo-points', { method: 'POST', body: { name: name.value, instructions: instr.value, latitude: v.lat, longitude: v.lng } });
      ctx.setMapPick(null);
      toast('Ponto criado.');
      renderPoints(ctx, box);
    } catch (e2) {
      fill(err, alertBox(e2.message));
    }
  };
  const moderate = async (x, action) => {
    const r = await ctx.act(() => api(`api/admin/point-photos/${x.id}/moderate`, { method: 'POST', body: { action } }), action === 'aprovar' ? 'Fotografia aprovada.' : 'Fotografia rejeitada.');
    if (r) renderPoints(ctx, box);
  };
  const toggle = async (p) => {
    const r = await ctx.act(() => api(`api/admin/photo-points/${p.id}`, { method: 'PUT', body: { active: !p.active } }));
    if (r) renderPoints(ctx, box);
  };

  fill(
    box,
    h('p', { class: 'small' }, 'Pontos fixos onde qualquer pessoa pode tirar a mesma fotografia de tempos a tempos. Com o tempo, mostram a evolução das dunas e da praia, um registo útil para a APA.'),
    data.pending.length ? h('h2', {}, `Fotografias por aprovar (${data.pending.length})`) : null,
    data.pending.length
      ? h(
          'div',
          { class: 'gallery' },
          data.pending.map((x) =>
            h(
              'figure',
              {},
              h('a', { href: x.url, target: '_blank', rel: 'noopener' }, h('img', { src: x.url, alt: '' })),
              h('figcaption', {}, h('strong', {}, x.point_name), h('br'), fmtDate(x.created_at), x.note ? ` · ${x.note}` : ''),
              h('div', { class: 'actions', style: { margin: '4px 0 0' } }, h('button', { type: 'button', class: 'btn btn-small btn-ocean', onclick: () => moderate(x, 'aprovar') }, 'Aprovar'), h('button', { type: 'button', class: 'btn-link', onclick: () => moderate(x, 'rejeitar') }, 'Rejeitar')),
            ),
          ),
        )
      : null,
    h(
      'form',
      { class: 'form box', onsubmit: create },
      h('h3', {}, 'Novo ponto'),
      field('Nome', name),
      field('Como tirar a fotografia', instr),
      h(
        'div',
        { class: 'field' },
        h('span', { class: 'field-label' }, 'Local'),
        loc,
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-small',
            style: { alignSelf: 'flex-start', marginTop: '4px' },
            onclick: () => {
              ctx.setFooter('Clique no mapa no local exato do ponto.', 'ok');
              ctx.setMapPick((lat, lng) => {
                v.lat = lat;
                v.lng = lng;
                marker?.remove();
                marker = pickMarker([lat, lng]).addTo(ctx.extraLayer);
                loc.textContent = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
              });
            },
          },
          'Marcar no mapa',
        ),
      ),
      err,
      h('button', { type: 'submit', class: 'btn btn-primary' }, 'Criar ponto'),
    ),
    data.rows.length ? h('h2', {}, 'Pontos') : null,
    data.rows.map((p) =>
      h(
        'div',
        { class: 'box' },
        h('div', {}, h('strong', {}, p.name), ' ', p.active ? h('span', { class: 'chip chip-ok' }, 'Ativo') : h('span', { class: 'chip' }, 'Desativado')),
        h('small', { class: 'muted' }, `${p.approved} fotografia(s)${p.pending ? `, ${p.pending} por aprovar` : ''}`),
        h('div', { class: 'actions', style: { margin: '6px 0 0' } }, h('a', { class: 'btn btn-small', href: `./?ponto=${p.id}`, target: '_blank', rel: 'noopener' }, 'Ver página pública'), h('button', { type: 'button', class: 'btn-link', onclick: () => toggle(p) }, p.active ? 'Desativar' : 'Ativar')),
      ),
    ),
  );
}

// ================= Equipamentos (postes, contentores…) =================
export async function renderAssets(ctx, box) {
  let data;
  let pub;
  try {
    [data, pub] = await Promise.all([api('api/admin/assets'), api('api/assets')]);
  } catch (e) {
    return fill(box, alertBox(e.message));
  }
  const kinds = pub.kinds;
  const label = (id) => kinds.find((k) => k.id === id)?.label || id;
  let kind = 'candeeiro';
  let mapping = false;

  const draw = (rows) => {
    ctx.extraLayer.clearLayers();
    for (const a of rows) {
      assetMarker(a, kinds.find((k) => k.id === a.kind))
        .bindTooltip(`${label(a.kind)}${a.ref ? ` nº ${a.ref}` : ''}`)
        .on('click', async () => {
          if (mapping) return;
          if (!confirm(`Retirar do mapa: ${label(a.kind)}${a.ref ? ` nº ${a.ref}` : ''}?`)) return;
          await ctx.act(() => api(`api/admin/assets/${a.id}`, { method: 'DELETE' }), 'Retirado do mapa.');
          renderAssets(ctx, box);
        })
        .addTo(ctx.extraLayer);
    }
  };
  draw(pub.rows);
  if (ctx.state.m.map.getZoom() < 16) ctx.state.m.map.setZoom(16);

  const totals = {};
  for (const c of data.counts) {
    totals[c.kind] = totals[c.kind] || { osm: 0, mapillary: 0, ampt: 0, importado: 0 };
    totals[c.kind][c.source] = c.n;
  }
  const ref = h('input', { maxlength: 40, placeholder: 'Opcional: nº do poste' });
  const modeBtn = h('button', { type: 'button', class: 'btn btn-ocean' }, 'Começar a marcar no mapa');
  modeBtn.addEventListener('click', () => {
    mapping = !mapping;
    modeBtn.textContent = mapping ? 'Parar de marcar' : 'Começar a marcar no mapa';
    modeBtn.className = mapping ? 'btn btn-active' : 'btn btn-ocean';
    if (!mapping) return ctx.setMapPick(null);
    ctx.setFooter(`Cada clique no mapa acrescenta: ${label(kind)}.`, 'ok');
    ctx.setMapPick(async (lat, lng) => {
      try {
        await api('api/admin/assets', { method: 'POST', body: { kind, latitude: lat, longitude: lng, ref: ref.value } });
        ref.value = '';
        pub = await api('api/assets');
        draw(pub.rows);
        toast(`${label(kind)} acrescentado.`);
      } catch (e) {
        toast(e.message, 'error');
      }
    });
  });

  let importKind = 'candeeiro';
  const result = h('div', {});
  const fileInput = h('input', {
    type: 'file',
    accept: '.csv,.geojson,.json,text/csv,application/geo+json',
    onchange: async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const r = await api('api/admin/assets/import', { method: 'POST', body: { kind: importKind, text: await f.text() } });
        fill(result, alertBox(`Importados ${r.added} equipamentos${r.outside ? ` (${r.outside} ignorados por estarem fora da área ou sem coordenadas)` : ''}.${r.replaced ? ` ${r.replaced} repetidos do OpenStreetMap ou do Mapillary foram retirados.` : ''}`, 'ok'));
        renderAssets(ctx, box);
      } catch (e2) {
        fill(result, alertBox(e2.message));
      }
    },
  });

  fill(
    box,
    h('p', { class: 'small' }, 'No mapa público, cada tipo de equipamento só aparece quando o morador escolhe a categoria correspondente (ex.: Iluminação mostra os candeeiros). Ao tocar num deles, o reporte fica ligado a esse equipamento.'),
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        { class: 'tbl' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Tipo'), h('th', {}, 'Categoria'), h('th', { class: 'n' }, 'OpenStreetMap'), h('th', { class: 'n' }, 'Mapillary'), h('th', { class: 'n' }, 'AMPT'), h('th', { class: 'n' }, 'Importados'))),
        h('tbody', {}, kinds.map((k) => h('tr', {}, h('td', {}, k.label), h('td', { class: 'small muted' }, k.category), h('td', { class: 'n' }, totals[k.id]?.osm || 0), h('td', { class: 'n' }, totals[k.id]?.mapillary || 0), h('td', { class: 'n' }, totals[k.id]?.ampt || 0), h('td', { class: 'n' }, totals[k.id]?.importado || 0)))),
      ),
    ),
    h('p', { class: 'small muted' }, 'Segundo os dados abertos da E-REDES, a freguesia da Tocha tem cerca de 2580 luminárias. Complete o mapa com o inventário no terreno ou importando um ficheiro (por exemplo, pedido à E-REDES ou à Câmara).'),
    h(
      'div',
      { class: 'form box' },
      h('h3', {}, 'Inventário no terreno'),
      segmented({ label: 'Tipo', value: kind, options: kinds.map((k) => ({ value: k.id, label: k.label })), onChange: (v) => { kind = v; if (mapping) ctx.setFooter(`Cada clique no mapa acrescenta: ${label(kind)}.`, 'ok'); } }).root,
      field('Número (opcional)', ref, 'Se o poste tiver uma chapa com número, escreva-o antes de clicar.'),
      modeBtn,
      h('p', { class: 'small muted', style: { margin: 0 } }, 'Para retirar um equipamento, pare de marcar e clique nele no mapa.'),
    ),
    h(
      'div',
      { class: 'form box' },
      h('h3', {}, 'Importar ficheiro'),
      h('p', { class: 'small', style: { margin: 0 } }, 'CSV com colunas "latitude" e "longitude" ou uma coluna "WKT" com POINT (como exporta o QGIS ou o Google My Maps), e opcionalmente "ref" com o número; ou GeoJSON de pontos. Só entram os que ficam dentro da área do Tocha 360. Os repetidos do OpenStreetMap ou do Mapillary a menos de 8 m são retirados.'),
      segmented({ label: 'Tipo dos equipamentos do ficheiro', value: importKind, options: kinds.map((k) => ({ value: k.id, label: k.label })), onChange: (v) => (importKind = v) }).root,
      field('Ficheiro', fileInput),
      result,
    ),
  );
}
