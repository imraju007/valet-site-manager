/* ═══════════════════════════════════════════════════════
   TABS
═══════════════════════════════════════════════════════ */
$$('.nav-btn[data-tab]').forEach(b => b.addEventListener('click', ()=> switchTab(b.dataset.tab)));
$$('.hdr-more-item[data-tab]').forEach(b => b.addEventListener('click', ()=> { closeMoreMenu(); switchTab(b.dataset.tab); }));

const _moreMenu = $('#hdr-more-menu');
const _moreBtn  = $('.hdr-more-btn');
function closeMoreMenu() { _moreMenu?.classList.remove('open'); }
_moreBtn?.addEventListener('click', e => { e.stopPropagation(); _moreMenu?.classList.toggle('open'); });
document.addEventListener('click', e => { if (!e.target.closest('.hdr-more')) closeMoreMenu(); });

const VALID_TABS = new Set(['sites', 'tasks', 'settings', 'archive', 'pma']);

// Toolbar title + subtitle per section (the Sites subtitle is rendered by PHP).
const SITES_SUB = $('#page-sub')?.textContent || '';
const PAGE_HEADS = {
  sites:    ['All sites', SITES_SUB],
  tasks:    ['Tasks',     'A task board for each site'],
  archive:  ['Archived',  'Sites hidden from the list'],
  settings: ['Settings',  'New-site defaults, credentials and appearance'],
  pma:      ['Databases', 'phpMyAdmin for every database on this machine'],
};
// Sidebar filters → toolbar title on the Sites section.
const FILTER_TITLES = {
  all: 'All sites', starred: 'Starred', wordpress: 'WordPress', static: 'Static sites',
  live: 'Live now', https: 'HTTPS sites', debug: 'Debug log on',
};

function switchTab(tab, pushHash = true) {
  if (!VALID_TABS.has(tab)) tab = 'sites';
  if (pushHash && location.hash !== '#' + tab) location.hash = tab;
  S.tab = tab;
  $('#side').dataset.tab = tab;
  $$('.nav-btn[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab===tab));
  $('#panel-site')?.classList.add('hidden');            // the site page (site-view.js)
  document.body.classList.remove('in-site');
  if ($('#sv-back')) $('#sv-back').hidden = true;
  $('#panel-sites').classList.toggle('hidden', tab!=='sites');
  $('#panel-tasks').classList.toggle('hidden', tab!=='tasks');
  $('#panel-settings').classList.toggle('hidden', tab!=='settings');
  $('#panel-archive').classList.toggle('hidden', tab!=='archive');
  $('#panel-pma')?.classList.toggle('hidden', tab!=='pma');
  $('#search-wrap').style.display = tab==='sites' ? '' : 'none';
  if ($('#view-toggle')) $('#view-toggle').style.display = tab==='sites' ? '' : 'none';
  if ($('#pma-acts')) $('#pma-acts').hidden = tab!=='pma' || !$('#pma-frame');
  // Load phpMyAdmin the first time its tab opens, not with the dashboard.
  const pf = $('#pma-frame');
  if (tab==='pma' && pf && !pf.getAttribute('src')) pf.src = pf.dataset.src;
  const head = tab === 'sites' ? [FILTER_TITLES[S.typeFilter] || 'All sites', SITES_SUB] : PAGE_HEADS[tab];
  $('#page-title').textContent = head[0];
  $('#page-sub').textContent   = head[1];
  document.title = `${head[0]} · Site Manager`;
  if (tab==='tasks' && S.project) renderKanban();
  if (tab==='settings') loadSettingsDefaults();
}

function _tabFromHash() {
  const h = location.hash.replace('#', '');
  return VALID_TABS.has(h) ? h : 'sites';
}

// #site/<name>/<tab> is the site page — site-view.js routes those.
window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#site/')) switchTab(_tabFromHash(), false); });
if (!location.hash.startsWith('#site/')) switchTab(_tabFromHash(), false);

async function loadSettingsDefaults() {
  const r = await api('get_settings', null, 'GET');
  if (r.ok && r.settings) {
    const gs = r.settings;
    const nd = gs.new_site_default || {};
    const wa = gs.wp_admin_config  || {};
    const dc = gs.db_config        || {};

    if ($('#gs-plugins'))     $('#gs-plugins').value     = (nd.plugins || []).join('\n');
    if ($('#gs-themes'))      $('#gs-themes').value      = (nd.themes  || []).join('\n');
    if (document.getElementById('gs-tree')) folderTree.fromJson(nd.folder_structure || {});
    if ($('#gs-wp-dir'))     $('#gs-wp-dir').value     = nd.wp_parent_dir     || '';
    if ($('#gs-static-dir')) $('#gs-static-dir').value = nd.static_parent_dir || '';
    if ($('#gs-admin-user'))  $('#gs-admin-user').value  = wa.user     || '';
    if ($('#gs-admin-pass'))  $('#gs-admin-pass').value  = wa.password || '';
    if ($('#gs-admin-email')) $('#gs-admin-email').value = wa.email    || '';
    if ($('#gs-db-host'))     $('#gs-db-host').value     = dc.host     || '';
    if ($('#gs-db-user'))     $('#gs-db-user').value     = dc.user     || '';
    if ($('#gs-db-pass'))     $('#gs-db-pass').value     = dc.password || '';
    if ($('#gs-pma-url'))     $('#gs-pma-url').value     = dc.pma_url  || '';
  }
  const saved = localStorage.getItem('sh-preset');
  $$('.gs-preset-btn').forEach(b => b.classList.toggle('active', b.dataset.preset === saved));
}

/* ═══════════════════════════════════════════════════════
   SITE TYPE TABS
═══════════════════════════════════════════════════════ */
$$('.type-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    S.typeFilter = tab.dataset.type;
    $$('.type-tab').forEach(t => t.classList.toggle('active', t === tab));
    applyFilters();
    switchTab('sites');            // also leaves a site page / other section
  });
});

/* ═══════════════════════════════════════════════════════
   SEARCH
═══════════════════════════════════════════════════════ */
$('#search').addEventListener('input', applyFilters);
document.addEventListener('keydown', e => {
  // The file explorer has its own keys (typing "/" in code, Esc in find bars).
  if (e.target.closest?.('.fx')) return;
  if (e.key==='Escape') {
    closeAllModals();
    // The terminal is a tab of the site page now; Esc there goes back (site-view.js).
    if (S.tp.open && !$('#terminal-panel')?.classList.contains('tp-embedded')) closeTerminal();
  }
  if (e.key==='/' && e.target!==$('#search') && !e.target.closest('.modal,.tp')) {
    e.preventDefault(); $('#search').focus();
  }
});

