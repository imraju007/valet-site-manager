/* ═══════════════════════════════════════════════════════
   DESKTOP SHELL
   Sidebar (toggle, counts), stars, the sites list as a
   keyboard-driven list (click/Enter → site page), column
   sorting, the ⌘K command palette and the status bar.
═══════════════════════════════════════════════════════ */
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
$$('[data-mac]').forEach(k => { if (!IS_MAC) k.textContent = k.dataset.pc; });

/* ── Sidebar ─────────────────────────────────────────────────────────── */
function toggleSidebar(force) {
  const root = document.documentElement;
  if (matchMedia('(max-width: 760px)').matches) { root.classList.toggle('side-open', force); return; }
  const collapsed = force === undefined ? !root.classList.contains('side-collapsed') : !force;
  root.classList.toggle('side-collapsed', collapsed);
  try { localStorage.setItem('vsm-side', collapsed ? '0' : '1'); } catch {}
}
$('#side-toggle')?.addEventListener('click', () => toggleSidebar());
// phones: tapping a sidebar item closes the drawer
$('#side')?.addEventListener('click', e => { if (e.target.closest('.sb-item')) document.documentElement.classList.remove('side-open'); });

/* ── Stars ───────────────────────────────────────────────────────────── */
function starredList() { try { return JSON.parse(localStorage.getItem('vsm-starred') || '[]'); } catch { return []; } }
function isStarred(site) { return starredList().includes(site); }
function syncStars() {
  const list = starredList();
  $$('.js-star').forEach(b => {
    const on = list.includes(b.dataset.site);
    b.classList.toggle('on', on);
    b.title = on ? 'Unstar (S)' : 'Star (S)';
    b.querySelector('use')?.setAttribute('href', on ? '#i-star-fill' : '#i-star');
  });
  updateCounts();
}
function toggleStar(site) {
  const list = starredList();
  const i = list.indexOf(site);
  if (i >= 0) list.splice(i, 1); else list.push(site);
  try { localStorage.setItem('vsm-starred', JSON.stringify(list)); } catch {}
  syncStars();
  if (S.typeFilter === 'starred') applyFilters();
}
document.addEventListener('click', e => {
  const b = e.target.closest('.js-star');
  if (!b) return;
  e.stopPropagation();
  toggleStar(b.dataset.site);
});

/* ── Sidebar counts ──────────────────────────────────────────────────── */
function updateCounts() {
  const cards = $$('#sites-container .sc');
  const n = {
    starred: cards.filter(c => isStarred(c.dataset.site)).length,
    live:    cards.filter(c => c.classList.contains('is-live')).length,
    debug:   cards.filter(c => c.dataset.debug === 'on').length,
  };
  for (const [k, v] of Object.entries(n)) {
    const el = $(`.sb-count[data-count="${k}"]`);
    if (!el) continue;
    el.textContent = v;
    el.toggleAttribute('data-zero', v === 0);
  }
  updateStatusLive(n.live);
}
document.addEventListener('livechange', () => { updateCounts(); if (S.typeFilter === 'live') applyFilters(); });
// debug status arrives lazily (data-debug on each row)
(() => {
  const c = $('#sites-container');
  if (!c) return;
  let t = null;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(updateCounts, 150); })
    .observe(c, { subtree: true, attributes: true, attributeFilter: ['data-debug'] });
})();

/* ── Sites list: selection, click, keyboard ──────────────────────────── */
const listEl = $('#sites-container');
const visibleRows = () => listEl ? $$('.sc:not(.site-hidden)', listEl).filter(c => !c.closest('.site-group.site-hidden')) : [];
function selectRow(c, scroll = true) {
  $$('.sc.is-sel', listEl).forEach(x => x.classList.remove('is-sel'));
  if (!c) return;
  c.classList.add('is-sel');
  c.focus({ preventScroll: true });
  if (scroll) c.scrollIntoView({ block: 'nearest' });
}

listEl?.addEventListener('click', e => {
  const c = e.target.closest('.sc');
  if (!c) return;
  // buttons, links, menus and the PHP badge keep their own behaviour
  if (e.target.closest('a, button, input, .sc-menu, .open-menu, .ide-menu, .php-picker, .js-php-badge, .sc-copy')) return;
  selectRow(c, false);
  siteView.open(c.dataset.site);
});

