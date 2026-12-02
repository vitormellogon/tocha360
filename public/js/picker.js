// Seletores personalizados, acessíveis (teclado e leitores de ecrã).
//  picker()    – lista de escolha (substitui <select>); no telemóvel abre como folha de baixo.
//  segmented() – fila de botões (escolha única) com contagens.
//  tiles()     – grelha de mosaicos com ícone (escolha única).
import { h } from './ui.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

let openPicker = null;
let uid = 0;

document.addEventListener('pointerdown', (e) => {
  if (openPicker && !openPicker.root.contains(e.target)) openPicker.close(false);
});

function swatch(o) {
  if (o.icon) return h('span', { class: 'opt-ic', style: { color: o.color || 'var(--navy)', background: o.color ? `${o.color}1f` : 'var(--sand-2)' } }, icon(o.icon, 18));
  if (o.color) return h('span', { class: 'opt-dot', style: { background: o.color } });
  return null;
}

/**
 * @param {object} cfg
 * @param {string} cfg.label
 * @param {{value:string,label:string,color?:string,icon?:string,count?:number,group?:string}[]} cfg.options
 * @param {string} cfg.value
 * @param {(v:string)=>void} cfg.onChange
 * @param {boolean} [cfg.searchable]
 * @param {string} [cfg.placeholder]
 */
export function picker({ label, options, value = '', onChange, searchable = false, placeholder = 'Escolha…', compact = false }) {
  const id = `pk${++uid}`;
  let current = value;
  let opts = options;
  let active = -1;
  let filtered = opts;

  const labelEl = h('span', { class: 'field-label', id: `${id}-label` }, label);
  const btnContent = h('span', { class: 'picker-value' });
  const btn = h(
    'button',
    {
      type: 'button',
      class: 'picker-btn',
      id: `${id}-btn`,
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      'aria-labelledby': `${id}-label ${id}-btn`,
    },
    btnContent,
    h('span', { class: 'picker-chev' }, icon('chevron', 18)),
  );
  const search = searchable ? h('input', { type: 'search', class: 'picker-search', placeholder: 'Procurar…', 'aria-label': t('Procurar em {label}', { label: t(label) }), autocomplete: 'off' }) : null;
  const list = h('ul', { class: 'picker-list', role: 'listbox', id: `${id}-list`, tabindex: '-1', 'aria-labelledby': `${id}-label` });
  const sheetHead = h(
    'div',
    { class: 'picker-head' },
    h('strong', {}, label),
    h('button', { type: 'button', class: 'picker-close', 'aria-label': 'Fechar', onclick: () => close(true) }, icon('close', 20)),
  );
  const pop = h('div', { class: 'picker-pop', hidden: true }, sheetHead, search, list);
  const backdrop = h('div', { class: 'picker-backdrop', hidden: true, onclick: () => close(true) });
  const root = h('div', { class: compact ? 'picker field compact' : 'picker field' }, labelEl, btn, backdrop, pop);

  function renderButton() {
    const o = opts.find((x) => x.value === current);
    btnContent.replaceChildren(
      ...(o ? [swatch(o), h('span', { class: 'picker-text' }, o.label)].filter(Boolean) : [h('span', { class: 'picker-text placeholder' }, placeholder)]),
    );
  }

  function renderList() {
    const q = search?.value.trim().toLowerCase() || '';
    filtered = opts.filter((o) => !q || `${o.label} ${t(o.label)} ${o.group || ''} ${t(o.group || '')}`.toLowerCase().includes(q));
    const items = [];
    let lastGroup;
    filtered.forEach((o, i) => {
      if (o.group && o.group !== lastGroup) {
        items.push(h('li', { class: 'picker-group', role: 'presentation' }, o.group));
        lastGroup = o.group;
      }
      const selected = o.value === current;
      items.push(
        h(
          'li',
          {
            role: 'option',
            id: `${id}-opt-${i}`,
            class: `picker-opt${i === active ? ' active' : ''}`,
            'aria-selected': selected ? 'true' : 'false',
            onpointermove: () => setActive(i, false),
            onclick: () => choose(i),
          },
          swatch(o),
          h('span', { class: 'opt-label' }, o.label),
          o.count != null ? h('span', { class: 'opt-count' }, o.count) : null,
          h('span', { class: 'opt-check' }, selected ? icon('check', 18) : null),
        ),
      );
    });
    if (!filtered.length) items.push(h('li', { class: 'picker-empty', role: 'presentation' }, 'Sem resultados.'));
    list.replaceChildren(...items.filter(Boolean));
    list.setAttribute('aria-activedescendant', active >= 0 ? `${id}-opt-${active}` : '');
  }

  function setActive(i, scroll = true) {
    if (!filtered.length) return;
    active = Math.max(0, Math.min(filtered.length - 1, i));
    list.querySelectorAll('.picker-opt').forEach((li) => li.classList.toggle('active', li.id === `${id}-opt-${active}`));
    list.setAttribute('aria-activedescendant', `${id}-opt-${active}`);
    if (scroll) document.getElementById(`${id}-opt-${active}`)?.scrollIntoView({ block: 'nearest' });
  }

  function open() {
    if (openPicker && openPicker !== api) openPicker.close(false);
    openPicker = api;
    if (search) search.value = '';
    active = Math.max(0, opts.findIndex((o) => o.value === current));
    renderList();
    pop.hidden = false;
    backdrop.hidden = false;
    root.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    (search || list).focus({ preventScroll: true });
    setActive(active);
  }

  function close(returnFocus) {
    pop.hidden = true;
    backdrop.hidden = true;
    root.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    if (openPicker === api) openPicker = null;
    if (returnFocus) btn.focus({ preventScroll: true });
  }

  function choose(i) {
    const o = filtered[i];
    if (!o) return;
    const changed = o.value !== current;
    current = o.value;
    renderButton();
    close(true);
    if (changed) onChange?.(current);
  }

  // Depois de escolher com Enter/Espaço o foco volta ao botão; o mesmo toque, ao ser solto,
  // não deve voltar a abrir a lista.
  let suppressClick = false;

  let typeBuf = '';
  let typeTimer;
  function onKey(e) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(active + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(active - 1);
    } else if (e.key === 'Home' && e.target !== search) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End' && e.target !== search) {
      e.preventDefault();
      setActive(filtered.length - 1);
    } else if (e.key === 'Enter' || (e.key === ' ' && e.target !== search)) {
      e.preventDefault();
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 400);
      choose(active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'Tab') {
      close(false);
    } else if (!search && e.key.length === 1 && /\S/.test(e.key)) {
      typeBuf += e.key.toLowerCase();
      clearTimeout(typeTimer);
      typeTimer = setTimeout(() => (typeBuf = ''), 600);
      const i = filtered.findIndex((o) => o.label.toLowerCase().startsWith(typeBuf));
      if (i >= 0) setActive(i);
    }
  }

  btn.addEventListener('click', () => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    if (pop.hidden) open();
    else close(true);
  });
  btn.addEventListener('keydown', (e) => {
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      open();
    }
  });
  list.addEventListener('keydown', onKey);
  search?.addEventListener('keydown', onKey);
  search?.addEventListener('input', () => {
    active = 0;
    renderList();
  });

  const api = {
    root,
    close,
    get value() {
      return current;
    },
    setValue(v) {
      current = v;
      renderButton();
    },
    setOptions(o) {
      opts = o;
      renderButton();
      if (!pop.hidden) renderList();
    },
  };
  renderButton();
  return api;
}

