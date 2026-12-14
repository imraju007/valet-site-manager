/* ═══════════════════════════════════════════════════════
   SITE PAGE
   One full-width page per site: header (name, badges, main
   actions) + tabs. Opened from the list (click / Enter), ⌘K,
   or the URL: #site/<name>/<tab>. Esc or ‹ goes back.
   Files and Terminal are the file explorer and terminal
   panels, moved into their tabs. Every other action reuses
   the existing .js-* handlers (sites.js, archive.js …).
═══════════════════════════════════════════════════════ */
const siteView = (() => {
  const panel = $('#panel-site');
  if (!panel) return { open() {} };

  const TABS = ['overview', 'files', 'terminal', 'database', 'logs', 'live', 'tasks', 'settings'];
  const WP_ONLY = new Set(['database', 'logs']);
  const pane = t => $(`.sv-pane[data-pane="${t}"]`, panel);
  const fxEl = $('#fx'), tpEl = $('#terminal-panel');

  let site = null, entry = null, tab = 'overview';
  let pending = {};                 // options for the next show() (path, mode)

  const allSites = () => [...(typeof SITES !== 'undefined' ? SITES : []), ...(typeof SITES_ARCHIVED !== 'undefined' ? SITES_ARCHIVED : [])];
  const entryOf = n => allSites().find(s => s.name === n);
  // its row in the list, or its card on the Archived page
  const card = n => $(`#sites-container .sc[data-site="${CSS.escape(n)}"]`) || $(`#archive-container .sc[data-site="${CSS.escape(n)}"]`);
  const isWp = () => entry?.type === 'wordpress';
  const fmtB = b => !b ? '0 B' : b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`;
  const ago = t => (typeof fmtAgo === 'function' ? fmtAgo(t) : new Date(t * 1000).toLocaleString());
  const rel = n => { try { const r = JSON.parse(localStorage.getItem('vsm-recent') || '[]').filter(x => x !== n); r.unshift(n); localStorage.setItem('vsm-recent', JSON.stringify(r.slice(0, 8))); } catch {} };

  /** Facts that are already in the row/card markup (SiteMeta::quick, server-rendered). */
  function quick() {
    const c = card(site);
    const cells = c ? $$('.sc-mc', c) : [];
    return {
      wp:      isWp() ? (cells[0]?.querySelector('.sc-mc-v')?.textContent.trim() || '—') : '',
      db:      c?.querySelector('.sc-mc-lt')?.textContent.trim() || '',
      plugins: isWp() ? (cells[2]?.querySelector('.sc-mc-v')?.textContent.trim() || '0') : '',
      themes:  c?.querySelector('.js-meta-theme')?.dataset.count || '',
      note:    (typeof _noteOf === 'function' ? _noteOf(site) : c?.querySelector('.sc-note-preview')?.textContent) || '',
      ides:    c ? $$('.ide-menu a.ide-item', c).map(a => ({ name: (a.querySelector('span:last-child') || a).textContent.trim(), href: a.getAttribute('href') })) : [],
    };
  }

  // ── Routing ───────────────────────────────────────────────────────────
  function open(name, t = 'overview', opts = {}) {
    if (!entryOf(name)) { toast(`No site called ${name}`, 'err'); return; }
    pending = opts || {};
    const h = `#site/${encodeURIComponent(name)}/${t}`;
    if (location.hash !== h) location.hash = h;
    else show(name, t);
  }

  function back() { location.hash = 'sites'; }

  function fromHash() {
    const m = location.hash.match(/^#site\/([^/]+)(?:\/([a-z]+))?/);
    return m ? [decodeURIComponent(m[1]), m[2] || 'overview'] : null;
  }

  window.addEventListener('hashchange', () => {
    const r = fromHash();
    if (r) show(r[0], r[1]);
    else leave();
  });

  /** Leaving the page: park the explorer (keeps its tabs) and the live poller. */
  function leave() {
    if (typeof fx !== 'undefined' && fx.setActive) fx.setActive(false);
    if (typeof liveUrl !== 'undefined') liveUrl.stop();
    site = null;
  }

  // ── Show ──────────────────────────────────────────────────────────────
  function show(name, t) {
    const e = entryOf(name);
    if (!e) { back(); return; }
    if (!TABS.includes(t)) t = 'overview';
    if (WP_ONLY.has(t) && e.type !== 'wordpress') t = 'overview';
    const changed = name !== site;
    site = name; entry = e; tab = t;
    rel(name);

    // window chrome
    $$('.app > .panel').forEach(p => p.classList.toggle('hidden', p !== panel));
    document.body.classList.add('in-site');
    $('#side').dataset.tab = 'site';
    $$('.nav-btn[data-tab]').forEach(b => b.classList.remove('active'));
    $('#sv-back').hidden = false;
    $('#search-wrap').style.display = 'none';
    if ($('#view-toggle')) $('#view-toggle').style.display = 'none';
    if ($('#pma-acts')) $('#pma-acts').hidden = true;
    $('#page-title').textContent = name;
    $('#page-sub').textContent = e.url.replace(/^https?:\/\//, '') + ' · ' + (e.type === 'wordpress' ? 'WordPress' : 'Static');
    document.title = `${name} · Site Manager`;
    // keep the list selection on this site for when we come back
    $$('#sites-container .sc.is-sel').forEach(c => c.classList.remove('is-sel'));
    card(name)?.classList.add('is-sel');

    if (changed) { renderHead(); $$('.sv-pane', panel).forEach(p => { if (!p.matches('#sv-files, #sv-term')) p.innerHTML = ''; }); }

    $$('.sv-tab', panel).forEach(b => {
      b.hidden = b.hasAttribute('data-wp') && e.type !== 'wordpress';
      b.classList.toggle('active', b.dataset.tab === t);
    });
    $$('.sv-pane', panel).forEach(p => p.classList.toggle('active', p.dataset.pane === t));

    if (typeof fx !== 'undefined' && fx.setActive) fx.setActive(t === 'files');
    if (t !== 'live' && typeof liveUrl !== 'undefined') liveUrl.stop();

    const opts = pending; pending = {};
    ({
      overview: renderOverview,
      files:    () => mountFiles(opts.path || ''),
      terminal: () => mountTerm(opts.mode),
      database: renderDb,
      logs:     renderLogs,
      live:     () => liveUrl.mount(pane('live'), site),
      tasks:    renderTasks,
      settings: renderSettings,
    })[t]?.();
  }

  // ── Header ────────────────────────────────────────────────────────────
  function renderHead() {
    const e = entry, q = quick();
    $('#sv-name').textContent = e.name;
    const u = $('#sv-url');
    u.textContent = e.url.replace(/^https?:\/\//, '');
    u.href = e.url;
    $('#sv-star').dataset.site = e.name;
    if (typeof syncStars === 'function') syncStars();
    renderBadges();

    const acts = [`<a class="btn" href="${esc(e.url)}" target="_blank" rel="noreferrer" title="Open in browser (O)"><svg><use href="#i-globe"/></svg>Open</a>`];
    if (isWp()) acts.push(`<a class="btn btn-g" href="${esc(e.admin)}" target="_blank" rel="noreferrer" title="One-click WP Admin (A)"><svg><use href="#i-shield"/></svg>Admin</a>`);
    q.ides.forEach(i => acts.push(`<a class="btn" href="${esc(i.href)}" title="Open in ${esc(i.name)}"><svg><use href="#i-code"/></svg>${esc(i.name)}</a>`));
    acts.push(`<button class="btn js-finder" data-site="${esc(e.name)}" title="Reveal in Finder"><svg><use href="#i-folder"/></svg>Finder</button>`);
    $('#sv-acts').innerHTML = acts.join('');
  }

  function renderBadges() {
    if (!entry) return;
    const e = entry, b = [];
    b.push(`<span class="sv-badge">${isWp() ? 'WordPress' : 'Static'}</span>`);
    if (isWp()) {
      const v = S.php?.[e.name];
      b.push(`<span class="sv-badge sc-php-badge js-php-badge" data-site="${esc(e.name)}" title="PHP version — click to switch">PHP ${esc(v && v !== '…' ? v : '…')}</span>`);
      if (v === undefined && typeof loadPhpVersion === 'function') loadPhpVersion(e.name);
    }
    if (e.ssl) b.push('<span class="sv-badge ok">HTTPS</span>');
    if (S.dbg?.[e.name] === true) b.push('<span class="sv-badge warn">Debug log on</span>');
    if (card(e.name)?.classList.contains('is-live')) b.push('<span class="sv-badge live">● Live</span>');
    $('#sv-badges').innerHTML = b.join('');
    const lt = $('.sv-tab[data-tab="live"]', panel);
    if (lt) lt.innerHTML = 'Live URL' + (card(e.name)?.classList.contains('is-live') ? '<span class="sv-tab-dot"></span>' : '');
  }
  document.addEventListener('livechange', () => { if (site) renderBadges(); });

  // ── Overview ──────────────────────────────────────────────────────────
  async function renderOverview() {
    const p = pane('overview'), e = entry, q = quick();
    const fact = (l, v, cls = '') => `<div class="sv-fact"><span class="sv-fact-l">${l}</span><span class="sv-fact-v ${cls}">${v}</span></div>`;
    const m = (typeof SITE_META !== 'undefined' && SITE_META[e.name]) || null;

    const general = [
      fact('Address', `<a href="${esc(e.url)}" target="_blank" rel="noreferrer">${esc(e.url.replace(/^https?:\/\//, ''))}</a>`, 'mono'),
      fact('Folder', `<span class="sv-fact-tx" title="${esc(e.path)}">${esc(e.path.replace(/^\/Users\/[^/]+/, '~'))}</span><button class="btn js-copy-path" data-copy="${esc(e.path)}" title="Copy path"><svg><use href="#i-copy"/></svg></button>`, 'mono'),
      fact('HTTPS', e.ssl ? 'On' : 'Off', e.ssl ? '' : 'muted'),
      fact('Last change', m?.activity ? esc(ago(m.activity)) : '<span class="js-sv-act">…</span>', m?.activity ? '' : 'muted'),
    ];
    const wp = isWp() ? [
      fact('WordPress', esc(q.wp)),
      fact('Active theme', m ? esc(m.theme || '—') : '<span class="js-sv-theme">…</span>'),
      fact('Plugins', esc(q.plugins)),
      fact('Database', `${esc(q.db || '—')} <span class="sv-fact-v muted js-sv-dbsize" style="display:inline">${m?.db_bytes ? '· ' + fmtB(m.db_bytes) : ''}</span>`),
      fact('Debug log', S.dbg?.[e.name] === true ? `On${e.log_size ? ' · ' + fmtB(e.log_size) : ''}` : S.dbg?.[e.name] === false ? 'Off' : '…', S.dbg?.[e.name] === true ? '' : 'muted'),
    ] : [];

    const quickBtns = [
      `<button class="btn" data-go="files"><svg><use href="#i-file"/></svg>Files</button>`,
      `<button class="btn" data-go="terminal"><svg><use href="#i-terminal"/></svg>Terminal</button>`,
      isWp() ? `<button class="btn" data-go="terminal" data-mode="wpcli"><svg><use href="#i-cli"/></svg>WP-CLI</button>` : '',
      isWp() ? `<button class="btn js-files" data-site="${esc(e.name)}" data-path="wp-config.php"><svg><use href="#i-edit"/></svg>Edit wp-config.php</button>` : '',
      isWp() && q.db ? `<a class="btn js-pma-open" href="#pma" data-db="${esc(q.db)}"><svg><use href="#i-table"/></svg>phpMyAdmin</a>` : '',
      `<button class="btn" data-go="live"><svg><use href="#i-live"/></svg>Live URL</button>`,
    ].join('');

    p.innerHTML = `
      <div class="sv-sec"><div class="sv-sec-h">Quick actions</div><div style="display:flex;flex-wrap:wrap;gap:6px">${quickBtns}</div></div>
      <div class="sv-sec"><div class="sv-sec-h">Site</div><div class="sv-facts">${general.join('')}</div></div>
      ${isWp() ? `<div class="sv-sec"><div class="sv-sec-h">WordPress</div><div class="sv-facts">${wp.join('')}</div></div>` : ''}
      <div class="sv-sec"><div class="sv-sec-h">Note <span class="sv-sec-r" style="font-size:11px;color:var(--txtm)" id="sv-note-st"></span></div>
        <textarea class="sv-note" id="sv-note" placeholder="Anything to remember about this site — login details for a client, what's being tested…" maxlength="2000">${esc(q.note)}</textarea></div>`;

    // fill the slow facts
    if (!m && typeof loadCardMeta === 'function') {
      const r = await loadCardMeta(e.name);
      if (site !== e.name || tab !== 'overview') return;
      if (r?.ok) {
        const set = (sel, v) => { const el = $(sel, p); if (el) { el.textContent = v; el.parentElement.classList.remove('muted'); } };
        set('.js-sv-act', r.activity ? ago(r.activity) : '—');
        set('.js-sv-theme', r.theme || '—');
        const ds = $('.js-sv-dbsize', p); if (ds && r.db_bytes) ds.textContent = '· ' + fmtB(r.db_bytes);
      }
    }
    if (isWp() && S.dbg?.[e.name] === undefined && typeof loadDebug === 'function') {
      await loadDebug(e.name);
      if (site === e.name && tab === 'overview') { renderBadges(); renderOverview(); }
    }
  }

  // note autosave
  let noteTimer = null;
  panel.addEventListener('input', ev => {
    if (ev.target.id !== 'sv-note') return;
    clearTimeout(noteTimer);
    $('#sv-note-st').textContent = 'Editing…';
    const s = site, text = ev.target.value;
    noteTimer = setTimeout(async () => {
      const r = await api('save_note', { site: s, text }, 'POST');
      const st = $('#sv-note-st');
      if (st) st.textContent = r.ok ? 'Saved' : (r.error || 'Not saved');
      if (r.ok && typeof _updateNoteCard === 'function') _updateNoteCard(s, text);
    }, 700);
  });

  // ── Files / Terminal ──────────────────────────────────────────────────
  function mountFiles(path) {
    if (typeof fx === 'undefined' || !fxEl) return;
    const box = $('#sv-files');
    if (fxEl.parentElement !== box) { box.appendChild(fxEl); fxEl.classList.add('fx-embedded'); }
    fx.open(site, path);
  }

  function mountTerm(mode) {
    if (!tpEl || typeof openTerminal !== 'function') return;
    const box = $('#sv-term');
    if (tpEl.parentElement !== box) { box.appendChild(tpEl); tpEl.classList.add('tp-embedded'); }
    if (S.tp.site !== site || !S.tp.open) openTerminal(site, mode || 'bash');
    else if (mode && mode !== S.tp.mode) setTermMode(mode);
    document.body.classList.remove('tp-open');          // no side-panel squeeze in the page
    setTimeout(() => $('#tp-cmd')?.focus(), 60);
  }

  // ── Database ──────────────────────────────────────────────────────────
  async function renderDb() {
    const p = pane('database'), e = entry, q = quick();
    const m = (typeof SITE_META !== 'undefined' && SITE_META[e.name]) || null;
    p.innerHTML = `
      <div class="sv-sec"><div class="sv-sec-h">Database</div>
        <div class="sv-facts">
          <div class="sv-fact"><span class="sv-fact-l">Name</span><span class="sv-fact-v mono">${esc(q.db || '—')}</span></div>
          <div class="sv-fact"><span class="sv-fact-l">Size</span><span class="sv-fact-v js-db-size">${m?.db_bytes ? fmtB(m.db_bytes) : m?.db_error ? 'Not reachable' : '…'}</span></div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:12px">
          ${q.db ? `<a class="btn js-pma-open" href="#pma" data-db="${esc(q.db)}"><svg><use href="#i-table"/></svg>Open in phpMyAdmin</a>` : ''}
          <button class="btn js-clean-db" data-site="${esc(e.name)}" title="Flush cache, delete transients, remove revisions"><svg><use href="#i-db"/></svg>Clean database</button>
          <button class="btn js-export-site" data-site="${esc(e.name)}"><svg><use href="#i-download"/></svg>Export site</button>
        </div>
      </div>
      <div class="sv-sec"><div class="sv-sec-h">Snapshots <span class="sv-sec-r"></span></div>
        <div class="sv-card">
          <div class="sv-task-add" style="border-top:0">
            <input class="sv-input" id="sv-snap-name" placeholder="Snapshot name (optional) — e.g. before-plugin-update" maxlength="60">
            <button class="btn btn-c" id="sv-snap-create"><svg><use href="#i-snapshot"/></svg>Take snapshot</button>
          </div>
          <div id="sv-snaps"><div class="sv-empty"><span class="spin"></span></div></div>
        </div>
        <p style="margin:8px 2px 0;font-size:11.5px;color:var(--txtm)">A snapshot is a full copy of the database (Storage/snapshots). Restoring replaces the current database.</p>
      </div>`;
    if (!m && typeof loadCardMeta === 'function') {
      loadCardMeta(e.name).then(r => { const el = $('.js-db-size', p); if (el && r?.ok) el.textContent = r.db_bytes ? fmtB(r.db_bytes) : (r.db_error ? 'Not reachable' : '—'); });
    }
    loadSnaps();
  }

  async function loadSnaps() {
    const box = $('#sv-snaps'); if (!box) return;
    const s = site;
    const r = await api('list_snapshots', { site: s }, 'GET');
    if (s !== site || !$('#sv-snaps')) return;
    const list = r.ok ? r.snapshots : [];
    box.innerHTML = list.length ? list.map(sn => `
      <div class="sv-row">
        <div class="sv-row-t"><b>${esc(sn.name)}</b><span>${new Date(sn.created * 1000).toLocaleString()} · ${fmtB(sn.size)}</span></div>
        <button class="btn" data-snap="restore" data-name="${esc(sn.name)}">Restore</button>
        <button class="btn btn-r" data-snap="delete" data-name="${esc(sn.name)}" title="Delete snapshot"><svg><use href="#i-trash"/></svg></button>
      </div>`).join('') : '<div class="sv-empty">No snapshots yet.</div>';
  }

  panel.addEventListener('click', async ev => {
    const b = ev.target.closest('#sv-snap-create, [data-snap]');
    if (!b) return;
    const s = site;
    if (b.id === 'sv-snap-create') {
      b.disabled = true;
      const name = $('#sv-snap-name').value.trim();
      const log = actLog.action(`Snapshot — ${s}`);
      const r = await api('create_snapshot', { site: s, name }, 'POST');
      b.disabled = false;
      if (r.ok) { log.done(true, `Snapshot ${r.name} saved`); $('#sv-snap-name').value = ''; toast('Snapshot saved'); }
      else { log.done(false, r.error || 'Snapshot failed'); toast(r.error || 'Snapshot failed', 'err'); }
      loadSnaps();
      return;
    }
    const name = b.dataset.name;
    if (b.dataset.snap === 'restore') {
      if (!confirm(`Restore snapshot "${name}"? This replaces the current database of ${s}.`)) return;
      b.disabled = true;
      const log = actLog.action(`Restore snapshot ${name} — ${s}`);
      const r = await api('restore_snapshot', { site: s, name }, 'POST');
      b.disabled = false;
      if (r.ok) { log.done(true, 'Database restored'); toast('Snapshot restored'); }
      else { log.done(false, r.error || 'Restore failed'); toast(r.error || 'Restore failed', 'err'); }
    } else {
      if (!confirm(`Delete snapshot "${name}"?`)) return;
      const r = await api('delete_snapshot', { site: s, name }, 'POST');
      if (!r.ok) toast(r.error || 'Delete failed', 'err');
      loadSnaps();
    }
  });

  // ── Logs ──────────────────────────────────────────────────────────────
  async function renderLogs() {
    const p = pane('logs'), e = entry;
    if (S.dbg?.[e.name] === undefined && typeof loadDebug === 'function') loadDebug(e.name).then(() => { if (site === e.name && tab === 'logs') syncDebugSwitch(); });
    p.innerHTML = `
      <div class="sv-log-bar">
        <label class="sv-sw" title="Write PHP errors to wp-content/debug.log (WP_DEBUG + WP_DEBUG_LOG)"><input type="checkbox" id="sv-dbg"><span></span></label>
        <span style="font-size:12.5px;color:var(--txts)">Debug log</span>
        <span class="sv-log-meta" id="sv-log-meta">Loading…</span>
        <button class="btn" id="sv-log-refresh"><svg><use href="#i-refresh"/></svg>Refresh</button>
        <button class="btn js-files" data-site="${esc(e.name)}" data-path="wp-content/debug.log"><svg><use href="#i-file"/></svg>Open file</button>
        <button class="btn btn-r" id="sv-log-clear"><svg><use href="#i-trash"/></svg>Clear</button>
      </div>
      <pre class="sv-log" id="sv-log"></pre>`;
    syncDebugSwitch();
    loadLog();
  }

  function syncDebugSwitch() {
    const sw = $('#sv-dbg'); if (!sw) return;
    const v = S.dbg?.[site];
    sw.checked = v === true;
    sw.disabled = v === '?' || v === undefined;
  }

  async function loadLog() {
    const s = site;
    const r = await api('debug_log', { site: s }, 'GET');
    const out = $('#sv-log'), meta = $('#sv-log-meta');
    if (s !== site || !out) return;
    if (!r.ok) { out.textContent = r.error || 'Could not read the log'; return; }
    if (!r.exists || !r.content.trim()) {
      meta.textContent = r.exists ? 'debug.log is empty' : 'No debug.log yet';
      out.innerHTML = `<span class="ll-note">${r.exists ? 'Nothing logged.' : 'Turn on Debug log, then reload a page of the site — PHP errors and notices appear here.'}</span>`;
      return;
    }
    meta.textContent = `${r.total_lines.toLocaleString()} lines · ${fmtB(r.bytes)}${r.total_lines > 300 ? ' · last 300 shown' : ''}`;
    out.innerHTML = r.content.split('\n').map(l => {
      const cls = /fatal|parse error|uncaught/i.test(l) ? 'll-err' : /warning/i.test(l) ? 'll-warn' : /deprecated|notice/i.test(l) ? 'll-note' : '';
      return cls ? `<span class="${cls}">${esc(l)}</span>` : esc(l);
    }).join('\n');
    out.scrollTop = out.scrollHeight;
  }

  panel.addEventListener('click', async ev => {
    if (ev.target.closest('#sv-log-refresh')) { loadLog(); return; }
    if (ev.target.closest('#sv-log-clear')) {
      if (!confirm(`Clear the debug.log of ${site}?`)) return;
      const r = await api('clear_log', { site }, 'POST');
      if (r.ok) { toast('Log cleared'); loadLog(); } else toast(r.error || 'Could not clear', 'err');
    }
  });

  panel.addEventListener('change', async ev => {
    if (ev.target.id !== 'sv-dbg') return;
    const sw = ev.target, s = site, enable = sw.checked;
    sw.disabled = true;
    const log = actLog.action(`${enable ? 'Enable' : 'Disable'} debug log — ${s}`);
    const r = await api('toggle_debug', { site: s, enable }, 'POST');
    if (r.steps) r.steps.forEach(x => log.step(x.label, x.ok, x.cmd || '', x.output || ''));
    if (r.ok) {
      S.dbg[s] = r.enabled;
      const c = card(s); if (c) c.dataset.debug = r.enabled ? 'on' : 'off';
      if (typeof refreshDebugBtn === 'function') refreshDebugBtn(s);
      log.done(true);
    } else {
      sw.checked = !enable;
      log.done(false, r.error || 'WP-CLI error');
    }
    sw.disabled = false;
    if (s === site) renderBadges();
  });

  // ── Tasks ─────────────────────────────────────────────────────────────
  async function renderTasks() {
    const p = pane('tasks'), s = site;
    p.innerHTML = `<div class="sv-sec"><div class="sv-sec-h">Tasks <span class="sv-sec-r"><button class="btn" id="sv-task-board"><svg><use href="#i-tasks"/></svg>Open board</button></span></div>
      <div class="sv-card"><div id="sv-tasks"><div class="sv-empty"><span class="spin"></span></div></div>
        <div class="sv-task-add"><input class="sv-input" id="sv-task-new" placeholder="Add a task and press Enter" maxlength="200"><button class="btn btn-c" id="sv-task-add">Add</button></div></div></div>`;
    const r = await api('get_tasks', { site: s }, 'GET');
    if (s !== site || !$('#sv-tasks')) return;
    const tasks = r.ok ? (r.tasks || []) : [];
    if (typeof S.tasks === 'object') S.tasks[s] = tasks;
    const order = { 'in-progress': 0, todo: 1, done: 2 };
    $('#sv-tasks').innerHTML = tasks.length ? [...tasks].sort((a, b) => (order[a.status] ?? 1) - (order[b.status] ?? 1)).map(t => `
      <div class="sv-task ${t.status === 'done' ? 'done' : ''}" data-id="${esc(t.id)}">
        <input type="checkbox" class="sv-task-chk" ${t.status === 'done' ? 'checked' : ''} title="Done">
        <span class="sv-task-t">${esc(t.title || '(untitled)')}</span>
        ${t.status === 'in-progress' ? '<span class="sv-task-p">In progress</span>' : ''}
        <span class="sv-task-p ${esc(t.priority || '')}">${esc(t.priority || 'medium')}</span>
        ${t.due ? `<span class="sv-task-p">${esc(t.due)}</span>` : ''}
      </div>`).join('') : '<div class="sv-empty">No tasks for this site yet.</div>';
  }

  async function addTask() {
    const inp = $('#sv-task-new'); const title = inp?.value.trim();
    if (!title) return;
    inp.disabled = true;
    const r = await api('save_task', { site, task: { title, status: 'todo', priority: 'medium' } }, 'POST');
    inp.disabled = false;
    if (!r.ok) { toast(r.error || 'Could not add', 'err'); return; }
    inp.value = '';
    await renderTasks();
    $('#sv-task-new')?.focus();
    if (typeof refreshTaskCount === 'function') refreshTaskCount();
  }

  panel.addEventListener('click', ev => {
    if (ev.target.closest('#sv-task-add')) addTask();
    if (ev.target.closest('#sv-task-board')) {
      const sel = $('#project-select');
      if (sel) { sel.value = site; sel.dispatchEvent(new Event('change')); }
      location.hash = 'tasks';
    }
  });
  panel.addEventListener('keydown', ev => { if (ev.target.id === 'sv-task-new' && ev.key === 'Enter') { ev.preventDefault(); addTask(); } });
  panel.addEventListener('change', async ev => {
    if (!ev.target.classList.contains('sv-task-chk')) return;
    const id = ev.target.closest('.sv-task').dataset.id;
    const t = (S.tasks?.[site] || []).find(x => x.id === id);
    if (!t) return;
    const task = { ...t, status: ev.target.checked ? 'done' : 'todo' };
    const r = await api('save_task', { site, task }, 'POST');
    if (!r.ok) { toast(r.error || 'Could not update', 'err'); ev.target.checked = !ev.target.checked; return; }
    renderTasks();
  });

  // ── Settings ──────────────────────────────────────────────────────────
  function renderSettings() {
    const p = pane('settings'), e = entry, n = esc(e.name);
    const row = (t, d, ctl, cls = '') => `<div class="sv-row ${cls}"><div class="sv-row-t"><b>${t}</b><span>${d}</span></div>${ctl}</div>`;
    p.innerHTML = `
      <div class="sv-sec"><div class="sv-sec-h">Server</div><div class="sv-card">
        ${isWp() ? row('PHP version', 'Which PHP this site runs on (Valet isolation).', `<span class="sv-badge sc-php-badge js-php-badge" data-site="${n}" style="height:26px;padding:0 10px;font-size:11.5px">PHP ${esc(S.php?.[e.name] || '…')}</span>`) : ''}
        ${row('HTTPS', e.ssl ? 'Served over https with a local certificate.' : 'Serve over https with a local certificate (valet secure). May ask for your Mac password.',
          `<button class="btn js-ssl" data-site="${n}" data-secure="${e.ssl ? 'true' : 'false'}">${e.ssl ? 'Turn off' : 'Turn on'}</button>`)}
      </div></div>
      ${isWp() ? `<div class="sv-sec"><div class="sv-sec-h">WordPress</div><div class="sv-card">
        ${row('Debug log', 'Write PHP errors to wp-content/debug.log — see the Logs tab.', `<button class="btn" data-go="logs">Open Logs</button>`)}
        ${row('wp-config flags', 'WP_DEBUG, SCRIPT_DEBUG, DISALLOW_FILE_EDIT and more.', `<button class="btn js-site-info" data-site="${n}">Edit flags</button>`)}
        ${row('wp-config.php', 'Edit the file in the built-in editor.', `<button class="btn js-files" data-site="${n}" data-path="wp-config.php">Edit file</button>`)}
      </div></div>` : ''}
      <div class="sv-sec"><div class="sv-sec-h">Site</div><div class="sv-card">
        ${isWp() ? row('Clone', 'Copy the files and database to a new site.', `<button class="btn js-clone-site" data-site="${n}">Clone…</button>`) : ''}
        ${row('Export', 'Save files, database and settings to one .vsm.tar.gz file.', `<button class="btn js-export-site" data-site="${n}">Export…</button>`)}
        ${(typeof SITES_ARCHIVED !== 'undefined' && SITES_ARCHIVED.some(s => s.name === e.name))
          ? row('Unarchive', 'Put it back in the sites list.', `<button class="btn js-unarchive" data-site="${n}">Unarchive</button>`)
          : row('Archive', 'Hide it from the list (find it under Archived). Nothing is deleted.', `<button class="btn js-archive" data-site="${n}">Archive</button>`)}
        ${row('Delete site', 'Remove the folder and the Valet link. This cannot be undone.', `<button class="btn btn-r js-site-delete" data-site="${n}">Delete…</button>`, 'danger')}
      </div></div>`;
    if (isWp() && S.php?.[e.name] === undefined && typeof loadPhpVersion === 'function') loadPhpVersion(e.name);
  }

  // ── Tabs, quick buttons, keys ─────────────────────────────────────────
  $('#sv-tabs').addEventListener('click', ev => {
    const b = ev.target.closest('.sv-tab');
    if (b && site) open(site, b.dataset.tab);
  });
  panel.addEventListener('click', ev => {
    const g = ev.target.closest('[data-go]');
    if (g && site) open(site, g.dataset.go, { mode: g.dataset.mode });
  });
  $('#sv-back').addEventListener('click', back);

  // Esc / number keys / letters — only when not typing and nothing floats open.
  let overlayAtKeydown = false;
  document.addEventListener('keydown', () => {
    overlayAtKeydown = !!$('.modal.open, .cmdk.open, .sc-menu.open, .open-menu.open, .ide-menu.open, .php-picker.open, .fx-dlg.open, .fx-find.open, .fx-menu.open, .act-log.open');
  }, true);
  document.addEventListener('keydown', ev => {
    if (!site || !document.body.classList.contains('in-site') || overlayAtKeydown) return;
    if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.defaultPrevented) return;
    const t = ev.target;
    if (t.closest('input, textarea, select, [contenteditable], .CodeMirror, .tp, .fx')) return;
    if (ev.key === 'Escape') { ev.preventDefault(); back(); return; }
    const visible = $$('.sv-tab', panel).filter(b => !b.hidden);
    if (/^[1-8]$/.test(ev.key) && visible[+ev.key - 1]) { ev.preventDefault(); open(site, visible[+ev.key - 1].dataset.tab); return; }
    const k = ev.key.toLowerCase();
    if (k === 'o') { window.open(entry.url, '_blank', 'noopener'); }
    else if (k === 'a' && isWp()) { window.open(entry.admin, '_blank', 'noopener'); }
    else if (k === 's' && typeof toggleStar === 'function') toggleStar(site);
  });

  $$('.sv-tab', panel).forEach((b, i) => { b.title = `${b.textContent.trim()} (${i + 1})`; });

  // initial route
  const r0 = fromHash();
  if (r0) show(r0[0], r0[1]);

  return { open, back, current: () => site, refreshBadges: renderBadges };
})();