/* ═══════════════════════════════════════════════════════
   VIEW MODE
═══════════════════════════════════════════════════════ */
// Views: 'list' (default, dense rows) or 'grid-2' / 'grid-3' / 'grid-4'
// (cards in that many columns; fewer on narrow windows — desktop.css).
// 'grid' means cards in the last column count used.
const VIEWS = ['list', 'grid-2', 'grid-3', 'grid-4'];

$$('.vt-btn[data-view]').forEach(b => b.addEventListener('click', ()=> setView(b.dataset.view)));
$$('.vt-col[data-cols]').forEach(b => b.addEventListener('click', ()=> setView('grid-' + b.dataset.cols)));

function setView(v) {
  if (v === 'grid') v = S.view && S.view.startsWith('grid-') ? S.view : 'grid-' + (lsGet('vsm-cols') || '3');
  if (!VIEWS.includes(v)) v = 'list';
  S.view = v;
  const isList = v === 'list';
  const cols = isList ? '' : v.split('-')[1];
  try {
    localStorage.setItem('vsm-view', v);
    if (cols) localStorage.setItem('vsm-cols', cols);
  } catch (e) {}
  // the Archived page uses the same card columns
  $$('#sites-container, #archive-container').forEach(c => {
    if (c.id === 'sites-container') c.className = isList ? 'sites-list' : 'sites-grid';
    c.dataset.cols = cols || lsGet('vsm-cols') || '3';
  });
  $$('.vt-btn[data-view]').forEach(b => {
    const on = isList ? b.dataset.view === 'list' : b.dataset.view === 'grid';
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  $('#vt-cols')?.classList.toggle('show', !isList);
  $$('.vt-col[data-cols]').forEach(b => {
    const on = b.dataset.cols === cols;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}
function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
setView((() => { try { return localStorage.getItem('vsm-view'); } catch (e) { return null; } })() || 'list');

/* ═══════════════════════════════════════════════════════
   FILTER / SORT
═══════════════════════════════════════════════════════ */
function initFilterMenu() {
  const btn  = $('#filter-btn');
  const menu = $('#filter-menu');
  if (!btn || !menu) return;   // no toolbar when there are no sites
  btn.addEventListener('click', e => { e.stopPropagation(); menu.classList.toggle('open'); });
  document.addEventListener('click', () => menu.classList.remove('open'));

  $$('[data-filter]', menu).forEach(item => {
    item.addEventListener('click', () => {
      $$('[data-filter]', menu).forEach(i => i.classList.remove('active'));
      item.classList.add('active');
      S.filter = item.dataset.filter;
      btn.classList.toggle('has-filter', S.filter!=='all');
      menu.classList.remove('open');
      applyFilters();
    });
  });

  $$('[data-sort]', menu).forEach(item => {
    item.addEventListener('click', () => {
      $$('[data-sort]', menu).forEach(i => i.classList.remove('active'));
      item.classList.add('active');
      S.sort = item.dataset.sort;
      menu.classList.remove('open');
      applyFilters();
    });
  });
}
initFilterMenu();

/** Sidebar filter test for one site row/card. */
function _matchesType(card) {
  switch (S.typeFilter) {
    case 'all':       return true;
    case 'starred':   return typeof isStarred === 'function' && isStarred(card.dataset.site);
    case 'live':      return card.classList.contains('is-live');
    case 'https':     return card.dataset.ssl === '1';
    case 'debug':     return card.dataset.debug === 'on';
    default:          return card.dataset.type === S.typeFilter;
  }
}

function applyFilters() {
  const q    = $('#search').value.toLowerCase().trim();
  const container = $('#sites-container');
  const cards = container ? $$('.sc', container) : [];
  let vis = 0;

  // Sort within each group to preserve grouping structure.
  // S.sort: 'az' | 'za' | 'updated' | 'updated-asc' (column headers).
  if (container) {
    const upd = c => +(c.dataset.updated || 0);
    $$('.site-group', container).forEach(group => {
      const groupCards = [...$$('.sc', group)];
      groupCards.sort((a, b) => {
        if (S.sort === 'updated')     return upd(b) - upd(a) || a.dataset.search.localeCompare(b.dataset.search);
        if (S.sort === 'updated-asc') return upd(a) - upd(b) || a.dataset.search.localeCompare(b.dataset.search);
        const na = a.dataset.search, nb = b.dataset.search;
        return S.sort==='za' ? nb.localeCompare(na) : na.localeCompare(nb);
      });
      groupCards.forEach(c => group.appendChild(c));
    });
  }

  cards.forEach(card => {
    const nameMatch = !q || card.dataset.search.includes(q);
    const show = nameMatch && _matchesType(card);
    card.classList.toggle('site-hidden', !show);
    if (show) vis++;
  });
  $('#sl-empty')?.classList.toggle('site-hidden', vis > 0);

  // Hide groups that have no visible cards; hide group header when a type is selected
  if (container) {
    $$('.site-group', container).forEach(group => {
      const hasVisible = $$('.sc:not(.site-hidden)', group).length > 0;
      group.classList.toggle('site-hidden', !hasVisible);
    });
    const showHdr = S.typeFilter === 'all';
    $$('.site-group-hdr', container).forEach(hdr => hdr.classList.toggle('site-hidden', !showHdr));
  }

  const vc = $('#vis-count');
  if (vc) vc.textContent = vis;
}

/* ═══════════════════════════════════════════════════════
   POPUP PLACEMENT — shared by every position:fixed dropdown
   (.sc-menu, .open-menu, .ide-menu, .php-picker)
═══════════════════════════════════════════════════════ */
/**
 * The free rectangle a popup may occupy: the viewport minus the fixed chrome
 * that overlays it — the header, the activity-log bar at the bottom (which
 * sits ABOVE these menus in z-order, so a popup placed under it disappears)
 * and the terminal sidebar on the right. Each is measured from the DOM, so a
 * collapsed (37px) and an expanded (260px) activity bar both come out right.
 */
function _popupBounds(edge) {
  const vh = window.innerHeight;
  const vw = window.innerWidth;

  // Header is not animated, so its live rect is always accurate.
  const hdr       = document.querySelector('.hdr');
  const hdrBottom = hdr?.offsetHeight ? hdr.getBoundingClientRect().bottom : 0;

  // The activity bar and terminal panel slide in on a CSS transform, so their
  // rects lie mid-transition — derive the settled edge from the .open class.
  const log = document.getElementById('act-log');
  const logVisible = !log ? 0
    : log.classList.contains('open')
      ? log.offsetHeight
      : (log.querySelector('.act-log-hdr')?.offsetHeight || 0);

  const tp = document.querySelector('.tp');
  const tpVisible = tp?.classList.contains('open') ? tp.offsetWidth : 0;

  return {
    top:    Math.max(edge, hdrBottom + edge),
    bottom: vh - logVisible - edge,
    left:   edge,
    right:  vw - tpVisible - edge,
  };
}

/**
 * Anchor `el` to `anchor`, opening downward when there is room and flipping
 * above when there is not, then clamping so the box always stays inside the
 * free area returned by _popupBounds(). A popup taller than that area gets an
 * inline max-height so it scrolls internally instead of running off-screen.
 *
 * The element MUST already be visible (these popups are display:none while
 * closed, so offsetWidth/offsetHeight read 0 and every calculation below
 * would be wrong). Call this straight after adding the .open class — both
 * happen in one synchronous block, so the browser still paints only once.
 *
 * @param {'right'|'left'} align  which popup edge lines up with the anchor
 * @param {number}         gap    px between anchor and popup
 * @param {boolean}        cap    cap the height to the free space — only for
 *                                popups whose content can scroll; a
 *                                fixed-size form would just get clipped
 */
function placePopup(el, anchor, align = 'left', gap = 6, cap = true) {
  const EDGE   = 8;
  const MIN_H  = 96;              // never collapse to an unusable sliver
  const bounds = _popupBounds(EDGE);

  // Cap the height BEFORE measuring, so offsetHeight is the final height.
  el.style.maxHeight = cap
    ? Math.max(MIN_H, bounds.bottom - bounds.top) + 'px'
    : '';

  const rect = anchor.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;

  const spaceBelow = bounds.bottom - (rect.bottom + gap);
  const spaceAbove = (rect.top - gap) - bounds.top;

  // Prefer below; flip above only when that genuinely gives more room.
  let top = (h <= spaceBelow || spaceBelow >= spaceAbove)
    ? rect.bottom + gap
    : rect.top - gap - h;

  let left = align === 'right' ? rect.right - w : rect.left;

  el.style.top  = Math.max(bounds.top,  Math.min(top,  bounds.bottom - h)) + 'px';
  el.style.left = Math.max(bounds.left, Math.min(left, bounds.right  - w)) + 'px';
}

/* ═══════════════════════════════════════════════════════
   HOVER MENUS — Open browser + IDE
═══════════════════════════════════════════════════════ */
let _hmTimer = null;

function _openHoverMenu(wrap) {
  clearTimeout(_hmTimer);
  $$('.open-menu.open, .ide-menu.open').forEach(m => m.classList.remove('open'));
  const menu = wrap.querySelector('.open-menu, .ide-menu');
  if (!menu) return;
  const btn = wrap.querySelector('button');
  menu.classList.add('open');          // must be visible before measuring
  placePopup(menu, btn, 'left', 4);
}

function _closeHoverMenu(wrap) {
  _hmTimer = setTimeout(() => {
    wrap.querySelector('.open-menu, .ide-menu')?.classList.remove('open');
  }, 120);
}

$$('.open-wrap, .ide-wrap').forEach(wrap => {
  wrap.addEventListener('mouseenter', () => _openHoverMenu(wrap));
  wrap.addEventListener('mouseleave', () => _closeHoverMenu(wrap));
});

// Close all on outside click / scroll
function _closeAllHoverMenus() {
  $$('.open-menu.open, .ide-menu.open').forEach(m => m.classList.remove('open'));
}
document.addEventListener('click', e => {
  if (!e.target.closest('.open-wrap') && !e.target.closest('.ide-wrap')) _closeAllHoverMenus();
});
// position:fixed — cannot follow the button once the page moves
window.addEventListener('scroll', _closeAllHoverMenus, { passive: true });
window.addEventListener('resize', _closeAllHoverMenus);

// Handle browser item clicks
document.addEventListener('click', e => {
  const item = e.target.closest('.om-item');
  if (!item) return;
  const url = item.dataset.url;
  const app = item.dataset.app;
  if (!url) return;
  $$('.open-menu.open').forEach(m => m.classList.remove('open'));
  if (app === 'tab') {
    window.open(url, '_blank', 'noreferrer');
  } else {
    api('open_browser', { url, app }, 'POST').then(r => {
      if (!r.ok) toast(`Could not open ${app}: ${r.error}`, 'err');
    });
  }
});

/* ═══════════════════════════════════════════════════════
   DEBUG STATUS — lazy load via IntersectionObserver
═══════════════════════════════════════════════════════ */
async function loadDebug(site) {
  if (S.dbg[site] !== undefined) return;
  S.dbg[site] = '?';
  refreshDebugBtn(site);
  const r = await api('debug_status', { site }, 'GET');
  S.dbg[site] = r.ok ? r.enabled : false;
  // Update card data attribute for filter
  const card = $(`.sc[data-site="${CSS.escape(site)}"]`);
  if (card) card.dataset.debug = S.dbg[site] ? 'on' : 'off';
  refreshDebugBtn(site);
}

function refreshDebugBtn(site) {
  const btn = $(`.js-debug-toggle[data-site="${CSS.escape(site)}"]`);
  if (!btn) return;
  const st = S.dbg[site];
  const lbl = btn.querySelector('.dl');
  if (st==='?') { lbl.innerHTML = '<span class="spin"></span>'; return; }
  const on = st===true;
  lbl.textContent = on ? 'Debug ON' : 'Debug OFF';
  btn.classList.toggle('btn-a-on', on);
  btn.dataset.enabled = on ? '1' : '0';
  const badge = btn.closest('.sc')?.querySelector('.sc-debug-badge');
  if (badge) badge.style.display = on ? '' : 'none';
}

const dbgObserver = new IntersectionObserver(entries => {
  entries.forEach(e => { if (e.isIntersecting) loadDebug(e.target.dataset.site); });
}, { threshold: 0.1 });
$$('.sc[data-type="wordpress"]').forEach(c => dbgObserver.observe(c));

document.addEventListener('click', async e => {
  const btn = e.target.closest('.js-debug-toggle');
  if (!btn) return;
  const site = btn.dataset.site;
  const on   = btn.dataset.enabled === '1';
  const label = `${on ? 'Disable' : 'Enable'} debug log — ${site}`;
  const log  = actLog.action(label);
  btn.classList.add('btn-busy');
  const r = await api('toggle_debug', { site, enable: !on }, 'POST');
  btn.classList.remove('btn-busy');
  if (r.ok) {
    S.dbg[site] = r.enabled;
    const card = $(`.sc[data-site="${CSS.escape(site)}"]`);
    if (card) card.dataset.debug = r.enabled ? 'on' : 'off';
    refreshDebugBtn(site);
    if (r.steps) r.steps.forEach(s => log.step(s.label, s.ok, s.cmd || '', s.output || ''));
    log.done(true);
  } else {
    log.step(r.error || 'WP-CLI error', false, '', r.error || '');
    log.done(false, r.error || 'WP-CLI error');
  }
});

/* ═══════════════════════════════════════════════════════
   DEBUG LOG MODAL
═══════════════════════════════════════════════════════ */
document.addEventListener('click', async e => {
  const btn = e.target.closest('.js-debug-log');
  if (!btn) return;
  const site = btn.dataset.site;
  S.logSite = site;
  $('#log-title').textContent = `Debug Log — ${site}`;
  $('#log-meta').innerHTML = '<span class="spin"></span> Loading…';
  $('#log-area').innerHTML = '';
  openModal('modal-log');
  const r = await api('debug_log', { site }, 'GET');
  if (!r.ok) {
    $('#log-meta').innerHTML = '';
    $('#log-area').innerHTML = `<div class="log-empty">Error: ${esc(r.error)}</div>`;
    return;
  }
  if (!r.exists || !r.content) {
    $('#log-meta').innerHTML = '';
    $('#log-area').innerHTML = '<div class="log-empty">No debug.log found or log is empty.</div>';
    return;
  }
  $('#log-meta').innerHTML = `<span>${fmtBytes(r.bytes)}</span> · <span>${r.total_lines} lines (showing last 300)</span>`;
  const pre = document.createElement('pre');
  pre.className = 'log-body';
  pre.textContent = r.content;
  $('#log-area').innerHTML = '';
  $('#log-area').appendChild(pre);
  pre.scrollTop = pre.scrollHeight;
});

$('#log-clear').addEventListener('click', async () => {
  if (!S.logSite || !confirm('Clear the debug.log?')) return;
  const r = await api('clear_log', { site: S.logSite }, 'POST');
  if (r.ok) {
    $('#log-meta').innerHTML = '';
    $('#log-area').innerHTML = '<div class="log-empty">Log cleared.</div>';
    toast('Debug log cleared');
    document.querySelector(`.sc[data-site="${CSS.escape(S.logSite)}"] .log-sz`)?.remove();
  }
});

/* ═══════════════════════════════════════════════════════
   LOG SIZE POLLING — batch refresh every 60 s
═══════════════════════════════════════════════════════ */
function refreshLogSizes() {
  if (document.visibilityState !== 'visible') return;
  const cards = $$('.sc[data-type="wordpress"]');
  if (!cards.length) return;
  const names = [...cards].map(c => c.dataset.site).join(',');
  api('log_sizes', { sites: names }, 'GET').then(r => {
    if (!r.ok) return;
    document.dispatchEvent(new CustomEvent('logsizes', { detail: r.sizes }));
    Object.entries(r.sizes).forEach(([site, bytes]) => {
      const btn = $(`.js-debug-log[data-site="${CSS.escape(site)}"]`);
      if (!btn) return;
      const sz = btn.querySelector('.log-sz');
      if (bytes > 0) {
        const txt = fmtBytes(bytes);
        if (sz) { sz.textContent = txt; }
        else {
          const span = document.createElement('span');
          span.className = 'log-sz';
          span.textContent = txt;
          btn.appendChild(span);
        }
      } else {
        sz?.remove();
      }
    });
  });
}

setInterval(refreshLogSizes, 60_000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshLogSizes();
});

/* ═══════════════════════════════════════════════════════
   CLEAN DB
═══════════════════════════════════════════════════════ */
document.addEventListener('click', async e => {
  const btn = e.target.closest('.js-clean-db');
  if (!btn) return;
  const site = btn.dataset.site;
  if (!confirm(`Clean database for "${site}"?\n\nThis will flush cache, delete transients, and remove post revisions.`)) return;
  btn.disabled = true;
  const log = actLog.action(`Clean database — ${site}`);
  const r   = await api('clean_db', { site }, 'POST');
  btn.disabled = false;
  if (!r.ok) {
    log.step(r.error || 'Failed', false, '', r.error || '');
    log.done(false);
    return;
  }
  const allOk = r.results.every(res => res.ok);
  r.results.forEach(res => log.step(res.label, res.ok, res.cmd || '', res.msg || ''));
  log.done(allOk);
});

/* ═══════════════════════════════════════════════════════
   SITE CARD ACTIONS (delete + tasks popup)
═══════════════════════════════════════════════════════ */
document.addEventListener('click', async e => {
  // Open in Finder
  const finderBtn = e.target.closest('.js-finder');
  if (finderBtn) {
    const r = await api('open_finder', { site: finderBtn.dataset.site }, 'POST');
    if (!r.ok) toast(r.error || 'Could not open Finder', 'err');
    return;
  }
});

document.addEventListener('click', async e => {
  // Delete site
  const delBtn = e.target.closest('.js-site-delete');
  if (delBtn) {
    const site = delBtn.dataset.site;
    if (!confirm(`Delete "${site}" and remove its Valet link? This cannot be undone.`)) return;
    delBtn.disabled = true;
    const log = actLog.action(`Delete site — ${site}`);

    let sudoPass = '';
    const sudoCheck = await api('check_sudo', {});
    if (sudoCheck.needs_password) {
      sudoPass = await log.passwordPrompt('Administrator password required for Valet unlink');
    }

    const r = await api('delete_site', { site, sudo_pass: sudoPass }, 'POST');
    if (r.ok) {
      if (r.steps) r.steps.forEach(s => log.step(s.label, s.ok, s.cmd || '', s.output || ''));
      else {
        log.step('Valet unlink', true, `valet unlink ${site}`);
        log.step('Remove files', true, `rm -rf …/${site}`);
      }
      log.done(true, `${site} deleted`);
      setTimeout(() => location.reload(), 900);
    } else {
      log.step(r.error || 'Delete failed', false, '', r.error || '');
      log.done(false, r.error || 'Delete failed');
      delBtn.disabled = false;
    }
    return;
  }

  // Site tasks tooltip
  const tasksBtn = e.target.closest('.js-site-tasks');
  if (tasksBtn) {
    const tip = document.getElementById('task-tip');
    // Toggle off if same button clicked again
    if (tip._anchor === tasksBtn && tip.classList.contains('visible')) {
      tip.classList.remove('visible');
      tip._anchor = null;
      return;
    }
    tip._anchor = tasksBtn;
    const site = tasksBtn.dataset.site;
    document.getElementById('task-tip-site').textContent = site;
    document.getElementById('task-tip-counts').innerHTML = '<span style="color:var(--txtm);font-size:11px">Loading…</span>';
    document.getElementById('task-tip-body').innerHTML = '';
    tip.classList.add('visible');        // must be visible before measuring
    placePopup(tip, tasksBtn);
    // Wire "Open board" button
    document.getElementById('task-tip-goto').onclick = () => {
      tip.classList.remove('visible');
      tip._anchor = null;
      switchTab('tasks');
      setTimeout(() => {
        const sel = document.getElementById('project-select');
        if (sel) { sel.value = site; sel.dispatchEvent(new Event('change')); }
      }, 100);
    };
    // Fetch and render
    const r = await api('get_tasks', { site }, 'GET');
    const tasks = r.tasks || [];
    const counts = { todo: 0, 'in-progress': 0, done: 0 };
    tasks.forEach(t => { if (counts[t.status] !== undefined) counts[t.status]++; });
    const total = tasks.length;
    document.getElementById('task-tip-counts').innerHTML = total
      ? `<span>${total} task${total !== 1 ? 's' : ''}</span>`
        + (counts['in-progress'] ? `<span class="badge badge-in-progress">${counts['in-progress']} active</span>` : '')
        + (counts.done ? `<span class="badge badge-done">${counts.done} done</span>` : '')
      : '';
    const body = document.getElementById('task-tip-body');
    if (!tasks.length) {
      body.innerHTML = '<div class="task-tip-empty">No tasks yet</div>';
    } else {
      body.innerHTML = tasks.slice(0, 8).map(t => `
        <div class="tti">
          <span class="tti-pri tti-pri-${t.priority || 'medium'}"></span>
          <span class="tti-title${t.status === 'done' ? ' done' : ''}">${esc(t.title)}</span>
          <span class="badge badge-${t.status}" style="flex-shrink:0">${t.status}</span>
        </div>`).join('')
        + (tasks.length > 8 ? `<div style="font-size:11px;color:var(--txtm);padding:6px 0 2px;text-align:center">+${tasks.length - 8} more</div>` : '');
    }
    // The tip grew from "Loading…" to its real height — place it again so a
    // tall list still flips/clamps inside the free space.
    if (tip._anchor === tasksBtn && tip.classList.contains('visible')) {
      placePopup(tip, tasksBtn);
    }
    return;
  }
});

// Close task tooltip on outside click
document.addEventListener('click', e => {
  const tip = document.getElementById('task-tip');
  if (!tip || !tip.classList.contains('visible')) return;
  if (tip.contains(e.target) || e.target.closest('.js-site-tasks')) return;
  tip.classList.remove('visible');
  tip._anchor = null;
}, true);

// position:fixed — the task tooltip cannot follow its anchor once the page
// moves, so close it rather than leave it stranded over the layout.
function closeTaskTip() {
  const tip = document.getElementById('task-tip');
  if (!tip || !tip.classList.contains('visible')) return;
  tip.classList.remove('visible');
  tip._anchor = null;
}
window.addEventListener('scroll', closeTaskTip, { passive: true });
window.addEventListener('resize', closeTaskTip);

// Close preset tooltip on outside click
document.addEventListener('click', e => {
  const tip = document.getElementById('cp-tip');
  if (!tip || !tip.classList.contains('visible')) return;
  if (tip.contains(e.target) || e.target.closest('#cp-toggle-btn')) return;
  tip.classList.remove('visible');
  document.getElementById('cp-toggle-btn')?.classList.remove('open');
}, true);

/* ═══════════════════════════════════════════════════════
   ARCHIVE / UNARCHIVE
═══════════════════════════════════════════════════════ */
document.addEventListener('click', async e => {
  const btn = e.target.closest('.js-archive');
  if (!btn) return;
  const site = btn.dataset.site;
  btn.disabled = true;
  const r = await api('toggle_archive', { name: site, archive: true }, 'POST');
  if (r.ok) {
    toast(`${site} archived`);
    setTimeout(() => location.reload(), 800);
  } else {
    toast(r.error || 'Archive failed', 'err');
    btn.disabled = false;
  }
});

document.addEventListener('click', async e => {
  const btn = e.target.closest('.js-unarchive');
  if (!btn) return;
  const site = btn.dataset.site;
  btn.disabled = true;
  const r = await api('toggle_archive', { name: site, archive: false }, 'POST');
  if (r.ok) {
    toast(`${site} unarchived`);
    setTimeout(() => location.reload(), 800);
  } else {
    toast(r.error || 'Unarchive failed', 'err');
    btn.disabled = false;
  }
});

document.addEventListener('click', async e => {
  const btn = e.target.closest('.js-ssl');
  if (!btn) return;
  const site   = btn.dataset.site;
  const secure = btn.dataset.secure !== 'true';
  btn.disabled = true;

  const title = (secure ? 'Enable SSL — ' : 'Disable SSL — ') + site;
  const log   = actLog.action(title);

  let sudoPass = '';
  const sudoCheck = await api('check_sudo', {});
  if (sudoCheck.needs_password) {
    sudoPass = await log.passwordPrompt('Administrator password required for valet secure');
  }

  const r = await api('toggle_ssl', { name: site, secure, sudo_pass: sudoPass }, 'POST');
  const cmd = (secure ? 'valet secure ' : 'valet unsecure ') + site;
  if (r.ok) {
    log.step(secure ? 'valet secure' : 'valet unsecure', true, cmd, r.output || '');
    log.done(true, secure ? `SSL enabled for ${site}` : `SSL disabled for ${site}`);
    setTimeout(() => location.reload(), 900);
  } else if (r.error === 'Failed to fetch') {
    // valet secure restarts PHP-FPM/nginx mid-request — connection drop = SSL applied successfully
    log.step(secure ? 'valet secure' : 'valet unsecure', true, cmd, 'Service restarted — reloading…');
    log.done(true, secure ? `SSL enabled for ${site}` : `SSL disabled for ${site}`);
    setTimeout(() => location.reload(), 3000);
  } else {
    log.step(r.error || 'SSL toggle failed', false, cmd, r.error || '');
    log.done(false, r.error || 'SSL toggle failed');
    btn.disabled = false;
  }
});

/* ═══════════════════════════════════════════════════════
   PHP VERSION BADGE — lazy load via IntersectionObserver
═══════════════════════════════════════════════════════ */
async function loadPhpVersion(site) {
  if (S.php[site] !== undefined) return;
  S.php[site] = '…';
  updatePhpBadge(site, '…');
  const r = await api('php_version', { site }, 'GET');
  if (r.ok) {
    S.php[site] = r.version;
    updatePhpBadge(site, r.version);
  } else {
    S.php[site] = null;
    updatePhpBadge(site, '?');
  }
}

function updatePhpBadge(site, ver) {
  // every badge for the site: its row/card and the site page header
  $$(`.js-php-badge[data-site="${CSS.escape(site)}"]`).forEach(b => { b.textContent = 'PHP ' + ver; });
}

const phpObserver = new IntersectionObserver(entries => {
  entries.forEach(e => { if (e.isIntersecting) loadPhpVersion(e.target.dataset.site); });
}, { threshold: 0.1 });
$$('.sc[data-type="wordpress"]').forEach(c => phpObserver.observe(c));

/* ═══════════════════════════════════════════════════════
   CARD META — active theme, DB size, last activity
   Slower facts (DB + file walk), fetched once a card scrolls into view.
═══════════════════════════════════════════════════════ */
function fmtSize(b) {
  if (b >= 1073741824) return (b / 1073741824).toFixed(1) + ' GB';
  if (b >= 1048576)    return (b / 1048576).toFixed(b >= 104857600 ? 0 : 1) + ' MB';
  return Math.max(1, Math.round(b / 1024)) + ' KB';
}

function fmtAgo(ts) {
  const s = Math.max(0, Date.now() / 1000 - ts);
  if (s < 60)         return 'just now';
  if (s < 3600)       return Math.floor(s / 60) + 'm ago';
  if (s < 86400)      return Math.floor(s / 3600) + 'h ago';
  if (s < 86400*30)   return Math.floor(s / 86400) + 'd ago';
  if (s < 86400*365)  return Math.floor(s / (86400*30)) + 'mo ago';
  return Math.floor(s / (86400*365)) + 'y ago';
}

const metaSeen = new Set();
const SITE_META = {};          // site → card_meta result (the site page reads it too)
const metaPending = {};        // site → in-flight request, so a second caller waits for it
async function loadCardMeta(site, fresh = false) {
  if (!fresh && metaPending[site]) return metaPending[site];
  if (metaSeen.has(site) && !fresh) return SITE_META[site];
  metaSeen.add(site);
  const req = api('card_meta', fresh ? { site, fresh: 1 } : { site }, 'GET');
  metaPending[site] = req.then(() => SITE_META[site]);
  const r = await req;
  delete metaPending[site];
  if (r.ok) SITE_META[site] = r;
  // "Updated" column sort key
  $$(`.sc[data-site="${CSS.escape(site)}"]`).forEach(c => { c.dataset.updated = r.ok && r.activity ? r.activity : 0; });
  document.dispatchEvent(new CustomEvent('sitemeta', { detail: { site, meta: r } }));
  $$(`.sc-meta[data-site="${CSS.escape(site)}"]`).forEach(row => {
    const set = (cell, text, cls) => {
      const v = cell?.querySelector('.sc-mc-v');
      if (!v) return;
      v.textContent = text;
      v.classList.remove('is-loading');
      if (cls) v.classList.add(cls);
    };

    const theme = row.querySelector('.js-meta-theme');
    if (theme) {
      set(theme, r.ok && r.theme ? r.theme : '—');
      if (r.ok && r.theme) {
        const n = +theme.dataset.count;
        theme.title = `Active theme: ${r.theme} · ${n} theme${n === 1 ? '' : 's'} installed`;
      }
    }

    const db = row.querySelector('.js-meta-db');
    if (db) {
      if (r.ok && r.db_bytes) set(db, fmtSize(r.db_bytes));
      else if (r.ok && r.db_error) { set(db, 'Offline', 'is-off'); db.title += ' — not reachable: ' + r.db_error; }
      else set(db, '—');
    }

    const act = row.querySelector('.js-meta-act');
    if (act) {
      if (r.ok && r.activity) {
        set(act, fmtAgo(r.activity));
        act.title = 'Last change (files or content): ' + new Date(r.activity * 1000).toLocaleString();
        const age = Date.now() / 1000 - r.activity;
        act.classList.toggle('is-recent', age < 86400);
        act.classList.toggle('is-stale', age > 86400 * 90);
      } else set(act, '—');
    }
  });
  return r;
}

const metaObserver = new IntersectionObserver(entries => {
  entries.forEach(e => {
    if (!e.isIntersecting) return;
    metaObserver.unobserve(e.target);
    loadCardMeta(e.target.dataset.site);
  });
}, { threshold: 0.1 });
$$('.sc').forEach(c => metaObserver.observe(c));

/* PHP Picker ──────────────────────────────────────────────────────────── */
const phpPicker = (() => {
  let _site = null;
  const el = document.createElement('div');
  el.className = 'php-picker';
  document.body.appendChild(el);

  function open(badge, site) {
    _site = site;
    el.innerHTML = '<div style="padding:6px 12px;font-size:10px;color:var(--txtm)">Loading…</div>';
    el.classList.add('open');
    positionAt(badge);

    api('available_php', {}, 'GET').then(r => {
      if (!r.ok || !r.versions.length) {
        el.innerHTML = '<div style="padding:6px 12px;font-size:10px;color:var(--txtm)">No PHP versions found</div>';
        positionAt(badge);
        return;
      }
      // versions: [{ id: 'default' | 'X.Y', label }]
      const cur = S.php[site] || '';
      el.innerHTML = r.versions.map(v =>
        `<div class="php-picker-item${String(v.label).startsWith(cur) && cur ? ' current' : ''}" data-ver="${esc(v.id)}">PHP ${esc(v.label)}</div>`
      ).join('');
      positionAt(badge);   // height changed once the list rendered
    });
  }

  function positionAt(anchor) { placePopup(el, anchor); }

  function close() { el.classList.remove('open'); _site = null; }

  el.addEventListener('click', async e => {
    const item = e.target.closest('.php-picker-item');
    if (!item || !_site) return;
    const ver  = item.dataset.ver;
    const site = _site;
    close();
    const log = actLog.action(`Switch PHP — ${site}`);
    // valet isolate restarts PHP-FPM through sudo.
    let sudoPass = '';
    const sudoCheck = await api('check_sudo', {});
    if (sudoCheck.needs_password) {
      sudoPass = await log.passwordPrompt('Administrator password required for valet isolate');
      if (sudoPass === null) { log.done(false, 'Cancelled'); return; }
    }
    updatePhpBadge(site, '⟳');
    const r = await api('set_php_version', { site, version: ver, sudo_pass: sudoPass }, 'POST');
    if (r.ok) {
      S.php[site] = r.version;
      updatePhpBadge(site, r.version);
      log.step(`PHP ${r.version}`, true);
      log.done(true);
      toast(`PHP ${r.version} set for ${site}`);
    } else {
      S.php[site] = undefined;
      updatePhpBadge(site, '?');
      log.step(r.error || 'Failed', false, '', r.error || '');
      log.done(false, r.error || 'Failed to set PHP version');
      toast(r.error || 'Failed to set PHP version', 'err');
    }
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('.js-php-badge') && !e.target.closest('.php-picker')) close();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  // position:fixed — cannot follow the badge once the page moves
  window.addEventListener('scroll', close, { passive: true });
  window.addEventListener('resize', close);

  return { open, close };
})();

document.addEventListener('click', e => {
  const badge = e.target.closest('.js-php-badge');
  if (!badge) return;
  if (phpPicker) phpPicker.open(badge, badge.dataset.site);
});

/* ═══════════════════════════════════════════════════════
   SITE INFO MODAL
═══════════════════════════════════════════════════════ */
document.addEventListener('click', async e => {
  const btn = e.target.closest('.js-site-info');
  if (!btn) return;
  const site = btn.dataset.site;
  $('#si-title').textContent = `Site Info — ${site}`;
  $('#si-body').innerHTML = '<div style="display:flex;align-items:center;gap:10px;color:var(--txt);font-size:13px"><span class="spin"></span> Loading…</div>';
  openModal('modal-site-info');

  const r = await api('site_info', { site }, 'GET');
  if (!r.ok) {
    $('#si-body').innerHTML = `<p style="color:var(--red);font-size:13px">${esc(r.error || 'Failed to load')}</p>`;
    return;
  }

  const flagDefs = [
    { key: 'WP_DEBUG',           label: 'WP_DEBUG',           desc: 'Enable debug mode',          type: 'bool' },
    { key: 'WP_DEBUG_LOG',       label: 'WP_DEBUG_LOG',       desc: 'Log errors to debug.log',    type: 'bool' },
    { key: 'SCRIPT_DEBUG',       label: 'SCRIPT_DEBUG',       desc: 'Use dev scripts/styles',     type: 'bool' },
    { key: 'SAVEQUERIES',        label: 'SAVEQUERIES',        desc: 'Log all DB queries',         type: 'bool' },
    { key: 'DISALLOW_FILE_EDIT', label: 'DISALLOW_FILE_EDIT', desc: 'Disable theme/plugin editor',type: 'bool' },
    { key: 'WP_POST_REVISIONS',  label: 'WP_POST_REVISIONS',  desc: 'Max revisions (# or false)', type: 'mixed' },
  ];

  const pluginsHtml = r.plugins.length
    ? r.plugins.map(p => `<div class="si-plugin-item">${esc(p)}</div>`).join('')
    : '<div style="color:var(--txtm);font-size:12px">None active</div>';

  const flagsHtml = flagDefs.map(fd => {
    const val = r.flags[fd.key];
    if (fd.type === 'bool') {
      const on = val === true;
      return `<div class="si-flag-row">
        <div>
          <div class="si-flag-name">${esc(fd.label)}</div>
          <div class="si-flag-desc">${esc(fd.desc)}</div>
        </div>
        <div class="si-flag-right">
          <span class="tgl-sw">
            <input type="checkbox" class="si-flag-tgl" data-flag="${esc(fd.key)}" data-site="${esc(site)}" ${on ? 'checked' : ''}>
            <span class="tgl-track"></span>
          </span>
        </div>
      </div>`;
    } else {
      const cur = val === null ? '' : String(val);
      return `<div class="si-flag-row">
        <div>
          <div class="si-flag-name">${esc(fd.label)}</div>
          <div class="si-flag-desc">${esc(fd.desc)}</div>
        </div>
        <div class="si-flag-right">
          <input type="text" class="finput si-rev-input si-flag-text" data-flag="${esc(fd.key)}" data-site="${esc(site)}" value="${esc(cur)}" placeholder="5">
          <button class="btn" style="font-size:11px;padding:3px 8px" data-si-apply="${esc(fd.key)}">Apply</button>
        </div>
      </div>`;
    }
  }).join('');

  $('#si-body').innerHTML = `
    <div class="si-grid">
      <div>
        <div class="si-section-title">WordPress</div>
        <div class="si-row"><span class="si-row-label">Site</span><span class="si-row-val">${esc(r.blogname)}</span></div>
        <div class="si-row"><span class="si-row-label">WP Version</span><span class="si-row-val">${esc(r.wp_version)}</span></div>
        <div class="si-row"><span class="si-row-label">PHP Version</span><span class="si-row-val">${esc(r.php_version)}</span></div>
        <div class="si-row"><span class="si-row-label">DB Size</span><span class="si-row-val">${esc(r.db_size_mb)} MB</span></div>
        <div class="si-row"><span class="si-row-label">Active Theme</span><span class="si-row-val">${esc(r.theme)}</span></div>
      </div>
      <div>
        <div class="si-section-title">Active Plugins (${r.plugins.length})</div>
        ${pluginsHtml}
      </div>
    </div>
    <div class="si-divider"></div>
    <div class="si-section-title">wp-config.php Flags</div>
    <div id="si-flags">${flagsHtml}</div>`;

  // Wire bool toggles
  $$('.si-flag-tgl').forEach(cb => {
    cb.addEventListener('change', async () => {
      const flag  = cb.dataset.flag;
      const value = cb.checked;
      cb.disabled = true;
      const res = await api('set_config_flag', { site: cb.dataset.site, flag, value }, 'POST');
      cb.disabled = false;
      if (res.ok) toast(`${flag} → ${value}`);
      else { toast(res.error || 'Failed', 'err'); cb.checked = !cb.checked; }
    });
  });

  // Wire text apply buttons
  document.getElementById('si-flags')?.addEventListener('click', async e => {
    const applyBtn = e.target.closest('[data-si-apply]');
    if (!applyBtn) return;
    const flag  = applyBtn.dataset.siApply;
    const input = document.querySelector(`.si-flag-text[data-flag="${CSS.escape(flag)}"]`);
    const value = input?.value.trim() || '';
    applyBtn.disabled = true;
    const res = await api('set_config_flag', { site, flag, value }, 'POST');
    applyBtn.disabled = false;
    if (res.ok) toast(`${flag} → ${value}`);
    else toast(res.error || 'Failed', 'err');
  });
});

/* ═══════════════════════════════════════════════════════
   SNAPSHOTS MODAL
═══════════════════════════════════════════════════════ */
let _snapSite = null;

async function loadSnapshots(site) {
  const list = $('#snap-list');
  if (!list) return;
  list.innerHTML = '<div style="display:flex;align-items:center;gap:10px;color:var(--txt);font-size:13px"><span class="spin"></span> Loading…</div>';
  const r = await api('list_snapshots', { site }, 'GET');
  if (!r.ok) { list.innerHTML = `<p style="color:var(--red);font-size:12px">${esc(r.error)}</p>`; return; }
  if (!r.snapshots.length) {
    list.innerHTML = '<div class="snap-empty">No snapshots yet</div>';
    return;
  }
  list.innerHTML = r.snapshots.map(s => {
    const date = new Date(s.created * 1000).toLocaleString();
    const size = fmtBytes(s.size);
    return `<div class="snap-item">
      <div class="snap-item-info">
        <div class="snap-item-name">${esc(s.name)}</div>
        <div class="snap-item-meta">${date} · ${size}</div>
      </div>
      <div class="snap-item-actions">
        <button class="btn btn-c" style="font-size:11px;padding:3px 8px" data-snap-restore="${esc(s.name)}">Restore</button>
        <button class="btn btn-r" style="font-size:11px;padding:3px 8px" data-snap-delete="${esc(s.name)}">Delete</button>
      </div>
    </div>`;
  }).join('');
}

document.addEventListener('click', async e => {
  const btn = e.target.closest('.js-snapshots');
  if (!btn) return;
  _snapSite = btn.dataset.site;
  $('#snap-title').textContent = `DB Snapshots — ${_snapSite}`;
  $('#snap-name').value = '';
  openModal('modal-snapshots');
  await loadSnapshots(_snapSite);
});

document.getElementById('snap-create-btn')?.addEventListener('click', async () => {
  if (!_snapSite) return;
  const name = $('#snap-name').value.trim();
  const btn  = document.getElementById('snap-create-btn');
  btn.disabled = true;
  const r = await api('create_snapshot', { site: _snapSite, name }, 'POST');
  btn.disabled = false;
  if (r.ok) {
    toast(`Snapshot "${r.name}" created`);
    $('#snap-name').value = '';
    await loadSnapshots(_snapSite);
  } else {
    toast(r.error || 'Snapshot failed', 'err');
  }
});

document.getElementById('snap-list')?.addEventListener('click', async e => {
  const restoreBtn = e.target.closest('[data-snap-restore]');
  if (restoreBtn && _snapSite) {
    const name = restoreBtn.dataset.snapRestore;
    if (!confirm(`Restore snapshot "${name}"? This will overwrite the current database.`)) return;
    restoreBtn.disabled = true;
    const r = await api('restore_snapshot', { site: _snapSite, name }, 'POST');
    restoreBtn.disabled = false;
    if (r.ok) toast(`Snapshot "${name}" restored`);
    else toast(r.error || 'Restore failed', 'err');
    return;
  }
  const deleteBtn = e.target.closest('[data-snap-delete]');
  if (deleteBtn && _snapSite) {
    const name = deleteBtn.dataset.snapDelete;
    if (!confirm(`Delete snapshot "${name}"?`)) return;
    deleteBtn.disabled = true;
    const r = await api('delete_snapshot', { site: _snapSite, name }, 'POST');
    if (r.ok) {
      toast(`Snapshot "${name}" deleted`);
      await loadSnapshots(_snapSite);
    } else {
      toast(r.error || 'Delete failed', 'err');
      deleteBtn.disabled = false;
    }
  }
});

/* ═══════════════════════════════════════════════════════
   CLONE SITE MODAL
═══════════════════════════════════════════════════════ */
let _cloneSrc = null;

document.addEventListener('click', e => {
  const btn = e.target.closest('.js-clone-site');
  if (!btn) return;
  _cloneSrc = btn.dataset.site;
  $('#clone-title').textContent = `Clone — ${_cloneSrc}`;
  $('#clone-name').value = _cloneSrc + '-copy';
  const preview = document.getElementById('clone-preview');
  if (preview) preview.textContent = (_cloneSrc + '-copy') + '.test';
  openModal('modal-clone');
});

$('#clone-name')?.addEventListener('input', () => {
  const val = $('#clone-name').value.trim().replace(/[^a-z0-9-]/gi, '-').toLowerCase() || 'sitename';
  const preview = document.getElementById('clone-preview');
  if (preview) preview.textContent = val + '.test';
});

document.getElementById('clone-start')?.addEventListener('click', async () => {
  if (!_cloneSrc) return;
  const name = $('#clone-name').value.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
  if (!name) { toast('Enter a site name', 'err'); return; }

  closeAllModals();
  const log = actLog.action(`Clone ${_cloneSrc} → ${name}`);

  let sudoPass = '';
  const sudoCheck = await api('check_sudo', {});
  if (sudoCheck.needs_password) {
    sudoPass = await log.passwordPrompt('Administrator password required for valet link');
  }

  const r = await api('clone_site', { source: _cloneSrc, name, sudo_pass: sudoPass }, 'POST');
  if (r.steps) r.steps.forEach(s => log.step(s.label, s.ok, s.cmd || '', s.output || ''));

  if (r.ok) {
    log.done(true, `Cloned to ${r.url}`);
    setTimeout(() => location.reload(), 1200);
  } else {
    log.done(false, r.error || 'Clone failed');
  }
});

/* ═══════════════════════════════════════════════════════
   SITE NOTE MODAL
═══════════════════════════════════════════════════════ */
let _noteSite = null;

document.addEventListener('click', async e => {
  const btn = e.target.closest('.js-site-note');
  if (!btn) return;
  _noteSite = btn.dataset.site;
  $('#note-title').textContent = `Note — ${_noteSite}`;
  $('#note-text').value = '';
  openModal('modal-note');
  const r = await api('get_note', { site: _noteSite }, 'GET');
  if (r.ok) $('#note-text').value = r.text || '';
  $('#note-text').focus();
});

document.getElementById('note-save')?.addEventListener('click', async () => {
  if (!_noteSite) return;
  const text = $('#note-text').value.trim();
  const r = await api('save_note', { site: _noteSite, text }, 'POST');
  if (r.ok) {
    toast('Note saved');
    _updateNoteCard(_noteSite, r.text);
    closeAllModals();
  } else {
    toast(r.error || 'Save failed', 'err');
  }
});

document.getElementById('note-clear')?.addEventListener('click', async () => {
  if (!_noteSite) return;
  $('#note-text').value = '';
  const r = await api('save_note', { site: _noteSite, text: '' }, 'POST');
  if (r.ok) {
    toast('Note cleared');
    _updateNoteCard(_noteSite, '');
    closeAllModals();
  } else {
    toast(r.error || 'Clear failed', 'err');
  }
});

function _updateNoteCard(site, text) {
  const card    = $(`.sc[data-site="${CSS.escape(site)}"]`);
  if (!card) return;
  const badge   = card.querySelector('.sc-note-badge');
  const preview = card.querySelector('.sc-note-preview');
  if (badge)   badge.style.display   = text ? 'inline-flex' : 'none';
  if (preview) { preview.textContent = text; preview.style.display = text ? 'block' : 'none'; }
}

/* ═══════════════════════════════════════════════════════
   3-DOT SITE MENU
═══════════════════════════════════════════════════════ */
let _openScMenu = null;

function closeScMenu() {
  if (_openScMenu) { _openScMenu.classList.remove('open'); _openScMenu = null; }
}

document.addEventListener('click', e => {
  const btn = e.target.closest('.js-sc-dots');
  if (btn) {
    const menu = btn.closest('.sc-dots-wrap')?.querySelector('.sc-menu');
    if (!menu) return;
    const wasOpen = menu === _openScMenu;
    closeScMenu();
    if (!wasOpen) {
      menu.classList.add('open');          // must be visible before measuring
      placePopup(menu, btn, 'right');      // right-aligned under the dots button
      _openScMenu = menu;
    }
    return;
  }
  if (!e.target.closest('.sc-menu')) closeScMenu();
});

document.addEventListener('click', e => {
  if (e.target.closest('.sc-menu-item')) closeScMenu();
});

document.addEventListener('keydown', e => { if (e.key === 'Escape') closeScMenu(); });

// The menu is position:fixed, so it cannot follow its button once the page
// moves — close it instead of leaving it stranded.
window.addEventListener('scroll', closeScMenu, { passive: true });
window.addEventListener('resize', closeScMenu);
