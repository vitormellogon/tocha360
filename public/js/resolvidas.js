// "O que já se resolveu": ocorrências resolvidas, com antes e depois.
// Com ?embed=1 mostra uma versão compacta (as 3 mais recentes) para embutir em praiadatocha.pt.
import { h, api, fill, fmtDate, withNums } from './ui.js';
import { icon } from './icons.js';
import { t, translateDom } from './i18n.js';

translateDom();

const main = document.getElementById('main');
const embed = new URLSearchParams(location.search).has('embed');
if (embed) {
  document.body.classList.add('embed');
  document.getElementById('site-header')?.remove();
}

const days = (a, b) => Math.max(0, Math.round((new Date(b) - new Date(a)) / 86400000));

(async () => {
  let cfg;
  let rows;
  try {
    [cfg, { rows }] = await Promise.all([api('api/config'), api('api/occurrences')]);
  } catch (e) {
    return fill(main, h('p', { class: 'alert alert-error' }, e.message));
  }
  const color = (name) => cfg.categories.find((c) => c.name === name)?.color || '#555';
  const done = rows.filter((r) => r.status === 'Resolvida').sort((a, b) => new Date(b.resolvedAt || b.createdAt) - new Date(a.resolvedAt || a.createdAt));
  const list = embed ? done.slice(0, 3) : done;
  const target = embed ? { target: '_top' } : {};

  const card = (r) =>
    h(
      'article',
      { class: 'solved' },
      r.photo && r.afterPhoto
        ? h(
            'div',
            { class: 'before-after' },
            h('figure', {}, h('img', { src: r.photo, alt: 'Antes', loading: 'lazy' }), h('figcaption', {}, 'Antes')),
            h('figure', {}, h('img', { src: r.afterPhoto, alt: 'Depois', loading: 'lazy' }), h('figcaption', {}, 'Depois')),
          )
        : r.afterPhoto || r.photo
          ? h('figure', { class: 'solved-photo' }, h('img', { src: r.afterPhoto || r.photo, alt: '', loading: 'lazy' }))
          : null,
      h(
        'div',
        { class: 'solved-body' },
        h('span', { class: 'chip chip-cat', style: { '--c': color(r.category) } }, icon(r.category, 15), r.category),
        h('h2', { class: 'solved-title' }, withNums(r.title)),
        h(
          'p',
          { class: 'small muted' },
          r.resolvedAt ? t('Resolvido em {date}, {days} dias depois de reportado.', { date: fmtDate(r.resolvedAt), days: days(r.createdAt, r.resolvedAt) }) : t('Reportado em {date}.', { date: fmtDate(r.createdAt) }),
          r.forwardedTo.length ? ' ' + t('Tratado por: {who}.', { who: r.forwardedTo.join(', ') }) : '',
        ),
        h('a', { href: `./?o=${r.id}`, ...target }, 'Ver no mapa'),
      ),
    );

  fill(
    main,
    embed
      ? h('h2', { class: 'embed-title' }, 'Resolvido na Tocha')
      : [
          h('h1', { class: 'hero' }, 'O que já se resolveu'),
          h(
            'p',
            { class: 'lead' },
            done.length
              ? done.length === 1
                ? t('Um problema reportado pelos moradores e encaminhado pela AMPT já foi resolvido.')
                : t('{n} problemas reportados pelos moradores e encaminhados pela AMPT já foram resolvidos.', { n: done.length })
              : 'Ainda não há problemas resolvidos registados. Os primeiros aparecem aqui assim que forem tratados.',
          ),
        ],
    list.length ? h('div', { class: 'solved-grid' }, list.map(card)) : null,
    embed
      ? h('p', { class: 'small' }, h('a', { href: './resolvidas', target: '_top' }, 'Ver todos'), ' · ', h('a', { href: './', target: '_top' }, 'Reportar um problema'))
      : h('p', { style: { marginTop: '28px' } }, h('a', { class: 'btn btn-primary', href: './' }, 'Reportar um problema')),
  );
})();
