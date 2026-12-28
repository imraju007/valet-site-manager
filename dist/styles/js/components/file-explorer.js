/* ═══════════════════════════════════════════════════════
   FILE EXPLORER
   Browse, edit, create, upload, move and delete a site's
   files. Server side: api.php fm_* → FileManager.
   The editor is CodeMirror 5, loaded from cdnjs the first
   time the explorer opens (pinned version + integrity
   hashes). Offline, a plain text editor is used instead.
═══════════════════════════════════════════════════════ */
const fx = (() => {
  const root   = $('#fx');
  if (!root) return { open() {} };
  const treeEl = $('#fx-tree');
  const tabsEl = $('#fx-tabs');
  const viewEl = $('#fx-view');
  const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
  const MOD    = IS_MAC ? '⌘' : 'Ctrl+';

  const st = {
    site: '', info: null,
    dirs: new Map(),        // dir path → { items, truncated } ('' = site root)
    expanded: new Set(),
    sel: '',                // selected tree path
    tabs: [],               // { path, kind, ed, hash, … }
    active: null,
    clip: null,             // { path, cut }
    wrap: localStorage.getItem('fx-wrap') === '1',
    details: localStorage.getItem('fx-details') === '1',   // dates + sizes in the tree
    closed: [],             // recently closed tab paths (Reopen closed tab)
  };
  // Git chip in the status bar (see GIT BRANCH below)
  const git = { site: '', where: null, pin: null, info: null, seq: 0, at: 0, timer: 0, busy: false, synced: false };
  const gitPop = { open: false, q: '' };

  // ── Editor settings (⚙ in the tool strip), saved in this browser ──────
  // Font size, wrap and tree details keep their own keys (fx-font, fx-wrap,
  // fx-details) — the settings panel reads and writes those too.
  const SET_DEF = {
    theme: 'auto',
    fontFamily: 'jetbrains', fontWeight: 400, boldWeight: 700, lineHeight: 1.65, ligatures: false, cursorStyle: 'line', cursorBlink: true,
    lineNumbers: true, activeLine: true, guides: true, foldArrows: true, matchWords: true,
    whitespace: 'off', ruler: 120, scrollOff: 3, wheelZoom: true,
    closeBrackets: true, closeTags: true, autoComplete: true, completeMin: 2, indentNew: 'spaces4',
    liveLint: true, sticky: true, stickyMax: 3, rain: false, hoverDocs: true,
    trimTrailing: false, trimEofBlank: false, finalNewline: false,
    maxTabs: 15, mdView: 'split',
    hidden: true, recent: true, tintDeps: true,
  };
  const set = (() => {
    try { return { ...SET_DEF, ...(JSON.parse(localStorage.getItem('fx-settings')) || {}) }; } catch { return { ...SET_DEF }; }
  })();
  const saveSet = () => { try { localStorage.setItem('fx-settings', JSON.stringify(set)); } catch {} };

  // ── Small helpers ────────────────────────────────────────────────────
  const base   = p => p.split('/').pop();
  const parent = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
  const join   = (d, n) => d ? `${d}/${n}` : n;
  const ext    = p => { const n = base(p); const i = n.lastIndexOf('.'); return i > 0 ? n.slice(i + 1).toLowerCase() : ''; };
  const under  = (p, dir) => p === dir || p.startsWith(dir + '/');
  const fmtB   = b => b == null ? '' : b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`;
  const fmtT   = t => t ? new Date(t * 1000).toLocaleString() : '';
  const q      = (o) => new URLSearchParams({ site: st.site, ...o });
  const rawUrl = p => `api.php?action=fm_raw&${q({ path: p })}&t=${Date.now()}`;
  const dlUrl  = p => `api.php?action=fm_download&${q({ path: p })}`;

  $$('.fx-kbd[data-mac]', root).forEach(k => { k.textContent = IS_MAC ? k.dataset.mac : k.dataset.pc; });

  /** Coloured extension label shown in place of a file icon. */
  const EXT_COLOR = {
    php: '#8b8ff5', js: '#e6c84a', mjs: '#e6c84a', ts: '#4f9cf0', jsx: '#5cc8e8', tsx: '#4f9cf0',
    css: '#4fa8f0', scss: '#e070a8', less: '#6a8fd6', html: '#f07a4f', htm: '#f07a4f', json: '#d8b24a',
    md: '#8d9097', txt: '#8d9097', log: '#8d9097', svg: '#f0a24f', png: '#3ecf8e', jpg: '#3ecf8e',
    jpeg: '#3ecf8e', gif: '#3ecf8e', webp: '#3ecf8e', ico: '#3ecf8e', sql: '#e0a85a', sh: '#7ac77a',
    yml: '#d46a6a', yaml: '#d46a6a', xml: '#f07a4f', zip: '#a78bfa', gz: '#a78bfa', pdf: '#f2706b',
    twig: '#9acd5a', po: '#5cb8b2', pot: '#5cb8b2', mo: '#5cb8b2', woff: '#a78bfa', woff2: '#a78bfa',
    ttf: '#a78bfa', mp4: '#f2706b', mp3: '#f2706b', env: '#e6c84a', lock: '#8d9097',
  };
  function fileIcon(name, dir, open) {
    if (dir) return `<svg class="fx-ic dir"><use href="#i-${open ? 'folder-open' : 'folder'}"/></svg>`;
    const e = ext(name) || (name.startsWith('.') ? name.slice(1, 4) : '');
    if (!e) return '<svg class="fx-ic" style="color:var(--txtm)"><use href="#i-file"/></svg>';
    return `<span class="fx-ext" style="--fx-c:${EXT_COLOR[e] || 'var(--txtm)'}">${esc(e.slice(0, 4))}</span>`;
  }

  // ── Skeletons: grey shimmering placeholders while things load ─────────
  // Fixed widths (not random) so a re-render doesn't make them jump.
  const SKEL_W = [62, 48, 74, 40, 56, 68, 35, 52, 44, 60, 38, 70];
  /** Tree rows: chevron + icon + name bar, at the folder's depth. */
  function skelTree(depth = 0, n = 5) {
    return Array.from({ length: n }, (_, i) => `<div class="fx-skel-row" style="--d:${depth}" aria-hidden="true">`
      + `<i class="fx-skel fx-skel-chev"></i><i class="fx-skel fx-skel-ic"></i><i class="fx-skel" style="width:${SKEL_W[(i + depth * 3) % SKEL_W.length]}%"></i></div>`).join('');
  }
  /** Editor: a gutter of line numbers and code lines with indents. */
  function skelCode(n = 22) {
    const ind = [0, 1, 1, 2, 2, 2, 1, 0, 0, 1, 2, 3, 3, 2, 1, 1, 0, 0, 1, 1, 2, 1];
    return '<div class="fx-skel-code" aria-busy="true" aria-label="Loading file">'
      + Array.from({ length: n }, (_, i) => {
        const blank = i % 7 === 6;
        return `<div class="fx-skel-line"><i class="fx-skel fx-skel-ln"></i>`
          + (blank ? '' : `<i class="fx-skel" style="margin-left:${ind[i % ind.length] * 2.2}em;width:${SKEL_W[i % SKEL_W.length] * .7}%"></i>`)
          + '</div>';
      }).join('') + '</div>';
  }
  /** Search results: a file header and a few result lines. */
  function skelResults(files = 3) {
    return Array.from({ length: files }, (_, f) => `<div class="fx-skel-res" aria-hidden="true"><div class="fx-skel-row" style="--d:0"><i class="fx-skel fx-skel-ic"></i><i class="fx-skel" style="width:${22 + f * 6}%"></i></div>`
      + [0, 1].map(i => `<div class="fx-skel-row fx-skel-sub"><i class="fx-skel fx-skel-ln"></i><i class="fx-skel" style="width:${SKEL_W[(f * 2 + i) % SKEL_W.length]}%"></i></div>`).join('') + '</div>').join('');
  }

  // ── State persisted per site ─────────────────────────────────────────
  const saveKey = () => `fx-state-${st.site}`;
  function persist() {
    if (!st.site) return;
    try {
      localStorage.setItem(saveKey(), JSON.stringify({
        expanded: [...st.expanded].slice(0, 200),
        tabs: st.tabs.map(t => t.path).slice(0, 20),
        active: st.active?.path || '',
      }));
      localStorage.setItem('fx-last-site', st.site);
    } catch {}
  }
  function restored() {
    try { return JSON.parse(localStorage.getItem(saveKey()) || '{}'); } catch { return {}; }
  }

  // ── Server calls ─────────────────────────────────────────────────────
  const call = (action, payload) => api(action, { site: st.site, ...payload }, 'POST');
  const get  = (action, payload) => api(action, { site: st.site, ...payload }, 'GET');

  async function loadDir(dir, force = false) {
    if (!force && st.dirs.has(dir)) return st.dirs.get(dir);
    const r = await get('fm_list', { path: dir });
    if (!r.ok) { st.dirs.delete(dir); st.expanded.delete(dir); return null; }
    st.dirs.set(dir, { items: r.items, truncated: r.truncated });
    return st.dirs.get(dir);
  }

  /** Re-list every loaded folder at or below $dir (after a change). */
  async function refreshDir(dir) {
    const keys = [...st.dirs.keys()].filter(k => under(k, dir) || dir === '');
    await Promise.all(keys.map(k => loadDir(k, true)));
    renderTree();
  }

  // ═════════════════════════════════════════════════════════════════════
  //  TREE
  // ═════════════════════════════════════════════════════════════════════
  // Folders of packages, builds and media: shown dimmed and tinted (an IDE's "excluded").
  const DEP_DIRS = new Set(['node_modules', 'vendor', 'bower_components', '.git', '.svn', 'dist', 'build', '.next', '.nuxt', 'cache', '.cache', 'uploads', 'upgrade', 'upgrade-temp-backup', 'storage']);
  const DEP_LABEL = { node_modules: 'packages', vendor: 'packages', bower_components: 'packages', '.git': 'repository' };
  /** "4 min ago" for today, a short date otherwise. */
  function ago(t) {
    const s = Date.now() / 1000 - t;
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return new Date(t * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: s > 300 * 86400 ? '2-digit' : undefined });
  }

  function renderTree() {
    const out = [];
    const now = Date.now() / 1000;
    const walk = (dir, depth, dep) => {
      const d = st.dirs.get(dir);
      if (!d) { out.push(skelTree(depth, 3)); return; }
      if (!d.items.length && depth > 0) out.push(`<div class="fx-more" style="--d:${depth}">empty</div>`);
      for (const it of d.items) {
        if (!set.hidden && it.name.startsWith('.')) continue;
        const p   = join(dir, it.name);
        const exp = it.dir && st.expanded.has(p);
        const isDep = dep || (it.dir && DEP_DIRS.has(it.name));
        const recent = set.recent && !it.dir && it.mtime && now - it.mtime < 3600;
        const cls = ['fx-row', exp && 'exp', st.sel === p && 'sel',
          st.clip?.cut && st.clip.path === p && 'cut',
          isDep && set.tintDeps && 'dep', recent && 'recent',
          !it.dir && st.tabs.some(t => t.path === p) && 'open-file'].filter(Boolean).join(' ');
        const dirty = !it.dir && st.tabs.some(t => t.path === p && t.dirty);
        const tip = it.dir ? p : `${p}\n${fmtB(it.size)} · ${fmtT(it.mtime)} · ${it.perms}${recent ? '\nChanged in the last hour' : ''}`;
        out.push(`<div class="${cls}" style="--d:${depth}" data-p="${esc(p)}" data-dir="${it.dir ? 1 : 0}" draggable="true" title="${esc(tip)}">`
          + (it.dir ? '<svg class="fx-chev"><use href="#i-chevd"/></svg>' : '<span class="fx-chev-sp"></span>')
          + fileIcon(it.name, it.dir, exp)
          + `<span class="fx-name">${esc(it.name)}</span>`
          + (it.dir && DEP_LABEL[it.name] && !dep ? `<span class="fx-meta">${DEP_LABEL[it.name]}</span>` : '')
          + (!it.dir && st.details ? `<span class="fx-meta">${esc(ago(it.mtime))}, ${fmtB(it.size)}</span>` : '')
          + (it.link ? '<svg class="fx-link"><use href="#i-link"/></svg>' : '')
          + (dirty ? '<span class="fx-dirty-dot"></span>' : '')
          + '</div>');
        if (exp) walk(p, depth + 1, isDep);
      }
      if (d.truncated) out.push(`<div class="fx-more" style="--d:${depth}">Only the first 3000 items are shown</div>`);
    };
    walk('', 0, false);
    treeEl.innerHTML = out.join('');
  }

  const rowOf  = p => treeEl.querySelector(`.fx-row[data-p="${CSS.escape(p)}"]`);
  const itemOf = p => st.dirs.get(parent(p))?.items.find(i => i.name === base(p));
  const isDir  = p => p === '' || !!itemOf(p)?.dir;
  /** Folder that new files go into: the selected folder, or the selected file's folder. */
  const targetDir = () => (st.sel && isDir(st.sel)) ? st.sel : parent(st.sel);

  function select(p, scroll = false) {
    st.sel = p;
    $$('.fx-row.sel', treeEl).forEach(r => r.classList.remove('sel'));
    const r = rowOf(p);
    if (r) { r.classList.add('sel'); if (scroll) r.scrollIntoView({ block: 'nearest' }); }
  }

  async function toggle(p, open = !st.expanded.has(p)) {
    if (open) { st.expanded.add(p); renderTree(); await loadDir(p); }
    else {
      st.expanded.delete(p);
      // Collapsing a folder collapses everything inside it too.
      [...st.expanded].forEach(e => { if (e.startsWith(p + '/')) st.expanded.delete(e); });
    }
    renderTree();
    persist();
  }

  /** Expand every ancestor of $p, then select it. */
  async function reveal(p) {
    const parts = p.split('/');
    for (let i = 1; i < parts.length; i++) {
      const d = parts.slice(0, i).join('/');
      st.expanded.add(d);
      await loadDir(d);
    }
    renderTree();
    select(p, true);
    persist();
  }

  treeEl.addEventListener('click', e => {
    const r = e.target.closest('.fx-row');
    if (!r || e.target.closest('.fx-rename')) return;
    const p = r.dataset.p;
    select(p);
    if (r.dataset.dir === '1') toggle(p);
    else openFile(p);
  });

  treeEl.addEventListener('contextmenu', e => {
    e.preventDefault();
    const r = e.target.closest('.fx-row');
    if (r) select(r.dataset.p);
    showMenu(e.clientX, e.clientY, r ? r.dataset.p : null);
  });

  treeEl.addEventListener('keydown', e => {
    if (e.target.closest('.fx-rename')) return;
    const rows = $$('.fx-row', treeEl);
    const i = rows.findIndex(r => r.dataset.p === st.sel);
    const cur = rows[i];
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (n) select(n.dataset.p, true);
    } else if (e.key === 'ArrowRight' && cur?.dataset.dir === '1') {
      e.preventDefault(); if (!st.expanded.has(st.sel)) toggle(st.sel, true);
    } else if (e.key === 'ArrowLeft' && cur) {
      e.preventDefault();
      if (cur.dataset.dir === '1' && st.expanded.has(st.sel)) toggle(st.sel, false);
      else if (parent(st.sel)) select(parent(st.sel), true);
    } else if (e.key === 'Enter' && cur) {
      e.preventDefault(); cur.dataset.dir === '1' ? toggle(st.sel) : openFile(st.sel);
    } else if (e.key === 'F2' && cur) {
      e.preventDefault(); startRename(st.sel);
    } else if ((e.key === 'Delete' || (mod && e.key === 'Backspace')) && cur) {
      e.preventDefault(); del(st.sel);
    } else if (mod && e.key === 'c' && cur) { setClip(st.sel, false); }
    else if (mod && e.key === 'x' && cur) { setClip(st.sel, true); }
    else if (mod && e.key === 'v' && st.clip) { paste(targetDir()); }
  });

  // ── Inline name input (new file / new folder / rename) ───────────────
  function nameInput(row, value, selectBase, onDone) {
    const inp = document.createElement('input');
    inp.className = 'fx-rename';
    inp.value = value;
    inp.spellcheck = false;
    row.querySelector('.fx-name')?.replaceWith(inp);
    if (!row.querySelector('.fx-rename')) row.appendChild(inp);
    inp.focus();
    const dot = value.lastIndexOf('.');
    inp.setSelectionRange(0, selectBase && dot > 0 ? dot : value.length);
    let done = false;
    const finish = ok => { if (done) return; done = true; onDone(ok ? inp.value.trim() : null); };
    inp.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    inp.addEventListener('blur', () => finish(true));
    inp.addEventListener('click', e => e.stopPropagation());
  }

  async function startCreate(folder, dir = targetDir()) {
    if (dir && !st.expanded.has(dir)) { st.expanded.add(dir); await loadDir(dir); renderTree(); }
    const depth = dir ? dir.split('/').length : 0;
    const row = document.createElement('div');
    row.className = 'fx-row sel';
    row.style.setProperty('--d', depth);
    row.innerHTML = `<span class="fx-chev-sp"></span><svg class="fx-ic ${folder ? 'dir' : ''}"><use href="#i-${folder ? 'folder' : 'file'}"/></svg><span class="fx-name"></span>`;
    const anchor = dir ? rowOf(dir) : null;
    if (anchor) anchor.after(row); else treeEl.prepend(row);
    row.scrollIntoView({ block: 'nearest' });
    nameInput(row, '', false, async name => {
      if (!name) { renderTree(); return; }
      const r = await call('fm_create', { dir, name, type: folder ? 'folder' : 'file' });
      if (!r.ok) { renderTree(); status(r.error, 'err'); toast(r.error, 'err'); return; }
      await loadDir(dir, true);
      if (folder) st.expanded.add(r.path);
      renderTree();
      select(r.path, true);
      if (!folder) openFile(r.path);
      status(`Created ${r.path}`, 'ok');
      persist();
    });
  }

  function startRename(p) {
    const row = rowOf(p);
    if (!row || !p) return;
    nameInput(row, base(p), !isDir(p), async name => {
      if (!name || name === base(p)) { renderTree(); return; }
      await move(p, join(parent(p), name));
    });
  }

  async function move(from, to) {
    if (from === to || under(to, from)) return;
    const r = await call('fm_move', { from, to });
    if (!r.ok) { renderTree(); toast(r.error, 'err'); status(r.error, 'err'); return; }
    // Re-point open tabs and expanded folders at the new path.
    st.tabs.forEach(t => { if (under(t.path, from)) { t.path = to + t.path.slice(from.length); updateTab(t); } });
    st.expanded = new Set([...st.expanded].map(e => under(e, from) ? to + e.slice(from.length) : e));
    [...st.dirs.keys()].forEach(k => { if (under(k, from)) st.dirs.delete(k); });
    await Promise.all([loadDir(parent(from), true), loadDir(parent(to), true)]);
    for (const e of st.expanded) if (under(e, to)) await loadDir(e);
    await reveal(to);           // opens a collapsed destination folder
    renderChrome();
    status(`Moved to ${to}`, 'ok');
    persist();
  }

  // ── Clipboard (cut / copy / paste) ───────────────────────────────────
  function setClip(p, cut) {
    st.clip = { path: p, cut };
    renderTree();
    status(`${cut ? 'Cut' : 'Copied'} ${base(p)} — right-click a folder and Paste`, 'ok');
  }

  async function paste(dir) {
    const c = st.clip;
    if (!c) return;
    if (c.cut) {
      await move(c.path, join(dir, base(c.path)));
      st.clip = null;
      renderTree();
    } else {
      const r = await call('fm_copy', { from: c.path, dir });
      if (!r.ok) { toast(r.error, 'err'); return; }
      await refreshDir(dir);
      await reveal(r.path);
      status(`Copied to ${r.path}`, 'ok');
    }
  }

  async function duplicate(p) {
    const r = await call('fm_copy', { from: p, dir: parent(p) });
    if (!r.ok) { toast(r.error, 'err'); return; }
    await loadDir(parent(p), true);
    renderTree();
    select(r.path, true);
    status(`Duplicated as ${base(r.path)}`, 'ok');
  }

  // ── Delete (to trash) + undo ─────────────────────────────────────────
  async function del(p) {
    if (!p) return;
    const dir = isDir(p);
    const dirtyTabs = st.tabs.filter(t => under(t.path, p) && t.dirty);
    const ok = await dialog({
      title: `Delete ${dir ? 'folder' : 'file'}?`,
      text: `<b>${esc(p)}</b> moves to the Site Manager trash. You can undo right after, or restore it from <b>Storage/trash</b> for 7 days.`
        + (dirtyTabs.length ? `<br><br>${dirtyTabs.length} open file(s) inside have unsaved changes, which will be lost.` : ''),
      buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'red', focus: true }],
    });
    if (!ok) return;
    const r = await call('fm_delete', { path: p });
    if (!r.ok) { toast(r.error, 'err'); return; }
    st.tabs.filter(t => under(t.path, p)).forEach(t => closeTab(t, true));
    [...st.expanded].forEach(e => { if (under(e, p)) st.expanded.delete(e); });
    [...st.dirs.keys()].forEach(k => { if (under(k, p)) st.dirs.delete(k); });
    if (st.clip && under(st.clip.path, p)) st.clip = null;
    await loadDir(parent(p), true);
    renderTree();
    select(parent(p));
    persist();
    note(`Deleted ${base(p)}`, 'Undo', async () => {
      const u = await call('fm_restore', { id: r.trash });
      if (!u.ok) { toast(u.error, 'err'); return; }
      await loadDir(parent(u.path), true);
      renderTree();
      select(u.path, true);
      status(`Restored ${u.path}`, 'ok');
    });
  }

  async function chmodDlg(p) {
    const cur = itemOf(p)?.perms || '';
    const v = await dialog({
      title: 'Permissions',
      text: `<b>${esc(p)}</b> — owner / group / everyone, as three digits.`,
      input: cur,
      chips: [['644', 'files'], ['755', 'folders & scripts'], ['600', 'private'], ['775', 'group-writable']],
      buttons: [{ label: 'Cancel', value: null }, { label: 'Apply', value: 'input', cls: 'ink', focus: true }],
    });
    if (v == null || v === cur) return;
    const r = await call('fm_chmod', { path: p, mode: v });
    if (!r.ok) { toast(r.error, 'err'); return; }
    await loadDir(parent(p), true);
    renderTree();
    status(`Permissions of ${base(p)} set to ${r.entry.perms}`, 'ok');
  }

  // ── Drag to move ─────────────────────────────────────────────────────
  let dragPath = null;
  treeEl.addEventListener('dragstart', e => {
    const r = e.target.closest('.fx-row');
    if (!r) return;
    dragPath = r.dataset.p;
    r.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragPath);
  });
  treeEl.addEventListener('dragend', () => { dragPath = null; $$('.dragging,.drop', treeEl).forEach(x => x.classList.remove('dragging', 'drop')); });

  // ═════════════════════════════════════════════════════════════════════
  //  EDITOR (CodeMirror, lazy) + TABS
  // ═════════════════════════════════════════════════════════════════════
  const CM = 'https://cdnjs.cloudflare.com/ajax/libs/codemirror/5.65.16/';
  const CM_FILES = [
    ['codemirror.min.css', 'sha512-uf06llspW44/LZpHzHT6qBOIVODjWtv4MxCricRxkzvopAlSWnTf6hpZTFxuuZcuNE9CBQhqE0Seu1CoRk84nQ=='],
    ['addon/dialog/dialog.min.css', 'sha512-Vogm+Cii1SXP5oxWQyPdkA91rHB776209ZVvX4C/i4ypcfBlWVRXZGodoTDAyyZvO36JlTqDqkMhVKAYc7CMjQ=='],
    ['codemirror.min.js', 'sha512-OeZ4Yrb/W7d2W4rAMOO0HQ9Ro/aWLtpW9BUSR2UOWnSV2hprXLkkYnnCGc9NeLUxxE4ZG7zN16UuT1Elqq8Opg=='],
    ['mode/xml/xml.min.js', 'sha512-LarNmzVokUmcA7aUDtqZ6oTS+YXmUKzpGdm8DxC46A6AHu+PQiYCUlwEGWidjVYMo/QXZMFMIadZtrkfApYp/g=='],
    ['mode/javascript/javascript.min.js', 'sha512-Cbz+kvn+l5pi5HfXsEB/FYgZVKjGIhOgYNBwj4W2IHP2y8r3AdyDCQRnEUqIQ+6aJjygKPTyaNT2eIihaykJlw=='],
    ['mode/css/css.min.js', 'sha512-rQImvJlBa8MV1Tl1SXR5zD2bWfmgCEIzTieFegGg89AAt7j/NBEe50M5CqYQJnRwtkjKMmuYgHBqtD1Ubbk5ww=='],
    ['mode/htmlmixed/htmlmixed.min.js', 'sha512-HN6cn6mIWeFJFwRN9yetDAMSh+AK9myHF1X9GlSlKmThaat65342Yw8wL7ITuaJnPioG0SYG09gy0qd5+s777w=='],
    ['mode/clike/clike.min.js', 'sha512-jcF10R6LSoLddMx32eEitiBfJ8icHBobh0Z7fwVewrKmNBBGM0B09oG3yxxnkIYwilUsXBbIcRN5jfmc6vSt9g=='],
    ['mode/php/php.min.js', 'sha512-jZGz5n9AVTuQGhKTL0QzOm6bxxIQjaSbins+vD3OIdI7mtnmYE6h/L+UBGIp/SssLggbkxRzp9XkQNA4AyjFBw=='],
    ['mode/markdown/markdown.min.js', 'sha512-DmMao0nRIbyDjbaHc8fNd3kxGsZj9PCU6Iu/CeidLQT9Py8nYVA5n0PqXYmvqNdU+lCiTHOM/4E7bM/G8BttJg=='],
    ['mode/sql/sql.min.js', 'sha512-TZji/E4or1ciET62zt9IgnfFJPkMqV4EhZ8AfiRVZeq+yxCT5O+PomM7nkfttOwX/ckDwjPzevAUhKvXnHl7MA=='],
    ['mode/shell/shell.min.js', 'sha512-HoC6JXgjHHevWAYqww37Gfu2c1G7SxAOv42wOakjR8csbTUfTB7OhVzSJ95LL62nII0RCyImp+7nR9zGmJ1wRQ=='],
    ['mode/yaml/yaml.min.js', 'sha512-Prlj899DsOyGWU8noS4ZqQ8Z4jy+215JiZPxt/cT3ds3VqbwwsjSYZ64zCWQ/Z7AUZvymKGRllUSLPW5RKylNQ=='],
    ['addon/dialog/dialog.min.js', 'sha512-NAJeqwfpM7/nfX90EweQhjudb66diK3Y9mkBjb4xJ6wufuVqFVAjHd8mJW//CGHNR9cI8wUfDRJ0jtLzZ9v8Qg=='],
    ['addon/search/searchcursor.min.js', 'sha512-+ZfZDC9gi1y9Xoxi9UUsSp+5k+AcFE0TRNjI0pfaAHQ7VZTaaoEpBZp9q9OvHdSomOze/7s5w27rcsYpT6xU6g=='],
    ['addon/search/search.min.js', 'sha512-Mw3RqCUHTyvN3iSp5TSs731TiLqnKrxzyy2UVZv3+tJa524Rj7pBC7Ivv3ka2oDnkQwLOMHNDKU5nMJ16YRgrA=='],
    ['addon/search/jump-to-line.min.js', 'sha512-cFdaiExVrVnsHaQhcn3wR9zyndnXI6w7diUSonYbGoV6v/PgBEGZevVC4gvg+Jz5yfO3K0/r1ZMk3+IcdEl+pQ=='],
    ['addon/edit/matchbrackets.min.js', 'sha512-GSYCbN/le5gNmfAWVEjg1tKnOH7ilK6xCLgA7c48IReoIR2g2vldxTM6kZlN6o3VtWIe6fHu/qhwxIt11J8EBA=='],
    ['addon/edit/closebrackets.min.js', 'sha512-tsjcYO5hFvViRssxiM7Jhd8601epWOx1He3Hl4yuI5dKKPxr43KxkOhc9GZeeqzlYJm9ABb7UPA9697NiqZZ7Q=='],
    ['addon/fold/xml-fold.min.js', 'sha512-3/N6i9E1fOr1I/8Yt3KL9uFeoEcjh3ceFXf83X6vIlElMZEq0LKF1JDYsIJYaZIJeG2YD9TnGCA4KAR2bEbz/w=='],
    ['addon/edit/closetag.min.js', 'sha512-XYx5xhl4B5vKNlaRBWh/nlti0+IPM6eT+dSFc3/oc4rERn2DpwbS3q4OblprqqBLXyRSVePKmf+8mHkDLtGZpg=='],
    ['addon/selection/active-line.min.js', 'sha512-0sDhEPgX5DsfNcL5ty4kP6tR8H2vPkn40GwA0RYTshkbksURAlsRVnG4ECPPBQh7ZYU6S3rGvp5uhlGQUNrcmA=='],
    ['addon/comment/comment.min.js', 'sha512-UaJ8Lcadz5cc5mkWmdU8cJr0wMn7d8AZX5A24IqVGUd1MZzPJTq9dLLW6I102iljTcdB39YvVcCgBhM0raGAZQ=='],
    // code folding (xml-fold is loaded above, for closetag)
    ['addon/fold/foldcode.min.js', 'sha512-Q2qfEJEU257Qlqc4/5g6iKuJNnn5L0xu2D48p8WHe9YC/kLj2UfkdGD01qfxWk+XIcHsZngcA8WuKcizF8MAHA=='],
    ['addon/fold/brace-fold.min.js', 'sha512-5MuaB1PVXvhsYVG0Ozb0bwauN7/D1VU4P8dwo5E/xiB9SXY+VSEhIyxt1ggYk2xaB/RKqKL7rPXpm1o1IlTQDA=='],
    ['addon/fold/comment-fold.min.js', 'sha512-POq5oizlc/SrDJVaPG9eRo020t5igLlyXnOEPl854IgtRDnRCi9D3RAdOS1dhZ3Y0SmcyDVwyt2z2uFj3WYcbg=='],
    ['addon/fold/indent-fold.min.js', 'sha512-Q6g5qQfa6ko+Y+0BwAciUAq01qxgfScTPFP2Fsrr+zIrTe5Yq3tN5xaA919MmBs/1RMz/jyctknYavjc3k+/xg=='],
    ['addon/fold/markdown-fold.min.js', 'sha512-wt5QmuOCP04rfwZuOYrr1/JH1hEzpshezbxP7sDYaiU74vQoK49s6KAIEEPl8DD3rsXtMeVg6WsDrb53q705Lw=='],
    // VS Code-style editing commands (multi-cursor, move/copy lines, sort …).
    // Only its commands are used, bound in EDITOR_CMDS — not its keymap.
    ['keymap/sublime.min.js', 'sha512-SV3qeFFtzcmGtUQPLM7HLy/7GKJ/x3c2PdiF5GZQnbHzIlI2q7r77y0IgLLbBDeHiNfCSBYDQt898Xp0tcZOeA=='],
    // autocomplete
    ['addon/hint/show-hint.min.css', 'sha512-W/cvA9Wiaq79wGy/VOkgMpOILyqxqIMU+rkneDUW2uqiUT53I6DKmrF4lmCbRG+/YrW0J69ecvanKCCyb+sIWA=='],
    ['addon/hint/show-hint.min.js', 'sha512-4+hfJ/4qrBFEm8Wdz+mXpoTr/weIrB6XjJZAcc4pE2Yg5B06aKS/YLMN5iIAMXFTe0f1eneuLE5sRmnSHQqFNg=='],
    ['addon/hint/anyword-hint.min.js', 'sha512-wdYOcbX/zcS4tP3HEDTkdOI5UybyuRxJMQzDQIRcafRLY/oTDWyXO+P8SzuajQipcJXkb2vHcd1QetccSFAaVw=='],
    ['addon/hint/xml-hint.min.js', 'sha512-+ysdToUF7KWua+mgbRPZ5hw0goAzopoVILQ4tejOckvVZV7/7a+Coqo2cTAXAaqkOemp+gz3P6hIzO5Jtys/Jg=='],
    ['addon/hint/html-hint.min.js', 'sha512-oxBKDzXElkyh3mQC/bKA/se1Stg1Q6fm7jz7PPY2kL01jRHQ64IwjpZVsuZojcaj5g8eKSMY9UJamtB1QR7Dmw=='],
    ['addon/hint/css-hint.min.js', 'sha512-1BD3lo262s+DtDFoeD8+ssEL1zVJU8SHWWMtUyxfLqMV/jQDEnyQlS/CL3mD1kkLSv2hhYq1sdcA/zAPDz4JVA=='],
    ['addon/hint/javascript-hint.min.js', 'sha512-omIxBxPdObb7b3giwJtPBiB86Mey/ds7qyKFcRiaLQgDxoSR+UgCYEFO7jRZzPOCZAICabGCraEhOSa71U1zFA=='],
    ['addon/hint/sql-hint.min.js', 'sha512-Pue0eeX9BJ4IA+BRNDOFwhQmxPjXIHiHOsvHNc9dQ+3J43swbPQDT9gwC8lzE1TTjR8iIxOd+lNiv4oTBRWqYw=='],
    // highlight other copies of the selected word; search matches on the scrollbar
    ['addon/search/match-highlighter.min.js', 'sha512-94h/nzerPpLt9vsOyZmNNemwyUESYD/Tnuem6b67+RQMETNFhH8pTCHLDZkGNhzEbmKO0AidJgS0aYH1mH9YfA=='],
    ['addon/scroll/annotatescrollbar.min.js', 'sha512-SPKYZCZyjHhQngKdsnTUX0Cb3+gx53U0nVUs/VAV7zYrLdDBmqRi3EF8gevJS6ft1OstIt8BZFEY4TTuVBKbhQ=='],
    ['addon/search/matchesonscrollbar.min.css', 'sha512-h4gYceFQpTbeHoczmjo5uOd3MIEXhf1k7LTrsPLIDrOUGu0fiT0SXB6JfoR2iAg8ml7c0cN8Eq4pvD56LLaZGw=='],
    ['addon/search/matchesonscrollbar.min.js', 'sha512-QewO4zKWKKWZu8gL0GixoMAG4zzOz73cag2hKO8yOrByXXt/81xnYKYICWcRsm/wzZ+Cz3+VzfUFbQQGDRktaw=='],
    // margin line at column 120
    ['addon/display/rulers.min.js', 'sha512-sF+AF3zpVOHMt4f4mN1dVS2/Hon6pr/7h1gc7rDHtga0SeD9z0UiL1J0k3umDFEz5qkY06ARcNzi45NkJ9GsYw=='],
  ];
  let cmReady = null;
  function loadCM() {
    if (cmReady) return cmReady;
    const one = ([file, sri]) => new Promise((res, rej) => {
      const css = file.endsWith('.css');
      const el = document.createElement(css ? 'link' : 'script');
      if (css) { el.rel = 'stylesheet'; el.href = CM + file; } else { el.src = CM + file; el.async = false; }
      el.integrity = sri;
      el.crossOrigin = 'anonymous';
      el.referrerPolicy = 'no-referrer';
      el.onload = res;
      el.onerror = () => rej(new Error(file));
      document.head.appendChild(el);
    });
    cmReady = (async () => {
      try {
        await Promise.all(CM_FILES.filter(f => f[0].endsWith('.css')).map(one));
        for (const f of CM_FILES.filter(f => f[0].endsWith('.js'))) await one(f);
        return !!window.CodeMirror;
      } catch { return false; }
    })();
    return cmReady;
  }

  // ═════════════════════════════════════════════════════════════════════
  //  MARKDOWN: Editor / Editor + Preview / Preview (like PhpStorm)
  //  marked renders, DOMPurify cleans (a file can't run scripts), code
  //  blocks are coloured with CodeMirror's own modes. Loaded on first use.
  // ═════════════════════════════════════════════════════════════════════
  const MD_FILES = [
    ['https://cdnjs.cloudflare.com/ajax/libs/marked/16.4.1/lib/marked.umd.min.js', 'sha512-bsGF87/mGrdfcip++e9ud2XJ4ZSDQtfIoer4Qv8inHSuiwWqstVOJBTGzHiHKKU0uxza8t5nhJcJ6ytVzILw8g=='],
    ['https://cdnjs.cloudflare.com/ajax/libs/dompurify/3.3.0/purify.min.js', 'sha512-jUcgkWN1Bhyjb4BsaJ+dH+aNMcuHnRnYVfvDI2ATmZmHNSxExPL9Lb1sDa6ReMbYStFUQBTo385m1KMSti0VxA=='],
    [CM + 'addon/runmode/runmode.min.js', 'sha512-WPiU5VC368dWaQt8Xo/TShsBFFVAxT0gopek89rgm57bGlTFzySF5w2NACB9fgFafj6Um3IFbDWH7lE0+5r4SA=='],
  ];
  let mdReady = null;
  function loadMD() {
    if (mdReady) return mdReady;
    const one = ([src, sri]) => new Promise((res, rej) => {
      const el = document.createElement('script');
      Object.assign(el, { src, integrity: sri, crossOrigin: 'anonymous', referrerPolicy: 'no-referrer', async: false, onload: res, onerror: () => rej(new Error(src)) });
      document.head.appendChild(el);
    });
    mdReady = (async () => {
      try {
        await one(MD_FILES[0]); await one(MD_FILES[1]);
        if (window.CodeMirror) await one(MD_FILES[2]).catch(() => {});
        return !!(window.marked && window.DOMPurify);
      } catch { mdReady = null; return false; }
    })();
    return mdReady;
  }

  const isMd = p => /^(md|markdown|mdown|mkd)$/.test(ext(p));
  const MD_MODES = ['editor', 'split', 'preview'];
  // the view each file was last left in (per site + path), else the setting
  const mdViews = (() => { try { return JSON.parse(localStorage.getItem('fx-md-view')) || {}; } catch { return {}; } })();
  const mdModeOf = p => MD_MODES.includes(mdViews[`${st.site}:${p}`]) ? mdViews[`${st.site}:${p}`] : (MD_MODES.includes(set.mdView) ? set.mdView : 'split');
  function rememberMdMode(p, mode) {
    const k = `${st.site}:${p}`;
    delete mdViews[k];
    mdViews[k] = mode;
    const keys = Object.keys(mdViews);
    keys.slice(0, Math.max(0, keys.length - 300)).forEach(x => delete mdViews[x]);
    try { localStorage.setItem('fx-md-view', JSON.stringify(mdViews)); } catch {}
  }

  /** a/b/../c → a/c ; "/x" = from the site root ; null when it leaves the site */
  function resolvePath(dir, rel) {
    const parts = rel.startsWith('/') ? [] : (dir ? dir.split('/') : []);
    for (const seg of rel.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') { if (!parts.length) return null; parts.pop(); } else parts.push(seg);
    }
    return parts.join('/');
  }
  const isRelUrl = s => !!s && !/^([a-z][\w+.-]*:|\/\/|#)/i.test(s);
  const mdSlug = s => s.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
  // fence language → CodeMirror mode ("php" fences usually have no <?php)
  const fenceMode = l => {
    l = (l || '').toLowerCase();
    if (!l) return null;
    if (l === 'php') return 'text/x-php';
    const alias = { bash: 'sh', shell: 'sh', zsh: 'sh', console: 'sh', javascript: 'js', typescript: 'ts', yml: 'yaml', html: 'html', markdown: 'md', scss: 'scss', less: 'less' };
    return (LANG[alias[l] || l] || [null])[0];
  };

  function setupMd(tab, text) {
    tab.pane.classList.add('fx-md');
    tab.pane.innerHTML = '<div class="fx-md-ed"></div><div class="fx-md-pv" tabindex="0"><article class="fx-md-doc"></article></div>';
    const edEl = tab.pane.querySelector('.fx-md-ed');
    const pv = tab.pane.querySelector('.fx-md-pv');
    tab.ed = makeEditor(edEl, tab, text);
    tab.md = { mode: mdModeOf(tab.path), pv, doc: pv.firstChild, stale: true, timer: 0, sync: 0 };
    // in Preview, keys go to the preview, not the hidden editor
    const edFocus = tab.ed.focus;
    tab.ed.focus = () => tab.md.mode === 'preview' ? pv.focus({ preventScroll: true }) : edFocus();

    const later = () => { clearTimeout(tab.md.timer); tab.md.timer = setTimeout(() => mdRender(tab), 180); };
    const cm = tab.ed.cm;
    if (cm) cm.on('changes', later); else edEl.querySelector('textarea')?.addEventListener('input', later);

    // Split: scroll together (by position in the file)
    const frac = el => el.scrollHeight > el.clientHeight ? el.scrollTop / (el.scrollHeight - el.clientHeight) : 0;
    const to = (el, f) => { el.scrollTop = f * (el.scrollHeight - el.clientHeight); };
    if (cm) {
      cm.on('scroll', () => {
        if (tab.md.mode !== 'split' || tab.md.sync === 2) return;
        tab.md.sync = 1; to(pv, frac(cm.getScrollerElement()));
        requestAnimationFrame(() => { if (tab.md.sync === 1) tab.md.sync = 0; });
      });
      pv.addEventListener('scroll', () => {
        if (tab.md.mode !== 'split' || tab.md.sync === 1) return;
        tab.md.sync = 2; const s = cm.getScrollInfo(); cm.scrollTo(null, frac(pv) * (s.height - s.clientHeight));
        requestAnimationFrame(() => { if (tab.md.sync === 2) tab.md.sync = 0; });
      });
    }

    pv.addEventListener('click', e => {
      const cp = e.target.closest('.fx-md-copy');
      if (cp) {
        const code = cp.closest('.fx-md-code').querySelector('pre').textContent.replace(/\n$/, '');
        copyToClipboard(code).then(ok => {
          if (!ok) { toast('Could not copy', 'err'); return; }
          cp.classList.add('done');
          cp.innerHTML = '<svg><use href="#i-check"/></svg>';
          clearTimeout(cp._t);
          cp._t = setTimeout(() => { cp.classList.remove('done'); cp.innerHTML = '<svg><use href="#i-copy"/></svg>'; }, 1500);
        });
        return;
      }
      const a = e.target.closest('a[href]');
      if (!a) return;
      e.preventDefault();
      const h = a.getAttribute('href');
      if (h.startsWith('#')) { mdScrollTo(tab, h.slice(1)); return; }
      if (/^(https?:|mailto:)/i.test(h)) { window.open(h, '_blank', 'noopener'); return; }
      if (!isRelUrl(h)) return;
      const [p, hash] = h.split('#');
      let target = null;
      try { target = resolvePath(parent(tab.path), decodeURIComponent(p.split('?')[0])); } catch {}
      if (target == null) { toast('That link points outside the site', 'err'); return; }
      if (!target) return;
      openFile(target).then(t => { if (hash && t?.md) { t.md.anchor = hash; mdRender(t); } });
    });
    setMdMode(tab, tab.md.mode, false);
  }

  function mdScrollTo(tab, hash) {
    let h = hash;
    try { h = decodeURIComponent(hash); } catch {}
    const el = tab.md.doc.querySelector(`#${CSS.escape('md-' + h)}`) || tab.md.doc.querySelector(`#${CSS.escape('md-' + mdSlug(h))}`);
    if (el) tab.md.pv.scrollTop = el.offsetTop - 12;
  }

  function setMdMode(tab, mode, remember = true) {
    if (!tab?.md || !MD_MODES.includes(mode)) return;
    tab.md.mode = mode;
    tab.pane.dataset.md = mode;
    if (remember) rememberMdMode(tab.path, mode);
    if (mode !== 'editor' && tab.md.stale) mdRender(tab);
    tab.ed.refresh();
    if (st.active === tab) { renderMdModes(); tab.ed.focus(); }
  }

  async function mdRender(tab) {
    const md = tab.md;
    if (!md) return;
    if (md.mode === 'editor') { md.stale = true; return; }
    if (!md.doc.childElementCount) md.doc.innerHTML = '<div class="fx-md-note">Loading the preview…</div>';
    const ok = await loadMD();
    if (!st.tabs.includes(tab)) return;
    if (!ok) {
      md.doc.innerHTML = '<div class="fx-md-note">The preview couldn’t load. It is downloaded the first time you use it, so it needs the internet once. The editor still works.</div>';
      md.stale = true;
      return;
    }
    let src = tab.ed.get();
    // YAML front matter → a small code block instead of a stray rule + text
    const fm = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
    if (fm) src = '```yaml\n' + fm[1] + '\n```\n\n' + src.slice(fm[0].length);
    const html = window.DOMPurify.sanitize(window.marked.parse(src, { gfm: true, async: false }));
    const keep = md.pv.scrollTop;
    md.doc.innerHTML = html;

    const dir = parent(tab.path);
    const seen = {};
    md.doc.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach(h => {
      const s = mdSlug(h.textContent);
      const n = seen[s] = (seen[s] ?? -1) + 1;
      h.id = 'md-' + (n ? `${s}-${n}` : s);
    });
    md.doc.querySelectorAll('img[src]').forEach(img => {
      const s = img.getAttribute('src');
      img.loading = 'lazy';
      if (!isRelUrl(s)) return;
      let p = null;
      try { p = resolvePath(dir, decodeURIComponent(s.split(/[?#]/)[0])); } catch {}
      if (p) img.src = rawUrl(p); else img.removeAttribute('src');
    });
    md.doc.querySelectorAll('a[href]').forEach(a => { a.title = a.getAttribute('href'); });
    md.doc.querySelectorAll('input[type=checkbox]').forEach(i => { i.disabled = true; });
    if (window.CodeMirror?.runMode) {
      md.doc.querySelectorAll('pre > code').forEach(c => {
        const mode = fenceMode((c.className.match(/language-([\w+#-]+)/) || [])[1]);
        if (!mode) return;
        const t = c.textContent;
        c.textContent = '';
        try { CodeMirror.runMode(t, mode, c); } catch { c.textContent = t; }
      });
    }
    // code blocks: a copy button (and the language) at the top right
    md.doc.querySelectorAll('pre').forEach(pre => {
      const box = document.createElement('div');
      box.className = 'fx-md-code';
      pre.replaceWith(box);
      box.appendChild(pre);
      const lang = ((pre.querySelector('code')?.className || '').match(/language-([\w+#-]+)/) || [])[1];
      box.insertAdjacentHTML('beforeend', `<div class="fx-md-code-bar">${lang ? `<span>${esc(lang)}</span>` : ''}`
        + '<button type="button" class="fx-md-copy" title="Copy" aria-label="Copy code"><svg><use href="#i-copy"/></svg></button></div>');
    });
    md.pv.scrollTop = keep;
    md.stale = false;
    if (md.anchor) { mdScrollTo(tab, md.anchor); md.anchor = ''; }
  }

  /** the three view buttons in the tab bar — shown for Markdown files */
  function renderMdModes() {
    const el = $('#fx-mdmodes');
    if (!el) return;
    const t = st.active;
    el.hidden = !t?.md;
    if (t?.md) el.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.md === t.md.mode)));
  }
  $('#fx-mdmodes')?.addEventListener('click', e => {
    const b = e.target.closest('button[data-md]');
    if (b && st.active?.md) setMdMode(st.active, b.dataset.md);
  });

  const LANG = {
    php: ['application/x-httpd-php', 'PHP'], phtml: ['application/x-httpd-php', 'PHP'], inc: ['application/x-httpd-php', 'PHP'],
    html: ['htmlmixed', 'HTML'], htm: ['htmlmixed', 'HTML'], twig: ['htmlmixed', 'Twig'], vue: ['htmlmixed', 'Vue'],
    js: ['javascript', 'JavaScript'], mjs: ['javascript', 'JavaScript'], cjs: ['javascript', 'JavaScript'], jsx: ['javascript', 'JSX'],
    ts: ['text/typescript', 'TypeScript'], tsx: ['text/typescript', 'TSX'],
    json: ['application/json', 'JSON'], map: ['application/json', 'JSON'],
    css: ['css', 'CSS'], scss: ['text/x-scss', 'SCSS'], less: ['text/x-less', 'Less'],
    md: ['markdown', 'Markdown'], markdown: ['markdown', 'Markdown'],
    sql: ['text/x-mysql', 'SQL'], sh: ['shell', 'Shell'], bash: ['shell', 'Shell'], zsh: ['shell', 'Shell'],
    yml: ['yaml', 'YAML'], yaml: ['yaml', 'YAML'], xml: ['xml', 'XML'], svg: ['xml', 'SVG'],
  };
  const langOf = p => LANG[ext(p)] || (base(p) === '.htaccess' ? [null, 'Apache'] : [null, 'Plain text']);

  /**
   * Fold finder. Code with the brace on its own line ("function x()\n{") gets
   * its fold arrow on the declaration line, not on the lone "{" — like VS Code.
   */
  function foldFinder(mode) {
    const F = CodeMirror.fold;
    const base = F.combine(F.auto, F.comment, ...(mode && mode !== 'yaml' ? [] : [F.indent]));
    const lone = (cm, n) => n < cm.lastLine() + 1 && n >= 0 && cm.getLine(n).trim() === '{';
    const header = (cm, n) => { const t = cm.getLine(n).trim(); return t !== '' && !/[;{},]$/.test(t) && !/^(\/\/|#|\*|\/\*)/.test(t); };
    return (cm, start) => {
      const n = start.line;
      if (lone(cm, n) && n > 0 && header(cm, n - 1)) return undefined;          // arrow lives on the line above
      if (header(cm, n) && lone(cm, n + 1)) {
        const r = base(cm, CodeMirror.Pos(n + 1, 0));
        if (r) return { from: CodeMirror.Pos(n, cm.getLine(n).length), to: r.to };
      }
      return base(cm, start);
    };
  }

  /**
   * Fold arrows on BOTH ends of a block: ▾ on the line that opens it, ▴ on
   * the line that closes it (a "}", a comment's end, "</div>" …). Clicking either folds or
   * unfolds that block; hovering one highlights both ends.
   * Block ranges are found for the whole file (or a window around the view
   * in very long files) and refreshed shortly after each edit.
   */
  function foldMarkers(cm, finder) {
    const Pos = CodeMirror.Pos;
    let starts = new Map();   // first line → last line
    let ends   = new Map();   // last line → first line (innermost block)
    let hl = [];

    const isFolded = n => cm.findMarks(Pos(n, 0), Pos(n + 1, 0)).some(m => m.__isFold);

    function scan() {
      starts = new Map(); ends = new Map();
      const vp = cm.getViewport();
      const big = cm.lineCount() > 6000;
      const from = big ? Math.max(cm.firstLine(), vp.from - 1500) : cm.firstLine();
      const to   = big ? Math.min(cm.lastLine(), vp.to + 300) : cm.lastLine();
      for (let n = from; n <= to; n++) {
        const r = finder(cm, Pos(n, 0));
        if (!r || r.to.line <= r.from.line) continue;
        starts.set(n, r.to.line);
        ends.set(r.to.line, n);          // later (inner) starts win
      }
    }

    function marker(kind, line) {
      const d = document.createElement('div');
      d.className = `fx-fold-m ${kind}`;
      d.title = kind === 'end' ? 'Collapse this block' : kind === 'folded' ? 'Expand' : 'Collapse';
      d.addEventListener('mouseenter', () => highlight(line));
      d.addEventListener('mouseleave', () => highlight(null));
      return d;
    }

    function paint() {
      const vp = cm.getViewport();
      cm.operation(() => {
        cm.clearGutter('fx-fold');
        for (let n = vp.from; n < vp.to; n++) {
          if (starts.has(n)) cm.setGutterMarker(n, 'fx-fold', marker(isFolded(n) ? 'folded' : 'open', n));
          else if (ends.has(n)) cm.setGutterMarker(n, 'fx-fold', marker('end', n));
        }
      });
    }

    function highlight(line) {
      hl.forEach(h => cm.removeLineClass(h, 'background', 'fx-fold-hl'));
      hl = [];
      if (line == null) return;
      const s = starts.has(line) ? line : ends.get(line);
      if (s == null) return;
      const e = starts.get(s);
      hl = [cm.getLineHandle(s), ...(isFolded(s) ? [] : [cm.getLineHandle(e)])];
      hl.forEach(h => cm.addLineClass(h, 'background', 'fx-fold-hl'));
    }

    /** Fold / unfold / toggle the block that starts or ends on $line. */
    function foldAt(line, how = 'toggle') {
      const s = starts.has(line) ? line : ends.get(line);
      if (s == null) return CodeMirror.Pass;
      highlight(null);
      cm.foldCode(Pos(s, 0), null, how === 'toggle' ? undefined : how);
      if (how !== 'unfold' && line !== s) cm.setCursor(Pos(s, cm.getLine(s).length));
    }

    let t = null;
    const later = () => { clearTimeout(t); t = setTimeout(() => { scan(); paint(); }, 250); };
    cm.on('changes', later);
    cm.on('viewportChange', () => (cm.lineCount() > 6000 ? later() : paint()));
    cm.on('fold', paint);
    cm.on('unfold', paint);
    cm.on('gutterClick', (c, line, gutter) => { if (gutter === 'fx-fold') foldAt(line); });
    scan();
    paint();
    return { foldAt };
  }

  /** Indent unit used by the file: tabs, or the most common space step. */
  function detectIndent(text) {
    let tabs = 0, two = 0, four = 0;
    for (const line of text.split('\n', 400)) {
      if (line.startsWith('\t')) tabs++;
      else { const m = line.match(/^( +)\S/); if (m) { if (m[1].length % 4 === 0) four++; else if (m[1].length % 2 === 0) two++; } }
    }
    // nothing indented yet (new file): the default from settings
    if (!tabs && !two && !four) return set.indentNew === 'tabs' ? { tabs: true, size: 4 } : { tabs: false, size: set.indentNew === 'spaces2' ? 2 : 4 };
    if (tabs > two + four) return { tabs: true, size: 4 };
    return { tabs: false, size: two > four ? 2 : 4 };
  }

  // ── Editor commands: one table drives the key bindings, the command
  //    palette (F1) and the shortcut labels. Keys are CodeMirror key names;
  //    run is a CodeMirror command name or fn(cm, tab). ed:false = works
  //    without an open text file.
  const fmtKey = k => k.split(' ').map(stroke => {
    const parts = stroke.split('-');
    const key = parts.pop() || '-';                  // 'Cmd--' is ⌘ and '-'
    const mods = new Set(parts.filter(Boolean));
    const name = ({ Up: '↑', Down: '↓', Left: '←', Right: '→', Enter: IS_MAC ? '↵' : 'Enter', Space: 'Space' })[key] || key.toUpperCase();
    if (IS_MAC) return ['Ctrl', 'Alt', 'Shift', 'Cmd'].filter(m => mods.has(m)).map(m => ({ Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Cmd: '⌘' })[m]).join('') + name;
    return [...['Ctrl', 'Shift', 'Alt'].filter(m => mods.has(m)), name].join('+');
  }).join(' ');

  const EDITOR_CMDS = [
    // files
    { n: 'Save', mac: 'Cmd-S', pc: 'Ctrl-S', run: (cm, t) => save(t) },
    { n: 'Save all', mac: 'Cmd-Alt-S', pc: 'Ctrl-Alt-S', run: () => saveAll(), ed: false },
    { n: 'Revert file (discard changes)', run: (cm, t) => reload(t) },
    { n: 'Close tab', mac: 'Alt-W', pc: 'Alt-W', run: (cm, t) => closeTab(t) },
    { n: 'Close all tabs', run: () => closeMany([...st.tabs]), ed: false },
    { n: 'Reveal file in explorer', run: (cm, t) => reveal(t.path) },
    { n: 'Copy file path', run: (cm, t) => copyText((st.info?.root || '') + '/' + t.path) },
    { n: 'Copy reference (path:line)', mac: 'Shift-Cmd-Alt-C', pc: 'Shift-Ctrl-Alt-C', run: (cm, t) => copyText(`${t.path}:${cm.getCursor().line + 1}`) },
    { n: 'Reopen closed tab', run: () => reopenClosed(), ed: false },
    { n: 'Editor settings…', mac: 'Cmd-,', pc: 'Ctrl-,', run: () => openSettings(), ed: false },
    // search / navigate
    { n: 'Go to file…', mac: 'Cmd-P', pc: 'Ctrl-P', run: () => openFind(), ed: false },
    { n: 'Search in all files…', mac: 'Shift-Cmd-F', pc: 'Shift-Ctrl-F', run: cm => openGrep(cm?.getSelection()), ed: false },
    { n: 'Command palette', mac: ['Shift-Cmd-P', 'F1'], pc: ['Shift-Ctrl-P', 'F1'], run: () => openCmds(), ed: false },
    { n: 'Find', mac: 'Cmd-F', pc: 'Ctrl-F', run: 'findPersistent' },
    { n: 'Find next', mac: ['Cmd-G', 'F3'], pc: 'F3', run: 'findNext' },
    { n: 'Find previous', mac: ['Shift-Cmd-G', 'Shift-F3'], pc: 'Shift-F3', run: 'findPrev' },
    { n: 'Replace', mac: 'Cmd-Alt-F', pc: 'Ctrl-H', run: 'replace' },
    { n: 'Go to line…', mac: ['Cmd-L', 'Ctrl-G'], pc: 'Ctrl-G', run: 'jumpToLine' },
    { n: 'Go to matching bracket', mac: 'Shift-Cmd-\\', pc: 'Shift-Ctrl-\\', run: 'goToBracket' },
    { n: 'Go to definition (or ⌘-click a name)', mac: ['F12', 'Cmd-Alt-B'], pc: ['F12', 'Ctrl-Alt-B'], run: () => goToDefAtCursor() },
    { n: 'Show documentation for the name at the cursor', mac: 'Cmd-K Cmd-I', pc: 'Ctrl-K Ctrl-I', run: () => docAtCursor() },
    { n: 'Go to symbol (class, function, hook, CSS variable…)', mac: 'Cmd-Alt-O', pc: 'Shift-Ctrl-Alt-N', run: () => openSymbols(), ed: false },
    { n: 'Navigate back', mac: 'Ctrl--', pc: 'Alt-Left', run: () => navGo(-1), ed: false },
    { n: 'Navigate forward', mac: 'Shift-Ctrl--', pc: 'Alt-Right', run: () => navGo(1), ed: false },
    { n: 'Rebuild code index', run: () => { symCache.clear(); indexSite(true); }, ed: false },
    // selection & multiple cursors
    { n: 'Select next occurrence', mac: 'Cmd-D', pc: 'Ctrl-D', run: 'selectNextOccurrence' },
    { n: 'Skip and select next occurrence', mac: 'Cmd-K Cmd-D', pc: 'Ctrl-K Ctrl-D', run: 'skipAndSelectNextOccurrence' },
    { n: 'Select all occurrences', mac: 'Shift-Cmd-L', pc: 'Shift-Ctrl-L', run: 'findAllUnder' },
    { n: 'Add cursor above', mac: 'Cmd-Alt-Up', pc: 'Ctrl-Alt-Up', run: 'addCursorToPrevLine' },
    { n: 'Add cursor below', mac: 'Cmd-Alt-Down', pc: 'Ctrl-Alt-Down', run: 'addCursorToNextLine' },
    { n: 'Add cursors to line ends', mac: 'Shift-Alt-I', pc: 'Shift-Alt-I', run: 'splitSelectionByLine' },
    { n: 'Select between brackets', mac: 'Shift-Cmd-Space', pc: 'Shift-Ctrl-Space', run: 'selectBetweenBrackets' },
    { n: 'Undo last cursor move', mac: 'Cmd-U', pc: 'Ctrl-U', run: 'undoSelection' },
    { n: 'Expand selection', mac: 'Shift-Cmd-Ctrl-Right', pc: 'Shift-Alt-Right', run: (cm, t) => expandSelection(cm, t) },
    { n: 'Shrink selection', mac: 'Shift-Cmd-Ctrl-Left', pc: 'Shift-Alt-Left', run: (cm, t) => shrinkSelection(cm, t) },
    // lines
    { n: 'Move line up', mac: 'Alt-Up', pc: 'Alt-Up', run: 'swapLineUp' },
    { n: 'Move line down', mac: 'Alt-Down', pc: 'Alt-Down', run: 'swapLineDown' },
    { n: 'Copy line up', mac: 'Shift-Alt-Up', pc: 'Shift-Alt-Up', run: cm => copyLines(cm, false) },
    { n: 'Copy line down', mac: 'Shift-Alt-Down', pc: 'Shift-Alt-Down', run: cm => copyLines(cm, true) },
    { n: 'Delete line', mac: 'Shift-Cmd-K', pc: 'Shift-Ctrl-K', run: 'deleteLine' },
    { n: 'Insert line below', mac: 'Cmd-Enter', pc: 'Ctrl-Enter', run: 'insertLineAfter' },
    { n: 'Insert line above', mac: 'Shift-Cmd-Enter', pc: 'Shift-Ctrl-Enter', run: 'insertLineBefore' },
    { n: 'Join lines', mac: 'Ctrl-J', pc: 'Ctrl-J', run: 'joinLines' },
    { n: 'Indent line', mac: 'Cmd-]', pc: 'Ctrl-]', run: 'indentMore' },
    { n: 'Outdent line', mac: 'Cmd-[', pc: 'Ctrl-[', run: 'indentLess' },
    { n: 'Sort lines', mac: 'F9', pc: 'F9', run: 'sortLines' },
    { n: 'Sort lines (ignore case)', run: 'sortLinesInsensitive' },
    { n: 'Reverse lines', run: cm => reverseLines(cm) },
    { n: 'Duplicate line or selection', run: 'duplicateLine' },
    { n: 'Trim trailing whitespace', run: cm => trimTrailing(cm) },
    // edit
    { n: 'Toggle line comment', mac: 'Cmd-/', pc: 'Ctrl-/', run: 'toggleComment' },
    { n: 'Toggle block comment', mac: 'Shift-Alt-A', pc: 'Shift-Alt-A', run: cm => toggleBlockComment(cm) },
    { n: 'Trigger autocomplete', mac: ['Ctrl-Space', 'Cmd-I'], pc: ['Ctrl-Space', 'Ctrl-I'], run: 'autocomplete' },
    { n: 'Transform to uppercase', mac: 'Cmd-K Cmd-U', pc: 'Ctrl-K Ctrl-U', run: 'upcaseAtCursor' },
    { n: 'Transform to lowercase', mac: 'Cmd-K Cmd-L', pc: 'Ctrl-K Ctrl-L', run: 'downcaseAtCursor' },
    { n: 'Undo', mac: 'Cmd-Z', pc: 'Ctrl-Z', run: 'undo' },
    { n: 'Redo', mac: 'Shift-Cmd-Z', pc: ['Ctrl-Y', 'Shift-Ctrl-Z'], run: 'redo' },
    // folding
    { n: 'Fold block', mac: 'Cmd-Alt-[', pc: 'Shift-Ctrl-[', run: cm => cm.__fx?.foldAt(cm.getCursor().line, 'fold') },
    { n: 'Unfold block', mac: 'Cmd-Alt-]', pc: 'Shift-Ctrl-]', run: cm => cm.__fx?.foldAt(cm.getCursor().line, 'unfold') },
    { n: 'Fold all', mac: 'Cmd-K Cmd-0', pc: 'Ctrl-K Ctrl-0', run: 'foldAll' },
    { n: 'Unfold all', mac: 'Cmd-K Cmd-J', pc: 'Ctrl-K Ctrl-J', run: 'unfoldAll' },
    // terminal & layout
    { n: 'Toggle terminal', mac: 'Ctrl-`', pc: 'Ctrl-`', run: () => toggleTerm(), ed: false },
    { n: 'Toggle Git log', mac: 'Cmd-9', pc: 'Alt-9', run: () => showGitLog(!glShown()), ed: false },
    { n: 'New terminal', mac: 'Shift-Ctrl-`', pc: 'Shift-Ctrl-`', run: () => newSession(tm.cur?.cwd || ''), ed: false },
    { n: 'Open terminal in this file’s folder', run: (cm, t) => termAt(parent(t.path)) },
    { n: 'Full screen: whole screen', mac: ['Ctrl-Cmd-F', 'Cmd-K Z'], pc: ['Shift-Alt-Enter', 'Ctrl-K Z'], run: () => toggleFull(fullMode !== 'screen', 'screen'), ed: false },
    { n: 'Full screen: browser window', mac: 'Cmd-K W', pc: 'Ctrl-K W', run: () => toggleFull(fullMode !== 'window', 'window'), ed: false },
    { n: 'Exit full screen', run: () => toggleFull(false), ed: false },
    { n: 'Toggle file tree', mac: 'Cmd-B', pc: 'Ctrl-B', run: () => toggleTree(), ed: false },
    // view
    { n: 'Toggle word wrap', mac: 'Alt-Z', pc: 'Alt-Z', run: () => toggleWrap(), ed: false },
    { n: 'Zoom in (font size)', mac: 'Cmd-=', pc: 'Ctrl-=', run: () => zoom(1), ed: false },
    { n: 'Zoom out (font size)', mac: 'Cmd--', pc: 'Ctrl--', run: () => zoom(-1), ed: false },
    { n: 'Reset zoom', mac: 'Cmd-0', pc: 'Ctrl-0', run: () => zoom(0), ed: false },
    { n: 'Change indentation…', run: () => indentMenu(), ed: true },
    { n: 'Change language mode…', run: () => langMenu(), ed: true },
  ].map(c => ({ ...c, keys: [].concat((IS_MAC ? c.mac : c.pc) || []) }));
  /** A key name in CodeMirror.keyName()'s modifier order (Shift-Cmd-Ctrl-Alt-X). */
  const canonKey = k => {
    const parts = k.split('-');
    const key = parts.pop() || '-';                  // 'Cmd--' → key '-'
    const mods = new Set(parts.filter(Boolean));
    return ['Shift', 'Cmd', 'Ctrl', 'Alt'].filter(m => mods.has(m)).map(m => m + '-').join('') + key;
  };
  const keyOf = name => { const c = EDITOR_CMDS.find(c => c.n === name); return c?.keys[0] ? fmtKey(c.keys[0]) : ''; };

  function runCmd(c, tab = st.active) {
    const cm = tab?.ed?.cm;
    if (c.ed !== false && !cm) return;
    if (typeof c.run === 'string') { cm.focus(); cm.execCommand(c.run); }
    else c.run(cm, tab);
  }

  function editorKeys(tab) {
    const K = {};
    for (const c of EDITOR_CMDS) for (const k of c.keys) K[k] = () => runCmd(c, tab);
    K.Tab = c => c.somethingSelected() ? c.indentSelection('add') : c.execCommand(tab.indent?.tabs ? 'insertTab' : 'insertSoftTab');
    K['Shift-Tab'] = c => c.indentSelection('subtract');
    return CodeMirror.normalizeKeyMap(K);      // splits multi-stroke keys (⌘K ⌘0)
  }

  /** Copy the selected lines (or the cursor's line) above/below, like VS Code ⇧⌥↑/↓. */
  function copyLines(cm, down) {
    const Pos = CodeMirror.Pos;
    cm.operation(() => {
      const out = [];
      let last = null;
      const sels = cm.listSelections();
      for (let i = sels.length - 1; i >= 0; i--) {       // bottom-up: earlier lines stay put
        const s = sels[i];
        const from = Math.min(s.anchor.line, s.head.line);
        let to = Math.max(s.anchor.line, s.head.line);
        const end = CodeMirror.cmpPos(s.anchor, s.head) > 0 ? s.anchor : s.head;
        if (to > from && end.ch === 0) to--;
        if (last && last[0] === from) { out.unshift(s); continue; }
        last = [from, to];
        const n = to - from + 1;
        cm.replaceRange(cm.getRange(Pos(from, 0), Pos(to, cm.getLine(to).length)) + '\n', Pos(from, 0));
        out.forEach(o => { o.anchor = Pos(o.anchor.line + n, o.anchor.ch); o.head = Pos(o.head.line + n, o.head.ch); });
        out.unshift(down ? { anchor: Pos(s.anchor.line + n, s.anchor.ch), head: Pos(s.head.line + n, s.head.ch) } : { anchor: s.anchor, head: s.head });
      }
      cm.setSelections(out);
    });
  }

  function toggleBlockComment(cm) {
    cm.operation(() => {
      for (const s of cm.listSelections()) {
        const [from, to] = CodeMirror.cmpPos(s.anchor, s.head) <= 0 ? [s.anchor, s.head] : [s.head, s.anchor];
        if (!cm.uncomment(from, to)) cm.blockComment(from, to, { fullLines: CodeMirror.cmpPos(from, to) === 0 });
      }
    });
  }

  function trimTrailing(cm) {
    cm.operation(() => {
      let n = 0;
      cm.eachLine(h => {
        const m = h.text.match(/[ \t]+$/);
        if (!m) return;
        const line = cm.getLineNumber(h);
        cm.replaceRange('', CodeMirror.Pos(line, h.text.length - m[0].length), CodeMirror.Pos(line, h.text.length));
        n++;
      });
      status(n ? `Trimmed trailing whitespace on ${n} line${n === 1 ? '' : 's'}` : 'No trailing whitespace', 'ok');
    });
  }

  function toggleWrap() {
    st.wrap = !st.wrap;
    try { localStorage.setItem('fx-wrap', st.wrap ? '1' : '0'); } catch {}
    st.tabs.forEach(t => t.ed?.wrap(st.wrap));
    renderStatus();
  }

  // Editor font size (⌘= / ⌘- / ⌘0), remembered.
  st.font = +(lsGetFx('fx-font') || 12.5);
  function lsGetFx(k) { try { return localStorage.getItem(k); } catch { return null; } }
  const FONTS = {
    jetbrains: "'JetBrains Mono', ui-monospace, monospace",
    sfmono: "'SF Mono', ui-monospace, Menlo, monospace",
    menlo: 'Menlo, Monaco, monospace',
    consolas: "Consolas, 'Cascadia Mono', 'Courier New', monospace",
    system: 'ui-monospace, monospace',
    firacode: "'Fira Code', ui-monospace, monospace",
    sourcecode: "'Source Code Pro', ui-monospace, monospace",
    plexmono: "'IBM Plex Mono', ui-monospace, monospace",
    robotomono: "'Roboto Mono', ui-monospace, monospace",
    ubuntumono: "'Ubuntu Mono', ui-monospace, monospace",
    inconsolata: "Inconsolata, ui-monospace, monospace",
    spacemono: "'Space Mono', ui-monospace, monospace",
  };
  // Web fonts loaded from Google Fonts only when picked (family=… query, weights it has).
  const WEB_FONTS = {
    jetbrains: 'JetBrains+Mono:wght@300;400;500;600;700;800',
    firacode: 'Fira+Code:wght@300;400;500;600;700',
    sourcecode: 'Source+Code+Pro:wght@300;400;500;600;700;800',
    plexmono: 'IBM+Plex+Mono:wght@300;400;500;600;700',
    robotomono: 'Roboto+Mono:wght@300;400;500;600;700',
    ubuntumono: 'Ubuntu+Mono:wght@400;700',
    inconsolata: 'Inconsolata:wght@300;400;500;600;700;800',
    spacemono: 'Space+Mono:wght@400;700',
  };
  function loadWebFont(key) {
    const q = WEB_FONTS[key];
    if (!q || document.querySelector(`link[data-fx-font="${key}"]`)) return;
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = `https://fonts.googleapis.com/css2?family=${q}&display=swap`;
    l.dataset.fxFont = key;
    // CodeMirror measures characters: re-measure once the font has arrived
    l.onload = () => document.fonts?.ready.then(() => st.tabs.forEach(t => t.ed?.refresh()));
    document.head.appendChild(l);
  }
  /**
   * Matrix theme: katakana and digits falling behind the code, on a canvas
   * in the editor area. ~20 fps, paused while the explorer is hidden or the
   * browser tab is in the background; off with "reduce motion".
   */
  let rain = null;
  function matrixRain(on) {
    if (!on || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (rain) { cancelAnimationFrame(rain.raf); rain.ro.disconnect(); rain.canvas.remove(); rain = null; }
      return;
    }
    if (rain) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'fx-rain';
    viewEl.prepend(canvas);
    const ctx = canvas.getContext('2d');
    const CH = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン0123456789ABCDEF<>/{}=$;';
    const size = 15;
    let drops = [], w = 0, h = 0, last = 0;
    const fit = () => {
      const dpr = window.devicePixelRatio || 1;
      w = viewEl.clientWidth; h = viewEl.clientHeight;
      canvas.width = Math.max(1, w * dpr); canvas.height = Math.max(1, h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cols = Math.ceil(w / size);
      drops = Array.from({ length: cols }, (_, i) => drops[i] ?? Math.random() * -h / size);
      ctx.fillStyle = '#0b100c'; ctx.fillRect(0, 0, w, h);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(viewEl);
    const frame = t => {
      rain.raf = requestAnimationFrame(frame);
      if (t - last < 85 || document.hidden || !root.classList.contains('open')) return;   // slow, calm
      last = t;
      ctx.fillStyle = 'rgba(11, 16, 12, .12)';          // fade the trail
      ctx.fillRect(0, 0, w, h);
      ctx.font = `${size}px ${getComputedStyle(root).getPropertyValue('--fx-ff') || 'monospace'}`;
      for (let i = 0; i < drops.length; i++) {
        const y = drops[i] * size;
        const c = CH[(Math.random() * CH.length) | 0];
        ctx.fillStyle = '#4f8a58';                       // one soft green, no flashing heads
        ctx.fillText(c, i * size, y);
        if (y > h && Math.random() > .975) drops[i] = 0;
        else drops[i] += 1;
      }
    };
    rain = { canvas, ro, raf: requestAnimationFrame(frame) };
    fit();
  }

  /** Look of the editor and terminal text (font, size, line height, cursor, fold arrows). */
  function applyFont() {
    root.style.setProperty('--fx-fs', st.font + 'px');
    root.style.setProperty('--fx-ff', FONTS[set.fontFamily] || FONTS.jetbrains);
    loadWebFont(FONTS[set.fontFamily] ? set.fontFamily : 'jetbrains');
    root.style.setProperty('--fx-fw', String(set.fontWeight || 400));
    root.style.setProperty('--fx-fwb', String(set.boldWeight || 700));
    root.style.setProperty('--fx-lh', String(set.lineHeight));
    root.style.setProperty('--fx-lig', set.ligatures ? 'normal' : 'none');
    root.classList.toggle('fx-cur-block', set.cursorStyle === 'block');
    root.classList.toggle('fx-nofold', !set.foldArrows);
    root.classList.toggle('fx-noguides', !set.guides);
    // editor theme (file-explorer.css: #fx[data-fx-theme=…]); "auto" follows the app's light/dark
    if (set.theme && set.theme !== 'auto') root.dataset.fxTheme = set.theme;
    else delete root.dataset.fxTheme;
    matrixRain(set.theme === 'matrix' && set.rain);
    st.tabs.forEach(t => t.ed?.refresh());
  }
  function zoom(step) {
    st.font = step === 0 ? 12.5 : Math.max(9, Math.min(24, st.font + step));
    try { localStorage.setItem('fx-font', String(st.font)); } catch {}
    applyFont();
    status(`Font size ${st.font}px`, 'ok');
  }
  applyFont();
  // ⌘ / Ctrl + scroll wheel (or trackpad pinch) over the editor changes the font size
  let wheelAcc = 0;
  viewEl.addEventListener('wheel', e => {
    if (!set.wheelZoom || !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    wheelAcc += e.deltaY;
    if (Math.abs(wheelAcc) < 40) return;
    zoom(wheelAcc < 0 ? 0.5 : -0.5);
    wheelAcc = 0;
  }, { passive: false });

  /** CodeMirror options that come from the settings. */
  const lineH = () => st.font * set.lineHeight;
  function cmOpts() {
    return {
      lineNumbers: set.lineNumbers,
      styleActiveLine: set.activeLine,
      autoCloseBrackets: set.closeBrackets,
      cursorBlinkRate: set.cursorBlink ? 530 : 0,
      cursorScrollMargin: Math.round(set.scrollOff * lineH()),
      rulers: set.ruler ? [{ column: +set.ruler, className: 'fx-ruler' }] : [],
      highlightSelectionMatches: set.matchWords ? { minChars: 2, showToken: /[\w$]/, style: 'fx-same', annotateScrollbar: true, delay: 120 } : false,
    };
  }

  // Show whitespace: dots for spaces and arrows for tabs, or only trailing ones.
  const WS_ALL = {
    name: 'fx-ws',
    token(s) {
      if (s.match(/^ +/)) return 'fx-sp';
      if (s.match(/^\t+/)) return 'fx-tb';
      s.next();
      while (!s.eol() && !/[ \t]/.test(s.peek())) s.next();
      return null;
    },
  };
  const WS_TRAIL = {
    name: 'fx-ws',
    token(s) {
      if (/^[ \t]+$/.test(s.string.slice(s.pos))) { s.skipToEnd(); return 'fx-trail'; }
      s.next();
      while (!s.eol() && !/^[ \t]+$/.test(s.string.slice(s.pos))) s.next();
      return null;
    },
  };
  function applyWhitespace(cm) {
    if (cm.__ws) { cm.removeOverlay(cm.__ws); cm.__ws = null; }
    const ov = set.whitespace === 'all' ? WS_ALL : set.whitespace === 'trailing' ? WS_TRAIL : null;
    if (ov) { cm.addOverlay(ov); cm.__ws = ov; }
  }

  /** Re-apply every setting to the open editors, the tree and the look. */
  function applySettings() {
    applyFont();
    for (const t of st.tabs) {
      const cm = t.ed?.cm;
      if (!cm) continue;
      cm.operation(() => {
        for (const [k, v] of Object.entries(cmOpts())) cm.setOption(k, v);
        cm.setOption('autoCloseTags', set.closeTags && /php|html|xml|svg|twig|vue/.test(ext(t.path)));
        applyWhitespace(cm);
      });
      cm.__sticky?.update();
      if (!set.liveLint && t.probs) { t.probs = null; paintProbs(t); }
      else if (set.liveLint && !t.probs) runLint(t);
      cm.refresh();
    }
    renderTree();
    renderProbs();
  }

  /**
   * Autocomplete: the language's own suggestions (HTML tags/attributes, CSS
   * properties, JS, SQL, PHP keywords and functions) plus words already in
   * the file. Opens by itself after two letters, or with ⌃Space.
   */
  function smartHint(cm, opts) {
    const cur = cm.getCursor();
    const wordRe = /css|scss|less/.test(cm.getModeAt(cur).name || '') ? /[\w$-]+/ : /[\w$]+/;
    let res = null;
    for (const h of cm.getHelpers(cur, 'hint')) {
      try { const r = h(cm, opts); if (r && r.list && r.list.length) { res = r; break; } } catch {}
    }
    if (!res) {
      const words = cm.getHelpers(cur, 'hintWords').flat();
      if (words.length) { try { res = CodeMirror.hint.fromList(cm, { words }); } catch {} }
    }
    let any = null;
    try { any = CodeMirror.hint.anyword(cm, { word: wordRe, range: 2000 }); } catch {}
    const typed = any ? cm.getRange(any.from, any.to) : '';
    const text = it => typeof it === 'string' ? it : it.text;
    let list = res?.list || [];
    if (any && (!res || CodeMirror.cmpPos(res.from, any.from) === 0)) {
      const seen = new Set(list.map(text));
      list = list.concat(any.list.filter(w => w !== typed && !seen.has(w)));
    }
    list = list.filter(it => text(it) !== typed).slice(0, 80);
    if (!list.length) return null;
    return { list, from: res?.from || any.from, to: res?.to || any.to };
  }

  // ── Indent guides: a faint vertical line at every indent level ────────
  const indentCols = (t, tabSize) => {
    let n = 0;
    for (const ch of t) { if (ch === ' ') n++; else if (ch === '\t') n += tabSize - (n % tabSize); else break; }
    return n;
  };
  function indentGuides(cm) {
    cm.on('renderLine', (c, line, elt) => {
      const unit = c.getOption('indentWithTabs') ? c.getOption('tabSize') : c.getOption('indentUnit');
      const tabSize = c.getOption('tabSize');
      let cols;
      if (line.text.trim()) cols = indentCols(line.text, tabSize);
      else {
        // blank line: continue the guides of the block it sits in
        const n = c.getLineNumber(line);
        let a = 0, b = 0;
        for (let i = n - 1, k = 0; i >= 0 && k < 40; i--, k++) { const t = c.getLine(i); if (t.trim()) { a = indentCols(t, tabSize); break; } }
        for (let i = n + 1, k = 0; i <= c.lastLine() && k < 40; i++, k++) { const t = c.getLine(i); if (t.trim()) { b = indentCols(t, tabSize); break; } }
        cols = Math.min(a, b);
      }
      const levels = Math.floor(cols / unit);
      if (!levels) return;
      const step = unit * c.defaultCharWidth();
      elt.style.backgroundImage = `repeating-linear-gradient(to right, var(--fx-guide) 0 1px, transparent 1px ${step}px)`;
      elt.style.backgroundSize = `${levels * step}px 100%`;
      elt.style.backgroundRepeat = 'no-repeat';
      elt.style.backgroundOrigin = 'content-box';
    });
  }

  // ── Where the cursor is: class › function, for the navigation bar ─────
  const SYM_SKIP = /^(if|for|foreach|while|switch|catch|elseif|else|return|function|do|try|with|new|typeof|echo|print|isset|empty|array|list|match|fn|require|include|unset|exit|die)$/;
  const DECL = [
    [/\b(?:class|interface|trait|enum)\s+([A-Za-z_$][\w$]*)/, 'class'],
    [/\bfunction\b\s*&?\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/, 'fn'],
    [/^\s*(?:(?:export|default|const|let|var|static|async|public|private|protected|readonly)\s+)*([A-Za-z_$][\w$]*)\s*[:=]\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/, 'fn'],
    [/^\s*(?:(?:static|async|public|private|protected|get|set)\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[\w$|?<>\[\]]+\s*)?\{?\s*$/, 'fn'],
  ];
  function symbolsAt(cm, path, at = null) {
    const e = ext(path);
    const cur = at ?? cm.getCursor().line;
    const out = [];
    if (e === 'md' || e === 'markdown') {
      for (let n = cur; n >= 0; n--) { const m = cm.getLine(n).match(/^#{1,6}\s+(.+)/); if (m) { out.push({ name: m[1].trim().slice(0, 60), line: n, kind: 'head' }); break; } }
      return out;
    }
    if (!/^(php|phtml|inc|js|mjs|cjs|jsx|ts|tsx|vue)$/.test(e)) return out;
    const tabSize = cm.getOption('tabSize');
    const here = cm.getLine(cur);
    let limit = here.trim() ? indentCols(here, tabSize) + 1 : Infinity;
    for (let n = cur, stop = Math.max(0, cur - 4000); n >= stop && limit > 0; n--) {
      const t = cm.getLine(n);
      const tt = t.trim();
      if (!tt || tt === '{' || tt.startsWith('*') || tt.startsWith('//') || tt.startsWith('/*')) continue;
      const ind = indentCols(t, tabSize);
      if (ind >= limit) continue;
      limit = ind;
      for (const [re, kind, i] of DECL.map((d, i) => [...d, i])) {
        const m = t.match(re);
        if (!m || SYM_SKIP.test(m[1])) continue;
        // `add_action('init', function () {` is a call with a callback, not a declaration
        if (i === 3 && /\bfunction\b|=>/.test(t)) break;
        out.unshift({ name: m[1], line: n, kind });
        break;
      }
    }
    return out.slice(-3);
  }

  /**
   * Sticky lines: while scrolling, the class / function you are inside stay
   * pinned at the top of the editor. Click one to jump to it.
   */
  function stickyLines(cm, tab) {
    const box = document.createElement('div');
    box.className = 'fx-sticky';
    box.hidden = true;
    cm.getWrapperElement().appendChild(box);
    let raf = 0;
    const update = () => {
      raf = 0;
      if (!set.sticky) { box.hidden = true; return; }
      const top = cm.lineAtHeight(cm.getScrollInfo().top + 2, 'local');
      const syms = symbolsAt(cm, tab.path, top).filter(s => s.line < top).slice(-(+set.stickyMax || 3));
      if (!syms.length) { box.hidden = true; return; }
      const gw = cm.getGutterElement().offsetWidth;
      box.style.setProperty('--gw', gw + 'px');
      box.innerHTML = syms.map(s => `<div class="fx-sticky-l" data-line="${s.line}"><span class="fx-sticky-n">${s.line + 1}</span><span class="fx-sticky-t">${esc(cm.getLine(s.line).replace(/\t/g, '    '))}</span></div>`).join('');
      box.hidden = false;
    };
    const later = () => { if (!raf) raf = requestAnimationFrame(update); };
    cm.on('scroll', later);
    cm.on('changes', later);
    cm.on('refresh', later);
    box.addEventListener('mousedown', e => {
      const l = e.target.closest('.fx-sticky-l');
      if (!l) return;
      e.preventDefault();
      const n = +l.dataset.line;
      cm.setCursor(n, cm.getLine(n).search(/\S|$/));
      cm.scrollTo(null, cm.heightAtLine(n, 'local') - 4);
      cm.focus();
    });
    return { update: later };
  }

  /** Expand selection: word → inside brackets → with brackets → … (shrink goes back). */
  function expandSelection(cm, tab) {
    tab.selStack = tab.selStack || [];
    const before = cm.listSelections().map(s => ({ anchor: s.anchor, head: s.head }));
    if (!cm.somethingSelected()) {
      cm.setSelections(cm.listSelections().map(s => { const w = cm.findWordAt(s.head); return { anchor: w.anchor, head: w.head }; }));
    } else {
      cm.execCommand('selectBetweenBrackets');
    }
    if (JSON.stringify(before) !== JSON.stringify(cm.listSelections())) tab.selStack.push(before);
  }
  function shrinkSelection(cm, tab) {
    const prev = tab.selStack?.pop();
    if (prev) cm.setSelections(prev);
  }

  function reverseLines(cm) {
    const Pos = CodeMirror.Pos;
    cm.operation(() => {
      const ranges = cm.somethingSelected() ? cm.listSelections() : [{ anchor: Pos(cm.firstLine(), 0), head: Pos(cm.lastLine(), 0) }];
      for (const s of ranges) {
        const a = Math.min(s.anchor.line, s.head.line), b = Math.max(s.anchor.line, s.head.line);
        const lines = [];
        for (let n = a; n <= b; n++) lines.push(cm.getLine(n));
        cm.replaceRange(lines.reverse().join('\n'), Pos(a, 0), Pos(b, cm.getLine(b).length));
      }
    });
  }

  // ── Problems: PHP syntax (php -l, a moment after you stop typing) and JSON ─
  const LINT_PHP = /^(php|phtml|inc)$/;
  function scheduleLint(tab) {
    clearTimeout(tab.lintT);
    if (set.liveLint) tab.lintT = setTimeout(() => runLint(tab), 1000);
  }
  async function runLint(tab) {
    if (!set.liveLint) return;
    const cm = tab.ed?.cm;
    if (!cm || !st.tabs.includes(tab)) return;
    const e = ext(tab.path);
    const text = cm.getValue();
    let probs;
    if (e === 'json' || e === 'map') {
      probs = [];
      if (text.trim()) {
        try { JSON.parse(text); } catch (err) {
          const at = err.message.match(/position (\d+)/);
          const lc = err.message.match(/line (\d+) column (\d+)/);
          const line = lc ? +lc[1] - 1 : at ? cm.posFromIndex(+at[1]).line : 0;
          probs.push({ line, msg: err.message.replace(/^JSON\.parse: /, '') });
        }
      }
    } else if (LINT_PHP.test(e)) {
      if (text.length > 2000000) return;
      const seq = tab.lintSeq = (tab.lintSeq || 0) + 1;
      const r = await call('fm_lint', { content: text });
      if (seq !== tab.lintSeq || !st.tabs.includes(tab) || !r.ok) return;
      probs = [];
      if (r.error) {
        const ln = +(r.error.match(/line (\d+)/) || [])[1];
        probs.push({ line: ln ? ln - 1 : 0, msg: r.error });
      }
    } else return;
    tab.probs = probs;
    paintProbs(tab);
  }
  function paintProbs(tab) {
    const cm = tab.ed?.cm;
    if (!cm) return;
    (tab.probMarks || []).forEach(h => { cm.removeLineClass(h, 'wrap', 'fx-err-line'); cm.removeLineClass(h, 'gutter', 'fx-err-gut'); });
    tab.probMarks = [];
    const list = (tab.probs || []).filter(p => p.line <= cm.lastLine());
    for (const p of list) {
      tab.probMarks.push(cm.addLineClass(p.line, 'wrap', 'fx-err-line'));
      cm.addLineClass(p.line, 'gutter', 'fx-err-gut');
    }
    if (cm.annotateScrollbar) {
      tab.probAnn = tab.probAnn || cm.annotateScrollbar('fx-err-mark');
      tab.probAnn.update(list.map(p => ({ from: CodeMirror.Pos(p.line, 0), to: CodeMirror.Pos(p.line, 0) })));
    }
    if (tab === st.active) renderProbs();
  }
  function renderProbs() {
    const b = $('#fx-probs');
    const list = st.active?.probs;
    if (!list) { b.hidden = true; return; }
    b.hidden = false;
    b.className = 'fx-probs ' + (list.length ? 'bad' : 'ok');
    b.innerHTML = list.length
      ? `<svg><use href="#i-bug"/></svg>${list.length} problem${list.length === 1 ? '' : 's'}`
      : '<svg><use href="#i-check"/></svg>';
    b.title = list.length ? list.map(p => `Line ${p.line + 1}: ${p.msg}`).join('\n') : 'No syntax errors';
  }
  $('#fx-probs').addEventListener('click', () => {
    const tab = st.active, cm = tab?.ed?.cm, list = tab?.probs;
    if (!cm || !list?.length) return;
    tab.probAt = ((tab.probAt ?? -1) + 1) % list.length;
    const p = list[tab.probAt];
    cm.setCursor(p.line, 0);
    cm.scrollIntoView(null, 120);
    cm.focus();
    status(`Line ${p.line + 1}: ${p.msg}`, 'err');
  });

  /** One editor wrapper so CodeMirror and the textarea fallback look the same to the rest. */
  function makeEditor(pane, tab, text) {
    const indent = detectIndent(text);
    tab.indent = indent;
    tab.eol = text.includes('\r\n') ? 'CRLF' : 'LF';
    const readOnly = !tab.writable;

    if (window.CodeMirror) {
      const [mode] = langOf(tab.path);
      const cm = CodeMirror(pane, {
        value: text,
        mode,
        lineWrapping: st.wrap,
        indentUnit: indent.size,
        tabSize: indent.tabs ? 4 : indent.size,
        indentWithTabs: indent.tabs,
        lineSeparator: tab.eol === 'CRLF' ? '\r\n' : null,
        matchBrackets: true,
        autoCloseTags: set.closeTags && /php|html|xml|svg|twig|vue/.test(ext(tab.path)),
        readOnly,
        // line numbers, active line, auto-close brackets, cursor, ruler,
        // matching words — from the editor settings (⚙)
        ...cmOpts(),
        // Folding: braces / tags / markdown headings from the mode, plus
        // multi-line comments; files without either (YAML, .txt) fold by indent.
        // Our own gutter (see foldMarkers) marks both ends of every block.
        gutters: ['CodeMirror-linenumbers', 'fx-fold'],
        foldOptions: {
          rangeFinder: foldFinder(mode),
          widget: '⋯',
          minFoldSize: 1,
        },
        // inside #fx so the list takes the editor theme (and shows in full screen)
        hintOptions: { hint: smartHint, completeSingle: false, closeOnUnfocus: true, container: root },
        // ⌥-click adds a cursor (as in VS Code), ⇧⌥-drag selects a column; ⌘/Ctrl-click on a
        // name goes to its definition (attachNav), elsewhere it adds a cursor too
        configureMouse: (c, repeat, ev) => ev.altKey && ev.shiftKey ? { unit: 'rectangle' } : ev.altKey ? { addNew: true } : {},
        extraKeys: editorKeys(tab),
      });
      cm.__fx = foldMarkers(cm, foldFinder(mode));
      indentGuides(cm);
      applyWhitespace(cm);
      cm.__sticky = stickyLines(cm, tab);
      attachNav(cm, tab);
      let gen = cm.changeGeneration(true);
      cm.on('changes', () => { setDirty(tab, !cm.isClean(gen)); scheduleLint(tab); });
      let symT = null;
      cm.on('cursorActivity', () => {
        if (st.active !== tab) return;
        renderStatus();
        clearTimeout(symT);
        symT = setTimeout(() => {
          const s = symbolsAt(cm, tab.path);
          if (s.map(x => x.name).join() !== (tab.symbol || []).map(x => x.name).join()) { tab.symbol = s; renderCrumbs(); }
        }, 120);
      });
      setTimeout(() => runLint(tab), 300);
      // Open suggestions by themselves after two word characters (not in comments/strings).
      const markup = /php|html|xml|svg|twig|vue/.test(ext(tab.path));
      cm.on('inputRead', (c, ch) => {
        if (!set.autoComplete || c.state.completionActive || c.getOption('readOnly') || ch.origin !== '+input') return;
        const t = ch.text.join('');
        const cur = c.getCursor();
        const tok = c.getTokenAt(cur);
        if (/comment|string/.test(tok.type || '') && !(markup && t === '<')) return;
        if (t === '<' && markup) { c.showHint(); return; }
        if (!/^[\w$]$/.test(t)) return;
        const m = c.getLine(cur.line).slice(0, cur.ch).match(/[\w$-]+$/);
        if (m && m[0].length >= set.completeMin) c.showHint();
      });
      return {
        get: () => cm.getValue(),
        set: v => { cm.setValue(v); gen = cm.changeGeneration(true); },
        clean: () => { gen = cm.changeGeneration(true); },
        focus: () => cm.focus(),
        refresh: () => cm.refresh(),
        cursor: () => {
          const c = cm.getCursor();
          const n = cm.listSelections().length;
          const chars = n === 1 ? cm.getSelection().length : 0;
          return `Ln ${c.line + 1}, Col ${c.ch + 1}${n > 1 ? ` (${n} cursors)` : chars ? ` (${chars} selected)` : ''}`;
        },
        wrap: on => cm.setOption('lineWrapping', on),
        find: () => cm.execCommand('findPersistent'),
        cm,
      };
    }

    // Fallback: plain textarea with Tab + ⌘S.
    const ta = document.createElement('textarea');
    ta.className = 'fx-plain';
    ta.spellcheck = false;
    ta.value = text;
    ta.readOnly = readOnly;
    ta.wrap = st.wrap ? 'soft' : 'off';
    pane.appendChild(ta);
    let saved = text;
    ta.addEventListener('input', () => setDirty(tab, ta.value !== saved));
    ta.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); save(tab); }
      if (e.key === 'Tab') {
        e.preventDefault();
        const unit = indent.tabs ? '\t' : ' '.repeat(indent.size);
        ta.setRangeText(unit, ta.selectionStart, ta.selectionEnd, 'end');
        ta.dispatchEvent(new Event('input'));
      }
    });
    ta.addEventListener('keyup', () => { if (st.active === tab) renderStatus(); });
    ta.addEventListener('click', () => { if (st.active === tab) renderStatus(); });
    return {
      get: () => ta.value,
      set: v => { ta.value = v; saved = v; },
      clean: () => { saved = ta.value; },
      focus: () => ta.focus(),
      refresh: () => {},
      cursor: () => { const b = ta.value.slice(0, ta.selectionStart).split('\n'); return `Ln ${b.length}, Col ${b.pop().length + 1}`; },
      wrap: on => { ta.wrap = on ? 'soft' : 'off'; },
      find: () => {},
    };
  }

  function setDirty(tab, dirty) {
    if (tab.dirty === dirty) return;
    tab.dirty = dirty;
    tab.tabEl?.classList.toggle('dirty', dirty);
    const r = rowOf(tab.path);
    if (r) {
      r.querySelector('.fx-dirty-dot')?.remove();
      if (dirty) r.insertAdjacentHTML('beforeend', '<span class="fx-dirty-dot"></span>');
    }
    if (st.active === tab) renderStatus();
  }

  async function openFile(p, focus = true) {
    let tab = st.tabs.find(t => t.path === p);
    if (tab) { activate(tab, focus); return tab; }

    tab = { path: p, dirty: false, pane: document.createElement('div') };
    tab.pane.className = 'fx-pane';
    viewEl.appendChild(tab.pane);
    st.tabs.push(tab);
    // Settings → Tabs: past the limit, close the least recently used saved tab
    if (set.maxTabs && st.tabs.length > set.maxTabs) {
      const old = st.tabs.filter(t => t !== tab && !t.dirty && t !== st.active).sort((a, b) => (a.used || 0) - (b.used || 0))[0];
      if (old) closeTab(old, true);
    }
    tab.tabEl = document.createElement('div');
    tab.tabEl.className = 'fx-tab';
    tab.tabEl.setAttribute('role', 'tab');
    tabsEl.appendChild(tab.tabEl);
    updateTab(tab);
    tab.pane.innerHTML = skelCode();
    activate(tab, false);

    const [r] = await Promise.all([get('fm_read', { path: p }), loadCM()]);
    if (!st.tabs.includes(tab)) return null;          // closed while loading
    if (!r.ok) { closeTab(tab, true); toast(r.error, 'err'); return null; }
    fillTab(tab, r);
    if (st.active === tab) activate(tab, focus);
    persist();
    return tab;
  }

  function fillTab(tab, r) {
    Object.assign(tab, { kind: r.kind, hash: r.hash, size: r.size, mtime: r.mtime, writable: r.writable, svg: r.svg, mime: r.mime });
    tab.pane.innerHTML = '';
    tab.ed = null;
    tab.md = null;
    tab.pane.classList.remove('fx-md');
    delete tab.pane.dataset.md;
    if (r.kind === 'text') {
      if (isMd(tab.path)) setupMd(tab, r.content);
      else tab.ed = makeEditor(tab.pane, tab, r.content);
    } else if (r.kind === 'media') {
      const u = rawUrl(tab.path);
      const m = r.mime || '';
      const el = m.startsWith('image/') ? `<img class="fx-media" src="${u}" alt="">`
        : m.startsWith('video/') ? `<video class="fx-media" src="${u}" controls></video>`
        : m.startsWith('audio/') ? `<audio class="fx-media" src="${u}" controls></audio>`
        : `<iframe class="fx-media pdf" src="${u}"></iframe>`;
      tab.pane.innerHTML = `<div class="fx-info">${el}<div class="fx-info-meta">${esc(base(tab.path))} · ${fmtB(r.size)} · ${esc(fmtT(r.mtime))}</div></div>`;
      const img = tab.pane.querySelector('img');
      img?.addEventListener('load', () => {
        tab.dims = `${img.naturalWidth} × ${img.naturalHeight}`;
        if (st.active === tab) renderStatus();
      });
    } else {
      const why = {
        binary:   ['Binary file', 'This file is not text, so it can’t be edited here. You can download it or replace it by uploading a new version.'],
        large:    ['Too large to edit here', `Files over ${fmtB(st.info?.max_edit || 5242880)} open slowly in a browser editor. Download it, or use the terminal.`],
        encoding: ['Not UTF-8 text', 'This file uses another text encoding. Saving it from here could damage characters, so it opens read-only — download it to edit.'],
      }[r.kind] || ['Can’t open this file', ''];
      tab.pane.innerHTML = `<div class="fx-info"><div class="fx-empty-ic"><svg><use href="#i-file"/></svg></div>
        <div class="fx-info-t">${why[0]}</div><div class="fx-info-s">${why[1]}</div>
        <div class="fx-info-meta">${fmtB(r.size)} · ${esc(fmtT(r.mtime))}</div>
        <a class="fx-btn ink" href="${dlUrl(tab.path)}"><svg><use href="#i-download"/></svg>Download</a></div>`;
    }
  }

  function updateTab(tab) {
    const dir = parent(tab.path);
    tab.tabEl.title = tab.path;
    tab.tabEl.dataset.p = tab.path;
    tab.tabEl.innerHTML = fileIcon(base(tab.path), false)
      + `<span class="fx-tab-n">${esc(base(tab.path))}</span>`
      + (st.tabs.some(t => t !== tab && base(t.path) === base(tab.path)) && dir ? `<span class="fx-tab-dir">${esc(base(dir))}</span>` : '')
      + '<button class="fx-tab-x" title="Close"><svg><use href="#i-x"/></svg></button>';
    tab.tabEl.classList.toggle('dirty', !!tab.dirty);
  }

  function activate(tab, focus = true) {
    st.active = tab;
    if (tab) tab.used = Date.now();
    st.tabs.forEach(t => {
      t.pane.classList.toggle('active', t === tab);
      t.tabEl.classList.toggle('active', t === tab);
    });
    $('#fx-empty').style.display = tab ? 'none' : '';
    if (tab) {
      tab.tabEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      tab.ed?.refresh();
      if (focus) tab.ed?.focus();
    }
    renderChrome();
    $$('.fx-row.open-file', treeEl).forEach(r => r.classList.remove('open-file'));
    st.tabs.forEach(t => rowOf(t.path)?.classList.add('open-file'));
    persist();
  }

  async function closeTab(tab, force = false) {
    if (!force && tab.dirty) {
      const v = await dialog({
        title: 'Save changes?',
        text: `<b>${esc(tab.path)}</b> has unsaved changes.`,
        buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Don’t save', value: 'discard' }, { label: 'Save', value: 'save', cls: 'ink', focus: true }],
      });
      if (v === 'cancel' || v == null) return false;
      if (v === 'save' && !(await save(tab))) return false;
    }
    const i = st.tabs.indexOf(tab);
    if (i < 0) return true;
    st.tabs.splice(i, 1);
    st.closed = [tab.path, ...st.closed.filter(p => p !== tab.path)].slice(0, 20);
    tab.pane.remove();
    tab.tabEl.remove();
    rowOf(tab.path)?.classList.remove('open-file');
    rowOf(tab.path)?.querySelector('.fx-dirty-dot')?.remove();
    st.tabs.forEach(updateTab);
    if (st.active === tab) activate(st.tabs[i] || st.tabs[i - 1] || null, false);
    persist();
    return true;
  }

  tabsEl.addEventListener('click', e => {
    const el = e.target.closest('.fx-tab');
    if (!el) return;
    const tab = st.tabs.find(t => t.tabEl === el);
    if (e.target.closest('.fx-tab-x')) closeTab(tab);
    else { activate(tab); reveal(tab.path); }
  });
  tabsEl.addEventListener('auxclick', e => {
    if (e.button !== 1) return;
    const tab = st.tabs.find(t => t.tabEl === e.target.closest('.fx-tab'));
    if (tab) closeTab(tab);
  });

  // ── Save ─────────────────────────────────────────────────────────────
  /**
   * Settings → On save: strip trailing spaces (not on the cursor's line, not
   * in Markdown where two spaces mean a line break), drop blank lines at the
   * end, end with exactly one newline. Done in the editor, so ⌘Z undoes it.
   */
  function beforeSave(tab) {
    const cm = tab.ed?.cm;
    if (!cm || !(set.trimTrailing || set.trimEofBlank || set.finalNewline)) return;
    const Pos = CodeMirror.Pos;
    cm.operation(() => {
      if (set.trimTrailing && !/^(md|markdown)$/.test(ext(tab.path))) {
        const curLines = new Set(cm.listSelections().map(s => s.head.line));
        for (let n = cm.lastLine(); n >= 0; n--) {
          if (curLines.has(n)) continue;
          const t = cm.getLine(n);
          const m = t.match(/[ \t]+$/);
          if (m) cm.replaceRange('', Pos(n, t.length - m[0].length), Pos(n, t.length), '+trim');
        }
      }
      if (set.trimEofBlank) {
        let last = cm.lastLine();
        while (last > 0 && !cm.getLine(last).trim() && !cm.getLine(last - 1).trim()) last--;
        if (last < cm.lastLine()) cm.replaceRange('', Pos(last, cm.getLine(last).length), Pos(cm.lastLine(), cm.getLine(cm.lastLine()).length), '+trim');
      }
      if (set.finalNewline && cm.getLine(cm.lastLine()) !== '' && cm.getValue() !== '') {
        cm.replaceRange('\n', Pos(cm.lastLine(), cm.getLine(cm.lastLine()).length), null, '+trim');
      }
    });
  }

  async function save(tab = st.active, force = false) {
    if (!tab?.ed || tab.kind !== 'text') return false;
    if (!tab.writable) { status('This file is read-only — change its permissions first', 'err'); return false; }
    if (!force) beforeSave(tab);
    const content = tab.ed.get();
    status('Saving…');
    const r = await call('fm_save', { path: tab.path, content, hash: tab.hash || '', force });
    symCache.clear();                       // the server re-indexed this file
    if (!r.ok) { status(r.error, 'err'); toast(r.error, 'err'); return false; }

    if (r.conflict) {
      const v = await dialog({
        title: 'File changed on disk',
        text: `<b>${esc(tab.path)}</b> was changed outside this editor since you opened it (by another editor, a plugin update, Git…).`,
        buttons: [{ label: 'Cancel', value: null }, { label: 'Load theirs', value: 'reload' }, { label: 'Overwrite with mine', value: 'mine', cls: 'red' }],
      });
      if (v === 'mine') return save(tab, true);
      if (v === 'reload') await reload(tab);
      status('Not saved', 'warn');
      return false;
    }
    if (r.lint) {
      const v = await dialog({
        title: 'PHP syntax error',
        text: 'Saving this would break the page that uses this file (often the whole site shows a critical error).',
        pre: r.lint,
        buttons: [{ label: 'Save anyway', value: 'force', cls: 'red' }, { label: 'Go to line', value: 'goto', cls: 'ink', focus: true }],
      });
      if (v === 'force') return save(tab, true);
      const ln = +(r.lint.match(/line (\d+)/) || [])[1];
      if (ln && tab.ed.cm) { tab.ed.cm.setCursor(ln - 1, 0); tab.ed.cm.scrollIntoView(null, 120); }
      tab.ed.focus();
      status(`Not saved — syntax error${ln ? ` on line ${ln}` : ''}`, 'err');
      return false;
    }

    // The editor may have changed while the request was in flight.
    Object.assign(tab, { hash: r.hash, size: r.size, mtime: r.mtime });
    if (tab.ed.get() === content) { tab.ed.clean(); setDirty(tab, false); }
    const it = itemOf(tab.path);
    if (it) Object.assign(it, { size: r.size, mtime: r.mtime });
    status(`Saved ${base(tab.path)}`, 'ok');
    return true;
  }

  async function reload(tab) {
    const r = await get('fm_read', { path: tab.path });
    if (!r.ok) { toast(r.error, 'err'); return; }
    if (tab.ed && r.kind === 'text') {
      Object.assign(tab, { hash: r.hash, size: r.size, mtime: r.mtime, writable: r.writable });
      tab.ed.set(r.content);
      setDirty(tab, false);
    } else fillTab(tab, r);
    renderStatus();
  }

  // ── Breadcrumbs + status bar ─────────────────────────────────────────
  let msgTimer = null;
  function status(msg, kind = '') {
    const el = $('.fx-st-msg', root);
    if (!el) { if (kind === 'err') toast(msg, 'err'); return; }
    el.textContent = msg;
    el.className = `fx-st-msg ${kind}`;
    el.title = msg;
    clearTimeout(msgTimer);
    if (kind === 'ok') msgTimer = setTimeout(() => { el.textContent = ''; }, 4000);
  }

  function renderChrome() {
    const t = st.active;
    if (t?.ed?.cm && !t.symbol) t.symbol = symbolsAt(t.ed.cm, t.path);
    renderCrumbs(); renderStatus(); renderProbs(); renderMdModes();
  }

  /** Navigation bar: site › folders › file › class › function at the cursor. */
  function renderCrumbs() {
    const tab = st.active;
    const el = $('#fx-crumbs');
    const sep = '<svg class="fx-crumb-sep"><use href="#i-chevr"/></svg>';
    let h = `<span class="fx-crumb site" data-p="" title="${esc(st.info?.root || st.site)} — click for its files, double-click to show in the tree"><i></i>${esc(st.site || 'Files')}</span>`;
    if (tab) {
      const parts = tab.path.split('/');
      h += parts.map((n, i) => {
        const last = i === parts.length - 1;
        return sep + `<span class="fx-crumb ${last ? 'file' : ''}" data-p="${esc(parts.slice(0, i + 1).join('/'))}">${last ? fileIcon(n, false) : ''}${esc(n)}</span>`;
      }).join('');
      h += (tab.symbol || []).map(s => sep + `<span class="fx-crumb sym" data-line="${s.line}" title="Outline of this file">`
        + `<b class="fx-sym ${s.kind}">${s.kind === 'class' ? 'C' : s.kind === 'head' ? '#' : 'ƒ'}</b>${esc(s.name)}${s.kind === 'fn' ? '()' : ''}</span>`).join('');
      if (tab.writable === false) h += '<span class="fx-badge">read-only</span>';
    }
    el.innerHTML = h;
  }
  $('#fx-crumbs').addEventListener('click', e => {
    const c = e.target.closest('.fx-crumb');
    if (!c) return;
    if (cp.anchor === c && !cpop.hidden) { closeCrumbPop(); return; }       // click again: close
    if (c.dataset.line) { crumbOutline(c); return; }
    const p = c.dataset.p || '';
    const isFile = c.classList.contains('file');
    // the open file: what is defined at its top level (functions, classes, constants), like PhpStorm
    if (isFile && st.active?.path === p && st.active.ed?.cm && OUTLINE_EXT.test(ext(p))) { crumbOutline(c, true); return; }
    // a folder lists itself (the next part highlighted); other files list their folder
    const next = c.nextElementSibling?.nextElementSibling?.dataset?.p || '';
    crumbDir(c, isFile ? parent(p) : p, isFile ? p : next);
  });
  // double-click a folder or file: show it in the file tree
  $('#fx-crumbs').addEventListener('dblclick', e => {
    const c = e.target.closest('.fx-crumb');
    if (!c || c.dataset.line) return;
    closeCrumbPop();
    if (c.dataset.p) reveal(c.dataset.p); else treeEl.scrollTop = 0;
  });
  // Click a part of the navigation bar: a list of what's inside it (like an
  // IDE's navigation bar). Folders open in place, files open in the editor,
  // a class / function shows the file's outline.
  const cpop = document.createElement('div');
  cpop.className = 'fx-cpop';
  cpop.hidden = true;
  cpop.setAttribute('role', 'listbox');
  root.appendChild(cpop);
  const cp = { mode: 'dir', dir: '', rows: [], on: 0, q: '', anchor: null, mark: '' };
  function closeCrumbPop() { cpop.hidden = true; cp.anchor?.classList.remove('on'); cp.anchor = null; }

  async function crumbDir(anchor, dir, mark = '') {
    Object.assign(cp, { mode: 'dir', dir, mark, q: '', on: 0, anchor });
    cpop.innerHTML = '<div class="fx-cpop-load">' + skelTree(0, 5) + '</div>';
    showCrumbPop();
    const d = await loadDir(dir);
    if (cp.anchor !== anchor || cp.dir !== dir) return;
    if (!d) { cpop.innerHTML = '<div class="fx-fr-none">Could not open this folder</div>'; return; }
    cp.rows = d.items
      .filter(it => set.hidden || !it.name.startsWith('.'))
      .map(it => ({ name: it.name, dir: it.dir, path: join(dir, it.name) }));
    cp.on = Math.max(0, cp.rows.findIndex(r => r.path === mark));
    renderCrumbPop();
  }
  /** The file's outline; $top: only what is at the top level (the file part of the bar). */
  function crumbOutline(anchor, top = false) {
    const tab = st.active, cm = tab?.ed?.cm;
    if (!cm) return;
    const cur = (tab.symbol || []).map(s => s.line);
    const rows = outline(cm, tab.path).filter(r => !top || r.depth === 0);
    Object.assign(cp, { mode: 'sym', q: '', anchor, rows });
    const want = top ? cur[0] : cur[cur.length - 1];
    cp.on = Math.max(0, rows.findIndex(r => r.line === want));
    showCrumbPop();
    renderCrumbPop();
  }
  function showCrumbPop() {
    $$('.fx-crumb.on', root).forEach(c => c.classList.remove('on'));
    cp.anchor?.classList.add('on');
    cpop.hidden = false;
    placeCrumbPop();
  }
  function placeCrumbPop() {
    if (!cp.anchor) return;
    const fr = root.getBoundingClientRect(), r = cp.anchor.getBoundingClientRect();
    cpop.style.left = Math.max(8, Math.min(r.left - fr.left - 4, fr.width - cpop.offsetWidth - 8)) + 'px';
    cpop.style.top = (r.bottom - fr.top + 4) + 'px';
  }
  function cpVisible() {
    const q = cp.q.toLowerCase();
    return cp.rows.map((r, i) => ({ r, i })).filter(x => !q || x.r.name.toLowerCase().includes(q));
  }
  function renderCrumbPop() {
    const list = cpVisible();
    if (!list.some(x => x.i === cp.on) && list.length) cp.on = list[0].i;
    const head = cp.mode === 'dir'
      ? `<div class="fx-cpop-hd">${cp.dir ? `<button class="fx-cpop-up" data-up title="Up one folder (←)"><svg><use href="#i-chevl"/></svg></button>` : ''}<span>${esc(cp.dir ? base(cp.dir) : st.site)}</span>${cp.q ? `<em>${esc(cp.q)}</em>` : ''}</div>`
      : (cp.q ? `<div class="fx-cpop-hd"><span>Outline</span><em>${esc(cp.q)}</em></div>` : '');
    const rows = list.map(({ r, i }) => cp.mode === 'dir'
      ? `<div class="fx-cpop-r ${i === cp.on ? 'on' : ''} ${r.dir && DEP_DIRS.has(r.name) ? 'dep' : ''} ${r.path === cp.mark ? 'cur' : ''}" data-i="${i}" role="option">${fileIcon(r.name, r.dir)}<span class="fx-cpop-n">${esc(r.name)}</span>${r.dir ? '<svg class="fx-cpop-in"><use href="#i-chevr"/></svg>' : ''}</div>`
      : `<div class="fx-cpop-r ${i === cp.on ? 'on' : ''}" data-i="${i}" role="option" style="--d:${r.depth}"><b class="fx-sym ${r.kind}">${r.kind === 'class' ? 'C' : r.kind === 'head' ? '#' : r.kind === 'var' ? 'V' : 'ƒ'}</b><span class="fx-cpop-n">${esc(r.name)}${r.kind === 'fn' ? '()' : ''}</span><small>${r.line + 1}</small></div>`).join('');
    cpop.innerHTML = head + `<div class="fx-cpop-list">${rows || `<div class="fx-fr-none">${cp.q ? 'No matches' : cp.mode === 'dir' ? 'Empty folder' : 'Nothing defined at the top of this file'}</div>`}</div>`;
    $('.fx-cpop-r.on', cpop)?.scrollIntoView({ block: 'nearest' });
    placeCrumbPop();
  }
  function pickCrumbRow(i, into = false) {
    const r = cp.rows[i];
    if (!r) return;
    if (cp.mode === 'sym') {
      const cm = st.active?.ed?.cm;
      closeCrumbPop();
      if (cm) { pushNav(); cm.setCursor(r.line, cm.getLine(r.line).search(/\S|$/)); cm.scrollIntoView(null, 120); cm.focus(); }
      return;
    }
    if (r.dir) { crumbDir(cp.anchor, r.path); return; }
    if (into) return;
    closeCrumbPop();
    openFile(r.path);
  }
  cpop.addEventListener('mousedown', e => e.preventDefault());       // keep the keyboard focus where it is
  cpop.addEventListener('click', e => {
    if (e.target.closest('[data-up]')) { crumbDir(cp.anchor, parent(cp.dir), cp.dir); return; }
    const r = e.target.closest('[data-i]');
    if (r) pickCrumbRow(+r.dataset.i);
  });
  cpop.addEventListener('mousemove', e => {
    const r = e.target.closest('[data-i]');
    if (r && +r.dataset.i !== cp.on) { cp.on = +r.dataset.i; $$('.fx-cpop-r', cpop).forEach(x => x.classList.toggle('on', x === r)); }
  });
  document.addEventListener('mousedown', e => {
    if (!cpop.hidden && !cpop.contains(e.target) && !e.target.closest('.fx-crumb')) closeCrumbPop();
  }, true);
  document.addEventListener('keydown', e => {
    if (cpop.hidden) return;
    const list = cpVisible().map(x => x.i);
    const at = list.indexOf(cp.on);
    const k = e.key;
    let used = true;
    if (k === 'Escape') { if (cp.q) { cp.q = ''; renderCrumbPop(); } else closeCrumbPop(); }
    else if (k === 'ArrowDown' || k === 'ArrowUp') { cp.on = list[Math.max(0, Math.min(list.length - 1, at + (k === 'ArrowDown' ? 1 : -1)))] ?? cp.on; renderCrumbPop(); }
    else if (k === 'Enter') pickCrumbRow(cp.on);
    else if (k === 'ArrowRight' && cp.mode === 'dir') pickCrumbRow(cp.on, true);
    else if (k === 'ArrowLeft' && cp.mode === 'dir' && cp.dir) crumbDir(cp.anchor, parent(cp.dir), cp.dir);
    else if (k === 'Backspace' && cp.q) { cp.q = cp.q.slice(0, -1); renderCrumbPop(); }
    else if (k.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) { cp.q += k; renderCrumbPop(); }   // type to filter
    else used = false;
    if (used) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  window.addEventListener('resize', closeCrumbPop);

  const OUTLINE_EXT = /^(php|phtml|inc|js|mjs|cjs|jsx|ts|tsx|vue|md|markdown)$/;
  // constants / variables: top-level `const X =` (JS), `const X =` / define('X') (PHP), class constants
  const VAR_DECL = [
    /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=/,
    /^(?:(?:public|protected|private|final)\s+)*const\s+(?:\w+\s+)?([A-Za-z_]\w*)\s*=/,
    /^define\s*\(\s*['"]([A-Za-z_]\w*)['"]/,
  ];
  /** Classes, functions and constants of a file (or Markdown headings), nested by indentation. */
  function outline(cm, path) {
    const e = ext(path), out = [];
    const n = Math.min(cm.lineCount(), 20000);
    if (e === 'md' || e === 'markdown') {
      for (let i = 0; i < n; i++) { const m = cm.getLine(i).match(/^(#{1,6})\s+(.+)/); if (m) out.push({ name: m[2].trim().slice(0, 80), line: i, kind: 'head', depth: m[1].length - 1 }); }
      return out;
    }
    if (!/^(php|phtml|inc|js|mjs|cjs|jsx|ts|tsx|vue)$/.test(e)) return out;
    const tabSize = cm.getOption('tabSize');
    const stack = [];        // [indent, kind]
    let inDoc = false;
    for (let i = 0; i < n && out.length < 2000; i++) {
      const t = cm.getLine(i), tt = t.trim();
      if (inDoc) { if (tt.includes('*/')) inDoc = false; continue; }
      if (tt.startsWith('/*')) { inDoc = !tt.includes('*/'); continue; }
      if (!tt || tt.startsWith('*') || tt.startsWith('//') || tt.startsWith('#')) continue;
      const ind = indentCols(t, tabSize);
      let found = false;
      for (const [re, kind, k] of DECL.map((d, k) => [...d, k])) {
        const m = t.match(re);
        if (!m || SYM_SKIP.test(m[1])) continue;
        if (k === 3 && (/\bfunction\b|=>/.test(t) || !stack.length || stack[stack.length - 1][1] !== 'class')) break;   // calls, not methods
        if (k === 2 && ind > 0 && !stack.length) break;
        while (stack.length && stack[stack.length - 1][0] >= ind) stack.pop();
        out.push({ name: m[1], line: i, kind, depth: stack.length });
        stack.push([ind, kind]);
        found = true;
        break;
      }
      if (found) continue;
      // a constant / variable: at the top level, or a constant right inside a class
      const m = VAR_DECL.map(re => tt.match(re)).find(Boolean);
      if (!m) continue;
      let d = stack.length;                       // its parent: the last open block indented less
      while (d && stack[d - 1][0] >= ind) d--;
      const inClass = d && stack[d - 1][1] === 'class';
      if (ind > 0 && !inClass) continue;
      if (inClass && !/\bconst\b/.test(tt)) continue;
      stack.length = d;
      out.push({ name: m[1], line: i, kind: 'var', depth: d });
    }
    return out;
  }

  function renderStatus() {
    const el = $('#fx-status');
    const tab = st.active;
    const keep = $('.fx-st-msg', el);
    const msg = keep ? [keep.textContent, keep.className] : ['', 'fx-st-msg'];
    // Information only, like an IDE: message on the left; file facts on the
    // right (language, position, indentation are clickable pickers).
    const bits = [`<span class="${msg[1]}">${esc(msg[0])}</span>`];
    gitCheck();
    if (git.info) bits.push(gitChip(git.info));
    if (idx.site === st.site && idx.running && !idx.done) {
      bits.push(`<span class="fx-st fx-st-idx" title="Building the code index for ⌘-click and hover docs — they work for indexed files already">Indexing… ${idx.pending ? idx.pending + ' files' : ''}</span>`);
    } else if (idx.site === st.site && idx.error) {
      bits.push(`<span class="fx-st warn" title="${esc(idx.error)}">Code index off</span>`);
    }
    const run = tm.list.filter(s => s.job).length;
    if (run) bits.push(`<button class="fx-st run" data-k="term" title="Show the terminal">${run} running</button>`);
    if (tab?.kind === 'text' && tab.ed) {
      const cmOn = !!tab.ed.cm;
      const sb = (k, label, title) => cmOn ? `<button class="fx-st" data-k="${k}" title="${esc(title)}">${label}</button>` : `<span class="fx-st">${label}</span>`;
      if (tab.writable === false) bits.push('<span class="fx-st" title="Read-only — change its permissions to edit"><svg><use href="#i-lock"/></svg></span>');
      bits.push(sb('goto', tab.ed.cursor().replace(/^Ln (\d+), Col (\d+)/, '$1:$2'), `Line:column — go to line (${keyOf('Go to line…')})`),
        `<span class="fx-st">${tab.eol}</span>`,
        '<span class="fx-st">UTF-8</span>',
        sb('indent', tab.indent?.tabs ? 'Tab' : `${tab.indent?.size || 4} spaces`, 'Indentation'),
        sb('lang', esc((tab.lang || langOf(tab.path))[1]), 'Language mode'),
        `<span class="fx-st">${fmtB(tab.size)}</span>`);
      if (tab.svg) bits.push('<button class="fx-st" data-k="svg" title="Show the SVG as an image">Preview</button>');
      if (tab.dirty && tab.writable) bits.push(`<button class="fx-btn ink fx-st-save" data-k="save">Save <span>${MOD}S</span></button>`);
    } else if (tab?.kind) {
      bits.push(`<span class="fx-st">${esc(tab.mime || tab.kind)}</span>`, `<span class="fx-st">${fmtB(tab.size)}</span>`);
      if (tab.dims) bits.push(`<span class="fx-st">${tab.dims}</span>`);
    }
    el.innerHTML = bits.join('');
  }

  $('#fx-status').addEventListener('click', e => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    const tab = st.active;
    if (k === 'git') { gitPop.open ? gitClose() : gitOpen(e.target.closest('[data-k]').getBoundingClientRect()); return; }
    if (!k || !tab) return;
    if (k === 'save') save(tab);
    if (k === 'find') tab.ed?.find();
    if (k === 'fold' || k === 'unfold') {
      const cm = tab.ed?.cm;
      if (cm) { cm.operation(() => cm.execCommand(k === 'fold' ? 'foldAll' : 'unfoldAll')); cm.focus(); }
    }
    if (k === 'wrap') toggleWrap();
    if (k === 'goto') { tab.ed?.cm?.focus(); tab.ed?.cm?.execCommand('jumpToLine'); }
    if (k === 'cmds') openCmds();
    if (k === 'term') showTerm(true);
    const at = e.target.closest('[data-k]').getBoundingClientRect();
    if (k === 'indent') indentMenu(at.left, at.top);
    if (k === 'lang') langMenu(at.left, at.top);
    if (k === 'svg') {
      dialog({ title: base(tab.path), html: `<img class="fx-media" style="max-height:50vh;display:block;margin:0 auto" src="${rawUrl(tab.path)}" alt="">`,
        buttons: [{ label: 'Close', value: null, cls: 'ink', focus: true }] });
    }
  });

  // ═════════════════════════════════════════════════════════════════════
  //  GIT BRANCH — status bar chip + switcher (api.php git_* → GitRepo)
  //  The repo is the one around the terminal's folder (while the terminal
  //  shows), else around the open file. Refreshed when that folder changes,
  //  after each terminal command and when the window comes back.
  // ═════════════════════════════════════════════════════════════════════
  const gitEl = $('#fx-git');
  function gitWhere() {
    if (git.pin != null && glShown()) return git.pin;     // the Git log keeps its repo
    if (tm.cur && tmShown()) return tm.cur.cwd || '';
    if (st.active?.path) return parent(st.active.path);
    return tm.cur?.cwd || '';
  }
  /** Look the repo up again if the folder changed (cheap; called from renderStatus). */
  function gitCheck(force = false) {
    if (!st.site) return;
    const where = gitWhere();
    if (git.site !== st.site) { git.info = null; git.site = st.site; git.where = null; git.pin = null; }
    if (!force && where === git.where) return;
    git.where = where;
    clearTimeout(git.timer);
    git.timer = setTimeout(gitLoad, force ? 0 : 150);
  }
  async function gitLoad() {
    const site = st.site, my = ++git.seq;
    const r = await get('git_status', { cwd: git.where || '' });
    if (my !== git.seq || site !== st.site) return;
    const prev = git.info;
    git.info = r.ok && r.repo != null ? r : null;
    git.at = Date.now();
    // switched / pulled / committed elsewhere (the terminal): the files changed on disk
    const moved = prev && git.info && prev.repo === git.info.repo && (prev.branch !== git.info.branch || prev.oid !== git.info.oid);
    if (moved && !git.busy && !git.synced) gitAfterSwitch();
    git.synced = false;
    if (glShown()) glSync(moved);
    renderStatus();
    if (gitPop.open) gitRender();
  }
  function gitChip(g) {
    const where = g.repo ? g.repo : `${st.site} (site folder)`;
    const tip = [`Git repository: ${where}`,
      g.detached ? `Detached HEAD at ${g.branch}` : `Branch: ${g.branch}${g.upstream ? ` → ${g.upstream}` : ' (not pushed yet)'}`,
      g.ahead || g.behind ? `${g.ahead} to push, ${g.behind} to pull` : '',
      g.changes ? `${g.changes} changed file${g.changes > 1 ? 's' : ''}` : 'No changes',
      'Click to switch branch'].filter(Boolean).join('\n');
    return `<button class="fx-st fx-st-git ${gitPop.open ? 'on' : ''}" data-k="git" title="${esc(tip)}"><svg><use href="#i-branch"/></svg>`
      + `<span>${esc(g.branch || '?')}</span>${g.changes ? '<i class="fx-git-dot"></i>' : ''}`
      + `${g.ahead ? `<em>↑${g.ahead}</em>` : ''}${g.behind ? `<em>↓${g.behind}</em>` : ''}</button>`;
  }

  function gitOpen(at) {
    gitPop.open = true;
    gitPop.q = '';
    gitEl.hidden = false;
    gitEl.innerHTML = `<div class="fx-git-in"><svg><use href="#i-search"/></svg><input type="text" placeholder="Search branches" autocomplete="off" spellcheck="false" aria-label="Search branches"></div><div class="fx-git-list" role="menu"></div>`;
    gitRender();
    const fr = root.getBoundingClientRect();
    gitEl.style.left = Math.max(8, Math.min(at.left - fr.left, fr.width - gitEl.offsetWidth - 8)) + 'px';
    gitEl.style.bottom = Math.max(8, fr.bottom - at.top + 6) + 'px';
    $('input', gitEl).focus();
    renderStatus();
    gitCheck(true);                      // fresh branch list (e.g. made in the terminal)
  }
  function gitClose() {
    if (!gitPop.open) return;
    gitPop.open = false;
    gitEl.hidden = true;
    gitEl.innerHTML = '';
    renderStatus();
  }
  function gitRender() {
    const list = $('.fx-git-list', gitEl);
    const g = git.info;
    if (!list) return;
    if (!g) { list.innerHTML = '<div class="fx-git-empty">No Git repository here</div>'; return; }
    const q = gitPop.q.toLowerCase();
    const hit = s => !q || s.toLowerCase().includes(q);
    const act = (k, ic, label) => hit(label) ? `<button class="fx-mi" data-g="${k}"><svg><use href="#i-${ic}"/></svg>${label}</button>` : '';
    const h = [act('new', 'plus', 'New branch…'), act('fetch', 'refresh', 'Fetch from remote'), act('log', 'branch', 'Show Git log')].filter(Boolean);
    if (h.length) h.push('<div class="fx-mdiv"></div>');
    const loc = g.local.filter(b => hit(b.name));
    if (loc.length) {
      h.push('<div class="fx-git-h">Local</div>');
      for (const b of loc) {
        const track = b.track && b.track !== 'gone' ? b.track.replace(/ahead (\d+)/, '↑$1').replace(/behind (\d+)/, '↓$1').replace(', ', ' ') : '';
        h.push(`<button class="fx-mi fx-git-b ${b.current ? 'cur' : ''}" data-g="sw" data-b="${esc(b.name)}" title="${b.current ? 'Current branch' : `Switch to ${esc(b.name)}`}">`
          + `<svg><use href="#i-${b.current ? 'star-fill' : 'branch'}"/></svg><span class="fx-git-n">${esc(b.name)}</span>`
          + `<span class="fx-mi-k">${esc(b.track === 'gone' ? `${b.upstream} (gone)` : b.upstream)}${track ? ' ' + esc(track) : ''}</span></button>`);
      }
    }
    const byRemote = new Map();
    for (const b of g.remote) if (hit(b.full)) (byRemote.get(b.remote) || byRemote.set(b.remote, []).get(b.remote)).push(b);
    for (const [rm, bs] of byRemote) {
      h.push(`<div class="fx-git-h">Remote · ${esc(rm)}</div>`);
      for (const b of bs) {
        const isUp = g.upstream === b.full;
        h.push(`<button class="fx-mi fx-git-b" data-g="swr" data-b="${esc(b.full)}" title="Check out ${esc(b.full)} as a local branch">`
          + `<svg><use href="#i-${isUp ? 'star' : 'branch'}"/></svg><span class="fx-git-n">${esc(b.name)}</span><span class="fx-mi-k">${esc(b.full)}</span></button>`);
      }
    }
    if (!loc.length && !byRemote.size && q) h.push(`<div class="fx-git-empty">No branch matches “${esc(gitPop.q)}”</div>`);
    list.innerHTML = h.join('');
  }

  gitEl.addEventListener('input', e => { gitPop.q = e.target.value.trim(); gitRender(); });
  gitEl.addEventListener('keydown', e => {
    e.stopPropagation();
    const items = $$('.fx-mi', gitEl);
    const i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); gitClose(); $('[data-k="git"]', root)?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items[Math.min(items.length - 1, i + 1)]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); (i <= 0 ? $('input', gitEl) : items[i - 1]).focus(); }
    else if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
      e.preventDefault();
      ($('.fx-git-b:not(.cur)', gitEl) || items[0])?.click();
    }
  });
  gitEl.addEventListener('click', e => {
    const b = e.target.closest('[data-g]');
    if (!b) return;
    const k = b.dataset.g;
    if (k === 'sw' && b.classList.contains('cur')) { gitClose(); return; }
    gitClose();
    if (k === 'new') gitNew();
    if (k === 'fetch') gitFetch();
    if (k === 'log') showGitLog(true);
    if (k === 'sw' || k === 'swr') gitSwitch(b.dataset.b, k === 'swr');
  });
  document.addEventListener('mousedown', e => {
    if (gitPop.open && !gitEl.contains(e.target) && !e.target.closest('[data-k="git"]')) gitClose();
  });

  /** Unsaved tabs would be left with the other branch's text: save them first. */
  async function gitSaveFirst(what) {
    const dirty = st.tabs.filter(t => t.dirty);
    if (!dirty.length) return true;
    const v = await dialog({
      title: 'Unsaved changes',
      text: `Save ${dirty.length === 1 ? `<b>${esc(dirty[0].path)}</b>` : `${dirty.length} files`} before ${what}?`,
      buttons: [{ label: 'Cancel', value: null }, { label: 'Save and continue', value: 'save', cls: 'ink', focus: true }],
    });
    if (v !== 'save') return false;
    for (const t of dirty) if (!(await save(t))) return false;
    return true;
  }
  async function gitFail(title, err) {
    status(title, 'err');
    await dialog({ title, pre: err || 'git failed', buttons: [{ label: 'OK', value: null, cls: 'ink', focus: true }] });
  }
  /** The files on disk changed: reload the tree and every open file. */
  async function gitAfterSwitch() {
    await refreshDir('');
    const gone = [];
    for (const t of [...st.tabs]) {
      if (t.dirty) continue;
      const r = await get('fm_read', { path: t.path });
      if (!r.ok) { gone.push(t.path); continue; }
      if (r.hash !== t.hash || r.kind !== t.kind) await reload(t);
    }
    if (gone.length) toast(`Not on this branch: ${gone.slice(0, 3).join(', ')}${gone.length > 3 ? ` +${gone.length - 3}` : ''}`, 'err');
    symCache.clear();
    indexSite();
  }
  async function gitSwitch(branch, remote) {
    const g = git.info;
    if (!g || git.busy) return;
    if (!(await gitSaveFirst(`switching to ${branch}`))) return;
    git.busy = true;
    status(`Switching to ${branch}…`);
    const r = await call('git_switch', { repo: g.repo, branch, remote: remote ? '1' : '' });
    git.busy = false;
    if (!r.ok) { await gitFail(`Could not switch to ${branch}`, r.error); return; }
    await gitAfterSwitch();
    status(`On branch ${remote ? branch.slice(branch.indexOf('/') + 1) : branch}`, 'ok');
    git.synced = true;                   // files already reloaded
    gitCheck(true);
  }
  async function gitNew(from = '') {
    const g = git.info;
    if (!g || git.busy) return;
    if (from && !(await gitSaveFirst('switching branches'))) return;
    const name = await dialog({
      title: 'New branch',
      text: from ? `From commit <b>${esc(from.slice(0, 10))}</b> in ${esc(g.repo || st.site)}.`
        : `From <b>${esc(g.branch)}</b> in ${esc(g.repo || st.site)}. Your changes come along.`,
      input: '',
      buttons: [{ label: 'Cancel', value: null }, { label: 'Create and switch', value: 'input', cls: 'ink' }],
    });
    if (!name) return;
    git.busy = true;
    const r = await call('git_new', { repo: g.repo, name, from });
    git.busy = false;
    if (!r.ok) { await gitFail('Could not create the branch', r.error); return; }
    if (from) { await gitAfterSwitch(); git.synced = true; }
    status(`On new branch ${name}`, 'ok');
    gitCheck(true);
  }
  async function gitFetch() {
    const g = git.info;
    if (!g || git.busy) return;
    git.busy = true;
    status('Fetching…');
    const r = await call('git_fetch', { repo: g.repo });
    git.busy = false;
    if (!r.ok) { await gitFail('Fetch failed', r.error); return; }
    status('Fetched', 'ok');
    gitCheck(true);
    if (glShown()) { glRenderTree(); glReload(); }
  }
  window.addEventListener('focus', () => {
    if (root.classList.contains('open') && Date.now() - git.at > 4000) gitCheck(true);
  });

  // ═════════════════════════════════════════════════════════════════════
  //  GIT LOG — tool window (⌘9), like an IDE's: branches and tags on the
  //  left, commits with a graph in the middle (filters: text / hash, branch,
  //  user, date, path), the selected commit's files and details on the right.
  //  It shares the bottom area with the terminal (one at a time) and keeps
  //  the repo the status bar showed when it was opened.
  // ═════════════════════════════════════════════════════════════════════
  const glEl = $('#fx-gl'), glList = $('#fx-gl-list'), glTree = $('#fx-gl-tree'), glDet = $('#fx-gl-det');
  const gl = {
    repo: undefined, commits: [], byH: new Map(), more: false, loading: false, seq: 0, lanes: [], maxLanes: 1,
    sel: '', detSeq: 0, tags: [], authors: [], me: '', rq: '', closed: new Set(['tags']),
    f: { refs: [], refLabel: '', q: '', regex: false, case: false, author: '', authorLabel: '', since: 0, path: '' },
  };
  const glShown = () => !glEl.hidden;
  if (!IS_MAC) $('#fx-gl-btn').dataset.tip = 'Git (Alt+9)';

  function showGitLog(on = true) {
    if (on === glShown()) { if (on) glList.focus(); return; }
    if (on) {
      // keep the status bar's repo while the log is open (else the open file's)
      git.pin = git.info ? git.where : (st.active?.path ? parent(st.active.path) : gitWhere());
      if (tmShown()) showTerm(false, false);
    } else git.pin = null;
    glEl.hidden = !on;
    const b = $('#fx-gl-btn');
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    st.tabs.forEach(t => t.ed?.refresh());
    if (on) {
      glEl.style.height = gl.h + 'px';
      gl.repo = undefined;                  // load once the status arrives
      gitCheck(true);
      glList.focus();
    } else st.active?.ed?.focus();
    renderStatus();
  }
  /** Called after every status load while the log shows. */
  function glSync(moved) {
    const repo = git.info ? git.info.repo : null;
    $('#fx-gl-repo').textContent = repo == null ? '' : (repo || st.site);
    if (repo !== gl.repo) {
      gl.repo = repo;
      gl.f.refs = []; gl.f.refLabel = ''; gl.f.path = ''; gl.sel = '';
      glDet.innerHTML = '';
      if (repo == null) {
        glTree.innerHTML = '';
        glList.innerHTML = '<div class="fx-gl-empty">No Git repository here. Open a file or a terminal inside a repository, then open Git again.</div>';
        glDetEmpty();
        return;
      }
      glReload();
      return;
    }
    glRenderTree();
    if (moved) glReload();
  }

  // ── commits ──────────────────────────────────────────────────────────
  function glReload() {
    gl.seq++;
    if (!git.info) { glList.innerHTML = '<div class="fx-gl-empty">No Git repository here. Open a file or a terminal inside a repository, then open Git again.</div>'; return; }
    Object.assign(gl, { commits: [], byH: new Map(), more: true, loading: false, lanes: [], maxLanes: 1 });
    glList.scrollTop = 0;
    glList.innerHTML = '<div class="fx-gl-empty"><span class="spin"></span></div>';
    glRenderFilters();
    if (!gl.sel) glDetEmpty();
    glMore();
  }
  async function glMore() {
    if (gl.loading || !gl.more || !git.info) return;
    gl.loading = true;
    const my = gl.seq, f = gl.f;
    const r = await get('git_log', {
      repo: git.info.repo, skip: gl.commits.length, limit: 200, q: f.q, regex: f.regex ? 1 : '', case: f.case ? 1 : '',
      author: f.author, since: f.since || '', path: f.path, refs: JSON.stringify(f.refs),
    });
    if (my !== gl.seq) return;
    gl.loading = false;
    if (!r.ok) { gl.more = false; glList.innerHTML = `<div class="fx-gl-empty err">${esc(r.error)}</div>`; return; }
    const first = !gl.commits.length;
    if (first && r.tags) { gl.tags = r.tags; gl.authors = r.authors || []; gl.me = r.me || ''; glRenderTree(); }
    const graph = !f.q && !f.author && !f.since;
    const rows = r.commits.map(c => { gl.byH.set(c.h, c); return glRow(c, graph); }).join('');
    gl.commits.push(...r.commits);
    gl.more = r.more;
    glList.style.setProperty('--gw', `${Math.min(gl.maxLanes, 12) * 14 + 8}px`);
    if (first) glList.innerHTML = rows || '<div class="fx-gl-empty">No commits match these filters</div>';
    else glList.insertAdjacentHTML('beforeend', rows);
    if (gl.sel && gl.byH.has(gl.sel)) $(`.fx-gl-row[data-h="${gl.sel}"]`, glList)?.classList.add('on');
    // short list: keep loading until it scrolls
    if (gl.more && glList.scrollHeight <= glList.clientHeight + 40) glMore();
  }
  glList.addEventListener('scroll', () => {
    if (glList.scrollTop + glList.clientHeight > glList.scrollHeight - 500) glMore();
  });

  // Graph: lanes hold the commit each line is waiting for; a commit takes
  // its lane (or a free one), lines waiting for it join it, its first parent
  // continues the lane and other parents get one each (merges).
  const LANE_C = ['#7c83f7', '#e0a447', '#36c48a', '#e2669c', '#45ade0', '#b88cf0', '#ef7a4f', '#93c454'];
  const laneC = i => LANE_C[i % LANE_C.length];
  function glGraph(c) {
    const L = gl.lanes, before = L.slice();
    let col = L.indexOf(c.h);
    const starts = col < 0;
    if (starts) { col = L.indexOf(null); if (col < 0) col = L.length; L[col] = c.h; }
    for (let i = 0; i < L.length; i++) if (i !== col && L[i] === c.h) L[i] = null;
    L[col] = c.p[0] || null;
    const fresh = new Set(), extra = [];
    for (const p of c.p.slice(1)) {
      let j = L.indexOf(p);
      if (j < 0) { j = L.indexOf(null); if (j < 0) j = L.length; L[j] = p; fresh.add(j); } else extra.push(j);
    }
    while (L.length && L[L.length - 1] == null) L.pop();
    const after = L.slice();
    const n = Math.max(before.length, after.length, col + 1);
    gl.maxLanes = Math.max(gl.maxLanes, n);
    const x = i => 7 + i * 14, H = 26, M = 13;
    const seg = (x1, y1, x2, y2, i) => `<path d="M${x1} ${y1}${x1 === x2 ? `V${y2}` : `C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`}" stroke="${laneC(i)}"/>`;
    let s = '';
    before.forEach((h, i) => { if (h != null && !(starts && i === col)) s += seg(x(i), 0, x(h === c.h ? col : i), M, h === c.h ? col : i); });
    after.forEach((h, i) => { if (h != null) s += seg(fresh.has(i) || i === col ? x(col) : x(i), M, x(i), H, i); });
    extra.forEach(j => { s += seg(x(col), M, x(j), H, j); });
    const merge = c.p.length > 1;
    s += `<circle cx="${x(col)}" cy="${M}" r="${merge ? 3 : 3.6}" fill="${merge ? 'var(--fx-ed)' : laneC(col)}" stroke="${laneC(col)}" stroke-width="${merge ? 2 : 0}"/>`;
    return `<svg width="${n * 14 + 2}" height="${H}" fill="none" stroke-width="1.6">${s}</svg>`;
  }
  function glRefs(d) {
    if (!d) return '';
    // Like an IDE: HEAD and its branch are one label; a branch and its remote
    // copy on the same commit are one ("origin & main").
    const remotes = new Set((git.info?.remote || []).map(b => b.full));
    let head = '', detached = false;
    const loc = [], rem = [], tags = [];
    for (const r of d.split(', ')) {
      if (r.startsWith('HEAD -> ')) { head = r.slice(8); loc.push(head); }
      else if (r === 'HEAD') detached = true;
      else if (r.startsWith('tag: ')) tags.push(r.slice(5));
      else if (/\/HEAD$/.test(r)) continue;
      else (remotes.has(r) ? rem : loc).push(r);
    }
    const chip = (cls, label, title) => `<i class="fx-gl-ref ${cls}" title="${esc(title)}">${esc(label)}</i>`;
    const out = [];
    if (detached) out.push(chip('head', 'HEAD', 'Detached HEAD'));
    for (const b of loc) {
      const twin = rem.find(r => r.slice(r.indexOf('/') + 1) === b);
      if (twin) rem.splice(rem.indexOf(twin), 1);
      const label = twin ? `${twin.slice(0, twin.indexOf('/'))} & ${b}` : b;
      out.push(chip(b === head ? 'head' : 'loc', label,
        `${b === head ? 'HEAD → ' : 'Local branch '}${b}${twin ? `\nSame commit as ${twin}` : ''}`));
    }
    for (const r of rem) out.push(chip('rem', r, `Remote branch ${r}`));
    for (const t of tags) out.push(chip('tag', t, `Tag ${t}`));
    return out.join('');
  }
  const glDate = t => {
    const d = new Date(t * 1000), now = new Date();
    const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    if (d.toDateString() === now.toDateString()) return `Today ${time}`;
    if (d.toDateString() === new Date(now - 864e5).toDateString()) return `Yesterday ${time}`;
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'numeric', year: '2-digit' }) + ', ' + time;
  };
  function glRow(c, graph) {
    const g = graph ? glGraph(c) : `<svg width="16" height="26"><circle cx="7" cy="13" r="3.6" fill="${laneC(0)}"/></svg>`;
    return `<div class="fx-gl-row" data-h="${c.h}" role="row"><span class="fx-gl-g">${g}</span>`
      + `<span class="fx-gl-sc"><span class="fx-gl-s" title="${esc(c.s)}">${esc(c.s)}</span><span class="fx-gl-rf">${glRefs(c.d)}</span></span>`
      + `<span class="fx-gl-a" title="${esc(`${c.an} <${c.ae}>`)}">${esc(c.an)}</span><span class="fx-gl-d" title="${esc(new Date(c.at * 1000).toLocaleString())}">${glDate(c.at)}</span></div>`;
  }

  glList.addEventListener('click', e => {
    const r = e.target.closest('.fx-gl-row');
    if (r) glSelect(r.dataset.h);
  });
  glList.addEventListener('contextmenu', e => {
    const r = e.target.closest('.fx-gl-row');
    if (!r) return;
    e.preventDefault();
    glSelect(r.dataset.h);
    const c = gl.byH.get(r.dataset.h);
    popMenu(e.clientX, e.clientY, [
      { label: 'Copy revision number', fn: () => copyToClipboard(c.h).then(ok => status(ok ? `Copied ${c.h.slice(0, 10)}` : 'Could not copy', ok ? 'ok' : 'err')) },
      { label: 'Copy commit message', fn: () => copyToClipboard(c.s).then(ok => status(ok ? 'Copied' : 'Could not copy', ok ? 'ok' : 'err')) },
      '-',
      { label: 'New branch from here…', fn: () => gitNew(c.h) },
    ]);
  });
  glList.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const i = gl.commits.findIndex(c => c.h === gl.sel);
    const n = gl.commits[Math.max(0, Math.min(gl.commits.length - 1, i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (n) glSelect(n.h, true);
  });

  // ── details of the selected commit ───────────────────────────────────
  function glDetEmpty() {
    glDet.innerHTML = '<div class="fx-gl-blank"><svg><use href="#i-branch"/></svg><b>No commit selected</b><span>Pick a commit to see the files it changed and its details.</span></div>';
  }
  async function glSelect(h, scroll = false) {
    if (!h || !git.info) return;
    gl.sel = h;
    $$('.fx-gl-row.on', glList).forEach(r => r.classList.remove('on'));
    const row = $(`.fx-gl-row[data-h="${h}"]`, glList);
    row?.classList.add('on');
    if (scroll) row?.scrollIntoView({ block: 'nearest' });
    const my = ++gl.detSeq;
    clearTimeout(gl.detT);
    // arrow keys: wait for the key to rest
    await new Promise(res => { gl.detT = setTimeout(res, scroll ? 120 : 0); });
    if (my !== gl.detSeq) return;
    const r = await get('git_show', { repo: git.info.repo, hash: h });
    if (my !== gl.detSeq) return;
    if (!r.ok) { glDet.innerHTML = `<div class="fx-gl-empty err">${esc(r.error)}</div>`; return; }
    gl.det = r;
    const add = r.files.reduce((a, f) => a + (f.add || 0), 0), del = r.files.reduce((a, f) => a + (f.del || 0), 0);
    const ST = { A: 'Added', M: 'Modified', D: 'Deleted', R: 'Renamed', C: 'Copied', T: 'Type changed' };
    const files = r.files.map((f, i) => {
      const dir = parent(f.path);
      return `<div class="fx-row fx-gl-file" data-i="${i}" style="--d:0" title="${esc(`${ST[f.st] || f.st}: ${f.from ? `${f.from} → ${f.path}` : f.path}`)}\nClick: diff · double-click: open">`
        + `<b class="fx-gl-st ${f.st}">${f.st}</b>${fileIcon(base(f.path), false)}<span class="fx-name">${esc(base(f.path))}</span>`
        + `<span class="fx-meta">${esc(f.from ? `${f.from} →` : dir)}</span>`
        + `<span class="fx-gl-n">${f.add != null ? `<em class="a">+${f.add}</em><em class="d">−${f.del}</em>` : 'bin'}</span></div>`;
    }).join('');
    const [subj, ...body] = r.msg.split('\n');
    const people = r.ae === r.ce && r.an === r.cn ? '' : `<div class="fx-gl-kv"><span>Committed</span>${esc(r.cn)} &lt;${esc(r.ce)}&gt; · ${esc(new Date(r.ct * 1000).toLocaleString())}</div>`;
    glDet.innerHTML = `<div class="fx-side-bar fx-gl-sec"><span class="fx-side-t">Changes · ${r.files.length} file${r.files.length === 1 ? '' : 's'}</span><span class="fx-gl-n"><em class="a">+${add}</em><em class="d">−${del}</em></span></div>`
      + `<div class="fx-tree fx-gl-files">${files || '<div class="fx-gl-empty">No file changes</div>'}</div>`
      + `<div class="fx-side-bar fx-gl-sec fx-gl-sec2"><div class="fx-gl-rgrip" title="Drag to resize · double-click to reset"></div><span class="fx-side-t">Commit${r.parents.length > 1 ? ' · merge' : ''}</span><button class="fx-gl-hash" title="Copy the full hash">${r.h.slice(0, 10)}<svg><use href="#i-copy"/></svg></button></div>`
      + `<div class="fx-gl-info"><div class="fx-gl-subj">${esc(subj)}</div>${body.join('\n').trim() ? `<div class="fx-gl-body">${esc(body.join('\n').trim())}</div>` : ''}`
      + `<div class="fx-gl-kv"><span>Author</span>${esc(r.an)} &lt;${esc(r.ae)}&gt; · ${esc(new Date(r.at * 1000).toLocaleString())}</div>${people}`
      + (r.refs ? `<div class="fx-gl-kv"><span>Refs</span><span class="fx-gl-rf">${glRefs(r.refs)}</span></div>` : '')
      + (r.branches.length ? `<div class="fx-gl-kv"><span>In ${r.branches.length} branch${r.branches.length === 1 ? '' : 'es'}</span>${esc(r.branches.slice(0, 8).join(', '))}${r.branches.length > 8 ? ` +${r.branches.length - 8}` : ''}</div>` : '')
      + '</div>';
  }
  glDet.addEventListener('click', e => {
    if (e.target.closest('.fx-gl-hash')) {
      copyToClipboard(gl.det.h).then(ok => status(ok ? `Copied ${gl.det.h.slice(0, 10)}` : 'Could not copy', ok ? 'ok' : 'err'));
      return;
    }
    const f = e.target.closest('.fx-gl-file');
    if (!f) return;
    $$('.fx-gl-file.sel', glDet).forEach(x => x.classList.remove('sel'));
    f.classList.add('sel');
    clearTimeout(gl.fileT);
    gl.fileT = setTimeout(() => glDiff(gl.det, gl.det.files[+f.dataset.i]), 220);   // not on a double-click
  });
  glDet.addEventListener('dblclick', e => {
    const f = e.target.closest('.fx-gl-file');
    if (!f) return;
    clearTimeout(gl.fileT);
    glOpenFile(gl.det.files[+f.dataset.i]);
  });
  const glFilePath = f => join(git.info?.repo || '', f.path);
  function glOpenFile(f) {
    if (f.st === 'D') { toast(`${f.path} was deleted in this commit`, 'err'); return; }
    openFile(glFilePath(f));
  }
  async function glDiff(c, f) {
    const r = await get('git_diff', { repo: git.info.repo, hash: c.h, path: f.path });
    if (!r.ok) { toast(r.error, 'err'); return; }
    let o = 0, n = 0, started = false;
    const rows = [];
    for (const l of r.diff.split('\n')) {
      const h = l.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)/);
      if (h) { started = true; o = +h[1]; n = +h[2]; rows.push(`<div class="fx-gl-dl hunk"><span></span><span></span><span>${esc(l)}</span></div>`); continue; }
      if (!started) { if (/^Binary files/.test(l)) rows.push(`<div class="fx-gl-dl hunk"><span></span><span></span><span>Binary file — no text diff</span></div>`); continue; }
      if (l.startsWith('\\')) continue;
      const k = l[0];
      if (k === '+') rows.push(`<div class="fx-gl-dl add"><span></span><span>${n++}</span><span>${esc(l)}</span></div>`);
      else if (k === '-') rows.push(`<div class="fx-gl-dl del"><span>${o++}</span><span></span><span>${esc(l)}</span></div>`);
      else if (k === ' ') rows.push(`<div class="fx-gl-dl"><span>${o++}</span><span>${n++}</span><span>${esc(l)}</span></div>`);
    }
    if (!rows.length) rows.push('<div class="fx-gl-dl hunk"><span></span><span></span><span>No text changes (renamed, or mode changed)</span></div>');
    if (r.cut) rows.push('<div class="fx-gl-dl hunk"><span></span><span></span><span>… the diff is too large to show in full</span></div>');
    const v = await dialog({
      title: `${f.from ? `${f.from} → ` : ''}${f.path}`,
      html: `<div class="fx-gl-dmeta">${esc(c.h.slice(0, 10))} · ${esc(c.msg.split('\n')[0])}</div><div class="fx-gl-diff">${rows.join('')}</div>`,
      buttons: [{ label: 'Open file', value: 'open' }, { label: 'Close', value: null, cls: 'ink', focus: true }],
    });
    if (v === 'open') glOpenFile(f);
  }

  // ── branches and tags (left) ─────────────────────────────────────────
  function glRenderTree() {
    const g = git.info;
    if (!g) { glTree.innerHTML = ''; return; }
    const q = gl.rq.toLowerCase(), hit = s => !q || s.toLowerCase().includes(q);
    const sel = gl.f.refs[0] || '';
    // same rows as the file tree (.fx-row: indent guides, chevrons, selection)
    const item = (ref, label, ic, depth, cls = '', title = '', meta = '') =>
      `<div class="fx-row fx-gl-ti ${cls} ${sel === ref ? 'sel' : ''}" data-ref="${esc(ref)}" style="--d:${depth}" title="${esc(title || ref)}" role="treeitem">`
      + `<span class="fx-chev-sp"></span><svg class="fx-ic fx-gl-ic"><use href="#i-${ic}"/></svg><span class="fx-name">${esc(label)}</span>`
      + (meta ? `<span class="fx-meta">${esc(meta)}</span>` : '') + '</div>';
    const group = (key, label, depth, body, n) => {
      if (!body) return '';
      const open = !gl.closed.has(key) || !!q;
      return `<div class="fx-row fx-gl-tg2 ${open ? 'exp' : ''}" data-g="${esc(key)}" style="--d:${depth}" role="treeitem" aria-expanded="${open}">`
        + `<svg class="fx-chev"><use href="#i-chevd"/></svg>${fileIcon(label, true, open)}<span class="fx-name">${esc(label)}</span>`
        + (n != null ? `<span class="fx-meta">${n}</span>` : '') + `</div>${open ? body : ''}`;
    };
    const h = [];
    if (hit('HEAD current branch')) h.push(item('HEAD', 'HEAD', 'branch', 0, 'head', `HEAD → ${g.branch}`, 'current branch'));
    h.push(group('local', 'Local', 0, g.local.filter(b => hit(b.name)).map(b =>
      item(`refs/heads/${b.name}`, b.name, b.current ? 'star-fill' : 'branch', 1, b.current ? 'cur open-file' : '', `${b.name}${b.upstream ? ` → ${b.upstream}` : ''}${b.current ? ' (current)' : ''}\nClick: show only this branch · double-click: switch to it`, b.upstream)).join(''), g.local.length));
    const byRemote = new Map();
    for (const b of g.remote) if (hit(b.full)) (byRemote.get(b.remote) || byRemote.set(b.remote, []).get(b.remote)).push(b);
    h.push(group('remote', 'Remote', 0, [...byRemote].map(([rm, bs]) => group(`r:${rm}`, rm, 1, bs.map(b =>
      item(`refs/remotes/${b.full}`, b.name, g.upstream === b.full ? 'star' : 'branch', 2, '', `${b.full}\nClick: show only this branch · double-click: check it out`)).join(''), bs.length)).join('')));
    h.push(group('tags', 'Tags', 0, gl.tags.filter(hit).map(t => item(`refs/tags/${t}`, t, 'tag', 1, 'tag')).join(''), gl.tags.length));
    glTree.innerHTML = h.join('') || '<div class="fx-gl-empty">Nothing matches</div>';
  }
  $('#fx-gl-rq').addEventListener('input', e => { gl.rq = e.target.value.trim(); glRenderTree(); });
  const refLabel = ref => ref === 'HEAD' ? 'HEAD' : ref.replace(/^refs\/(heads|remotes|tags)\//, '');
  function glFilterRef(ref) {
    const same = gl.f.refs[0] === ref;
    gl.f.refs = same ? [] : [ref];
    gl.f.refLabel = same ? '' : refLabel(ref);
    glRenderTree();
    glReload();
  }
  glTree.addEventListener('click', e => {
    const grp = e.target.closest('.fx-gl-tg2');
    if (grp) { const k = grp.dataset.g; gl.closed.has(k) ? gl.closed.delete(k) : gl.closed.add(k); glRenderTree(); return; }
    const it = e.target.closest('.fx-gl-ti');
    if (!it) return;
    clearTimeout(gl.treeT);
    gl.treeT = setTimeout(() => glFilterRef(it.dataset.ref), 220);   // not on a double-click
  });
  const glCheckout = ref => {
    if (ref.startsWith('refs/heads/')) gitSwitch(ref.slice(11), false);
    else if (ref.startsWith('refs/remotes/')) gitSwitch(ref.slice(13), true);
  };
  glTree.addEventListener('dblclick', e => {
    const it = e.target.closest('.fx-gl-ti');
    if (!it) return;
    clearTimeout(gl.treeT);
    glCheckout(it.dataset.ref);
  });
  glTree.addEventListener('contextmenu', e => {
    const it = e.target.closest('.fx-gl-ti');
    if (!it) return;
    e.preventDefault();
    const ref = it.dataset.ref, canCo = /^refs\/(heads|remotes)\//.test(ref);
    popMenu(e.clientX, e.clientY, [
      { label: 'Checkout', off: !canCo || it.classList.contains('cur'), fn: () => glCheckout(ref) },
      { label: gl.f.refs[0] === ref ? 'Show all branches' : 'Show only this in the log', fn: () => glFilterRef(ref) },
    ]);
  });

  // ── filters ──────────────────────────────────────────────────────────
  function glRenderFilters() {
    const f = gl.f;
    const set = (k, v) => { const b = $(`.fx-gl-f[data-f="${k}"]`, glEl); b.textContent = v ? `${b.dataset.n}: ${v}` : b.dataset.n; b.classList.toggle('on', !!v); };
    $$('.fx-gl-f', glEl).forEach(b => { b.dataset.n ||= b.textContent; });
    set('branch', f.refLabel);
    set('user', f.authorLabel);
    set('date', { 1: 'Last 24 hours', 7: 'Last 7 days', 30: 'Last 30 days', 365: 'Last year' }[f.since] || '');
    set('path', f.path);
    $('#fx-gl-rx').classList.toggle('on', f.regex);
    $('#fx-gl-cs').classList.toggle('on', f.case);
  }
  $$('.fx-gl-f', glEl).forEach(b => b.addEventListener('click', () => {
    const g = git.info, f = gl.f;
    if (!g) return;
    const at = b.getBoundingClientRect();
    const pick = fn => () => { fn(); glRenderTree(); glReload(); };
    let items = [];
    if (b.dataset.f === 'branch') {
      const opt = (ref, label) => ({ label, on: f.refs[0] === ref, fn: pick(() => { f.refs = [ref]; f.refLabel = refLabel(ref); }) });
      items = [{ label: 'All branches', on: !f.refs.length, fn: pick(() => { f.refs = []; f.refLabel = ''; }) }, opt('HEAD', 'HEAD (current branch)'), '-',
        ...g.local.map(x => opt(`refs/heads/${x.name}`, x.name)),
        ...(g.remote.length ? ['-', ...g.remote.map(x => opt(`refs/remotes/${x.full}`, x.full))] : []),
        ...(gl.tags.length ? ['-', ...gl.tags.slice(0, 30).map(t => opt(`refs/tags/${t}`, `tag: ${t}`))] : [])];
    } else if (b.dataset.f === 'user') {
      const opt = (email, label) => ({ label, on: f.author === email, fn: pick(() => { f.author = email; f.authorLabel = email ? label.replace(/ <.*$/, '') : ''; }) });
      items = [opt('', 'All users'), ...(gl.me ? [opt(gl.me, `me <${gl.me}>`)] : []), '-',
        ...gl.authors.filter(a => a.email !== gl.me).map(a => opt(a.email, `${a.name} <${a.email}>`))];
    } else if (b.dataset.f === 'date') {
      items = [[0, 'All time'], [1, 'Last 24 hours'], [7, 'Last 7 days'], [30, 'Last 30 days'], [365, 'Last year']]
        .map(([d, l]) => ({ label: l, on: f.since === d, fn: pick(() => { f.since = d; }) }));
    } else {
      const fileRel = st.active?.path && (g.repo === '' || under(st.active.path, g.repo)) ? st.active.path.slice(g.repo ? g.repo.length + 1 : 0) : null;
      items = [
        { label: 'All paths', on: !f.path, fn: pick(() => { f.path = ''; }) },
        { label: fileRel ? `This file: ${fileRel}` : 'This file', off: !fileRel, on: !!fileRel && f.path === fileRel, fn: pick(() => { f.path = fileRel; }) },
        { label: fileRel && parent(fileRel) ? `Its folder: ${parent(fileRel)}` : 'Its folder', off: !fileRel || !parent(fileRel), fn: pick(() => { f.path = parent(fileRel); }) },
        { label: 'Choose a path…', fn: async () => {
          const v = await dialog({ title: 'Show commits that touch', text: `A file or folder inside <b>${esc(g.repo || st.site)}</b>, e.g. <code>inc/cart.php</code> or <code>assets</code>.`,
            input: f.path, buttons: [{ label: 'Cancel', value: null }, { label: 'Filter', value: 'input', cls: 'ink' }] });
          if (v == null) return;
          f.path = v.replace(/^\/+|\/+$/g, '');
          glReload();
        } },
      ];
    }
    popMenu(at.left, at.bottom + 4, items);
  }));
  let glQT = 0;
  $('#fx-gl-q').addEventListener('input', e => {
    clearTimeout(glQT);
    glQT = setTimeout(() => { gl.f.q = e.target.value.trim(); glReload(); }, 350);
  });
  $('#fx-gl-q').addEventListener('keydown', e => {
    if (e.key === 'Enter') { clearTimeout(glQT); gl.f.q = e.target.value.trim(); glReload(); }
    if (e.key === 'Escape' && e.target.value) { e.stopPropagation(); e.target.value = ''; gl.f.q = ''; glReload(); }
  });
  $('#fx-gl-rx').addEventListener('click', () => { gl.f.regex = !gl.f.regex; if (gl.f.q) glReload(); else glRenderFilters(); });
  $('#fx-gl-cs').addEventListener('click', () => { gl.f.case = !gl.f.case; if (gl.f.q) glReload(); else glRenderFilters(); });
  $('#fx-gl-refresh').addEventListener('click', () => { gl.repo = undefined; gitCheck(true); });
  $('#fx-gl-fetch').addEventListener('click', () => gitFetch());
  $('#fx-gl-btn').addEventListener('click', () => showGitLog(!glShown()));
  $('#fx-gl-hide').addEventListener('click', () => showGitLog(false));

  // Column widths (branches | log | details) and the details split (files /
  // commit), dragged like the file tree's edge; remembered; double-click resets.
  const glBody = $('.fx-gl-body', glEl);
  const GL_SIZES = { refs: ['--gl-refs', 140, 520], det: ['--gl-det', 220, 680], files: ['--gl-files', 60, 2000] };
  function glSize(k, px) {
    const [v] = GL_SIZES[k], el = k === 'files' ? glDet : glBody;
    if (px == null) { el.style.removeProperty(v); try { localStorage.removeItem(`fx-gl-${k}`); } catch {} return; }
    el.style.setProperty(v, px + 'px');
  }
  for (const k of Object.keys(GL_SIZES)) { const v = +(lsGetFx(`fx-gl-${k}`) || 0); if (v) glSize(k, v); }
  function glDrag(e, k, axis) {
    e.preventDefault();
    const grip = e.target, [, min, maxCap] = GL_SIZES[k];
    const box = k === 'refs' ? $('.fx-gl-refs', glEl) : k === 'det' ? glDet : $('.fx-gl-files', glDet);
    if (!box) return;
    const p0 = axis === 'x' ? e.clientX : e.clientY;
    const s0 = axis === 'x' ? box.offsetWidth : box.offsetHeight;
    // keep the log at least 260px wide / the commit details at least 70px tall
    const room = k === 'files' ? glDet.clientHeight - 70 - 72
      : glBody.clientWidth - 260 - (k === 'refs' ? glDet.offsetWidth : $('.fx-gl-refs', glEl).offsetWidth);
    const max = Math.max(min, Math.min(maxCap, room));
    let size = s0;
    grip.setPointerCapture(e.pointerId);
    root.classList.add(axis === 'x' ? 'fx-resizing-x' : 'fx-resizing');
    grip.classList.add('on');
    const move = ev => {
      const d = (axis === 'x' ? ev.clientX : ev.clientY) - p0;
      size = Math.round(Math.max(min, Math.min(max, s0 + (k === 'det' ? -d : d))));
      glSize(k, size);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', () => {
      grip.removeEventListener('pointermove', move);
      root.classList.remove('fx-resizing-x', 'fx-resizing');
      grip.classList.remove('on');
      try { localStorage.setItem(`fx-gl-${k}`, String(size)); } catch {}
    }, { once: true });
  }
  $$('.fx-gl-cgrip', glEl).forEach(g => {
    g.addEventListener('pointerdown', e => glDrag(e, g.dataset.col, 'x'));
    g.addEventListener('dblclick', () => glSize(g.dataset.col, null));
  });
  glDet.addEventListener('pointerdown', e => { if (e.target.classList.contains('fx-gl-rgrip')) glDrag(e, 'files', 'y'); });
  glDet.addEventListener('dblclick', e => { if (e.target.classList.contains('fx-gl-rgrip')) glSize('files', null); });

  // panel height: drag the top edge
  gl.h = +(lsGetFx('fx-gl-h') || 320);
  $('#fx-gl-grip').addEventListener('pointerdown', e => {
    e.preventDefault();
    const y0 = e.clientY, h0 = glEl.offsetHeight, grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    root.classList.add('fx-resizing');
    const move = ev => {
      const max = $('.fx-main', root).clientHeight - 120;
      gl.h = Math.round(Math.max(140, Math.min(max > 140 ? max : 140, h0 + (y0 - ev.clientY))));
      glEl.style.height = gl.h + 'px';
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      root.classList.remove('fx-resizing');
      try { localStorage.setItem('fx-gl-h', String(gl.h)); } catch {}
      st.tabs.forEach(t => t.ed?.refresh());
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up, { once: true });
  });

  // ═════════════════════════════════════════════════════════════════════
  //  CONTEXT MENU
  // ═════════════════════════════════════════════════════════════════════
  const menu = $('#fx-menu');
  function showMenu(x, y, p) {
    const dir = p == null || isDir(p);
    const where = p == null ? '' : dir ? p : parent(p);
    const it = (k, ic, label, kbd = '', cls = '') =>
      `<button class="fx-mi ${cls}" data-m="${k}"><svg><use href="#i-${ic}"/></svg>${label}${kbd ? `<span class="fx-mi-k">${kbd}</span>` : ''}</button>`;
    const div = '<div class="fx-mdiv"></div>';
    const h = [];
    if (p != null && !dir) h.push(it('open', 'edit', 'Open'), it('term', 'terminal', 'Open in terminal'), div);
    if (dir) h.push(it('new-file', 'file-plus', 'New file…'), it('new-folder', 'folder-plus', 'New folder…'),
      it('up-files', 'upload', 'Upload files…'), it('up-dir', 'upload', 'Upload folder…'), div,
      it('term', 'terminal', 'Open in terminal'), div);
    if (p != null) h.push(it('cut', 'archive', 'Cut', `${MOD}X`), it('copy', 'copy', 'Copy', `${MOD}C`));
    if (dir && st.clip) h.push(it('paste', 'copy', `Paste “${esc(base(st.clip.path))}”`, `${MOD}V`));
    if (p != null) h.push(it('dup', 'copy', 'Duplicate'), it('rename', 'edit', 'Rename…', 'F2'), div,
      it('download', 'download', dir ? 'Download as .zip' : 'Download'),
      it('path', 'doc', 'Copy path'), it('relpath', 'doc', 'Copy relative path'),
      it('chmod', 'lock', 'Permissions…'), div,
      it('delete', 'trash', 'Delete', IS_MAC ? '⌘⌫' : 'Del', 'red'));
    else h.push(it('refresh', 'refresh', 'Refresh'));
    menu.innerHTML = h.join('').replace(/(<div class="fx-mdiv"><\/div>)+$/, '');
    menu.dataset.p = p ?? '';
    menu.dataset.where = where;
    menu.__items = null;
    placeMenu(x, y);
  }
  function placeMenu(x, y) {
    menu.classList.add('open');
    // .fx is a containing block (backdrop-filter), so place relative to it.
    const fr = root.getBoundingClientRect();
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(x - fr.left, fr.width - mw - 8)) + 'px';
    menu.style.top  = Math.max(8, Math.min(y - fr.top, fr.height - mh - 8)) + 'px';
    (menu.querySelector('.fx-mi.on') || menu.querySelector('.fx-mi'))?.focus();
  }
  /** A menu of {label, kbd, fn, on, off, cls} items ('-' = divider) at x, y. */
  function popMenu(x, y, items) {
    menu.innerHTML = items.map((m, i) => m === '-' ? '<div class="fx-mdiv"></div>'
      : `<button class="fx-mi ${m.cls || ''} ${m.on ? 'on' : ''}" data-m="${i}" ${m.off ? 'disabled' : ''}>${esc(m.label)}${m.kbd ? `<span class="fx-mi-k">${esc(m.kbd)}</span>` : ''}</button>`).join('');
    menu.__items = items;
    placeMenu(x, y);
  }

  // Status bar pickers
  function indentMenu(x, y) {
    const tab = st.active, cm = tab?.ed?.cm;
    if (!cm) return;
    if (x == null) { const r = $('#fx-status').getBoundingClientRect(); x = r.left + 200; y = r.top; }
    const set = (tabs, size) => {
      tab.indent = { tabs, size };
      cm.setOption('indentWithTabs', tabs);
      cm.setOption('indentUnit', size);
      cm.setOption('tabSize', tabs ? 4 : size);
      renderStatus();
      cm.focus();
    };
    const cur = tab.indent || {};
    popMenu(x, y, [
      { label: 'Indent with spaces: 2', on: !cur.tabs && cur.size === 2, fn: () => set(false, 2) },
      { label: 'Indent with spaces: 4', on: !cur.tabs && cur.size === 4, fn: () => set(false, 4) },
      { label: 'Indent with tabs', on: !!cur.tabs, fn: () => set(true, 4) },
      '-',
      { label: 'Re-indent selection (or file)', fn: () => {
        cm.operation(() => {
          if (!cm.somethingSelected()) cm.execCommand('selectAll');
          cm.execCommand('indentAuto');
        });
        cm.focus();
      } },
    ]);
  }
  function langMenu(x, y) {
    const tab = st.active, cm = tab?.ed?.cm;
    if (!cm) return;
    if (x == null) { const r = $('#fx-status').getBoundingClientRect(); x = r.left + 20; y = r.top; }
    const cur = (tab.lang || langOf(tab.path))[1];
    const seen = new Set();
    const langs = [...Object.values(LANG), [null, 'Plain text']].filter(([, l]) => !seen.has(l) && seen.add(l))
      .sort((a, b) => a[1].localeCompare(b[1]));
    popMenu(x, y, langs.map(l => ({ label: l[1], on: l[1] === cur, fn: () => {
      tab.lang = l;
      cm.setOption('mode', l[0]);
      renderStatus();
      cm.focus();
    } })));
  }

  // Tabs: right-click menu
  async function closeMany(list) { for (const t of list) if (!(await closeTab(t))) break; }
  async function saveAll() {
    const dirty = st.tabs.filter(t => t.dirty);
    if (!dirty.length) { status('Nothing to save', 'ok'); return; }
    let n = 0;
    for (const t of dirty) if (await save(t)) n++;
    if (n === dirty.length) status(`Saved ${n} file${n === 1 ? '' : 's'}`, 'ok');
  }
  tabsEl.addEventListener('contextmenu', e => {
    const el = e.target.closest('.fx-tab');
    const tab = el && st.tabs.find(t => t.tabEl === el);
    if (!tab) return;
    e.preventDefault();
    const i = st.tabs.indexOf(tab);
    popMenu(e.clientX, e.clientY, [
      { label: 'Close', kbd: keyOf('Close tab'), fn: () => closeTab(tab) },
      { label: 'Close others', off: st.tabs.length < 2, fn: () => closeMany(st.tabs.filter(t => t !== tab)) },
      { label: 'Close to the right', off: i === st.tabs.length - 1, fn: () => closeMany(st.tabs.slice(i + 1)) },
      { label: 'Close saved', fn: () => closeMany(st.tabs.filter(t => !t.dirty)) },
      { label: 'Close all', fn: () => closeMany([...st.tabs]) },
      '-',
      { label: 'Save', off: !tab.dirty, kbd: keyOf('Save'), fn: () => save(tab) },
      { label: 'Save all', off: !st.tabs.some(t => t.dirty), kbd: keyOf('Save all'), fn: saveAll },
      { label: 'Revert file', off: !tab.dirty, fn: () => reload(tab) },
      '-',
      { label: 'Copy path', fn: () => copyText((st.info?.root || '') + '/' + tab.path) },
      { label: 'Copy relative path', fn: () => copyText(tab.path) },
      { label: 'Reveal in explorer', fn: () => reveal(tab.path) },
    ]);
  });
  const hideMenu = () => menu.classList.remove('open');
  document.addEventListener('mousedown', e => { if (!menu.contains(e.target)) hideMenu(); });
  menu.addEventListener('keydown', e => {
    const items = $$('.fx-mi', menu);
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    if (e.key === 'Escape') { hideMenu(); treeEl.focus(); }
  });

  menu.addEventListener('click', e => {
    const k = e.target.closest('.fx-mi')?.dataset.m;
    if (!k) return;
    if (menu.__items) { const it = menu.__items[+k]; hideMenu(); it?.fn?.(); return; }
    const p = menu.dataset.p, where = menu.dataset.where;
    hideMenu();
    const abs = (st.info?.root || '') + (p ? '/' + p : '');
    ({
      'open':       () => openFile(p),
      'term':       () => termAt(where),          // a file opens its folder
      'new-file':   () => startCreate(false, where),
      'new-folder': () => startCreate(true, where),
      'up-files':   () => pickUpload(false, where),
      'up-dir':     () => pickUpload(true, where),
      'cut':        () => setClip(p, true),
      'copy':       () => setClip(p, false),
      'paste':      () => paste(where),
      'dup':        () => duplicate(p),
      'rename':     () => startRename(p),
      'download':   () => { location.href = dlUrl(p); },
      'path':       () => copyText(abs),
      'relpath':    () => copyText(p),
      'chmod':      () => chmodDlg(p),
      'delete':     () => del(p),
      'refresh':    () => refreshDir(''),
    })[k]?.();
  });

  function copyText(t) {
    copyToClipboard(t).then(ok => ok ? status(`Copied: ${t}`, 'ok') : toast('Could not copy', 'err'));
  }

  // ═════════════════════════════════════════════════════════════════════
  //  DIALOG + NOTE
  // ═════════════════════════════════════════════════════════════════════
  const dlg = $('#fx-dlg');
  let dlgDone = null;
  /** In-app dialog. Resolves with the clicked button's value ('input' → the typed text), null on Esc. */
  function dialog({ title, text = '', html = '', pre = '', input = null, chips = null, buttons }) {
    dlgDone?.(null);
    dlg.innerHTML = `<div class="fx-dlg-box" role="dialog" aria-modal="true">
      <div class="fx-dlg-t">${esc(title)}</div>
      ${text ? `<div class="fx-dlg-s">${text}</div>` : ''}${html}
      ${pre ? `<div class="fx-dlg-pre">${esc(pre)}</div>` : ''}
      ${input != null ? `<input class="fx-dlg-in" value="${esc(input)}" spellcheck="false">` : ''}
      ${chips ? `<div class="fx-dlg-chips">${chips.map(([v, l]) => `<button class="fx-dlg-chip" data-v="${esc(v)}"><b>${esc(v)}</b>${esc(l)}</button>`).join('')}</div>` : ''}
      <div class="fx-dlg-btns">${buttons.map((b, i) => `<button class="fx-btn ${b.cls || ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div>
    </div>`;
    dlg.classList.add('open');
    const inp = $('.fx-dlg-in', dlg);
    return new Promise(res => {
      dlgDone = v => { dlgDone = null; dlg.classList.remove('open'); dlg.innerHTML = ''; res(v); };
      const pick = b => dlgDone(b.value === 'input' ? inp.value.trim() : b.value);
      $$('.fx-dlg-btns .fx-btn', dlg).forEach(el => el.addEventListener('click', () => pick(buttons[+el.dataset.i])));
      $$('.fx-dlg-chip', dlg).forEach(c => c.addEventListener('click', () => { inp.value = c.dataset.v; inp.focus(); }));
      dlg.onkeydown = e => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); dlgDone(null); }
        if (e.key === 'Enter' && inp && document.activeElement === inp) {
          e.preventDefault(); pick(buttons.find(b => b.value === 'input') || buttons[buttons.length - 1]);
        }
      };
      dlg.onmousedown = e => { if (e.target === dlg) dlgDone(null); };
      if (inp) { inp.focus(); inp.select(); }
      else $$('.fx-dlg-btns .fx-btn', dlg)[Math.max(0, buttons.findIndex(b => b.focus))]?.focus();
    });
  }

  const noteEl = $('#fx-note');
  let noteTimer = null;
  function note(text, action, fn) {
    noteEl.innerHTML = `<span>${esc(text)}</span><button class="fx-btn ink">${esc(action)}</button>`;
    noteEl.classList.add('open');
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => noteEl.classList.remove('open'), 9000);
    $('button', noteEl).onclick = () => { noteEl.classList.remove('open'); fn(); };
  }

  // ═════════════════════════════════════════════════════════════════════
  //  UPLOAD
  // ═════════════════════════════════════════════════════════════════════
  let pickDir = '';
  function pickUpload(folder, dir = targetDir()) {
    pickDir = dir;
    const inp = $(folder ? '#fx-dir-in' : '#fx-file-in');
    inp.value = '';
    inp.click();
  }
  ['#fx-file-in', '#fx-dir-in'].forEach(id => $(id).addEventListener('change', e => {
    const files = [...e.target.files].map(f => ({ file: f, rel: f.webkitRelativePath || f.name }));
    if (files.length) upload(pickDir, files);
  }));

  /** Files from a drop, walking dropped folders. */
  async function droppedFiles(dt) {
    const entries = [...dt.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
    if (!entries.length) return [...dt.files].map(f => ({ file: f, rel: f.name }));
    const out = [];
    const walk = async (entry, prefix) => {
      if (entry.isFile) {
        const file = await new Promise((res, rej) => entry.file(res, rej));
        out.push({ file, rel: prefix + entry.name });
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        let batch;
        do {
          batch = await new Promise((res, rej) => reader.readEntries(res, rej));
          for (const e of batch) await walk(e, `${prefix}${entry.name}/`);
        } while (batch.length);
      }
    };
    for (const e of entries) await walk(e, '');
    return out;
  }

  const upEl = $('#fx-up');
  async function upload(dir, files) {
    const max = st.info?.upload_max || 0;
    const tooBig = max ? files.filter(f => f.file.size > max) : [];
    files = files.filter(f => !tooBig.includes(f));
    const errs = tooBig.map(f => `${f.rel}: larger than PHP’s upload limit (${fmtB(max)})`);

    let overwrite = false;
    if (files.length) {
      const ex = await call('fm_exists', { dir, paths: files.map(f => f.rel) });
      const existing = ex.ok ? ex.existing : [];
      if (existing.length) {
        const v = await dialog({
          title: existing.length === 1 ? 'Replace existing file?' : `Replace ${existing.length} existing files?`,
          text: `In <b>${esc(dir || st.site)}</b>: ${existing.slice(0, 6).map(esc).join(', ')}${existing.length > 6 ? ` and ${existing.length - 6} more` : ''}.`,
          buttons: [{ label: 'Cancel', value: null }, { label: 'Skip those', value: 'skip' }, { label: 'Replace', value: 'replace', cls: 'red', focus: true }],
        });
        if (v == null) return;
        if (v === 'skip') files = files.filter(f => !existing.includes(f.rel));
        overwrite = v === 'replace';
      }
    }

    const total = files.length;
    const done = [];
    upEl.classList.add('open');
    for (let i = 0; i < total; i++) {
      const f = files[i];
      upEl.innerHTML = `<div class="fx-up-t"><b>Uploading ${i + 1} of ${total}</b><span>${fmtB(f.file.size)}</span></div>
        <div class="fx-up-n">${esc(f.rel)}</div><div class="fx-up-bar"><i></i></div>`;
      const bar = $('.fx-up-bar i', upEl);
      try {
        const r = await sendFile(dir, f, overwrite, pct => { bar.style.width = `${pct}%`; });
        if (r.ok) done.push(r.path); else errs.push(`${f.rel}: ${r.error}`);
      } catch (e) { errs.push(`${f.rel}: ${e.message}`); }
    }

    await refreshDir(dir);
    if (dir && !st.expanded.has(dir)) { st.expanded.add(dir); await loadDir(dir); renderTree(); }
    // Reload open, unchanged tabs whose file was replaced.
    st.tabs.filter(t => done.includes(t.path) && !t.dirty).forEach(reload);

    if (errs.length) {
      upEl.innerHTML = `<div class="fx-up-t"><b>Uploaded ${done.length} of ${total + tooBig.length}</b><button class="fx-btn" style="height:24px;padding:0 9px">Close</button></div>
        <div class="fx-up-err">${errs.map(esc).join('<br>')}</div>`;
      $('button', upEl).onclick = () => upEl.classList.remove('open');
    } else {
      upEl.classList.remove('open');
      status(`Uploaded ${done.length} file${done.length === 1 ? '' : 's'} to ${dir || st.site}`, 'ok');
      if (done.length === 1) reveal(done[0]);
    }
  }

  function sendFile(dir, f, overwrite, onPct) {
    return new Promise((res, rej) => {
      const fd = new FormData();
      fd.append('site', st.site);
      fd.append('dir', dir);
      fd.append('relpath', f.rel);
      fd.append('overwrite', overwrite ? '1' : '');
      fd.append('file', f.file, base(f.rel));
      const x = new XMLHttpRequest();
      x.open('POST', 'api.php?action=fm_upload');
      x.setRequestHeader('X-CSRF-Token', CSRF_TOKEN);
      x.upload.onprogress = e => { if (e.lengthComputable) onPct(Math.round(e.loaded / e.total * 100)); };
      x.onload = () => { try { res(JSON.parse(x.responseText)); } catch { res({ ok: false, error: `Server error (${x.status})` }); } };
      x.onerror = () => rej(new Error('Network error'));
      x.send(fd);
    });
  }

  // ── Drag & drop: files from the computer, or tree rows to move ───────
  const dropEl = $('#fx-drop');
  let dragDepth = 0;
  const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
  /** Folder under the pointer ('' = site root when over empty tree space). */
  function dropDirAt(target) {
    const r = target.closest?.('.fx-row');
    if (r) return r.dataset.dir === '1' ? r.dataset.p : parent(r.dataset.p);
    if (target.closest?.('.fx-tree')) return '';
    return targetDir();
  }
  function markDrop(dir) {
    $$('.fx-row.drop', treeEl).forEach(r => r.classList.remove('drop'));
    treeEl.classList.toggle('drop-root', dir === '');
    if (dir) rowOf(dir)?.classList.add('drop');
    $('#fx-drop-t').innerHTML = `Drop to upload to <b>${esc(dir ? dir + '/' : st.site + '/')}</b>`;
  }
  function clearDrop() {
    dragDepth = 0;
    dropEl.classList.remove('open');
    treeEl.classList.remove('drop-root');
    $$('.fx-row.drop', treeEl).forEach(r => r.classList.remove('drop'));
  }

  root.addEventListener('dragenter', e => {
    if (!hasFiles(e) && !dragPath) return;
    e.preventDefault();
    dragDepth++;
    if (hasFiles(e)) dropEl.classList.add('open');
  });
  root.addEventListener('dragleave', () => { if (--dragDepth <= 0) clearDrop(); });
  root.addEventListener('dragover', e => {
    if (!hasFiles(e) && !dragPath) return;
    e.preventDefault();
    const dir = dropDirAt(e.target);
    if (dragPath && (under(dir, dragPath) || parent(dragPath) === dir)) { e.dataTransfer.dropEffect = 'none'; markDrop(null); return; }
    e.dataTransfer.dropEffect = dragPath ? 'move' : 'copy';
    markDrop(dir);
  });
  root.addEventListener('drop', async e => {
    if (!hasFiles(e) && !dragPath) return;
    e.preventDefault();
    const dir = dropDirAt(e.target);
    const from = dragPath;
    clearDrop();
    if (from) {
      if (!under(dir, from) && parent(from) !== dir) await move(from, join(dir, base(from)));
      return;
    }
    const files = await droppedFiles(e.dataTransfer);
    if (files.length) upload(dir, files);
  });

  // ═════════════════════════════════════════════════════════════════════
  //  GO TO FILE
  // ═════════════════════════════════════════════════════════════════════
  const findEl = $('#fx-find'), findQ = $('#fx-find-q'), findRes = $('#fx-find-res');
  let findSeq = 0, findItems = [], findOn = 0, findTimer = null;
  function openFind() { grepEl.classList.remove('open'); closeCmds(); findEl.classList.add('open'); findQ.value = ''; findRes.innerHTML = ''; findQ.focus(); }
  const closeFind = () => findEl.classList.remove('open');
  $('#fx-find-open').addEventListener('click', openFind);
  findEl.addEventListener('mousedown', e => { if (e.target === findEl) closeFind(); });

  findQ.addEventListener('input', () => {
    clearTimeout(findTimer);
    findTimer = setTimeout(async () => {
      const qv = findQ.value.trim();
      const seq = ++findSeq;
      if (!qv) { findRes.innerHTML = ''; return; }
      const r = await get('fm_find', { q: qv });
      if (seq !== findSeq) return;
      findItems = r.ok ? r.items : [];
      findOn = 0;
      renderFind(qv, r.ok ? r.truncated : false);
    }, 160);
  });
  function renderFind(qv, truncated) {
    if (!findItems.length) { findRes.innerHTML = '<div class="fx-fr-none">No matches</div>'; return; }
    const hl = s => { const i = s.toLowerCase().indexOf(qv.toLowerCase().split('/').pop()); return i < 0 ? esc(s) : esc(s.slice(0, i)) + `<mark>${esc(s.slice(i, i + qv.split('/').pop().length))}</mark>` + esc(s.slice(i + qv.split('/').pop().length)); };
    findRes.innerHTML = findItems.map((it, i) => `<div class="fx-fr ${i === findOn ? 'on' : ''}" data-i="${i}">
      ${fileIcon(base(it.path), it.dir)}<span class="fx-fr-n">${hl(base(it.path))}</span><span class="fx-fr-p">‎${esc(parent(it.path) || '/')}</span></div>`).join('')
      + (truncated ? '<div class="fx-fr-none">More matches — type more of the name</div>' : '');
  }
  async function pickFind(i) {
    const it = findItems[i];
    if (!it) return;
    closeFind();
    await reveal(it.path);
    if (!it.dir) openFile(it.path);
    else toggle(it.path, true);
  }
  findRes.addEventListener('click', e => { const r = e.target.closest('.fx-fr'); if (r) pickFind(+r.dataset.i); });
  findQ.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
    if (e.key === 'Enter') { e.preventDefault(); pickFind(findOn); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      findOn = Math.max(0, Math.min(findItems.length - 1, findOn + (e.key === 'ArrowDown' ? 1 : -1)));
      $$('.fx-fr', findRes).forEach((r, i) => r.classList.toggle('on', i === findOn));
      $('.fx-fr.on', findRes)?.scrollIntoView({ block: 'nearest' });
    }
  });

  /** Open a file and select a range in it (search results). */
  async function openAt(p, line, col = 0, len = 0) {
    await reveal(p);
    const tab = await openFile(p);
    const cm = tab?.ed?.cm;
    if (!cm) return;
    const Pos = CodeMirror.Pos;
    const from = Pos(line - 1, col), to = Pos(line - 1, col + len);
    cm.setSelection(from, to);
    cm.scrollIntoView({ from, to }, 140);
    cm.focus();
  }

  // ═════════════════════════════════════════════════════════════════════
  //  CODE NAVIGATION — ⌘-click (Ctrl-click) a name to go to where it is
  //  defined, hover a name for its docs, Go to symbol (⌥⌘O), back / forward.
  //  The server keeps an index of every class, function, method, constant,
  //  WordPress hook, CSS variable and class selector … (api.php fm_index /
  //  fm_sym / fm_sym_search → SymbolIndex), built in the background.
  // ═════════════════════════════════════════════════════════════════════
  const idx = { site: '', done: false, pending: 0, files: 0, running: '', at: 0, error: '' };
  async function indexSite(force = false) {
    const site = st.site;
    if (!site || idx.running === site) return;
    if (idx.site !== site) Object.assign(idx, { site, done: false, pending: 0, files: 0, error: '' });
    idx.running = site;
    idx.at = Date.now();
    try {
      for (let i = 0; i < 240 && st.site === site; i++) {
        const r = await get('fm_index', force && i === 0 ? { force: 1 } : {});
        if (st.site !== site) return;
        if (!r.ok) { idx.error = r.error || 'Indexing failed'; break; }
        Object.assign(idx, { done: r.done, pending: r.pending, files: r.files, error: '' });
        renderStatus();
        if (r.done) break;
        await new Promise(res => setTimeout(res, 400));
      }
    } finally {
      if (idx.running === site) idx.running = '';
      symCache.clear();
      renderStatus();
    }
  }
  window.addEventListener('focus', () => {
    if (root.classList.contains('open') && st.site && Date.now() - idx.at > 30000) indexSite();
  });

  const symCache = new Map();
  async function findDefs(s, tab) {
    const key = [st.site, s.kind, s.pref || '', s.name, tab.path].join('\u0001');
    const hit = symCache.get(key);
    if (hit) return hit;
    if (st.site && Date.now() - idx.at > 30000) indexSite();   // pick up files changed elsewhere
    const r = await get('fm_sym', { name: s.name, kind: s.kind, pref: s.pref || '', from: tab.path });
    if (!r.ok) return { error: r.error };
    symCache.set(key, r.items);
    if (symCache.size > 400) symCache.delete(symCache.keys().next().value);
    return r.items;
  }

  // ── What name is at a position ───────────────────────────────────────
  const HOOK_RE = /\b(add_action|add_filter|remove_action|remove_filter|remove_all_actions|remove_all_filters|has_action|has_filter|do_action|do_action_ref_array|do_action_deprecated|apply_filters|apply_filters_ref_array|apply_filters_deprecated|did_action|did_filter|doing_action|doing_filter|addAction|addFilter|removeAction|removeFilter|hasAction|hasFilter|doAction|applyFilters|didAction)\s*\(\s*(['"`])([^'"`]+)\2/g;
  const CLASS_ATTR_RE = /\b(?:class|className|:class)\s*=\s*\{?\s*(["'`])([^"'`]*)\1/g;
  const CLASS_FN_RE = /\b(classList\.(?:add|remove|toggle|contains|replace)|addClass|removeClass|toggleClass|hasClass|querySelector|querySelectorAll|closest|matches|\$|jQuery|\$\$)\s*\(\s*(['"`])([^'"`]+)\2/g;
  const NOT_NAMES = new Set(('if else elseif endif for foreach endforeach while endwhile do switch case default break continue return function fn class '
    + 'interface trait enum extends implements new use namespace public private protected static abstract final const var let await async yield '
    + 'try catch finally throw echo print isset unset empty array list include include_once require require_once true false null self parent '
    + 'this typeof instanceof in of import export from as def lambda pass None True False and or not is elif with global nonlocal struct impl '
    + 'pub mod match loop func package type go defer chan range select void int string bool float mixed object iterable callable never').split(' '));
  const CSS_EXT = /^(css|scss|sass|less|pcss)$/;

  function wordAround(line, ch, re) {
    let a = ch, b = ch;
    while (a > 0 && re.test(line[a - 1])) a--;
    while (b < line.length && re.test(line[b])) b++;
    return a < b ? { w: line.slice(a, b), a, b } : null;
  }
  /** The match of a global regex on the line that contains ch. */
  function matchAt(re, line, ch, group, quoteEnd = true) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(line))) {
      const v = m[group];
      const s = m.index + m[0].length - v.length - (quoteEnd ? 1 : 0);
      if (ch >= s && ch <= s + v.length) return { m, v, s };
    }
    return null;
  }

  function symAt(cm, pos, tab) {
    const line = cm.getLine(pos.line);
    if (line == null) return null;
    const ch = pos.ch;
    const e = ext(tab.path);
    // 1. hook names: add_action( 'init' …), do_action( '…' ), wp.hooks.addFilter( '…' )
    let x = matchAt(HOOK_RE, line, ch, 3);
    if (x) return { name: x.v, kind: 'hook', from: x.s, to: x.s + x.v.length };
    // 2. CSS custom properties: --name (in stylesheets, var(--x) in markup and scripts)
    HOOK_RE.lastIndex = 0;
    const cv = wordAround(line, ch, /[\w-]/);
    if (cv && /^--[A-Za-z_]/.test(cv.w)) return { name: cv.w, kind: 'cssvar', from: cv.a, to: cv.b };
    // 3. class names: class="a b", classList.add('a'), querySelector('.a .b'), $('.a')
    x = matchAt(CLASS_ATTR_RE, line, ch, 2);
    if (x) {
      const w = wordAround(x.v, ch - x.s, /[\w-]/);
      if (w && !/[{}$<>]/.test(x.v.slice(Math.max(0, w.a - 2), w.b + 2))) return { name: w.w, kind: 'selector', from: x.s + w.a, to: x.s + w.b };
    }
    x = matchAt(CLASS_FN_RE, line, ch, 3);
    if (x) {
      const w = wordAround(x.v, ch - x.s, /[\w-]/);
      const bare = /Class|classList/.test(x.m[1]);            // addClass('a') vs querySelector('.a')
      if (w && (bare || x.v[w.a - 1] === '.')) return { name: w.w, kind: 'selector', from: x.s + w.a, to: x.s + w.b };
      if (w) return null;
    }
    // 4. stylesheets: .class selectors, $scss / @less variables, mixins, keyframes
    if (CSS_EXT.test(e)) {
      const w = wordAround(line, ch, /[\w-]/);
      if (!w || /^\d/.test(w.w)) return null;
      const before = line[w.a - 1];
      const tok = cm.getTokenAt(CodeMirror.Pos(pos.line, w.a + 1));
      if (before === '.' && /qualifier|tag|builtin/.test(tok.type || '') && !/\(\s*[^)]*$/.test(line.slice(0, w.a))) return { name: w.w, kind: 'selector', from: w.a, to: w.b };
      if (before === '$') return { name: w.w, kind: 'var', from: w.a - 1, to: w.b };
      if (before === '@' && e === 'less' && !/^(media|import|include|mixin|extend|keyframes|font-face|supports|plugin|charset)$/.test(w.w)) return { name: w.w, kind: 'var', from: w.a - 1, to: w.b };
      if (/@include\s+$|@extend\s+%?$/.test(line.slice(0, w.a)) || /\banimation(-name)?\s*:/.test(line)) return { name: w.w, kind: 'code', pref: '', from: w.a, to: w.b };
      return null;
    }
    // 5. code names: functions, classes, methods, constants
    const w = wordAround(line, ch, /[\w$\\]/);
    if (!w) return null;
    let { w: name, a, b } = w;
    if (name.includes('\\')) {                                // PHP namespaces: Foo\Bar\Baz — only the class part
      let off = a;
      const parts = name.split('\\');
      for (let i = 0; i < parts.length; i++) {
        const end = off + parts[i].length;
        if (ch >= off && ch <= end) {
          if (i < parts.length - 1 || !parts[i]) return null;
          name = parts[i]; a = off; b = end; break;
        }
        off = end + 1;
      }
    }
    if (!/^[A-Za-z_$\u0080-￿][\w$\u0080-￿]*$/.test(name) || name === '$') return null;
    const php = /^(php|phtml|inc|module)$/.test(e) || (tab.lang || langOf(tab.path))[1] === 'PHP';
    if (php && name.startsWith('$')) return null;             // PHP variables aren't indexed
    if (NOT_NAMES.has(name.toLowerCase())) return null;
    const tok = cm.getTokenAt(CodeMirror.Pos(pos.line, a + 1));
    const type = tok.type || '';
    if (/number|atom|meta|tag|attribute|keyword/.test(type) && !/variable|def|property/.test(type)) return null;
    if (/string/.test(type)) {
      // PHP callbacks: add_action( 'init', 'my_function' ), [ 'My_Class', 'method' ], 'Class::method'
      const inner = tok.string.replace(/^['"`]|['"`]$/g, '');
      if (!php || !/^[\w\\]+(::\w+)?$/.test(inner)) return null;
    }
    const before = line.slice(0, a), after = line.slice(b);
    let pref = '';
    if (/::\s*$/.test(before)) pref = /^\s*\(/.test(after) ? 'method' : 'const';
    else if (/(->|\?->|\.)\s*$/.test(before)) pref = 'method';
    else if (/\bnew\s+\\?$/.test(before) || /^\s*::/.test(after) || /\b(extends|implements|instanceof|use|catch\s*\()\s*\\?([\w\\]+\s*,\s*)*$/.test(before)) pref = 'class';
    else if (/^\s*\(/.test(after)) pref = 'function';
    else if (/^[A-Z]/.test(name) && !/^[A-Z0-9_]+$/.test(name)) pref = 'class';
    return { name, kind: 'code', pref, from: a, to: b };
  }

  // ── Go to definition ─────────────────────────────────────────────────
  const KIND_LABEL = { class: 'class', interface: 'interface', trait: 'trait', enum: 'enum', function: 'function', method: 'method',
    const: 'const', type: 'type', mixin: 'mixin', module: 'module', struct: 'struct', hook: 'hook', cssvar: 'css var',
    selector: 'selector', var: 'variable', keyframes: 'keyframes' };
  const symLabel = s => s.kind === 'selector' ? '.' + s.name : s.kind === 'var' ? '$' + s.name : s.kind === 'hook' ? `‘${s.name}’` : s.name;

  async function goToDef(cm, tab, s, line) {
    hideHover();
    status(`Finding ${symLabel(s)}…`);
    const defs = await findDefs(s, tab);
    if (!Array.isArray(defs)) { status(defs.error || 'Could not look that up', 'err'); return; }
    // not the definition we're standing on
    const list = defs.filter(d => !(d.path === tab.path && d.line === line + 1));
    if (!list.length) {
      if (defs.length) status(`You are on the definition of ${symLabel(s)}`, 'ok');
      else if (!idx.done && idx.site === st.site) status(`${symLabel(s)} not found yet — still indexing the site (${idx.pending} files left)`, 'warn');
      else status(`No definition found for ${symLabel(s)}`, 'warn');
      return;
    }
    status('', '');
    if (list.length === 1) { jumpTo(list[0]); return; }
    openDefs(s, list);
  }
  function jumpTo(d) {
    if (d.builtin) { if (d.url) window.open(d.url, '_blank', 'noopener'); return; }
    pushNav();
    openAt(d.path, d.line, d.col, d.kind === 'hook' || d.kind === 'cssvar' ? d.name.length : d.name.length);
  }
  function symAtCursor() {
    const tab = st.active, cm = tab?.ed?.cm;
    if (!cm) return null;
    const pos = cm.getCursor();
    let s = symAt(cm, pos, tab);
    if (!s && pos.ch > 0) s = symAt(cm, CodeMirror.Pos(pos.line, pos.ch - 1), tab);
    return s ? { s, cm, tab, pos } : null;
  }
  function goToDefAtCursor() {
    const h = symAtCursor();
    if (!h) { status('Put the cursor on a name first', 'warn'); return; }
    goToDef(h.cm, h.tab, h.s, h.pos.line);
  }
  async function docAtCursor() {
    const h = symAtCursor();
    if (!h) { status('Put the cursor on a name first', 'warn'); return; }
    const defs = await findDefs(h.s, h.tab);
    if (Array.isArray(defs) && defs.length) showHover(h.cm, h.s, h.pos.line, defs, true);
    else status(`No documentation found for ${symLabel(h.s)}`, 'warn');
  }

  // Back / forward through jumps (like an IDE's ⌃- / ⌃⇧-)
  const nav = { back: [], fwd: [] };
  const here = () => { const t = st.active, cm = t?.ed?.cm; if (!cm) return null; const c = cm.getCursor(); return { path: t.path, line: c.line + 1, ch: c.ch }; };
  function pushNav() { const h = here(); if (h) { nav.back.push(h); if (nav.back.length > 50) nav.back.shift(); nav.fwd = []; } }
  function navGo(dir) {
    const from = dir < 0 ? nav.back : nav.fwd, to = dir < 0 ? nav.fwd : nav.back;
    const p = from.pop();
    if (!p) { status(dir < 0 ? 'Nothing to go back to' : 'Nothing to go forward to', 'warn'); return; }
    const h = here();
    if (h) to.push(h);
    openAt(p.path, p.line, p.ch, 0);
  }

  // ── Hover docs ───────────────────────────────────────────────────────
  const hoverEl = document.createElement('div');
  hoverEl.className = 'fx-hover';
  hoverEl.hidden = true;
  root.appendChild(hoverEl);
  const hov = { timer: null, key: '', seq: 0, list: [] };
  function hideHover() { clearTimeout(hov.timer); hov.key = ''; hov.seq++; hoverEl.hidden = true; }

  /** Docblock / docstring → HTML: description, then Parameters / Returns / … */
  function fmtDoc(doc) {
    const lines = String(doc).replace(/\r/g, '').split('\n');
    const desc = [], tags = [];
    for (const l of lines) {
      const m = l.match(/^\s*@(\w+)\s*(.*)$/);
      if (m) tags.push({ tag: m[1].toLowerCase(), text: m[2] });
      else if (tags.length && l.trim()) tags[tags.length - 1].text += ' ' + l.trim();
      else desc.push(l);
    }
    const inline = s => esc(s)
      .replace(/\{@(?:see|link)\s+([^}\s]+)[^}]*\}/g, '<code>$1</code>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/(https?:\/\/[^\s<]+[^\s<.,)])/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
    const paras = desc.join('\n').trim().split(/\n\s*\n/).filter(Boolean);
    let html = paras.slice(0, 6).map(p => `<p>${inline(p.replace(/\n\s*/g, ' '))}</p>`).join('');
    const group = (names, title, fn) => {
      const list = tags.filter(t => names.includes(t.tag));
      if (list.length) html += `<div class="fx-hv-sec"><div class="fx-hv-st">${title}</div>${list.map(fn).join('')}</div>`;
    };
    const param = t => {
      // "type $name desc" (PHP) · "{type} name desc" (JS)
      let m = t.text.match(/^\{([^}]*)\}\s*(\[?[\w$.]+\]?)?\s*(?:-\s*)?(.*)$/) || t.text.match(/^([^\s$]*)\s*(\.\.\.)?(&?\$[\w]+)?\s*(.*)$/);
      let type = '', name = '', d = '';
      if (m && t.text.startsWith('{')) [, type, name = '', d = ''] = m;
      else if (m) { type = m[1] || ''; name = (m[2] || '') + (m[3] || ''); d = m[4] || ''; }
      if (!name && /^\$/.test(type)) { name = type; type = ''; }
      return `<div class="fx-hv-p">${name ? `<code>${esc(name)}</code> ` : ''}${type ? `<span class="fx-hv-t">${esc(type)}</span>` : ''}${d ? ` — ${inline(d)}` : ''}</div>`;
    };
    group(['param', 'arg', 'argument', 'prop', 'property'], 'Parameters', param);
    group(['return', 'returns'], 'Returns', t => {
      const m = t.text.match(/^\{([^}]*)\}\s*(.*)$/) || t.text.match(/^(\S+)\s*(.*)$/);
      return `<div class="fx-hv-p">${m ? `<span class="fx-hv-t">${esc(m[1])}</span>${m[2] ? ` — ${inline(m[2])}` : ''}` : inline(t.text)}</div>`;
    });
    group(['throws', 'throw', 'exception'], 'Throws', t => `<div class="fx-hv-p">${inline(t.text)}</div>`);
    group(['deprecated'], 'Deprecated', t => `<div class="fx-hv-p fx-hv-dep">${inline(t.text) || 'Yes'}</div>`);
    group(['since', 'version'], 'Since', t => `<span class="fx-hv-chip">${inline(t.text)}</span>`);
    group(['see', 'link', 'uses', 'example'], 'See also', t => `<div class="fx-hv-p">${inline(t.text)}</div>`);
    return html;
  }

  function showHover(cm, s, line, defs, sticky = false) {
    const d = defs[0];
    const more = defs.length - 1;
    const where = d.builtin
      ? `<a class="fx-hv-go" href="${esc(d.url)}" target="_blank" rel="noopener">php.net manual ↗</a>`
      : `<button class="fx-hv-go" data-go="0" title="Open ${esc(d.path)}">${fileIcon(base(d.path), false)}<span>${esc(base(d.path))}</span><b>:${d.line}</b><small>${esc(parent(d.path) || '')}</small></button>`;
    hov.list = defs;
    hoverEl.innerHTML = `<div class="fx-hv-hd"><span class="fx-kind k-${esc(d.kind)}">${esc(KIND_LABEL[d.kind] || d.kind)}</span>`
      + (d.scope && d.kind !== 'hook' ? `<span class="fx-hv-scope">${esc(d.scope)}</span>` : '')
      + `</div><pre class="fx-hv-sig">${esc(d.sig || d.name)}</pre>`
      + (d.doc ? `<div class="fx-hv-doc">${fmtDoc(d.doc)}</div>` : '')
      + `<div class="fx-hv-ft">${where}${more ? `<button class="fx-hv-more" data-all>+${more} more</button>` : ''}`
      + `<span class="fx-hv-k">${IS_MAC ? '⌘' : 'Ctrl'}-click to go</span></div>`;
    hoverEl.hidden = false;
    hoverEl.classList.toggle('sticky', sticky);
    // below the name; above it when there's no room
    const fr = root.getBoundingClientRect();
    const c = cm.charCoords(CodeMirror.Pos(line, s.from), 'window');
    const w = hoverEl.offsetWidth, h = hoverEl.offsetHeight;
    let top = c.bottom - fr.top + 4;
    if (top + h > fr.height - 8 && c.top - fr.top - h - 4 > 8) top = c.top - fr.top - h - 4;
    hoverEl.style.left = Math.max(8, Math.min(c.left - fr.left - 8, fr.width - w - 8)) + 'px';
    hoverEl.style.top = Math.max(8, top) + 'px';
    hov.at = { s, tabPath: st.active?.path };
  }
  hoverEl.addEventListener('click', e => {
    const go = e.target.closest('[data-go]');
    if (go) { const d = hov.list[+go.dataset.go]; hideHover(); if (d) jumpTo(d); return; }
    if (e.target.closest('[data-all]')) { const list = hov.list, s = hov.at?.s; hideHover(); if (s) openDefs(s, list); }
  });
  hoverEl.addEventListener('mouseleave', e => { if (!hoverEl.classList.contains('sticky') && !e.relatedTarget?.closest?.('.CodeMirror')) hideHover(); });
  document.addEventListener('mousedown', e => { if (!hoverEl.hidden && !hoverEl.contains(e.target)) hideHover(); }, true);

  // ⌘ held over a name: underline it like a link
  let linkMark = null;
  const clearLink = () => { if (linkMark) { linkMark.cm.getWrapperElement().classList.remove('fx-linking'); linkMark.clear(); linkMark = null; } };
  window.addEventListener('keyup', e => { if (e.key === 'Meta' || e.key === 'Control') clearLink(); });
  window.addEventListener('blur', clearLink);

  /** Hover docs, ⌘-click and the link underline for one editor. */
  function attachNav(cm, tab) {
    const wrap = cm.getWrapperElement();
    const posAt = e => {
      if (e.target.closest?.('.CodeMirror-gutters, .CodeMirror-gutter-wrapper, .CodeMirror-vscrollbar, .CodeMirror-hscrollbar, .fx-sticky')) return null;
      const pos = cm.coordsChar({ left: e.clientX, top: e.clientY }, 'window');
      const c = cm.charCoords(pos, 'window');
      if (e.clientY < c.top - 1 || e.clientY > c.bottom + 1) return null;
      if (pos.ch >= (cm.getLine(pos.line) || '').length && e.clientX > c.right + 2) return null;   // past the end of the line
      return pos;
    };
    const isMod = e => (IS_MAC ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey;
    wrap.addEventListener('mousemove', e => {
      const pos = posAt(e);
      const s = pos && symAt(cm, pos, tab);
      if (isMod(e) && s) {
        const k = `${pos.line}:${s.from}`;
        if (!linkMark || linkMark.k !== k || linkMark.cm !== cm) {
          clearLink();
          linkMark = cm.markText(CodeMirror.Pos(pos.line, s.from), CodeMirror.Pos(pos.line, s.to), { className: 'fx-sym-link' });
          Object.assign(linkMark, { k, cm });
          wrap.classList.add('fx-linking');
        }
      } else clearLink();
      if (!set.hoverDocs || e.buttons) return;
      const key = s ? `${pos.line}:${s.from}:${s.name}` : '';
      if (key === hov.key) return;
      if (!hoverEl.hidden && hoverEl.classList.contains('sticky')) return;
      hideHover();
      hov.key = key;
      if (!s) return;
      const seq = hov.seq;
      hov.timer = setTimeout(async () => {
        const defs = await findDefs(s, tab);
        if (seq !== hov.seq || !Array.isArray(defs) || !defs.length || st.active !== tab) return;
        showHover(cm, s, pos.line, defs);
      }, 500);
    });
    wrap.addEventListener('mouseleave', e => {
      clearLink();
      if (hoverEl.contains(e.relatedTarget)) return;
      clearTimeout(hov.timer);
      hov.key = '';
      setTimeout(() => { if (!hoverEl.matches(':hover') && !hoverEl.classList.contains('sticky')) hideHover(); }, 200);
    });
    // ⌘-click / Ctrl-click: go to definition (⌥-click still adds a cursor)
    cm.on('mousedown', (c, e) => {
      if (!isMod(e) || e.button !== 0) return;
      const pos = posAt(e);
      const s = pos && symAt(cm, pos, tab);
      if (!s) return;
      e.preventDefault();
      clearLink();
      goToDef(cm, tab, s, pos.line);
    });
    cm.on('scroll', hideHover);
    cm.on('keydown', (c, e) => { if (!['Meta', 'Control', 'Shift', 'Alt'].includes(e.key)) hideHover(); });
  }

  // ── Picker: several definitions / Go to symbol ───────────────────────
  const defsEl = $('#fx-defs'), defsQ = $('#fx-defs-q'), defsRes = $('#fx-defs-res'), defsHd = $('#fx-defs-h');
  const dp = { mode: 'defs', all: [], items: [], on: 0, seq: 0, timer: null };
  function openDefs(s, list) {
    closeFind(); closeCmds(); grepEl.classList.remove('open'); hideHover();
    Object.assign(dp, { mode: 'defs', all: list, items: list, on: 0 });
    defsHd.innerHTML = `<b>${list.length}</b> definitions of <code>${esc(symLabel(s))}</code> — pick one`;
    defsQ.value = '';
    defsQ.placeholder = 'Filter by file, folder or text…';
    defsEl.classList.add('open');
    renderDefs();
    defsQ.focus();
  }
  function openSymbols() {
    closeFind(); closeCmds(); grepEl.classList.remove('open'); hideHover();
    Object.assign(dp, { mode: 'sym', all: [], items: [], on: 0 });
    defsHd.innerHTML = `Classes, functions, methods, hooks, CSS variables … in <b>${esc(st.site)}</b>`
      + (idx.site === st.site && !idx.done ? ` <span class="fx-defs-busy">indexing — ${idx.pending} files left</span>` : '');
    const sel = st.active?.ed?.cm?.getSelection() || '';
    defsQ.value = /^[\w$-]{2,80}$/.test(sel) ? sel : '';
    defsQ.placeholder = 'Type a name — e.g. add_action, WP_Query, --fx-ed, init';
    defsEl.classList.add('open');
    defsRes.innerHTML = '';
    if (st.site && Date.now() - idx.at > 30000) indexSite();
    if (defsQ.value) searchSymbols();
    defsQ.focus();
    defsQ.select();
  }
  const closeDefs = (focus = true) => { defsEl.classList.remove('open'); if (focus) st.active?.ed?.focus(); };
  function renderDefs() {
    if (!dp.items.length) {
      defsRes.innerHTML = `<div class="fx-fr-none">${dp.mode === 'sym' && !defsQ.value.trim() ? 'Start typing a name' : 'No matches'}</div>`;
      return;
    }
    defsRes.innerHTML = dp.items.map((d, i) => `<div class="fx-fr fx-df ${i === dp.on ? 'on' : ''}" data-i="${i}">
      <span class="fx-kind k-${esc(d.kind)}">${esc(KIND_LABEL[d.kind] || d.kind)}</span>
      <span class="fx-df-m"><span class="fx-df-n">${esc(d.kind === 'selector' ? '.' + d.name : d.name)}${d.scope && d.kind !== 'hook' ? `<i>${esc(d.scope)}</i>` : ''}</span>
        <code class="fx-df-s">${esc(d.sig || '')}</code></span>
      <span class="fx-df-loc">${d.builtin ? '<span>php.net ↗</span>' : `${fileIcon(base(d.path), false)}<span>${esc(base(d.path))}<b>:${d.line}</b></span><small>${esc(parent(d.path) || '/')}</small>`}</span>
    </div>`).join('');
  }
  async function searchSymbols() {
    const q = defsQ.value.trim();
    const seq = ++dp.seq;
    if (!q) { dp.items = []; renderDefs(); return; }
    const r = await get('fm_sym_search', { q });
    if (seq !== dp.seq) return;
    dp.items = r.ok ? r.items : [];
    dp.on = 0;
    if (!r.ok) { defsRes.innerHTML = `<div class="fx-fr-none">${esc(r.error)}</div>`; return; }
    renderDefs();
  }
  defsQ.addEventListener('input', () => {
    if (dp.mode === 'sym') { clearTimeout(dp.timer); dp.timer = setTimeout(searchSymbols, 140); return; }
    const q = defsQ.value.trim().toLowerCase();
    dp.items = q ? dp.all.filter(d => `${d.path} ${d.sig} ${d.scope}`.toLowerCase().includes(q)) : dp.all;
    dp.on = 0;
    renderDefs();
  });
  const pickDef = i => { const d = dp.items[i]; if (!d) return; closeDefs(false); jumpTo(d); };
  defsRes.addEventListener('click', e => { const r = e.target.closest('[data-i]'); if (r) pickDef(+r.dataset.i); });
  defsEl.addEventListener('mousedown', e => { if (e.target === defsEl) closeDefs(); });
  defsQ.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); closeDefs(); }
    if (e.key === 'Enter') { e.preventDefault(); pickDef(dp.on); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      dp.on = Math.max(0, Math.min(dp.items.length - 1, dp.on + (e.key === 'ArrowDown' ? 1 : -1)));
      $$('.fx-df', defsRes).forEach(r => r.classList.toggle('on', +r.dataset.i === dp.on));
      $('.fx-df.on', defsRes)?.scrollIntoView({ block: 'nearest' });
    }
  });

  // ═════════════════════════════════════════════════════════════════════
  //  SEARCH IN FILES (⇧⌘F)
  // ═════════════════════════════════════════════════════════════════════
  const grepEl = $('#fx-grep'), grepQ = $('#fx-grep-q'), grepInc = $('#fx-grep-inc'), grepRes = $('#fx-grep-res'), grepSum = $('#fx-grep-sum');
  const grepOpt = (() => { try { return JSON.parse(localStorage.getItem('fx-grep-opts')) || {}; } catch { return {}; } })();
  let grepSeq = 0, grepHits = [], grepOn = 0, grepTimer = null, grepDone = '';
  const grepKey = () => [st.site, grepQ.value, grepInc.value, grepOpt.case, grepOpt.word, grepOpt.regex].join('\u0001');
  const paintOpts = () => $$('.fx-gt', grepEl).forEach(b => b.classList.toggle('on', !!grepOpt[b.dataset.o]));
  paintOpts();

  function openGrep(seed) {
    closeFind(); closeCmds();
    grepEl.classList.add('open');
    if (!grepDone.startsWith(st.site + '\u0001')) { grepRes.innerHTML = ''; grepSum.textContent = ''; grepHits = []; grepDone = ''; }
    if (seed && !seed.includes('\n')) { grepQ.value = seed; runGrep(); }
    grepQ.focus();
    grepQ.select();
  }
  const closeGrep = () => { grepEl.classList.remove('open'); st.active?.ed?.focus(); };
  $('#fx-grep-open').addEventListener('click', () => openGrep(st.active?.ed?.cm?.getSelection()));
  grepEl.addEventListener('mousedown', e => { if (e.target === grepEl) closeGrep(); });
  $$('.fx-gt', grepEl).forEach(b => b.addEventListener('click', () => {
    grepOpt[b.dataset.o] = !grepOpt[b.dataset.o];
    try { localStorage.setItem('fx-grep-opts', JSON.stringify(grepOpt)); } catch {}
    paintOpts();
    runGrep();
    grepQ.focus();
  }));
  const queueGrep = () => { clearTimeout(grepTimer); grepTimer = setTimeout(runGrep, 350); };
  grepQ.addEventListener('input', queueGrep);
  grepInc.addEventListener('input', queueGrep);

  async function runGrep() {
    clearTimeout(grepTimer);
    const q = grepQ.value;
    const seq = ++grepSeq;
    const key = grepKey();
    grepDone = '';
    if (q.trim().length < 2) { grepRes.innerHTML = ''; grepSum.textContent = q ? 'Type at least 2 characters' : ''; grepHits = []; return; }
    grepSum.textContent = 'Searching…';
    grepRes.innerHTML = skelResults();
    const r = await get('fm_grep', { q, include: grepInc.value.trim(), case: grepOpt.case ? 1 : '', word: grepOpt.word ? 1 : '', regex: grepOpt.regex ? 1 : '' });
    if (seq !== grepSeq) return;
    if (!r.ok) { grepHits = []; grepRes.innerHTML = ''; grepSum.innerHTML = `<span class="err">${esc(r.error)}</span>`; return; }
    grepHits = r.matches;
    grepOn = 0;
    grepDone = key;
    const n = grepHits.length;
    grepSum.textContent = n
      ? `${n}${r.truncated ? '+' : ''} result${n === 1 ? '' : 's'} in ${r.files} file${r.files === 1 ? '' : 's'}${r.truncated ? ' — stopped early; narrow the search or set “Only in”' : ''}`
      : `No results${r.truncated ? ' (search stopped early — set “Only in” to narrow it)' : ''}`;
    let html = '', lastPath = null;
    grepHits.forEach((m, i) => {
      if (m.path !== lastPath) {
        const count = grepHits.filter(x => x.path === m.path).length;
        html += `<div class="fx-gf" data-i="${i}">${fileIcon(base(m.path), false)}<span class="fx-fr-n">${esc(base(m.path))}</span><span class="fx-fr-p">‎${esc(parent(m.path) || '/')}</span><span class="fx-gc">${count}</span></div>`;
        lastPath = m.path;
      }
      html += `<div class="fx-fr fx-gl ${i === grepOn ? 'on' : ''}" data-i="${i}"><span class="fx-gn">${m.line}</span><span class="fx-gx">${esc(m.pre)}<mark>${esc(m.hit)}</mark>${esc(m.post)}</span></div>`;
    });
    grepRes.innerHTML = html;
  }
  const pickGrep = i => { const m = grepHits[i]; if (!m) return; grepEl.classList.remove('open'); openAt(m.path, m.line, m.col, m.len); };
  grepRes.addEventListener('click', e => { const r = e.target.closest('[data-i]'); if (r) pickGrep(+r.dataset.i); });
  [grepQ, grepInc].forEach(inp => inp.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); closeGrep(); }
    if (e.key === 'Enter') {
      e.preventDefault();
      // results already match what's typed → open the highlighted one; else search now
      if (grepHits.length && grepDone === grepKey()) pickGrep(grepOn); else runGrep();
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      grepOn = Math.max(0, Math.min(grepHits.length - 1, grepOn + (e.key === 'ArrowDown' ? 1 : -1)));
      $$('.fx-gl', grepRes).forEach(r => r.classList.toggle('on', +r.dataset.i === grepOn));
      $('.fx-gl.on', grepRes)?.scrollIntoView({ block: 'nearest' });
    }
  }));

  // ═════════════════════════════════════════════════════════════════════
  //  COMMAND PALETTE (F1 / ⇧⌘P) — every editor command with its shortcut
  // ═════════════════════════════════════════════════════════════════════
  const cmdEl = $('#fx-cmd'), cmdQ = $('#fx-cmd-q'), cmdRes = $('#fx-cmd-res');
  let cmdItems = [], cmdOn = 0, cmdTab = null;
  function openCmds() {
    closeFind(); grepEl.classList.remove('open');
    cmdTab = st.active;
    cmdEl.classList.add('open');
    cmdQ.value = '';
    renderCmds();
    cmdQ.focus();
  }
  function closeCmds() { cmdEl.classList.remove('open'); }
  function renderCmds() {
    const words = cmdQ.value.toLowerCase().split(/\s+/).filter(Boolean);
    const hasEd = !!cmdTab?.ed?.cm;
    cmdItems = EDITOR_CMDS.filter(c => (hasEd || c.ed === false) && c.n !== 'Command palette' && words.every(w => c.n.toLowerCase().includes(w)));
    cmdOn = Math.min(cmdOn, Math.max(0, cmdItems.length - 1));
    cmdRes.innerHTML = cmdItems.length
      ? cmdItems.map((c, i) => `<div class="fx-fr ${i === cmdOn ? 'on' : ''}" data-i="${i}"><span class="fx-fr-n fx-cmd-n">${esc(c.n)}</span>${c.keys.length ? `<span class="fx-mi-k">${esc(c.keys.map(fmtKey).join('  ·  '))}</span>` : ''}</div>`).join('')
      : `<div class="fx-fr-none">${hasEd ? 'No matching command' : 'Open a file to see the editing commands'}</div>`;
  }
  function pickCmd(i) {
    const c = cmdItems[i];
    if (!c) return;
    closeCmds();
    cmdTab?.ed?.focus();
    runCmd(c, cmdTab);
  }
  cmdQ.addEventListener('input', () => { cmdOn = 0; renderCmds(); });
  cmdRes.addEventListener('click', e => { const r = e.target.closest('.fx-fr[data-i]'); if (r) pickCmd(+r.dataset.i); });
  cmdEl.addEventListener('mousedown', e => { if (e.target === cmdEl) { closeCmds(); cmdTab?.ed?.focus(); } });
  cmdQ.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); closeCmds(); cmdTab?.ed?.focus(); }
    if (e.key === 'Enter') { e.preventDefault(); pickCmd(cmdOn); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      cmdOn = Math.max(0, Math.min(cmdItems.length - 1, cmdOn + (e.key === 'ArrowDown' ? 1 : -1)));
      $$('.fx-fr', cmdRes).forEach((r, i) => r.classList.toggle('on', i === cmdOn));
      $('.fx-fr.on', cmdRes)?.scrollIntoView({ block: 'nearest' });
    }
  });

  // ═════════════════════════════════════════════════════════════════════
  //  TERMINAL PANEL (⌃`) — each command runs as a background job (api
  //  term_*, includes/TermJob.inc.php): live output, long-running dev
  //  servers, Stop (⌃C), several terminals, `cd` remembered per terminal.
  // ═════════════════════════════════════════════════════════════════════
  const tmEl = $('#fx-tm'), tmOuts = $('#fx-tm-outs'), tmTabs = $('#fx-tm-tabs');
  const tmCmd = $('#fx-tm-cmd'), tmPs = $('#fx-tm-ps'), tmStop = $('#fx-tm-stop');
  const tmIn = $('#fx-tm-in'), tmCurEl = $('#fx-tm-cur');
  const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-_]/g;
  const tm = { list: [], cur: null, seq: 0, num: 0, supported: true, user: '', host: '' };
  /** zsh-style prompt: "user@host folder %" */
  const tmPromptText = s => `${tm.user ? `${tm.user}@${tm.host} ` : ''}${s.cwd ? base(s.cwd) : st.site} %`;
  const tmShown = () => !tmEl.hidden;

  function showTerm(on = true, focus = true) {
    if (on && glShown()) showGitLog(false);
    tmEl.hidden = !on;
    $('#fx-term').classList.toggle('on', on);
    $('#fx-term').setAttribute('aria-pressed', on ? 'true' : 'false');
    if (on && !tm.list.length) newSession('', false);
    gitCheck();
    st.tabs.forEach(t => t.ed?.refresh());
    if (on && focus) tmCmd.focus();
    else if (!on) st.active?.ed?.focus();
  }
  // ⌃`: from the editor, show and focus the terminal; from the terminal, hide it
  function toggleTerm() {
    if (tmShown() && tmEl.contains(document.activeElement)) showTerm(false);
    else showTerm(true);
  }

  function newSession(cwd = '', focus = true) {
    // tabs are named like PhpStorm's: "Local", "Local (2)", …
    if (!tm.list.length) tm.num = 0;
    const s = { id: ++tm.seq, num: ++tm.num, cwd, hist: [], hIdx: -1, job: null, line: null, cr: false, pane: document.createElement('div'), lines: document.createElement('div') };
    s.pane.className = 'fx-tm-out';
    s.lines.className = 'fx-tm-lines';
    s.pane.appendChild(s.lines);
    tmOuts.appendChild(s.pane);
    tm.list.push(s);
    if (!tm.helped) {
      tm.helped = true;
      tmInfo(s, 'Commands keep running in the background (dev servers, watchers) — ⌃C stops one. '
        + 'Programs can’t read keyboard input here: give answers as flags, e.g. npm init -y.');
    }
    pickSession(s, focus);
    if (!tmShown()) showTerm(true, focus);
    return s;
  }

  function pickSession(s, focus = true) {
    tm.cur = s;
    tm.list.forEach(x => x.pane.classList.toggle('active', x === s));
    s.pane.appendChild(tmIn);            // the prompt sits right after this terminal's output
    renderTmTabs();
    renderTmInput();
    s.pane.scrollTop = s.pane.scrollHeight;
    if (focus) tmCmd.focus();
  }

  const tmWhere = s => st.site + (s.cwd ? '/' + s.cwd : '');
  const tmName = s => s.num === 1 ? 'Local' : `Local (${s.num})`;
  function renderTmTabs() {
    gitCheck();                          // after cd, or another terminal picked
    tmTabs.innerHTML = tm.list.map(s => `<div class="fx-tm-tab ${s === tm.cur ? 'on' : ''} ${s.job ? 'run' : ''}" data-id="${s.id}" `
      + `title="${esc(tmWhere(s) + (s.job ? '\nRunning: ' + s.job.cmd : ''))}">`
      + `${s.job ? '<i></i>' : ''}<span>${tmName(s)}</span>`
      + `<button class="fx-tm-x" title="Close terminal"><svg><use href="#i-x"/></svg></button></div>`).join('');
  }
  function renderTmInput() {
    const s = tm.cur;
    const busy = !!s?.job;
    // while a command runs, a real terminal shows no prompt until it ends
    tmPs.textContent = s && !busy ? tmPromptText(s) : '';
    tmPs.title = s ? tmWhere(s) : '';
    tmIn.classList.toggle('busy', busy);
    tmCmd.readOnly = busy;
    if (busy) tmCmd.value = '';
    tmStop.hidden = !busy || s.job.id === 'sync';
    tmCaret();
  }
  /** Block cursor that follows the caret (monospace: 1 character = 1ch). */
  function tmCaret() {
    const at = tmCmd.selectionStart ?? tmCmd.value.length;
    const ch = tmCurEl.getBoundingClientRect().width || 7.5;     // the cursor is 1ch wide
    tmCurEl.style.left = `${at * ch - tmCmd.scrollLeft}px`;
    tmCurEl.textContent = tmCmd.value[at] || '';
    tmIn.classList.toggle('sel', tmCmd.selectionStart !== tmCmd.selectionEnd);
  }
  ['input', 'keyup', 'click', 'select', 'focus', 'scroll'].forEach(ev => tmCmd.addEventListener(ev, () => requestAnimationFrame(tmCaret)));
  tmCmd.addEventListener('keydown', () => requestAnimationFrame(tmCaret));

  tmTabs.addEventListener('click', e => {
    const el = e.target.closest('.fx-tm-tab');
    const s = el && tm.list.find(x => x.id === +el.dataset.id);
    if (!s) return;
    if (e.target.closest('.fx-tm-x')) closeSession(s); else pickSession(s);
  });
  tmTabs.addEventListener('auxclick', e => {
    if (e.button !== 1) return;
    const el = e.target.closest('.fx-tm-tab');
    const s = el && tm.list.find(x => x.id === +el.dataset.id);
    if (s) closeSession(s);
  });

  async function closeSession(s) {
    if (s.job && s.job.id !== 'sync') {
      const v = await dialog({
        title: 'Stop the running command?',
        text: `<b>${esc(s.job.cmd)}</b> is still running in this terminal. Closing the terminal stops it.`,
        buttons: [{ label: 'Cancel', value: null }, { label: 'Stop and close', value: 'stop', cls: 'red', focus: true }],
      });
      if (v == null) return;
      await call('term_stop', { id: s.job.id });
    }
    clearTimeout(s.timer);
    s.closed = true;
    if (tmIn.parentNode === s.pane) tmEl.appendChild(tmIn);   // park the prompt
    s.pane.remove();
    tm.list.splice(tm.list.indexOf(s), 1);
    if (tm.cur !== s) { renderTmTabs(); return; }
    tm.cur = null;
    if (tm.list.length) pickSession(tm.list[tm.list.length - 1]);
    else { renderTmTabs(); showTerm(false); }
  }

  // ── output ──
  function tmAddLine(s, cls = '') {
    s.line = document.createElement('div');
    s.line.className = 'fx-tl' + (cls ? ' ' + cls : '');
    s.lines.appendChild(s.line);
    return s.line;
  }
  function tmClear(s) { s.lines.innerHTML = ''; s.line = null; }
  /** Append program output: strips colour codes; "\r" rewrites the line (progress bars). */
  function tmWrite(s, text) {
    const stick = s.pane.scrollHeight - s.pane.scrollTop - s.pane.clientHeight < 40;
    for (const part of text.replace(ANSI, '').split(/(\r\n|\n|\r)/)) {
      if (part === '\n' || part === '\r\n') { if (!s.line) tmAddLine(s); s.line = null; s.cr = false; continue; }
      if (part === '\r') { s.cr = true; continue; }
      if (!part) continue;
      if (!s.line) tmAddLine(s);
      if (s.cr) { s.line.textContent = ''; s.cr = false; }
      s.line.textContent += part;
    }
    while (s.lines.childElementCount > 5000) s.lines.firstChild.remove();
    if (stick) s.pane.scrollTop = s.pane.scrollHeight;
  }
  function tmInfo(s, text, cls = 'fx-tl-info') {
    s.line = null;
    tmAddLine(s, cls).textContent = text;
    s.line = null;
    s.pane.scrollTop = s.pane.scrollHeight;
  }
  function tmPrompt(s, cmd) {
    s.line = null;
    tmAddLine(s, 'fx-tl-cmd').innerHTML = `<span class="fx-tl-ps">${esc(tmPromptText(s))}</span> ${esc(cmd)}`;
    s.line = null;
    s.pane.scrollTop = s.pane.scrollHeight;
  }

  // ── run ──
  async function tmRun(s, raw) {
    const cmd = raw.trim();
    tmPrompt(s, cmd);
    if (!cmd) return;
    if (s.hist[0] !== cmd) s.hist.unshift(cmd);
    s.hIdx = -1;
    if (/^(clear|cls)$/.test(cmd)) { tmClear(s); return; }
    if (cmd === 'exit') { closeSession(s); return; }
    const cd = cmd.match(/^cd(?:\s+(.+))?$/);
    if (cd) {
      const r = await call('term_cd', { cwd: s.cwd, to: cd[1] || '' });
      if (!r.ok) tmInfo(s, r.error, 'fx-tl-err');
      else { s.cwd = r.cwd; renderTmTabs(); if (s === tm.cur) renderTmInput(); }
      return;
    }
    if (!tm.supported) { tmRunSync(s, cmd); return; }
    const r = await call('term_start', { cwd: s.cwd, cmd });
    if (!r.ok) { tmInfo(s, r.error, 'fx-tl-err'); return; }
    attachJob(s, r.job, 0);
  }

  function attachJob(s, job, offset) {
    s.job = { ...job, offset };
    renderTmTabs();
    renderStatus();
    if (s === tm.cur) renderTmInput();
    pollJob(s);
  }

  async function pollJob(s) {
    if (s.closed || !s.job) return;
    const r = await get('term_poll', { id: s.job.id, offset: s.job.offset });
    if (s.closed || !s.job) return;
    if (!r.ok) { tmInfo(s, r.error, 'fx-tl-err'); endJob(s); return; }
    if (r.out) tmWrite(s, r.out);
    s.job.offset = r.offset;
    if (r.running || r.more) {
      s.timer = setTimeout(() => pollJob(s), r.more ? 0 : (tmShown() && root.classList.contains('open') ? 300 : 1500));
      return;
    }
    s.line = null;
    if (r.exit != null && r.exit !== 0) tmInfo(s, r.exit === 130 ? 'Stopped' : `Exited with code ${r.exit}`, 'fx-tl-err');
    endJob(s);
  }
  function endJob(s) {
    s.job = null;
    gitCheck(true);                      // the command may have been git checkout / commit / push
    renderTmTabs();
    renderStatus();
    if (s === tm.cur) renderTmInput();
  }

  /** Windows: no background jobs yet — run and wait (run_cmd), in the terminal's folder. */
  async function tmRunSync(s, cmd) {
    s.job = { id: 'sync', cmd };
    renderTmTabs(); renderTmInput();
    tmAddLine(s, 'fx-tl-info').innerHTML = '<span class="spin"></span>';
    const spin = s.line; s.line = null;
    const r = await api('run_cmd', { site: st.site, cmd: s.cwd ? `cd "${s.cwd}" && ${cmd}` : cmd }, 'POST');
    spin.remove();
    if (!r.ok) tmInfo(s, r.error, 'fx-tl-err');
    else { tmWrite(s, (r.output || '') + '\n'); if (r.exit_code) tmInfo(s, `Exited with code ${r.exit_code}`, 'fx-tl-err'); }
    endJob(s);
  }

  async function stopCur() {
    const s = tm.cur;
    if (!s?.job || s.job.id === 'sync') return;
    tmStop.disabled = true;
    await call('term_stop', { id: s.job.id });
    tmStop.disabled = false;
  }

  /** Open a terminal in a site folder (right-click → Open in terminal): always a new tab, like PhpStorm. */
  function termAt(dir) {
    newSession(dir);
    showTerm(true);
  }

  /** New site: drop the old site's terminals (their commands keep running on the server and are picked up again next time) and reattach to this site's running commands. */
  async function termForSite() {
    tmEl.appendChild(tmIn);
    tm.list.forEach(s => { clearTimeout(s.timer); s.closed = true; s.pane.remove(); });
    tm.list = [];
    tm.cur = null;
    renderTmTabs();
    const r = await get('term_list');
    if (!r.ok) return;
    tm.supported = r.supported !== false;
    tm.user = r.user || '';
    tm.host = r.host || '';
    for (const j of r.jobs) {
      const s = newSession(j.cwd, false);
      tmPrompt(s, j.cmd);
      attachJob(s, j, 0);
    }
    if (!r.jobs.length && tmShown()) newSession('', false);
  }

  tmCmd.addEventListener('keydown', e => {
    const s = tm.cur;
    if (!s) return;
    if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'c') {
      if (s.job) { e.preventDefault(); stopCur(); }
      else if (!tmCmd.value || tmCmd.selectionStart === tmCmd.selectionEnd) { e.preventDefault(); tmPrompt(s, tmCmd.value + '^C'); tmCmd.value = ''; }
      return;
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'l') { e.preventDefault(); tmClear(s); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (s.job) return;
      const v = tmCmd.value;
      tmCmd.value = '';
      tmRun(s, v);
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      if (s.job || !s.hist.length) return;
      e.preventDefault();
      s.hIdx = e.key === 'ArrowUp' ? Math.min(s.hIdx + 1, s.hist.length - 1) : Math.max(s.hIdx - 1, -1);
      tmCmd.value = s.hIdx < 0 ? '' : s.hist[s.hIdx];
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); st.active?.ed?.focus(); }
  });
  tmStop.addEventListener('click', stopCur);
  $('#fx-tm-new').addEventListener('click', () => newSession(tm.cur?.cwd || ''));
  $('#fx-tm-hide').addEventListener('click', () => showTerm(false));
  $('#fx-term').addEventListener('click', () => (tmShown() ? showTerm(false) : showTerm(true)));
  tmOuts.addEventListener('mouseup', () => { if (!window.getSelection()?.toString()) tmCmd.focus(); });

  // ⌄ next to +: switch terminal, or open one in a chosen folder
  $('#fx-tm-pick').addEventListener('click', e => {
    const r = e.currentTarget.getBoundingClientRect();
    const fileDir = st.active ? parent(st.active.path) : null;
    popMenu(r.left, r.bottom + 4, [
      ...tm.list.map(s => ({ label: `${tmName(s)} — ${tmWhere(s)}${s.job ? '  (running)' : ''}`, on: s === tm.cur, fn: () => pickSession(s) })),
      '-',
      { label: 'New terminal', kbd: keyOf('New terminal'), fn: () => newSession(tm.cur?.cwd || '') },
      { label: `New terminal in the site folder (${st.site})`, fn: () => newSession('') },
      { label: fileDir != null ? `New terminal in this file’s folder (${fileDir || st.site})` : 'New terminal in this file’s folder', off: fileDir == null, fn: () => newSession(fileDir) },
      { label: 'New terminal in the selected tree folder', off: !st.sel, fn: () => newSession(targetDir()) },
    ]);
  });
  // ⋮ options
  $('#fx-tm-more').addEventListener('click', e => {
    const r = e.currentTarget.getBoundingClientRect();
    const s = tm.cur;
    const max = $('.fx-main', root).clientHeight - 120;
    popMenu(r.right - 240, r.bottom + 4, [
      { label: 'Clear', kbd: '⌃L', off: !s, fn: () => { tmClear(s); tmCmd.focus(); } },
      { label: 'Stop the running command', kbd: '⌃C', off: !s?.job || s.job.id === 'sync', fn: stopCur },
      { label: 'Copy all output', off: !s, fn: () => copyText(s.lines.innerText) },
      '-',
      { label: tm.h >= max - 10 ? 'Restore panel height' : 'Maximize panel', fn: () => { setTmH(tm.h >= max - 10 ? (tm.prevH || 260) : (tm.prevH = tm.h, max)); st.tabs.forEach(t => t.ed?.refresh()); } },
      { label: 'Close this terminal', off: !s, fn: () => closeSession(s) },
      { label: 'Close all terminals', off: !tm.list.length, fn: async () => { for (const x of [...tm.list]) await closeSession(x); } },
    ]);
  });

  // Panel height: drag the top edge; the ⤢ button toggles a tall panel.
  const TM_MIN = 90;
  const setTmH = h => {
    const max = $('.fx-main', root).clientHeight - 120;
    tm.h = Math.round(Math.max(TM_MIN, Math.min(max > TM_MIN ? max : h, h)));
    tmEl.style.height = tm.h + 'px';
  };
  tm.h = +(lsGetFx('fx-tm-h') || 260);
  tmEl.style.height = tm.h + 'px';
  $('#fx-tm-grip').addEventListener('pointerdown', e => {
    e.preventDefault();
    const y0 = e.clientY, h0 = tmEl.offsetHeight;
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    root.classList.add('fx-resizing');
    const move = ev => setTmH(h0 + (y0 - ev.clientY));
    const up = () => {
      grip.removeEventListener('pointermove', move);
      root.classList.remove('fx-resizing');
      try { localStorage.setItem('fx-tm-h', String(tm.h)); } catch {}
      st.tabs.forEach(t => t.ed?.refresh());
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up, { once: true });
  });

  // ═════════════════════════════════════════════════════════════════════
  //  FULL SCREEN — only the editor and the terminal fill the screen
  // ═════════════════════════════════════════════════════════════════════
  let fullHome = null;           // where #fx lived before (site page Files tab)
  /**
   * Two kinds of full screen (the ⛶ button asks which):
   *  'screen' — the whole screen: the browser's tabs and address bar hide too;
   *  'window' — fills the browser window: its tabs and address bar stay.
   */
  let fullMode = '';
  function toggleFull(on = !root.classList.contains('fx-max'), mode = lsGetFx('fx-full-mode') || 'screen') {
    if (on && root.classList.contains('fx-max') && mode !== fullMode) {      // switch kind
      fullMode = mode;
      try { localStorage.setItem('fx-full-mode', mode); } catch {}
      if (mode === 'screen') document.documentElement.requestFullscreen?.().catch(() => {});
      else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      paintFullBtn();
      return;
    }
    if (on === root.classList.contains('fx-max')) return;
    if (on) {
      fullMode = mode;
      try { localStorage.setItem('fx-full-mode', mode); } catch {}
      // Move to <body> so no ancestor can clip or offset the fixed layer.
      fullHome = { parent: root.parentNode, next: root.nextSibling };
      document.body.appendChild(root);
      root.classList.add('fx-max');
      if (mode === 'screen') document.documentElement.requestFullscreen?.().catch(() => {});
      if (!tmShown()) showTerm(true, false);
    } else {
      fullMode = '';
      root.classList.remove('fx-max');
      if (fullHome?.parent?.isConnected) fullHome.parent.insertBefore(root, fullHome.next?.parentNode === fullHome.parent ? fullHome.next : null);
      fullHome = null;
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    }
    document.body.classList.toggle('fx-max-open', on);
    paintFullBtn();
    st.tabs.forEach(t => t.ed?.refresh());
    (st.active?.ed || null)?.focus();
  }
  function paintFullBtn() {
    const on = root.classList.contains('fx-max');
    const b = $('#fx-full');
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.dataset.tip = on ? `Exit full screen (${fullMode === 'screen' ? 'whole screen' : 'browser window'})` : 'Full screen…';
    $('use', b).setAttribute('href', on ? '#i-shrink' : '#i-expand');
  }
  // Esc leaves the browser's full screen; leave ours with it (whole-screen kind only).
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && root.classList.contains('fx-max') && fullMode === 'screen') toggleFull(false);
  });
  $('#fx-full').addEventListener('click', e => {
    if (root.classList.contains('fx-max')) { toggleFull(false); return; }
    const r = e.currentTarget.getBoundingClientRect();
    const last = lsGetFx('fx-full-mode') || 'screen';
    popMenu(r.right + 6, r.top - 40, [
      { label: 'Whole screen — hide browser tabs and address bar', kbd: keyOf('Full screen: whole screen'), on: last === 'screen', fn: () => toggleFull(true, 'screen') },
      { label: 'Browser window — keep browser tabs and address bar', kbd: keyOf('Full screen: browser window'), on: last === 'window', fn: () => toggleFull(true, 'window') },
    ]);
  });

  // ── File tree: show/hide (⌘B, the Files tool button), drag to resize ──
  function toggleTree(on = root.classList.contains('fx-notree')) {
    root.classList.toggle('fx-notree', !on);
    $('#fx-ab-files').setAttribute('aria-pressed', on ? 'true' : 'false');
    try { localStorage.setItem('fx-tree', on ? '1' : '0'); } catch {}
    st.tabs.forEach(t => t.ed?.refresh());
    if (on) treeEl.focus(); else st.active?.ed?.focus();
  }
  if (lsGetFx('fx-tree') === '0') { root.classList.add('fx-notree'); $('#fx-ab-files').setAttribute('aria-pressed', 'false'); }
  $('#fx-ab-files').addEventListener('click', () => toggleTree());
  $('#fx-ab-cmds').addEventListener('click', () => openCmds());

  const bodyEl = $('#fx-body');
  const sideW = +(lsGetFx('fx-side-w') || 0);
  if (sideW) bodyEl.style.setProperty('--fx-side', sideW + 'px');
  $('#fx-side-grip').addEventListener('pointerdown', e => {
    e.preventDefault();
    const grip = e.currentTarget;
    const x0 = e.clientX, w0 = $('.fx-side', root).offsetWidth;
    let w = w0;
    grip.setPointerCapture(e.pointerId);
    root.classList.add('fx-resizing-x');
    const move = ev => { w = Math.round(Math.max(170, Math.min(640, w0 + ev.clientX - x0))); bodyEl.style.setProperty('--fx-side', w + 'px'); };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', () => {
      grip.removeEventListener('pointermove', move);
      root.classList.remove('fx-resizing-x');
      try { localStorage.setItem('fx-side-w', String(w)); } catch {}
      st.tabs.forEach(t => t.ed?.refresh());
    }, { once: true });
  });
  $('#fx-side-grip').addEventListener('dblclick', () => { bodyEl.style.removeProperty('--fx-side'); try { localStorage.removeItem('fx-side-w'); } catch {} });

  // ── ⋮ at the end of the tab bar ──
  $('#fx-tabs-more').addEventListener('click', e => {
    const r = e.currentTarget.getBoundingClientRect();
    const tab = st.active, cm = tab?.ed?.cm;
    popMenu(r.right - 230, r.bottom + 4, [
      { label: 'Save all', kbd: keyOf('Save all'), off: !st.tabs.some(t => t.dirty), fn: saveAll },
      { label: 'Close saved tabs', off: !st.tabs.some(t => !t.dirty), fn: () => closeMany(st.tabs.filter(t => !t.dirty)) },
      { label: 'Close all tabs', off: !st.tabs.length, fn: () => closeMany([...st.tabs]) },
      { label: 'Reopen closed tab', off: !st.closed.length, fn: reopenClosed },
      '-',
      { label: 'Find…', kbd: keyOf('Find'), off: !cm, fn: () => runCmd(EDITOR_CMDS.find(c => c.n === 'Find')) },
      { label: 'Replace…', kbd: keyOf('Replace'), off: !cm, fn: () => runCmd(EDITOR_CMDS.find(c => c.n === 'Replace')) },
      { label: 'Collapse all blocks', kbd: keyOf('Fold all'), off: !cm, fn: () => { cm.operation(() => cm.execCommand('foldAll')); cm.focus(); } },
      { label: 'Expand all blocks', kbd: keyOf('Unfold all'), off: !cm, fn: () => { cm.operation(() => cm.execCommand('unfoldAll')); cm.focus(); } },
      { label: 'Wrap long lines', kbd: keyOf('Toggle word wrap'), on: st.wrap, fn: toggleWrap },
      '-',
      { label: 'Download this file', off: !tab, fn: () => { location.href = dlUrl(tab.path); } },
      { label: 'Reveal in file tree', off: !tab, fn: () => { toggleTree(true); reveal(tab.path); } },
      { label: 'Copy path', off: !tab, fn: () => copyText((st.info?.root || '') + '/' + tab.path) },
      { label: 'Copy reference (path:line)', off: !cm, kbd: keyOf('Copy reference (path:line)'), fn: () => copyText(`${tab.path}:${cm.getCursor().line + 1}`) },
      '-',
      { label: 'All commands…', kbd: keyOf('Command palette'), fn: openCmds },
      { label: 'Editor settings…', kbd: keyOf('Editor settings…'), fn: openSettings },
    ]);
  });

  async function reopenClosed() {
    const p = st.closed.shift();
    if (!p) { status('No recently closed tabs', 'ok'); return; }
    await reveal(p);
    openFile(p);
  }

  // ═════════════════════════════════════════════════════════════════════
  //  SETTINGS (⚙ in the tool strip, ⌘,) — saved in this browser, applied live
  // ═════════════════════════════════════════════════════════════════════
  const ON_OFF = null;   // marker: a switch
  const SET_UI = [
    ['Appearance', 'palette', [
      { k: 'theme', l: 'Theme', d: 'Colours of the editor, file tree, tabs and terminal', o: [
        ['auto', 'Follow Site Manager (light / dark)'],
        ['islands-dark', 'Islands Dark (PhpStorm)'], ['islands-light', 'Islands Light (PhpStorm)'], ['islands-purple', 'Islands Dark Purple (PhpStorm)'],
        ['darcula', 'Darcula — classic dark (PhpStorm)'], ['classic-light', 'Classic Light (PhpStorm)'],
        ['dracula', 'Dracula'], ['monokai', 'Monokai'], ['solarized-light', 'Solarized Light'],
        ['matrix', 'Matrix — soft green terminal'],
      ] },
      { k: 'rain', l: 'Digital rain (Matrix theme)', d: 'Faint falling characters behind the code. Off by default — moving backgrounds can tire the eyes.', o: ON_OFF },
      { k: 'cursorStyle', l: 'Cursor shape', o: [['line', 'Line'], ['block', 'Block']] },
      { k: 'cursorBlink', l: 'Blinking cursor', o: ON_OFF },
    ]],
    ['Editor', 'code', [
      { k: 'lineNumbers', l: 'Line numbers', o: ON_OFF },
      { k: 'activeLine', l: 'Highlight the current line', o: ON_OFF },
      { k: 'guides', l: 'Indent guides', d: 'A faint vertical line at every indent level', o: ON_OFF },
      { k: 'foldArrows', l: 'Fold arrows in the gutter', o: ON_OFF },
      { k: 'sticky', l: 'Sticky lines', d: 'Keep the class / function you are in pinned at the top while scrolling', o: ON_OFF },
      { k: 'stickyMax', l: 'Sticky lines, at most', o: [[1, '1'], [2, '2'], [3, '3'], [5, '5']] },
      { k: 'matchWords', l: 'Highlight other copies of the word under the cursor', o: ON_OFF },
      { k: 'hoverDocs', l: 'Show docs when hovering a name', d: `Functions, classes, hooks, CSS variables … ${IS_MAC ? '⌘' : 'Ctrl'}-click a name to go to where it is defined`, o: ON_OFF },
      { k: 'whitespace', l: 'Show whitespace', o: [['off', 'Off'], ['trailing', 'Trailing only'], ['all', 'All (· for spaces, → for tabs)']] },
      { k: 'ruler', l: 'Right margin line', o: [[0, 'Off'], [80, '80 columns'], [100, '100 columns'], [120, '120 columns'], [160, '160 columns']] },
      { k: 'wrap', l: 'Wrap long lines', d: '⌥Z', o: ON_OFF },
      { k: 'scrollOff', l: 'Keep lines visible around the cursor', d: 'Lines above and below the cursor while moving through the file', r: [0, 10, 1, ' lines'] },
      { k: 'wheelZoom', l: 'Change font size with ⌘ + scroll wheel', o: ON_OFF },
    ]],
    ['Font', 'font', [
      { k: 'fontFamily', l: 'Font', d: 'Editor and terminal text', o: [
        ['jetbrains', 'JetBrains Mono'], ['firacode', 'Fira Code'], ['sourcecode', 'Source Code Pro'], ['plexmono', 'IBM Plex Mono'],
        ['robotomono', 'Roboto Mono'], ['inconsolata', 'Inconsolata'], ['ubuntumono', 'Ubuntu Mono'], ['spacemono', 'Space Mono'],
        ['sfmono', 'SF Mono (Mac)'], ['menlo', 'Menlo (Mac)'], ['consolas', 'Consolas (Windows)'], ['system', 'System monospace'],
      ] },
      { k: 'fontSize', l: 'Size', d: '⌘= / ⌘- / ⌘0, or ⌘ + scroll over the editor', r: [9, 24, 0.5, 'px'] },
      { k: 'fontWeight', l: 'Weight', d: 'Ubuntu Mono and Space Mono have Regular and Bold only', o: [[300, 'Light (300)'], [400, 'Regular (400)'], [500, 'Medium (500)'], [600, 'Semi-bold (600)'], [700, 'Bold (700)']] },
      { k: 'lineHeight', l: 'Line height', r: [1.2, 2.2, 0.05, ''] },
      { k: 'ligatures', l: 'Enable ligatures', d: 'Draw => != === <= as single symbols (JetBrains Mono, Fira Code)', o: ON_OFF },
      { k: 'boldWeight', l: 'Bold weight', d: 'Bold text: Markdown bold and headings, and the preview', o: [[500, 'Medium (500)'], [600, 'Semi-bold (600)'], [700, 'Bold (700)'], [800, 'Extra-bold (800)']] },
    ], { parent: 'Editor', preview: true, keys: ['fontFamily', 'fontSize', 'fontWeight', 'boldWeight', 'lineHeight', 'ligatures'] }],
    ['Typing', 'edit', [
      { k: 'closeBrackets', l: 'Close brackets and quotes automatically', o: ON_OFF },
      { k: 'closeTags', l: 'Close HTML tags automatically', o: ON_OFF },
      { k: 'autoComplete', l: 'Show suggestions while typing', d: '⌃Space shows them any time', o: ON_OFF },
      { k: 'completeMin', l: 'Suggest after', o: [[1, '1 letter'], [2, '2 letters'], [3, '3 letters']] },
      { k: 'indentNew', l: 'Indentation for new files', d: 'Existing files keep their own', o: [['spaces4', '4 spaces'], ['spaces2', '2 spaces'], ['tabs', 'Tabs']] },
    ]],
    ['Code checks', 'bug', [
      { k: 'liveLint', l: 'Check PHP and JSON while typing', d: 'Problems counter at the top right. PHP is always checked again before saving.', o: ON_OFF },
    ]],
    ['On save', 'check', [
      { k: 'trimTrailing', l: 'Remove trailing spaces', d: 'Not on the cursor’s line, and not in Markdown', o: ON_OFF },
      { k: 'trimEofBlank', l: 'Remove blank lines at the end of the file', o: ON_OFF },
      { k: 'finalNewline', l: 'End the file with a newline', o: ON_OFF },
    ]],
    ['Markdown', 'doc', [
      { k: 'mdView', l: 'Markdown files open in', d: 'The buttons at the top right switch a file; each file keeps the view you left it in', o: [['split', 'Editor and preview'], ['preview', 'Preview'], ['editor', 'Editor only']] },
    ]],
    ['Tabs', 'doc', [
      { k: 'maxTabs', l: 'Open tabs, at most', d: 'Opening one more closes the least recently used saved tab', o: [[0, 'No limit'], [5, '5'], [10, '10'], [15, '15'], [20, '20'], [30, '30']] },
    ]],
    ['File tree', 'folder', [
      { k: 'details', l: 'Show file dates and sizes', o: ON_OFF },
      { k: 'hidden', l: 'Show hidden files (.htaccess, .env, .git …)', o: ON_OFF },
      { k: 'recent', l: 'Highlight files changed in the last hour', o: ON_OFF },
      { k: 'tintDeps', l: 'Tint package and build folders', d: 'node_modules, vendor, dist, uploads, cache …', o: ON_OFF },
    ]],
  ];

  // font size, wrap and tree details live in their own keys
  const getSet = k => k === 'fontSize' ? st.font : k === 'wrap' ? st.wrap : k === 'details' ? st.details : set[k];
  function putSet(k, v) {
    if (k === 'fontSize') { st.font = v; try { localStorage.setItem('fx-font', String(v)); } catch {} }
    else if (k === 'wrap') { if (st.wrap !== v) toggleWrap(); return; }
    else if (k === 'details') {
      st.details = v;
      try { localStorage.setItem('fx-details', v ? '1' : '0'); } catch {}
    } else { set[k] = v; saveSet(); }
    applySettings();
  }

  const setEl = $('#fx-set');
  let setSec = 0;
  function openSettings() {
    hideMenu(); closeFind(); closeCmds(); grepEl.classList.remove('open');
    setEl.innerHTML = `<div class="fx-set-box" role="dialog" aria-modal="true" aria-label="Editor settings">
      <div class="fx-set-hd"><b>Editor settings</b>
        <label class="fx-set-q"><svg><use href="#i-search"/></svg><input id="fx-set-q" type="text" placeholder="Search settings" autocomplete="off" spellcheck="false"></label>
        <button class="fx-ibtn sm" data-s="close" title="Close (Esc)"><svg><use href="#i-x"/></svg></button></div>
      <div class="fx-set-bd"><nav class="fx-set-nav">${SET_UI.map(([n, ic, , o], i) => o?.parent
          ? `<button class="sub" data-sec="${i}">${esc(n)}</button>`
          : `<button data-sec="${i}"><svg><use href="#i-${ic}"/></svg>${esc(n)}</button>`).join('')}
        <button data-s="keys"><svg><use href="#i-cli"/></svg>Keyboard shortcuts</button></nav>
        <div class="fx-set-pane" id="fx-set-pane"></div></div>
      <div class="fx-set-ft"><span>Changes apply right away and are saved in this browser.</span><button class="fx-btn" data-s="reset">Reset to defaults</button></div>
    </div>`;
    setEl.classList.add('open');
    renderSet();
    $('#fx-set-q').focus();
  }
  function closeSettings() { setEl.classList.remove('open'); setEl.innerHTML = ''; st.active?.ed?.focus(); }

  function setRow(it) {
    const v = getSet(it.k);
    let ctl;
    if (it.r) {
      const [min, max, step, unit] = it.r;
      ctl = `<span class="fx-set-rv">${v}${unit}</span><input type="range" data-k="${it.k}" min="${min}" max="${max}" step="${step}" value="${v}">`;
    } else if (it.o === ON_OFF) {
      ctl = `<button class="fx-sw ${v ? 'on' : ''}" data-k="${it.k}" role="switch" aria-checked="${v ? 'true' : 'false'}"><i></i></button>`;
    } else {
      ctl = `<select data-k="${it.k}">${it.o.map(([val, lab]) => `<option value="${esc(String(val))}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select>`;
    }
    return `<div class="fx-set-row"><div class="fx-set-l"><div>${esc(it.l)}</div>${it.d ? `<small>${esc(it.d)}</small>` : ''}</div><div class="fx-set-c">${ctl}</div></div>`;
  }
  function renderSet() {
    const pane = $('#fx-set-pane');
    const q = ($('#fx-set-q')?.value || '').trim().toLowerCase();
    $$('.fx-set-nav button', setEl).forEach(b => b.classList.toggle('on', !q && +b.dataset.sec === setSec));
    if (q) {
      const html = SET_UI.map(([n, , items]) => {
        const hit = items.filter(it => (it.l + ' ' + (it.d || '') + ' ' + n).toLowerCase().includes(q));
        return hit.length ? `<h4>${esc(n)}</h4>${hit.map(setRow).join('')}` : '';
      }).join('');
      pane.innerHTML = html || '<div class="fx-fr-none">No setting matches</div>';
      return;
    }
    const [n, , items, opt] = SET_UI[setSec];
    if (opt?.preview) {
      pane.innerHTML = `<h3>${opt.parent ? `<span class="fx-set-crumb">${esc(opt.parent)} ›</span> ` : ''}${esc(n)}</h3><div class="fx-set-font">
        <div class="fx-set-font-l">${items.map(setRow).join('')}
          <button class="fx-set-link" data-s="font-reset">Restore defaults</button></div>
        <div class="fx-set-pv" contenteditable="plaintext-only" spellcheck="false" aria-label="Font preview — type to try your own text">${fontPreviewHtml()}</div>
      </div><small class="fx-set-pv-hint">Type in the preview to try your own text.</small>`;
      return;
    }
    pane.innerHTML = `<h3>${esc(n)}</h3>${items.map(setRow).join('')}`;
  }
  // text in the Font page's preview (kept while the page is open, like PhpStorm's)
  const FONT_PREVIEW = `Site Manager is a dashboard for your local sites.
It gives you clever code editing, a terminal and
live links, so you can focus on the bright side
of web development.

<b>Default:</b>
abcdefghijklmnopqrstuvwxyz
ABCDEFGHIJKLMNOPQRSTUVWXYZ
0123456789 (){}[]
+ - * / = .,;:!? #&$%@|^

<b>Bold:</b>
<b>abcdefghijklmnopqrstuvwxyz</b>
<b>ABCDEFGHIJKLMNOPQRSTUVWXYZ</b>
<b>0123456789 (){}[]</b>
<b>+ - * / = .,;:!? #&$%@|^</b>

<!-- -- != := === >= >- >=> |-> ->
</> #[ |||> |= ~@ => <= ===`;
  let fontPreview = FONT_PREVIEW;
  function fontPreviewHtml() {
    return esc(fontPreview).replace(/&lt;b&gt;([\s\S]*?)&lt;\/b&gt;/g, '<b>$1</b>');
  }

  setEl.addEventListener('click', e => {
    const sec = e.target.closest('[data-sec]');
    if (sec) { setSec = +sec.dataset.sec; $('#fx-set-q').value = ''; renderSet(); return; }
    const s = e.target.closest('[data-s]')?.dataset.s;
    if (s === 'close') { closeSettings(); return; }
    if (s === 'keys') { closeSettings(); openCmds(); return; }
    if (s === 'font-reset') {
      for (const k of SET_UI[setSec][3].keys) if (k !== 'fontSize') set[k] = SET_DEF[k];
      saveSet();
      st.font = 12.5; try { localStorage.setItem('fx-font', '12.5'); } catch {}
      fontPreview = FONT_PREVIEW;
      applySettings(); renderSet();
      status('Font settings restored', 'ok');
      return;
    }
    if (s === 'reset') {
      Object.assign(set, SET_DEF); saveSet();
      st.font = 12.5; try { localStorage.setItem('fx-font', '12.5'); } catch {}
      if (st.wrap) toggleWrap();
      if (st.details) putSet('details', false);
      applySettings(); renderSet();
      status('Editor settings reset', 'ok');
      return;
    }
    const sw = e.target.closest('.fx-sw');
    if (sw) {
      const on = !sw.classList.contains('on');
      sw.classList.toggle('on', on);
      sw.setAttribute('aria-checked', on ? 'true' : 'false');
      putSet(sw.dataset.k, on);
    }
  });
  setEl.addEventListener('input', e => {
    const el = e.target;
    if (el.id === 'fx-set-q') { renderSet(); return; }
    if (el.classList.contains('fx-set-pv')) { fontPreview = el.innerText; return; }
    if (el.type === 'range') {
      const v = +el.value;
      el.previousElementSibling.textContent = v + (SET_UI.flatMap(x => x[2]).find(i => i.k === el.dataset.k)?.r[3] || '');
      putSet(el.dataset.k, v);
    }
  });
  setEl.addEventListener('change', e => {
    const el = e.target;
    if (el.tagName !== 'SELECT') return;
    const cur = getSet(el.dataset.k);
    putSet(el.dataset.k, typeof cur === 'number' ? +el.value : el.value);
  });
  setEl.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); closeSettings(); } });
  setEl.addEventListener('mousedown', e => { if (e.target === setEl) closeSettings(); });
  $('#fx-ab-set').addEventListener('click', openSettings);

  // ═════════════════════════════════════════════════════════════════════
  //  OPEN / CLOSE / SWITCH SITE
  // ═════════════════════════════════════════════════════════════════════
  const siteSel = $('#fx-site');
  function fillSites() {
    const list = (typeof SITES !== 'undefined' ? SITES : []).map(s => s.name).sort((a, b) => a.localeCompare(b));
    siteSel.innerHTML = list.map(n => `<option value="${esc(n)}">${esc(n)}.test</option>`).join('');
  }

  async function switchSite(site) {
    if (site === st.site) return true;
    if (st.tabs.some(t => t.dirty)) {
      const v = await dialog({
        title: 'Unsaved changes',
        text: `Some files in <b>${esc(st.site)}</b> have unsaved changes.`,
        buttons: [{ label: 'Cancel', value: null }, { label: 'Discard', value: 'discard', cls: 'red' }, { label: 'Save all', value: 'save', cls: 'ink', focus: true }],
      });
      if (v == null) { siteSel.value = st.site; return false; }
      if (v === 'save') for (const t of st.tabs.filter(t => t.dirty)) if (!(await save(t))) { siteSel.value = st.site; return false; }
    }
    [...st.tabs].forEach(t => closeTab(t, true));
    Object.assign(st, { site, dirs: new Map(), sel: '', clip: null, info: null, closed: [] });
    siteSel.value = site;
    $('#fx-root-name').textContent = site;
    const saved = restored();
    st.expanded = new Set(saved.expanded || []);
    treeEl.innerHTML = skelTree(0, 12);
    const [info] = await Promise.all([get('fm_info'), loadDir('')]);
    if (!info.ok) { treeEl.innerHTML = `<div class="fx-loading">${esc(info.error || 'Could not open this site')}</div>`; return false; }
    st.info = info;
    // Load expanded folders parent-first; drop the ones that are gone.
    for (const d of [...st.expanded].sort((a, b) => a.split('/').length - b.split('/').length)) {
      if (!st.dirs.has(parent(d)) || !(await loadDir(d))) st.expanded.delete(d);
    }
    renderTree();
    activate(null, false);
    for (const p of saved.tabs || []) await openFile(p, false);
    const act = st.tabs.find(t => t.path === saved.active);
    if (act) activate(act, false);
    termForSite();
    indexSite();                            // code navigation (⌘-click, hover docs) — in the background
    return true;
  }
  siteSel.addEventListener('change', () => switchSite(siteSel.value));

  async function open(site, path = '') {
    fillSites();
    site = site || localStorage.getItem('fx-last-site') || SITES?.[0]?.name || '';
    if (!site) { toast('No sites yet', 'err'); return; }
    root.classList.add('open');
    root.setAttribute('aria-hidden', 'false');
    document.body.classList.add('fx-open');
    loadCM();
    if (!(await switchSite(site))) return;
    if (path) { await reveal(path); if (!isDir(path)) openFile(path); }
    else treeEl.focus();
  }

  async function close() {
    if (st.tabs.some(t => t.dirty)) {
      const v = await dialog({
        title: 'Unsaved changes',
        text: `${st.tabs.filter(t => t.dirty).map(t => `<b>${esc(t.path)}</b>`).join(', ')} — save before closing?`,
        buttons: [{ label: 'Cancel', value: null }, { label: 'Discard', value: 'discard', cls: 'red' }, { label: 'Save all', value: 'save', cls: 'ink', focus: true }],
      });
      if (v == null) return;
      if (v === 'save') { for (const t of st.tabs.filter(t => t.dirty)) if (!(await save(t))) return; }
      else for (const t of st.tabs.filter(t => t.dirty)) await reload(t);
    }
    toggleFull(false);
    root.classList.remove('open');
    root.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('fx-open');
    hideMenu();
    persist();
  }

  $('#fx-close').addEventListener('click', close);

  // Sidebar toolbar
  $$('[data-fx]', root).forEach(b => b.addEventListener('click', () => ({
    'new-file':   () => startCreate(false),
    'new-folder': () => startCreate(true),
    'upload':     () => {
      const r = b.getBoundingClientRect();
      showMenu(r.left, r.bottom + 4, targetDir());
      // Upload-only variant of the folder menu.
      menu.innerHTML = $$('.fx-mi', menu).filter(m => m.dataset.m.startsWith('up-')).map(m => m.outerHTML).join('');
      menu.querySelector('.fx-mi')?.focus();
    },
    'refresh':    () => refreshDir('').then(() => status('Refreshed', 'ok')),
    'collapse':   () => { st.expanded.clear(); renderTree(); persist(); },
  })[b.dataset.fx]?.()));

  // Global keys while the explorer is open
  document.addEventListener('keydown', e => {
    if (!root.classList.contains('open') || e.defaultPrevented) return;
    const mod = e.metaKey || e.ctrlKey;
    // Inside the editor CodeMirror handles EDITOR_CMDS first; out here (tree,
    // terminal …) the ones that don't need an editor work too.
    if (window.CodeMirror && !e.target.closest?.('.CodeMirror')) {
      const name = CodeMirror.keyName(e);
      const c = name && EDITOR_CMDS.find(c => c.ed === false && c.keys.some(k => canonKey(k) === name));
      if (c) { e.preventDefault(); runCmd(c); return; }
    }
    if (e.key === 'F1' || (mod && e.shiftKey && e.code === 'KeyP')) { e.preventDefault(); openCmds(); }
    else if (mod && e.shiftKey && e.code === 'KeyF') { e.preventDefault(); openGrep(); }
    else if (mod && e.altKey && e.code === 'KeyS') { e.preventDefault(); saveAll(); }
    else if (mod && e.key.toLowerCase() === 'p') { e.preventDefault(); openFind(); }
    else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
    else if (e.altKey && e.code === 'KeyW' && st.active) { e.preventDefault(); closeTab(st.active); }
    else if (e.key === 'Escape' && menu.classList.contains('open')) { hideMenu(); }
  });

  window.addEventListener('beforeunload', e => {
    if (st.tabs.some(t => t.dirty)) { e.preventDefault(); e.returnValue = ''; }
  });

  // Entry points: card button, IDE menu items, ⌘K. The explorer lives in
  // the site page's Files tab (site-view.js); standalone open() remains.
  document.addEventListener('click', e => {
    const b = e.target.closest('.js-files');
    if (!b) return;
    e.preventDefault();
    if (typeof closeScMenu === 'function') closeScMenu();
    if (typeof _closeAllHoverMenus === 'function') _closeAllHoverMenus();   // IDE menu
    if (typeof siteView !== 'undefined') siteView.open(b.dataset.site, 'files', { path: b.dataset.path || '' });
    else open(b.dataset.site, b.dataset.path || '');
  });

  /** Embedded use: show/hide without the unsaved-changes prompt (tabs stay open). */
  function setActive(on) {
    if (!on) toggleFull(false);
    root.classList.toggle('open', on);
    root.setAttribute('aria-hidden', on ? 'false' : 'true');
    document.body.classList.toggle('fx-open', on);
    if (!on) hideMenu();
  }

  return { open, close, setActive, hasDirty: () => st.tabs.some(t => t.dirty), site: () => st.site };
})();
