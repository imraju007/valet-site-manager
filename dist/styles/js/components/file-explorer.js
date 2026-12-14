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
  };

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
  function renderTree() {
    const out = [];
    const walk = (dir, depth) => {
      const d = st.dirs.get(dir);
      if (!d) { out.push(`<div class="fx-loading" style="--d:${depth}">Loading…</div>`); return; }
      if (!d.items.length && depth > 0) out.push(`<div class="fx-more" style="--d:${depth}">empty</div>`);
      for (const it of d.items) {
        const p   = join(dir, it.name);
        const exp = it.dir && st.expanded.has(p);
        const cls = ['fx-row', exp && 'exp', st.sel === p && 'sel',
          st.clip?.cut && st.clip.path === p && 'cut',
          !it.dir && st.tabs.some(t => t.path === p) && 'open-file'].filter(Boolean).join(' ');
        const dirty = !it.dir && st.tabs.some(t => t.path === p && t.dirty);
        const tip = it.dir ? p : `${p}\n${fmtB(it.size)} · ${fmtT(it.mtime)} · ${it.perms}`;
        out.push(`<div class="${cls}" style="--d:${depth}" data-p="${esc(p)}" data-dir="${it.dir ? 1 : 0}" draggable="true" title="${esc(tip)}">`
          + (it.dir ? '<svg class="fx-chev"><use href="#i-chevd"/></svg>' : '<span class="fx-chev-sp"></span>')
          + fileIcon(it.name, it.dir, exp)
          + `<span class="fx-name">${esc(it.name)}</span>`
          + (it.link ? '<svg class="fx-link"><use href="#i-link"/></svg>' : '')
          + (dirty ? '<span class="fx-dirty-dot"></span>' : '')
          + '</div>');
        if (exp) walk(p, depth + 1);
      }
      if (d.truncated) out.push(`<div class="fx-more" style="--d:${depth}">Only the first 3000 items are shown</div>`);
    };
    walk('', 0);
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
    if (tabs > two + four) return { tabs: true, size: 4 };
    return { tabs: false, size: two > four ? 2 : 4 };
  }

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
        lineNumbers: true,
        lineWrapping: st.wrap,
        indentUnit: indent.size,
        tabSize: indent.tabs ? 4 : indent.size,
        indentWithTabs: indent.tabs,
        lineSeparator: tab.eol === 'CRLF' ? '\r\n' : null,
        matchBrackets: true,
        autoCloseBrackets: true,
        autoCloseTags: /php|html|xml|svg|twig|vue/.test(ext(tab.path)),
        styleActiveLine: true,
        readOnly,
        // Folding: braces / tags / markdown headings from the mode, plus
        // multi-line comments; files without either (YAML, .txt) fold by indent.
        // Our own gutter (see foldMarkers) marks both ends of every block.
        gutters: ['CodeMirror-linenumbers', 'fx-fold'],
        foldOptions: {
          rangeFinder: foldFinder(mode),
          widget: '⋯',
          minFoldSize: 1,
        },
        extraKeys: {
          // From the first or the last line of a block.
          'Cmd-Alt-[': c => c.__fx?.foldAt(c.getCursor().line, 'fold'),
          'Shift-Ctrl-[': c => c.__fx?.foldAt(c.getCursor().line, 'fold'),
          'Cmd-Alt-]': c => c.__fx?.foldAt(c.getCursor().line, 'unfold'),
          'Shift-Ctrl-]': c => c.__fx?.foldAt(c.getCursor().line, 'unfold'),
          'Cmd-K Cmd-0': 'foldAll', 'Ctrl-K Ctrl-0': 'foldAll',
          'Cmd-K Cmd-J': 'unfoldAll', 'Ctrl-K Ctrl-J': 'unfoldAll',
          'Cmd-S': () => save(tab), 'Ctrl-S': () => save(tab),
          'Cmd-/': 'toggleComment', 'Ctrl-/': 'toggleComment',
          'Cmd-F': 'findPersistent', 'Ctrl-F': 'findPersistent',
          'Cmd-Alt-F': 'replace', 'Shift-Ctrl-F': 'replace',
          'Cmd-L': 'jumpToLine', 'Ctrl-L': 'jumpToLine',
          'Tab': c => c.somethingSelected() ? c.indentSelection('add') : c.execCommand(indent.tabs ? 'insertTab' : 'insertSoftTab'),
          'Shift-Tab': c => c.indentSelection('subtract'),
        },
      });
      cm.__fx = foldMarkers(cm, foldFinder(mode));
      let gen = cm.changeGeneration(true);
      cm.on('changes', () => setDirty(tab, !cm.isClean(gen)));
      cm.on('cursorActivity', () => { if (st.active === tab) renderStatus(); });
      return {
        get: () => cm.getValue(),
        set: v => { cm.setValue(v); gen = cm.changeGeneration(true); },
        clean: () => { gen = cm.changeGeneration(true); },
        focus: () => cm.focus(),
        refresh: () => cm.refresh(),
        cursor: () => { const c = cm.getCursor(); return `Ln ${c.line + 1}, Col ${c.ch + 1}`; },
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
    tab.tabEl = document.createElement('div');
    tab.tabEl.className = 'fx-tab';
    tab.tabEl.setAttribute('role', 'tab');
    tabsEl.appendChild(tab.tabEl);
    updateTab(tab);
    tab.pane.innerHTML = '<div class="fx-info"><span class="spin"></span></div>';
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
    if (r.kind === 'text') {
      tab.ed = makeEditor(tab.pane, tab, r.content);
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
  async function save(tab = st.active, force = false) {
    if (!tab?.ed || tab.kind !== 'text') return false;
    if (!tab.writable) { status('This file is read-only — change its permissions first', 'err'); return false; }
    const content = tab.ed.get();
    status('Saving…');
    const r = await call('fm_save', { path: tab.path, content, hash: tab.hash || '', force });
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

  function renderChrome() { renderCrumbs(); renderStatus(); }

  function renderCrumbs() {
    const tab = st.active;
    const el = $('#fx-crumbs');
    if (!tab) { el.innerHTML = ''; return; }
    const parts = tab.path.split('/');
    el.innerHTML = `<span class="fx-crumb" data-p="">${esc(st.site)}</span>`
      + parts.map((n, i) => `<span class="fx-crumb-sep">/</span><span class="fx-crumb" data-p="${esc(parts.slice(0, i + 1).join('/'))}">${esc(n)}</span>`).join('')
      + (tab.writable === false ? '<span class="fx-badge">read-only</span>' : '');
  }
  $('#fx-crumbs').addEventListener('click', e => {
    const c = e.target.closest('.fx-crumb');
    if (c) c.dataset.p ? reveal(c.dataset.p) : (treeEl.scrollTop = 0);
  });

  function renderStatus() {
    const el = $('#fx-status');
    const tab = st.active;
    const keep = $('.fx-st-msg', el);
    const msg = keep ? [keep.textContent, keep.className] : ['', 'fx-st-msg'];
    if (!tab) { el.innerHTML = ''; return; }
    const bits = [];
    if (tab.kind === 'text' && tab.ed) {
      bits.push(`<span class="fx-st">${esc(langOf(tab.path)[1])}</span>`,
        `<span class="fx-st" data-k="cur">${tab.ed.cursor()}</span>`,
        `<span class="fx-st">${tab.indent?.tabs ? 'Tabs' : `Spaces: ${tab.indent?.size || 4}`}</span>`,
        `<span class="fx-st">${tab.eol}</span>`,
        `<span class="fx-st">${fmtB(tab.size)}</span>`,
        `<button class="fx-st ${st.wrap ? 'on' : ''}" data-k="wrap" title="Wrap long lines">Wrap</button>`);
      if (window.CodeMirror) bits.push(`<button class="fx-st" data-k="find" title="Find and replace (${MOD}F)">Find</button>`,
        `<button class="fx-st" data-k="fold" title="Collapse every block (${IS_MAC ? '⌘K ⌘0' : 'Ctrl+K Ctrl+0'})">Collapse all</button>`,
        `<button class="fx-st" data-k="unfold" title="Expand every block (${IS_MAC ? '⌘K ⌘J' : 'Ctrl+K Ctrl+J'})">Expand all</button>`);
      if (tab.svg) bits.push(`<button class="fx-st" data-k="svg" title="Show the SVG as an image">Preview</button>`);
    } else if (tab.kind) {
      bits.push(`<span class="fx-st">${esc(tab.mime || tab.kind)}</span>`, `<span class="fx-st">${fmtB(tab.size)}</span>`);
      if (tab.dims) bits.push(`<span class="fx-st">${tab.dims}</span>`);
    }
    bits.push(`<span class="${msg[1]}">${esc(msg[0])}</span>`);
    bits.push(`<a class="fx-btn" href="${dlUrl(tab.path)}" title="Download"><svg><use href="#i-download"/></svg></a>`);
    if (tab.kind === 'text') bits.push(`<button class="fx-btn ink" data-k="save" ${tab.dirty && tab.writable ? '' : 'disabled'}>Save <span style="opacity:.6;font-weight:500">${MOD}S</span></button>`);
    el.innerHTML = bits.join('');
  }

  $('#fx-status').addEventListener('click', e => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    const tab = st.active;
    if (!k || !tab) return;
    if (k === 'save') save(tab);
    if (k === 'find') tab.ed?.find();
    if (k === 'fold' || k === 'unfold') {
      const cm = tab.ed?.cm;
      if (cm) { cm.operation(() => cm.execCommand(k === 'fold' ? 'foldAll' : 'unfoldAll')); cm.focus(); }
    }
    if (k === 'wrap') {
      st.wrap = !st.wrap;
      try { localStorage.setItem('fx-wrap', st.wrap ? '1' : '0'); } catch {}
      st.tabs.forEach(t => t.ed?.wrap(st.wrap));
      renderStatus();
    }
    if (k === 'svg') {
      dialog({ title: base(tab.path), html: `<img class="fx-media" style="max-height:50vh;display:block;margin:0 auto" src="${rawUrl(tab.path)}" alt="">`,
        buttons: [{ label: 'Close', value: null, cls: 'ink', focus: true }] });
    }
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
    if (p != null && !dir) h.push(it('open', 'edit', 'Open'), div);
    if (dir) h.push(it('new-file', 'file-plus', 'New file…'), it('new-folder', 'folder-plus', 'New folder…'),
      it('up-files', 'upload', 'Upload files…'), it('up-dir', 'upload', 'Upload folder…'), div);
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
    menu.classList.add('open');
    // .fx is a containing block (backdrop-filter), so place relative to it.
    const fr = root.getBoundingClientRect();
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    menu.style.left = Math.min(x - fr.left, fr.width - mw - 8) + 'px';
    menu.style.top  = Math.max(8, Math.min(y - fr.top, fr.height - mh - 8)) + 'px';
    menu.querySelector('.fx-mi')?.focus();
  }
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
    const p = menu.dataset.p, where = menu.dataset.where;
    hideMenu();
    const abs = (st.info?.root || '') + (p ? '/' + p : '');
    ({
      'open':       () => openFile(p),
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
    navigator.clipboard?.writeText(t).then(() => status(`Copied: ${t}`, 'ok'), () => toast('Could not copy', 'err'));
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
  function openFind() { findEl.classList.add('open'); findQ.value = ''; findRes.innerHTML = ''; findQ.focus(); }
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
    Object.assign(st, { site, dirs: new Map(), sel: '', clip: null, info: null });
    siteSel.value = site;
    $('#fx-root-name').textContent = site;
    const saved = restored();
    st.expanded = new Set(saved.expanded || []);
    treeEl.innerHTML = '<div class="fx-loading">Loading…</div>';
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
    root.classList.remove('open');
    root.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('fx-open');
    hideMenu();
    persist();
  }

  $('#fx-close').addEventListener('click', close);
  $('#fx-term').addEventListener('click', () => { if (typeof openTerminal === 'function') openTerminal(st.site, 'bash'); });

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
    if (mod && e.key.toLowerCase() === 'p') { e.preventDefault(); openFind(); }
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
    root.classList.toggle('open', on);
    root.setAttribute('aria-hidden', on ? 'false' : 'true');
    document.body.classList.toggle('fx-open', on);
    if (!on) hideMenu();
  }

  return { open, close, setActive, hasDirty: () => st.tabs.some(t => t.dirty), site: () => st.site };
})();
