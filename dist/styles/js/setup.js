/* ═══════════════════════════════════════════════════════
   FIRST-RUN SETUP WIZARD
   1 System → 2 Applications → 3 Install → 4 Start
   Self-contained: the dashboard scripts are not loaded on this page.
═══════════════════════════════════════════════════════ */
(() => {
  const $  = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => [...c.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function api(action, payload = null, method = null) {
    const isGet = method === 'GET' || (!payload && method !== 'POST');
    let url = `api.php?action=${encodeURIComponent(action)}`;
    const opts = { headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': CSRF_TOKEN } };
    if (isGet) { if (payload) url += '&' + new URLSearchParams(payload); opts.method = 'GET'; }
    else { opts.method = 'POST'; opts.body = JSON.stringify(payload ?? {}); }
    try {
      const r = await fetch(url, opts);
      return await r.json();
    } catch (e) {
      return { ok: false, error: e.message, network: true };
    }
  }

  function toast(msg, type = 'ok') {
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  const st = {
    step: 1,
    data: null,          // setup_detect payload
    picked: new Set(),   // ticked app ids
    queue: [],           // [{ id, label, state, note }]
    running: false,
    logOpen: true,
    fails: {},           // id → failed automatic installs (manual steps open on the 1st)
  };

  /** Copy text; works on plain http (no navigator.clipboard there). */
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(() => true, () => false);
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return Promise.resolve(ok);
  }

  // ── Navigation ─────────────────────────────────────────────────────────
  function go(step) {
    st.step = step;
    $$('.su-pane').forEach(p => { p.hidden = +p.dataset.pane !== step; });
    $$('#su-steps li').forEach(li => {
      const n = +li.dataset.step;
      li.classList.toggle('is-active', n === step);
      li.classList.toggle('is-done', n < step);
    });
    if (step === 2) loadApps();
    if (step === 3) buildQueue();
    if (step === 4) renderStart();
    $('.su-main').scrollTop = 0;
  }
  $$('[data-back]').forEach(b => b.addEventListener('click', () => { if (!st.running) go(+b.dataset.back); }));

  // ── 1 · System ─────────────────────────────────────────────────────────
  $('#su-next-1').addEventListener('click', () => go(2));

  // ── 2 · Applications ───────────────────────────────────────────────────
  const catalog = () => st.data?.catalog ?? [];
  const status  = id => st.data?.status?.[id] ?? { installed: false, note: '' };
  const byId    = id => catalog().find(c => c.id === id);

  async function detect() {
    const r = await api('setup_detect', null, 'GET');
    if (!r.ok) { toast(r.error || 'Could not check this system', 'err'); return false; }
    st.data = r;
    return true;
  }

  async function loadApps() {
    if (!st.data) {
      $('#su-detecting').hidden = false;
      if (!(await detect())) return;
      catalog().filter(c => c.kind === 'app' && (c.locked || c.default)).forEach(c => st.picked.add(c.id));
    }
    $('#su-detecting').hidden = true;
    renderApps();
  }

  /** Every id the ticked apps need, dependencies first (catalog order). */
  function wanted() {
    const set = new Set();
    const add = id => {
      if (set.has(id)) return;
      (byId(id)?.requires ?? []).forEach(add);
      set.add(id);
    };
    st.picked.forEach(add);
    return catalog().filter(c => set.has(c.id));
  }

  function statusPill(id) {
    const s = status(id);
    return s.installed
      ? `<span class="su-pill su-pill-ok"><svg width="10" height="10"><use href="#i-check"/></svg>Installed</span>`
      : `<span class="su-pill">Not installed</span>`;
  }

  function renderApps() {
    const apps = catalog().filter(c => c.kind === 'app');
    $('#su-apps').innerHTML = apps.map(c => {
      const s = status(c.id);
      const on = st.picked.has(c.id);
      const lock = c.locked;
      const needs = (c.requires || []).map(r => byId(r)).filter(r => r && r.kind === 'app').map(r => r.label);
      return `
        <label class="su-app${on ? ' is-on' : ''}${s.installed ? ' is-installed' : ''}${lock ? ' is-locked' : ''}">
          <input type="checkbox" data-app="${c.id}" ${on ? 'checked' : ''} ${lock ? 'disabled' : ''}>
          <span class="su-app-chk"><svg width="12" height="12"><use href="#i-check"/></svg></span>
          <span class="su-app-body">
            <span class="su-app-top">
              <b>${esc(c.label)}</b>
              ${lock ? '<span class="su-pill su-pill-acc">Required</span>' : ''}
              ${statusPill(c.id)}
            </span>
            <span class="su-app-desc">${esc(c.desc)}</span>
            ${s.note ? `<span class="su-app-note">${esc(s.note)}</span>` : ''}
            ${needs.length ? `<span class="su-app-note">Needs ${esc(needs.join(' + '))}</span>` : ''}
          </span>
        </label>`;
    }).join('');

    $$('#su-apps input[data-app]').forEach(inp => inp.addEventListener('change', () => {
      const id = inp.dataset.app;
      if (inp.checked) {
        st.picked.add(id);
        // ticking an app ticks the apps it needs (phpMyAdmin → MySQL)
        (byId(id)?.requires ?? []).forEach(r => { if (byId(r)?.kind === 'app') st.picked.add(r); });
      } else {
        st.picked.delete(id);
        // unticking an app unticks the apps that need it
        catalog().forEach(c => { if (c.kind === 'app' && (c.requires || []).includes(id) && !c.locked) st.picked.delete(c.id); });
      }
      renderApps();
    }));

    const deps = wanted().filter(c => c.kind === 'dep');
    $('#su-deps-wrap').hidden = !deps.length;
    $('#su-deps').innerHTML = deps.map(c =>
      `<span class="su-dep${status(c.id).installed ? ' is-installed' : ''}" title="${esc(c.desc)}">
         ${status(c.id).installed ? '<svg width="10" height="10"><use href="#i-check"/></svg>' : '<i></i>'}
         ${esc(c.label)}
       </span>`).join('');

    $('#su-next-2').disabled = false;
  }
  $('#su-next-2').addEventListener('click', () => go(3));

  // ── 3 · Install ────────────────────────────────────────────────────────
  function buildQueue() {
    if (st.running) return;
    st.queue = wanted().filter(c => !status(c.id).installed).map(c => ({
      id: c.id, label: c.label, mode: c.mode || 'job', sudo: !!c.sudo, state: 'wait', note: '',
    }));
    const needPass = st.queue.some(q => q.sudo) && st.data?.needs_sudo;
    $('#su-sudo').hidden = !needPass;
    $('.su-log-wrap').hidden = !st.queue.length;

    if (!st.queue.length) {
      $('#su-install-h').textContent = 'Everything is installed';
      $('#su-install-lead').textContent = 'All the applications you picked are already on this machine.';
      $('#su-install').textContent = 'Continue';
    } else {
      $('#su-install-h').textContent = `Install ${st.queue.length} item${st.queue.length > 1 ? 's' : ''}`;
      $('#su-install-lead').textContent = 'Each piece installs in the background — the output streams below. Keep this tab open.';
      $('#su-install').textContent = 'Install';
    }
    renderQueue();
  }

  const STATE_TXT = { wait: 'Waiting', run: 'Installing…', user: 'Waiting for you', ok: 'Done', fail: 'Failed', skip: 'Skipped' };

  const manualSteps = id => st.data?.manual?.[id] ?? [];

  /**
   * "Do it yourself" panel: steps + Sync with Site Manager. Under a failed
   * install item (an <li>), or under the Start step (id 'start', a <div>).
   */
  function manualPanel(id, title, tag = 'li') {
    const steps = manualSteps(id);
    const n = st.fails[id] || 0;
    return `
      <${tag} class="su-man" data-man="${id}">
        <div class="su-man-h">
          <b>${esc(title)}</b>
          <span>The automatic ${id === 'start' ? 'start' : 'install'} did not work${n >= 2 ? ` (${n} tries)` : ''}. Do these steps yourself, then click <b>Sync with Site Manager</b>. It connects as soon as it finds ${id === 'start' ? 'the parked folder' : 'it'}.</span>
        </div>
        <ol class="su-man-steps">${steps.map(s => `
          <li><span class="su-man-t">${esc(s.t)}</span>${s.c ? `
            <span class="su-man-cmd"><code>${esc(s.c)}</code><button class="su-man-copy" type="button" data-copy="${esc(s.c)}" title="Copy" aria-label="Copy command"><svg width="13" height="13"><use href="#i-copy"/></svg></button></span>` : ''}
          </li>`).join('')}
        </ol>
        <div class="su-man-f">
          <button class="pill su-btn-sm" type="button" data-check="${id}">Sync with Site Manager</button>
          <span class="su-man-msg" data-msg="${id}"></span>
        </div>
      </${tag}>`;
  }

  function bindManual(scope) {
    scope.querySelectorAll('.su-man-copy').forEach(b => b.addEventListener('click', async () => {
      const ok = await copyText(b.dataset.copy);
      toast(ok ? 'Command copied' : 'Could not copy — select the text instead', ok ? 'ok' : 'err');
    }));
    scope.querySelectorAll('[data-check]').forEach(b => b.addEventListener('click', () =>
      b.dataset.check === 'start' ? syncStart(b) : checkManual(b.dataset.check, b)));
  }

  function renderQueue() {
    $('#su-queue').innerHTML = st.queue.map(q => `
      <li class="su-q su-q-${q.state}">
        <span class="su-q-ic">${
          q.state === 'ok'   ? '<svg width="12" height="12"><use href="#i-check"/></svg>' :
          q.state === 'fail' ? '<svg width="12" height="12"><use href="#i-x"/></svg>' :
          (q.state === 'run' || q.state === 'user') ? '<span class="su-spin"></span>' : '<i></i>'}</span>
        <span class="su-q-label">${esc(q.label)}</span>
        <span class="su-q-state">${esc(q.note || STATE_TXT[q.state])}</span>
        ${q.state === 'fail' && manualSteps(q.id).length ? `<button class="su-btn-ghost su-btn-sm" data-man-toggle="${q.id}" type="button">${q.man ? 'Hide manual steps' : 'Manual steps'}</button>` : ''}
        ${q.state === 'fail' ? `<button class="su-btn-ghost su-btn-sm" data-skip="${q.id}" type="button">Skip</button>` : ''}
      </li>${q.state === 'fail' && q.man && manualSteps(q.id).length ? manualPanel(q.id, `Install ${q.label} by hand`) : ''}`).join('');
    $$('[data-skip]').forEach(b => b.addEventListener('click', () => {
      const q = st.queue.find(x => x.id === b.dataset.skip);
      if (q) { q.state = 'skip'; q.note = ''; q.man = false; renderQueue(); runQueue(); }
    }));
    $$('[data-man-toggle]').forEach(b => b.addEventListener('click', () => {
      const q = st.queue.find(x => x.id === b.dataset.manToggle);
      if (q) { q.man = !q.man; renderQueue(); }
    }));
    bindManual($('#su-queue'));
  }

  /** After a manual install: detect again and, if found, mark it connected and carry on. */
  async function checkManual(id, btn) {
    const q = st.queue.find(x => x.id === id);
    if (!q || st.running) return;
    btn.disabled = true; btn.textContent = 'Syncing…';
    const found = (await detect()) && status(id).installed;
    if (!found) {
      btn.disabled = false; btn.textContent = 'Sync with Site Manager';
      const msg = $(`[data-msg="${id}"]`);
      if (msg) msg.textContent = `${q.label} was not found yet. Finish every step, then sync again.`;
      return;
    }
    q.state = 'ok'; q.note = 'Connected'; q.man = false;
    delete st.fails[id];
    renderQueue();
    toast(`${q.label} found and connected`);
    // Carry on with the rest of the queue (or show "All installed").
    runQueue();
  }

  function setLog(title, text) {
    $('#su-log-title').textContent = title;
    const el = $('#su-log');
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    el.textContent = text;
    if (atBottom) el.scrollTop = el.scrollHeight;
  }

  $('#su-log-toggle').addEventListener('click', () => {
    st.logOpen = !st.logOpen;
    $('#su-log').hidden = !st.logOpen;
    $('#su-log-toggle').textContent = st.logOpen ? 'Hide' : 'Show';
  });

  /** Poll a background job until it writes its exit code. */
  async function waitJob(job, title, q) {
    let misses = 0;
    for (;;) {
      await sleep(1200);
      const r = await api('setup_status', { job }, 'GET');
      if (!r.ok) {
        // `valet install` restarts PHP-FPM/Nginx: the page's server can be
        // briefly unreachable. Keep polling for a while before giving up.
        if (++misses > 90) return { exit_code: -1, log: 'Lost contact with the server.' };
        continue;
      }
      misses = 0;
      setLog(title, r.log);
      // Windows: Herd is installed and its own first-run window is open.
      if (q && q.state === 'run' && !r.done && r.log.includes('Finish the first-run window')) {
        q.state = 'user'; renderQueue();
      }
      if (r.done) return r;
    }
  }

  async function runStep(q) {
    q.state = 'run'; q.note = ''; renderQueue();
    const r = await api('setup_run', { step: q.id, sudo_pass: $('#su-sudo-pass').value });
    if (!r.ok) { failStep(q, r.error || 'Could not start'); return false; }

    if (r.terminal) {
      // Homebrew: the installer runs in Terminal; wait for brew to appear.
      q.state = 'user'; renderQueue();
      setLog(q.label, 'A Terminal window opened with the official Homebrew installer.\n'
        + 'Enter your Mac password there and press Return when it asks.\n'
        + 'This page notices when Homebrew is ready and carries on by itself.');
      for (;;) {
        await sleep(4000);
        if (await detect() && status(q.id).installed) break;
      }
      q.state = 'ok'; renderQueue();
      return true;
    }

    const res = await waitJob(r.job, q.label, q);
    await detect();
    if (res.exit_code === 0 && status(q.id).installed) { q.state = 'ok'; renderQueue(); return true; }
    failStep(q, res.exit_code === 0 ? 'Finished, but not detected' : `Exit code ${res.exit_code}`);
    return false;
  }

  /** A failed automatic install: the manual steps open right away. */
  function failStep(q, note) {
    st.fails[q.id] = (st.fails[q.id] || 0) + 1;
    q.state = 'fail';
    q.note = note;
    if (manualSteps(q.id).length) q.man = true;
    renderQueue();
    $(`[data-man="${q.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  async function runQueue() {
    if (st.running) return;
    st.running = true;
    $('#su-install').disabled = true;
    $('#su-back-3').disabled = true;

    let failed = false;
    for (const q of st.queue) {
      if (q.state === 'ok' || q.state === 'skip') continue;
      // Already set up by hand (found by the last detection): connect it, don't reinstall.
      if (status(q.id).installed) { q.state = 'ok'; q.note = 'Connected'; renderQueue(); continue; }
      if (!(await runStep(q))) { failed = true; break; }
    }

    st.running = false;
    $('#su-install').disabled = false;
    $('#su-back-3').disabled = false;

    if (failed) {
      $('#su-install').textContent = 'Retry';
      const f = st.queue.find(q => q.state === 'fail');
      toast(f && f.man
        ? `${f.label} could not be installed automatically. Do the manual steps, then click Sync with Site Manager`
        : 'An install step failed. Check the output, then retry or skip it', 'err');
    } else {
      $('#su-install').textContent = 'Continue';
      $('#su-install-h').textContent = 'All installed';
      toast('Installation complete');
    }
  }

  $('#su-install').addEventListener('click', async () => {
    const pending = st.queue.filter(q => q.state !== 'ok' && q.state !== 'skip');
    if (!pending.length) { go(4); return; }

    if (!$('#su-sudo').hidden && pending.some(q => q.sudo)) {
      const pass = $('#su-sudo-pass').value;
      if (!pass) { $('#su-sudo-pass').focus(); toast('Enter your Mac password first', 'err'); return; }
      $('#su-install').disabled = true;
      const r = await api('setup_check_sudo', { sudo_pass: pass });
      $('#su-install').disabled = false;
      if (!r.ok) { toast(r.error || 'Password not accepted', 'err'); $('#su-sudo-pass').select(); return; }
    }
    runQueue();
  });

  // ── 4 · Start ──────────────────────────────────────────────────────────
  function renderStart() {
    $('#su-root').textContent = st.data?.sites_root || '';
    const warn = st.data?.root_warning || '';
    $('#su-root-warn').hidden = !warn;
    $('#su-root-warn').textContent = warn;
  }

  $('#su-start').addEventListener('click', async () => {
    const btn = $('#su-start');
    btn.disabled = true;
    btn.textContent = 'Starting…';
    const log = $('#su-start-log');
    log.hidden = false;
    log.textContent = 'Parking the sites folder…';

    const r = await api('setup_run', { step: 'start', sudo_pass: $('#su-sudo-pass').value });
    if (!r.ok) { log.textContent = r.error || 'Could not start'; btn.disabled = false; btn.textContent = 'Try again'; return; }

    let res;
    for (;;) {
      await sleep(1000);
      const s = await api('setup_status', { job: r.job }, 'GET');
      if (s.ok) { log.textContent = s.log; if (s.done) { res = s; break; } }
    }
    if (res.exit_code !== 0) {
      btn.disabled = false; btn.textContent = 'Try again';
      st.fails.start = (st.fails.start || 0) + 1;
      showStartManual();
      toast('Starting failed. Do the manual steps, then click Sync with Site Manager', 'err');
      return;
    }
    await finishSetup(btn);
  });

  /** Start failed: show how to park the folder by hand. */
  function showStartManual() {
    const box = $('#su-start-man');
    if (!manualSteps('start').length) return;
    box.innerHTML = manualPanel('start', 'Start Site Manager by hand', 'div');
    box.hidden = false;
    bindManual(box);
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /** After parking by hand: check the folder is parked, then finish and open the dashboard. */
  async function syncStart(btn) {
    btn.disabled = true; btn.textContent = 'Syncing…';
    const msg = $('[data-msg="start"]');
    if (!(await detect()) || !st.data.parked) {
      btn.disabled = false; btn.textContent = 'Sync with Site Manager';
      if (msg) msg.textContent = `${st.data?.sites_root || 'The sites folder'} is not parked yet. Run the park step, then sync again.`;
      return;
    }
    if (msg) { msg.textContent = 'Parked. Opening the dashboard…'; msg.classList.add('ok'); }
    await finishSetup(btn);
  }

  async function finishSetup(btn) {
    const f = await api('setup_finish', {});
    if (!f.ok) { btn.disabled = false; btn.textContent = 'Try again'; toast(f.error || 'Could not save', 'err'); return; }
    btn.textContent = 'Opening…';
    // Served by the bootstrap server (127.0.0.1:port)? Move to the .test URL.
    location.href = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? f.dashboard_url : './';
  }

  // ── Skip ───────────────────────────────────────────────────────────────
  let skipArmed = false;
  $('#su-skip').addEventListener('click', async () => {
    const b = $('#su-skip');
    if (!skipArmed) {
      skipArmed = true;
      b.textContent = 'Click again to skip setup';
      setTimeout(() => { skipArmed = false; b.textContent = 'Skip setup — I\'ll configure it myself'; }, 3000);
      return;
    }
    const f = await api('setup_finish', { skipped: true });
    if (f.ok) location.href = './';
    else toast(f.error || 'Could not save', 'err');
  });

  go(1);
})();