document.addEventListener('click', e => {
  const b = e.target.closest('.js-site-open');
  if (!b) return;
  if (typeof closeScMenu === 'function') closeScMenu();
  siteView.open(b.dataset.site);
});

document.addEventListener('keydown', e => {
  if (S.tab !== 'sites' || document.body.classList.contains('in-site')) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.closest('input, textarea, select, [contenteditable], .modal, .cmdk')) return;
  if ($('.modal.open, .cmdk.open, .sc-menu.open')) return;
  const rows = visibleRows();
  if (!rows.length) return;
  const cur = $('.sc.is-sel', listEl);
  const i = rows.indexOf(cur);
  const cols = S.view === 'list' ? 1 : Math.max(1, Math.round(listEl.clientWidth / (rows[0].offsetWidth + 12)));
  const k = e.key;
  if (k === 'ArrowDown' || k === 'j') { e.preventDefault(); selectRow(rows[Math.min(rows.length - 1, i < 0 ? 0 : i + cols)]); }
  else if (k === 'ArrowUp' || k === 'k') { e.preventDefault(); selectRow(rows[Math.max(0, i < 0 ? 0 : i - cols)]); }
  else if (k === 'ArrowRight' && cols > 1) { e.preventDefault(); selectRow(rows[Math.min(rows.length - 1, i + 1)]); }
  else if (k === 'ArrowLeft' && cols > 1) { e.preventDefault(); selectRow(rows[Math.max(0, i - 1)]); }
  else if (k === 'Enter' && cur) { e.preventDefault(); siteView.open(cur.dataset.site); }
  else if (k === 'o' && cur) { const s = SITES.find(x => x.name === cur.dataset.site); if (s) window.open(s.url, '_blank', 'noopener'); }
  else if (k === 'a' && cur && cur.dataset.type === 'wordpress') { const s = SITES.find(x => x.name === cur.dataset.site); if (s) window.open(s.admin, '_blank', 'noopener'); }
  else if (k === 's' && cur) toggleStar(cur.dataset.site);
  else if (k === 'Escape' && cur) selectRow(null);
});

/* ── Column sorting (list header) ────────────────────────────────────── */
$$('.sl-h[data-sort-key]').forEach(h => h.addEventListener('click', () => {
  const key = h.dataset.sortKey;
  if (key === 'name') S.sort = S.sort === 'az' ? 'za' : 'az';
  else {
    S.sort = S.sort === 'updated' ? 'updated-asc' : 'updated';
    // make sure every row knows its last-change time
    $$('#sites-container .sc').forEach(c => typeof loadCardMeta === 'function' && loadCardMeta(c.dataset.site).then(applyFilters));
  }
  $$('.sl-h[data-sort-key]').forEach(x => x.classList.toggle('sorted', x === h));
  h.classList.toggle('desc', S.sort === 'za' || S.sort === 'updated-asc');
  applyFilters();
}));
$('.sl-h[data-sort-key="name"]')?.classList.add('sorted');

/* ── Status bar: services + live tunnels ─────────────────────────────── */
let _svc = null, _liveN = 0;
function renderStatus() {
  const el = $('#sbar-svc');
  if (!el) return;
  const bits = [];
  if (_svc) {
    bits.push(`<span class="${_svc.web ? 'up' : 'down'}" title="Web server (nginx)"><i></i>nginx</span>`);
    bits.push(`<span class="up" title="PHP that serves this dashboard"><i></i>PHP ${esc(_svc.php)}</span>`);
    bits.push(`<span class="${_svc.mysql ? 'up' : 'down'}" title="${_svc.mysql ? 'MySQL is running' : 'MySQL is not answering on 127.0.0.1:3306'}"><i></i>MySQL</span>`);
  }
  if (_liveN) bits.push(`<span class="live" title="Sites shared on a live URL"><i></i>${_liveN} live</span>`);
  el.innerHTML = bits.join('');
}
function updateStatusLive(n) { _liveN = n; renderStatus(); }
async function pollServices() {
  const r = await api('services_status', null, 'GET');
  if (r.ok) { _svc = r; renderStatus(); }
}
pollServices();
setInterval(pollServices, 30000);
// clicks on the service list shouldn't open the log drawer
$('#sbar-svc')?.addEventListener('click', e => e.stopPropagation());