function radioGroup(container, buttons, getIndex, select) {
  container.addEventListener('keydown', (e) => {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (!(e.key in keys) && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const n = buttons.length;
    let i = getIndex();
    if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = n - 1;
    else i = (i + keys[e.key] + n) % n;
    select(i, true);
    buttons[i].focus();
  });
}

/** Fila de botões de escolha única (ex.: Estado), com contagem opcional. */
export function segmented({ label, options, value = '', onChange, scroll = true }) {
  const id = `sg${++uid}`;
  let current = value;
  const buttons = options.map((o, i) =>
    h(
      'button',
      {
        type: 'button',
        role: 'radio',
        class: 'seg-btn',
        'aria-checked': o.value === current ? 'true' : 'false',
        tabindex: o.value === current ? '0' : '-1',
        onclick: () => select(i),
      },
      o.color ? h('span', { class: 'opt-dot', style: { background: o.color } }) : null,
      h('span', {}, o.label),
      o.count != null ? h('span', { class: 'seg-count' }, o.count) : null,
    ),
  );
  if (!options.some((o) => o.value === current) && buttons[0]) buttons[0].tabIndex = 0;
  const group = h('div', { class: scroll ? 'seg scroll' : 'seg', role: 'radiogroup', 'aria-labelledby': `${id}-label` }, buttons);
  const root = h('div', { class: 'field' }, h('span', { class: 'field-label', id: `${id}-label` }, label), group);

  function select(i, fromKey) {
    const o = options[i];
    buttons.forEach((b, j) => {
      b.setAttribute('aria-checked', j === i ? 'true' : 'false');
      b.tabIndex = j === i ? 0 : -1;
    });
    if (!fromKey) buttons[i].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (o.value !== current) {
      current = o.value;
      onChange?.(current);
    }
  }
  radioGroup(group, buttons, () => Math.max(0, options.findIndex((o) => o.value === current)), select);
  return { root, get value() { return current; } };
}

/** Grelha de mosaicos com ícone (ex.: tipo de problema no formulário). */
export function tiles({ label, hint, options, value = '', onChange }) {
  const id = `tl${++uid}`;
  let current = value;
  const buttons = options.map((o, i) =>
    h(
      'button',
      {
        type: 'button',
        role: 'radio',
        class: 'tile',
        style: { '--c': o.color || 'var(--navy)' },
        'aria-checked': o.value === current ? 'true' : 'false',
        tabindex: o.value === current ? '0' : '-1',
        onclick: () => select(i),
      },
      h('span', { class: 'tile-ic' }, icon(o.icon, 22)),
      h('span', { class: 'tile-label' }, o.label),
    ),
  );
  if (!options.some((o) => o.value === current) && buttons[0]) buttons[0].tabIndex = 0;
  const grid = h('div', { class: 'tiles', role: 'radiogroup', 'aria-labelledby': `${id}-label` }, buttons);
  const root = h(
    'div',
    { class: 'field' },
    h('span', { class: 'field-label', id: `${id}-label` }, label),
    grid,
    hint ? h('small', { class: 'hint' }, hint) : null,
  );
  function select(i) {
    buttons.forEach((b, j) => {
      b.setAttribute('aria-checked', j === i ? 'true' : 'false');
      b.tabIndex = j === i ? 0 : -1;
    });
    current = options[i].value;
    onChange?.(current);
  }
  radioGroup(grid, buttons, () => Math.max(0, options.findIndex((o) => o.value === current)), select);
  return { root, get value() { return current; } };
}
