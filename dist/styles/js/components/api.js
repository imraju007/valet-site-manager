/* ═══════════════════════════════════════════════════════
   API + UTILITIES
═══════════════════════════════════════════════════════ */
function toast(msg, type='ok') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

/**
 * One-click WP Admin. In the browser: open auto-login.php in a new tab (it redirects).
 * In the desktop app: ask auto-login.php for the one-shot login URL and hand that
 * straight to the system browser. Opening auto-login.php in an app window made the
 * window fetch the login file first, so the browser then got "page not found".
 */
async function openWpAdmin(adminUrl) {
  if (typeof IS_DESKTOP_APP === 'undefined' || !IS_DESKTOP_APP) { window.open(adminUrl, '_blank', 'noopener'); return; }
  try {
    const r = await fetch(adminUrl + (adminUrl.includes('?') ? '&' : '?') + 'json=1',
      { headers: { 'Accept': 'application/json', 'X-CSRF-Token': CSRF_TOKEN }, cache: 'no-store' });
    const j = await r.json();
    if (!j.ok || !j.url) { toast(j.error || 'Could not log in', 'err'); return; }
    // A navigation away from the dashboard: the app opens it in the browser, the page stays.
    location.assign(j.url);
  } catch (e) {
    toast('Could not log in: ' + e.message, 'err');
  }
}
// Every "WP Admin" link (site cards, site page …) goes through openWpAdmin in the desktop app.
document.addEventListener('click', e => {
  const a = e.target.closest?.('a[href*="auto-login.php"]');
  if (!a || typeof IS_DESKTOP_APP === 'undefined' || !IS_DESKTOP_APP || e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  openWpAdmin(a.href);
}, true);

/**
 * Desktop app: the same address under the other loopback name (127.0.0.1 ↔ localhost).
 * The app keeps its own origin in its windows, so a new-tab link to its own server
 * (phpMyAdmin) opened another Site Manager window; under the other name it is not
 * "own" and goes to the system browser. Same PHP server, allowed by the local-only guard.
 */
function inBrowserUrl(href) {
  const u = new URL(href, location.href);
  if (u.origin === location.origin) u.hostname = u.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
  return u.href;
}
// phpMyAdmin "new tab" links (header New tab, "Open in a new tab instead") → the browser.
// Bubble phase: #pma-newtab first points its href at the page the frame is on.
document.addEventListener('click', e => {
  if (typeof IS_DESKTOP_APP === 'undefined' || !IS_DESKTOP_APP || e.defaultPrevented || e.button !== 0) return;
  const a = e.target.closest?.('a[target="_blank"][href]');
  if (!a) return;
  const u = new URL(a.href, location.href);
  if (u.origin !== location.origin || !u.pathname.startsWith('/phpmyadmin')) return;
  e.preventDefault();
  window.open(inBrowserUrl(u.href), '_blank', 'noopener');
});

async function api(action, payload=null, method=null) {
  const isGet = method==='GET' || (!payload && method!=='POST');
  let url = `api.php?action=${encodeURIComponent(action)}`;
  const opts = { headers: {'Content-Type':'application/json', 'X-CSRF-Token': CSRF_TOKEN} };
  if (isGet) {
    if (payload) url += '&' + new URLSearchParams(payload);
    opts.method = 'GET';
  } else {
    opts.method = 'POST';
    opts.body = JSON.stringify(payload ?? {});
  }
  try {
    const r = await fetch(url, opts);
    return r.json();
  } catch(e) {
    return { ok: false, error: e.message };
  }
}

async function browsePick(type, inputEl, ext) {
  const q = { type };
  if (type === 'file' && ext) q.ext = ext;
  const r = await api('pick_path', q, 'GET');
  if (r.ok && r.path) inputEl.value = r.path;
}

/** Append picked path(s) to a newline-separated textarea, skipping duplicates. */
async function browsePickAppend(type, textareaEl, ext) {
  const q = { type };
  if (type === 'file' && ext) q.ext = ext;
  const r = await api('pick_path', q, 'GET');
  if (!r.ok) { toast(r.error || 'Could not open file picker', 'err'); return; }

  const picked = r.paths?.length ? r.paths : (r.path ? [r.path] : []);
  if (!picked.length) return;

  const lines = textareaEl.value.split('\n').map(l => l.trim()).filter(Boolean);
  picked.forEach(p => { if (!lines.includes(p)) lines.push(p); });
  textareaEl.value = lines.join('\n');
  textareaEl.dispatchEvent(new Event('input', { bubbles: true }));
}

function fmtBytes(b) {
  if (b < 1024) return b + ' B';
  if (b < 1048576) return (b/1024).toFixed(1) + ' KB';
  return (b/1048576).toFixed(1) + ' MB';
}

function openModal(id)  { $(`#${id}`).classList.add('open') }
function closeModal(id) { $(`#${id}`).classList.remove('open') }
function closeAllModals(){ $$('.modal.open').forEach(m=>m.classList.remove('open')) }