/* ── Command palette (⌘K) ────────────────────────────────────────────── */
const cmdk = (() => {
  const root = document.createElement('div');
  root.className = 'cmdk';
  root.innerHTML = `<div class="cmdk-box" role="dialog" aria-modal="true" aria-label="Command palette">
      <div class="cmdk-in"><svg><use href="#i-search"/></svg><input type="text" placeholder="Search sites and actions — try “bricks admin”" autocomplete="off" spellcheck="false"></div>
      <div class="cmdk-list" role="listbox"></div>
      <div class="cmdk-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> run</span><span><kbd>esc</kbd> close</span></div>
    </div>`;
  document.body.appendChild(root);
  const inp = $('input', root), list = $('.cmdk-list', root);
  let items = [], on = 0;

  const site = n => SITES.find(s => s.name === n);
  /** Actions for one site. */
  function siteActions(s) {
    const wp = s.type === 'wordpress';
    return [
      ['Open site page',     'chevr',    () => siteView.open(s.name)],
      ['Open in browser',    'globe',    () => window.open(s.url, '_blank', 'noopener')],
      wp && ['WP Admin',     'shield',   () => window.open(s.admin, '_blank', 'noopener')],
      ['Files',              'file',     () => siteView.open(s.name, 'files')],
      ['Terminal',           'terminal', () => siteView.open(s.name, 'terminal')],
      wp && ['WP-CLI',       'cli',      () => siteView.open(s.name, 'terminal', { mode: 'wpcli' })],
      wp && ['Database',     'db',       () => siteView.open(s.name, 'database')],
      wp && ['Logs',         'bug',      () => siteView.open(s.name, 'logs')],
      ['Live URL',           'live',     () => siteView.open(s.name, 'live')],
      ['Tasks',              'tasks',    () => siteView.open(s.name, 'tasks')],
      ['Settings',           'gear',     () => siteView.open(s.name, 'settings')],
      wp && ['Edit wp-config.php', 'edit', () => siteView.open(s.name, 'files', { path: 'wp-config.php' })],
      ['Reveal in Finder',   'folder',   () => api('open_finder', { site: s.name }, 'POST')],
      [isStarred(s.name) ? 'Unstar' : 'Star', 'star', () => toggleStar(s.name)],
    ].filter(Boolean);
  }
  const GLOBAL = [
    ['New site…',            'plus',     () => openCreateSite()],
    ['Export / Import…',     'upload',   () => $('.js-archive-open')?.click()],
    ['Go to All sites',      'globe',    () => { $('.type-tab[data-type="all"]')?.click(); }],
    ['Go to Starred',        'star',     () => { $('.type-tab[data-type="starred"]')?.click(); }],
    ['Go to Tasks',          'tasks',    () => { location.hash = 'tasks'; }],
    ['Go to Databases (phpMyAdmin)', 'table', () => { location.hash = 'pma'; }],
    ['Go to Archived',       'archive',  () => { location.hash = 'archive'; }],
    ['Go to Settings',       'gear',     () => { location.hash = 'settings'; }],
    ['Toggle light / dark theme', 'moon', () => $('#theme-btn')?.click()],
    ['Toggle sidebar',       'sidebar',  () => toggleSidebar()],
    ['Show sites as list',   'list',     () => { location.hash = 'sites'; setView('list'); }],
    ['Show sites as cards',  'grid',     () => { location.hash = 'sites'; setView('grid-3'); }],
    ['Open the activity log', 'doc',     () => $('#act-log-hdr')?.click()],
    ['Run the setup wizard', 'refresh',  () => { location.href = '?setup'; }],
  ];

  function recent() { try { return JSON.parse(localStorage.getItem('vsm-recent') || '[]'); } catch { return []; } }

  function build(q) {
    const toks = q.toLowerCase().split(/\s+/).filter(Boolean);
    const match = text => toks.every(t => text.toLowerCase().includes(t));
    const out = [];
    if (!toks.length) {
      const names = [...new Set([...recent(), ...starredList()])].filter(site).slice(0, 6);
      if (names.length) out.push({ sec: 'Recent & starred' });
      names.forEach(n => out.push({ label: n, desc: site(n).url.replace(/^https?:\/\//, ''), icon: isStarred(n) ? 'star-fill' : 'globe', run: () => siteView.open(n) }));
      out.push({ sec: 'Actions' });
      GLOBAL.forEach(([l, i, f]) => out.push({ label: l, icon: i, run: f }));
      return out;
    }
    const sites = SITES.filter(s => match(s.name)).slice(0, 8);
    if (sites.length) out.push({ sec: 'Sites' });
    sites.forEach(s => out.push({ label: s.name, desc: s.url.replace(/^https?:\/\//, ''), icon: isStarred(s.name) ? 'star-fill' : 'globe', run: () => siteView.open(s.name), hl: toks }));
    // "<site> <action>": actions of matching sites
    const acts = [];
    SITES.forEach(s => {
      if (!toks.some(t => s.name.toLowerCase().includes(t))) return;
      siteActions(s).forEach(([l, i, f]) => { if (match(`${s.name} ${l}`)) acts.push({ label: `${s.name} — ${l}`, icon: i, run: f, hl: toks }); });
    });
    if (acts.length) { out.push({ sec: 'Site actions' }); out.push(...acts.slice(0, 30)); }
    const g = GLOBAL.filter(([l]) => match(l));
    if (g.length) { out.push({ sec: 'Actions' }); g.forEach(([l, i, f]) => out.push({ label: l, icon: i, run: f, hl: toks })); }
    return out;
  }

  const mark = (text, toks) => {
    let h = esc(text);
    (toks || []).forEach(t => { if (t) h = h.replace(new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), m => `<mark>${m}</mark>`); });
    return h;
  };

  function render() {
    const all = build(inp.value);
    items = all.filter(x => !x.sec);
    on = Math.min(on, Math.max(0, items.length - 1));
    let idx = -1;
    list.innerHTML = items.length ? all.map(x => {
      if (x.sec) return `<div class="cmdk-sec">${esc(x.sec)}</div>`;
      idx++;
      return `<div class="cmdk-item ${idx === on ? 'on' : ''}" data-i="${idx}" role="option"><svg><use href="#i-${x.icon}"/></svg><span class="cmdk-t">${mark(x.label, x.hl)}</span>${x.desc ? `<span class="cmdk-d">${esc(x.desc)}</span>` : ''}</div>`;
    }).join('') : '<div class="cmdk-none">Nothing found</div>';
  }

  function move(d) {
    if (!items.length) return;
    on = (on + d + items.length) % items.length;
    $$('.cmdk-item', list).forEach(el => el.classList.toggle('on', +el.dataset.i === on));
    $('.cmdk-item.on', list)?.scrollIntoView({ block: 'nearest' });
  }

  function run(i) {
    const it = items[i];
    if (!it) return;
    close();
    it.run();
  }

  function open() {
    root.classList.add('open');
    inp.value = '';
    on = 0;
    render();
    setTimeout(() => inp.focus(), 0);
  }
  function close() { root.classList.remove('open'); }

  inp.addEventListener('input', () => { on = 0; render(); });
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); run(on); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  });
  list.addEventListener('mousemove', e => {
    const it = e.target.closest('.cmdk-item');
    if (it && +it.dataset.i !== on) { on = +it.dataset.i; $$('.cmdk-item', list).forEach(el => el.classList.toggle('on', el === it)); }
  });
  list.addEventListener('click', e => { const it = e.target.closest('.cmdk-item'); if (it) run(+it.dataset.i); });
  root.addEventListener('mousedown', e => { if (e.target === root) close(); });

  return { open, close, isOpen: () => root.classList.contains('open') };
})();

$('#cmd-open')?.addEventListener('click', () => cmdk.open());
document.addEventListener('keydown', e => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'k') {
    // the file explorer has its own ⌘K-free keys; the palette works everywhere
    e.preventDefault();
    cmdk.isOpen() ? cmdk.close() : cmdk.open();
  } else if (mod && e.key === '\\') {
    e.preventDefault();
    toggleSidebar();
  }
});

/* ── Settings → Appearance: background art (off by default) ─────────── */
(() => {
  const t = $('#tgl-bg-art');
  if (!t) return;
  t.checked = document.documentElement.classList.contains('has-art');
  t.addEventListener('change', () => {
    document.documentElement.classList.toggle('has-art', t.checked);
    try { localStorage.setItem('vsm-art', t.checked ? '1' : '0'); } catch {}
    toast(t.checked ? 'Background art on' : 'Background art off');
  });
})();

syncStars();
updateCounts();
