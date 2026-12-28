/* ═══════════════════════════════════════════════════════
   EXPORT / IMPORT SITES
   Both run as background jobs (api: archive_export / archive_import),
   polled through archive_job. The job keeps running if the modal is
   closed; reopening the modal shows its progress again.
═══════════════════════════════════════════════════════ */
(() => {
  const modal = document.getElementById('modal-archive');
  if (!modal) return;

  const A = {
    tab:     'export',
    running: null,     // { job, token, kind, title }
    lastRun: null,     // finished run, kept until the modal is reopened
    archive: null,     // path of the archive chosen for import
    info:    null,     // archive_inspect result
    sudoNeeded: null,
  };
  const fmtSize = b => b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : fmtBytes(b);
  const fmtDate = t => new Date(t * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const sleep   = ms => new Promise(r => setTimeout(r, ms));
  const dl      = f => `api.php?action=archive_download&file=${encodeURIComponent(f)}`;

  // ── Tabs / panes ─────────────────────────────────────────────────────
  function show(pane) {
    $$('.ar-pane', modal).forEach(p => p.hidden = p.dataset.arPane !== pane);
    $$('.ar-tab', modal).forEach(t => t.classList.toggle('active', t.dataset.arTab === pane));
    $('.ar-tabs', modal).classList.toggle('is-locked', pane === 'run');
    $('#ar-back').hidden = pane !== 'run' || !!A.running;
    syncFoot();
  }

  function syncFoot() {
    const go   = $('#ar-go');
    const pane = $$('.ar-pane', modal).find(p => !p.hidden)?.dataset.arPane;
    const note = $('#ar-foot-note');
    go.hidden = pane === 'run';
    if (pane === 'export') {
      const n = selected().length;
      go.querySelector('span').textContent = n > 1 ? `Export ${n} sites` : 'Export';
      go.querySelector('use').setAttribute('href', '#i-download');
      go.disabled = n === 0;
      note.textContent = '';
    } else if (pane === 'import') {
      go.querySelector('span').textContent = mode() === 'replace' ? 'Replace site' : 'Import';
      go.querySelector('use').setAttribute('href', '#i-upload');
      go.disabled = !A.info;
      note.textContent = '';
    } else {
      note.textContent = A.running ? 'Closing this window does not stop it.' : '';
    }
  }

  function open(tab = 'export', site = null) {
    openModal('modal-archive');
    if (A.running) { show('run'); return; }
    A.lastRun = null;
    A.tab = tab;
    if (site) {
      $$('#ar-sites input').forEach(c => c.checked = c.value === site);
      $('#ar-search').value = '';
      filterSites();
    }
    show(tab);
    loadSaved();
    if (tab === 'import') checkSudo();
  }

  document.addEventListener('click', e => {
    const o = e.target.closest('.js-archive-open');
    if (o) { open(o.dataset.tab || 'export'); return; }
    const x = e.target.closest('.js-export-site');
    if (x) { closeAllModals(); open('export', x.dataset.site); }
  });

  $$('.ar-tab', modal).forEach(t => t.addEventListener('click', () => {
    if (A.running) return;
    A.tab = t.dataset.arTab;
    show(A.tab);
    if (A.tab === 'import') checkSudo();
  }));
  $('#ar-back').addEventListener('click', () => { A.lastRun = null; show(A.tab); });

  // ── Export: site list ────────────────────────────────────────────────
  const selected = () => $$('#ar-sites input:checked').map(c => c.value);

  function filterSites() {
    const q = $('#ar-search').value.trim().toLowerCase();
    $$('#ar-sites .ar-site').forEach(l => l.hidden = q !== '' && !l.dataset.name.includes(q));
    updateCount();
  }
  function updateCount() {
    const all  = $$('#ar-sites .ar-site:not([hidden]) input');
    const n    = selected().length;
    $('#ar-count').textContent = `${n} selected`;
    $('#ar-all').checked       = all.length > 0 && all.every(c => c.checked);
    $('#ar-all').indeterminate = !$('#ar-all').checked && all.some(c => c.checked);
    syncFoot();
  }
  $('#ar-search').addEventListener('input', filterSites);
  $('#ar-sites').addEventListener('change', updateCount);
  $('#ar-all').addEventListener('change', e => {
    $$('#ar-sites .ar-site:not([hidden]) input').forEach(c => c.checked = e.target.checked);
    updateCount();
  });

  // ── Saved exports ────────────────────────────────────────────────────
  async function loadSaved() {
    const r   = await api('archive_list', {}, 'GET');
    const box = $('#ar-saved');
    const sel = $('#ar-saved-select');
    const list = r.ok ? r.exports : [];
    box.innerHTML = list.length ? list.map(x => `
      <div class="ar-saved-row" data-file="${esc(x.file)}">
        <span class="ar-saved-name mono" title="${esc(x.file)}">${esc(x.file)}</span>
        <span class="ar-saved-meta">${fmtSize(x.size)} · ${esc(fmtDate(x.created))}</span>
        <span class="ar-saved-acts">
          <a class="ar-link" href="${dl(x.file)}" download title="Download"><svg width="12" height="12"><use href="#i-download"/></svg></a>
          <button class="ar-link js-ar-use" type="button" title="Import this file"><svg width="12" height="12"><use href="#i-upload"/></svg></button>
          <button class="ar-link ar-del js-ar-del" type="button" title="Delete this file"><svg width="12" height="12"><use href="#i-trash"/></svg></button>
        </span>
      </div>`).join('') : `<p class="ar-empty">${r.ok ? 'No exports yet.' : esc(r.error || 'Could not list exports')}</p>`;

    const cur = sel.value;
    sel.innerHTML = '<option value="">…or pick a saved export</option>'
      + list.map(x => `<option value="${esc(x.file)}">${esc(x.file)} (${fmtSize(x.size)})</option>`).join('');
    if (list.some(x => x.file === cur)) sel.value = cur;
  }

  let delArmed = null;
  $('#ar-saved').addEventListener('click', async e => {
    const row = e.target.closest('.ar-saved-row');
    if (!row) return;
    const file = row.dataset.file;
    if (e.target.closest('.js-ar-use')) {
      A.tab = 'import'; show('import'); checkSudo();
      $('#ar-saved-select').value = file;
      inspect({ file });
      return;
    }
    const del = e.target.closest('.js-ar-del');
    if (!del) return;
    if (delArmed !== del) {               // two clicks, no browser dialog
      delArmed = del; del.classList.add('is-armed'); del.title = 'Click again to delete';
      setTimeout(() => { if (delArmed === del) { delArmed = null; del.classList.remove('is-armed'); del.title = 'Delete this file'; } }, 3000);
      return;
    }
    delArmed = null;
    const r = await api('archive_delete', { file }, 'POST');
    r.ok ? toast(`Deleted ${file}`) : toast(r.error || 'Delete failed', 'err');
    loadSaved();
  });
  $('#ar-reveal').addEventListener('click', () => api('archive_reveal', {}, 'POST'));

  // ── Import: choose + inspect ─────────────────────────────────────────
  $('#ar-choose').addEventListener('click', async () => {
    const r = await api('pick_path', { type: 'file', ext: 'gz,tgz' }, 'GET');
    if (!r.ok) { toast(r.error || 'Could not open the file picker', 'err'); return; }
    if (!r.path) return;
    $('#ar-saved-select').value = '';
    inspect({ path: r.path });
  });
  $('#ar-saved-select').addEventListener('change', e => { if (e.target.value) inspect({ file: e.target.value }); });

  async function inspect(q) {
    A.info = null; A.archive = null;
    $('#ar-form').hidden = true;
    $('#ar-info').hidden = false;
    $('#ar-info').innerHTML = '<span class="spin"></span> Reading the export…';
    $('#ar-file-name').textContent = q.path || q.file;
    syncFoot();

    const r = await api('archive_inspect', q, 'GET');
    if (!r.ok) { $('#ar-info').innerHTML = `<span class="ar-err">${esc(r.error || 'Could not read this file')}</span>`; return; }
    A.info = r; A.archive = r.archive;

    const s  = r.manifest.site || {};
    const wp = r.manifest.wordpress || {};
    const rows = [
      ['Site',     s.name + '.test'],
      ['Type',     s.type === 'wordpress' ? `WordPress ${wp.version || ''}` : 'Static'],
      ['Database', s.type === 'wordpress' ? (wp.db_name || 'Included')
                 : (r.manifest.database ? r.manifest.database.name + (r.manifest.database.file ? ` (from ${r.manifest.database.file})` : '') : 'None')],
      ['Exported', r.manifest.exported_at ? new Date(r.manifest.exported_at).toLocaleString() : '—'],
      ['Size',     fmtSize(r.size)],
      ['HTTPS',    s.ssl ? 'On' : 'Off'],
      ['PHP',      s.php_isolated ? s.php_isolated : 'Default'],
      ['From',     s.path || '—'],
    ];
    if ((r.manifest.excludes || []).length) rows.push(['Left out', r.manifest.excludes.join(', ')]);
    $('#ar-info').innerHTML = `<dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;

    const canReplace = !!r.existing;
    $('#ar-mode-replace').classList.toggle('is-off', !canReplace);
    $('#ar-mode-replace input').disabled = !canReplace;
    $('#ar-mode-replace small').textContent = canReplace
      ? `Overwrites ${r.existing}.test: its files and database. Its database is saved as a snapshot first.`
      : `No site called ${s.name} here to replace.`;
    modal.querySelector('input[name="ar-mode"][value="copy"]').checked = true;
    $('#ar-name').value   = r.name;
    $('#ar-parent').value = r.parent;
    applyMode();
    $('#ar-form').hidden = false;
    syncFoot();
  }

  const mode = () => modal.querySelector('input[name="ar-mode"]:checked')?.value || 'copy';
  function applyMode() {
    const rep = mode() === 'replace';
    if (rep && A.info?.existing) $('#ar-name').value = A.info.existing;
    else if (!rep && A.info && $('#ar-name').value === A.info.existing) $('#ar-name').value = A.info.name;
    $('#ar-name').readOnly    = rep;
    $('#ar-parent-row').hidden = rep;
    updatePreview();
    syncFoot();
  }
  $$('input[name="ar-mode"]', modal).forEach(r => r.addEventListener('change', applyMode));

  function updatePreview() {
    $('#ar-preview').textContent = ($('#ar-name').value.trim() || 'site') + '.test';
  }
  $('#ar-name').addEventListener('input', e => {
    e.target.value = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-');
    updatePreview();
  });
  $('#ar-parent-pick').addEventListener('click', () => browsePick('folder', $('#ar-parent')));

  async function checkSudo() {
    if (A.sudoNeeded === null) {
      const r = await api('check_sudo', {});
      A.sudoNeeded = !!r.needs_password;
    }
    $('#ar-sudo-row').hidden = !A.sudoNeeded;
  }

  // ── Go ───────────────────────────────────────────────────────────────
  $('#ar-go').addEventListener('click', async () => {
    const go = $('#ar-go');
    if (A.tab === 'export') {
      const sites = selected();
      if (!sites.length) return;
      go.disabled = true;
      const r = await api('archive_export', {
        sites, skip_dev: $('#ar-skip-dev').checked, skip_cache: $('#ar-skip-cache').checked,
      }, 'POST');
      go.disabled = false;
      if (!r.ok) { toast(r.error || 'Could not start the export', 'err'); return; }
      run({ job: r.job, token: r.token, kind: 'export',
            title: sites.length > 1 ? `Exporting ${sites.length} sites` : `Exporting ${sites[0]}` });
      return;
    }

    if (!A.info) return;
    const name = $('#ar-name').value.trim();
    if (!/^[a-z0-9-]{1,60}$/.test(name)) { toast('Use lowercase letters, numbers and dashes for the name', 'err'); return; }
    const m = mode();
    if (m === 'copy' && !$('#ar-parent').value.trim()) { toast('Choose a folder', 'err'); return; }
    if (m === 'replace' && !go.classList.contains('is-armed')) {
      go.classList.add('is-armed');
      go.querySelector('span').textContent = `Click again to replace ${name}`;
      setTimeout(() => { go.classList.remove('is-armed'); syncFoot(); }, 4000);
      return;
    }
    go.classList.remove('is-armed');
    go.disabled = true;
    const r = await api('archive_import', {
      archive: A.archive, name, mode: m, parent: $('#ar-parent').value.trim(), sudo_pass: $('#ar-sudo').value,
    }, 'POST');
    go.disabled = false;
    if (!r.ok) { toast(r.error || 'Could not start the import', 'err'); return; }
    $('#ar-sudo').value = '';
    run({ job: r.job, token: r.token, kind: 'import',
          title: m === 'replace' ? `Replacing ${name} with ${A.info.manifest.site.name}` : `Importing ${A.info.manifest.site.name} as ${name}` });
  });

  // ── Job progress ─────────────────────────────────────────────────────
  async function run(job) {
    A.running = job;
    $('#ar-run-title').textContent = job.title + '…';
    $('#ar-log').textContent = '';
    $('#ar-result').innerHTML = '';
    $('#ar-spin').hidden = false;
    show('run');

    let misses = 0, res = null;
    for (;;) {
      await sleep(1200);
      const r = await api('archive_job', { job: job.job, token: job.token }, 'GET');
      if (!r.ok) { if (++misses > 60) { res = { ok: false, error: 'Lost contact with the server' }; break; } continue; }
      misses = 0;
      const log = $('#ar-log');
      const atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 8;
      log.textContent = r.log.replace(/^\$ .*\n/, '').replace(/^\n+/, '');
      if (atEnd) log.scrollTop = log.scrollHeight;
      if (r.done) { res = r.result || { ok: r.exit_code === 0 }; break; }
    }

    A.running = null;
    A.lastRun = job;
    $('#ar-spin').hidden = true;
    $('#ar-back').hidden = false;
    syncFoot();
    showResult(job, res);
  }

  function showResult(job, res) {
    const box = $('#ar-result');
    if (job.kind === 'export') {
      const files = res.files || [];
      $('#ar-run-title').textContent = res.ok ? 'Export finished' : (files.length ? 'Export finished with errors' : 'Export failed');
      box.innerHTML = files.map(f => `
        <div class="ar-done">
          <svg width="14" height="14"><use href="#i-check"/></svg>
          <span class="mono">${esc(f.file)}</span><span class="ar-saved-meta">${fmtSize(f.size)}</span>
          <a class="btn btn-c" href="${dl(f.file)}" download><svg><use href="#i-download"/></svg> Download</a>
        </div>`).join('')
        + (res.errors || []).map(x => `<div class="ar-err">${esc(x.site)}: ${esc(x.error)}</div>`).join('')
        + (!files.length && res.error ? `<div class="ar-err">${esc(res.error)}</div>` : '');
      files.length ? toast(`Exported ${files.length} site${files.length > 1 ? 's' : ''}`) : toast('Export failed', 'err');
      loadSaved();
      return;
    }

    if (res.ok) {
      $('#ar-run-title').textContent = `Imported as ${res.name}.test`;
      box.innerHTML = `
        <div class="ar-done">
          <svg width="14" height="14"><use href="#i-check"/></svg>
          <span>${esc(res.url)}</span>
          <a class="btn" href="${esc(res.url)}" target="_blank" rel="noreferrer"><svg><use href="#i-arrow-ur"/></svg> Open site</a>
          <button class="btn btn-c" type="button" onclick="location.reload()"><svg><use href="#i-refresh"/></svg> Refresh dashboard</button>
        </div>`
        + (res.warnings || []).map(w => `<div class="ar-warn">${esc(w)}</div>`).join('');
      toast(`Imported ${res.name}`);
    } else {
      $('#ar-run-title').textContent = 'Import failed — every step was undone';
      box.innerHTML = `<div class="ar-err">${esc(res.error || 'See the log above')}</div>`;
      toast('Import failed', 'err');
    }
  }

  updateCount();
})();
