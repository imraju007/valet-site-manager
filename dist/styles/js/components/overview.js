/* ═══════════════════════════════════════════════════════
   OVERVIEW TILES
═══════════════════════════════════════════════════════ */
(() => {
  // Debug-log tile follows the 60 s log-size poll (see refreshLogSizes).
  document.addEventListener('logsizes', e => {
    const total = Object.values(e.detail || {}).reduce((a, b) => a + (+b || 0), 0);
    const m = fmtBytes(total).match(/^([\d.]+)\s*([A-Z]+)$/i);
    if (!m) return;
    const nEl = $('#tile-logs-num'), uEl = $('#tile-logs-unit');
    if (nEl) nEl.textContent = m[1].replace(/\.0$/, '');
    if (uEl) uEl.textContent = m[2];
  });

  // "Open tasks" tile → task board.
  $$('.tile-link[data-goto]').forEach(t => t.addEventListener('click', () => switchTab(t.dataset.goto)));
})();

/* ═══════════════════════════════════════════════════════
   INNER SCROLLING
   The site list (and each other panel) now scrolls inside its own box,
   which never fires window "scroll". The position:fixed popups (3-dot,
   Open, IDE, PHP picker, task tip) close on window scroll because they
   cannot follow their button — so forward these scrolls to window.
═══════════════════════════════════════════════════════ */
(() => {
  const forward = () => window.dispatchEvent(new Event('scroll'));
  ['#sites-container', '.panel'].forEach(sel =>
    $$(sel).forEach(el => el.addEventListener('scroll', forward, { passive: true }))
  );
})();

/* ═══════════════════════════════════════════════════════
   COPY PATH (button after the path on each card)
   navigator.clipboard only exists on secure origins (https / localhost);
   site-manager.test is usually plain http, so fall back to execCommand.
═══════════════════════════════════════════════════════ */
(() => {
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* fall through */ }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-9999px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }

  document.addEventListener('click', async e => {
    const btn = e.target.closest('.js-copy-path');
    if (!btn) return;
    e.preventDefault();
    const ok = await copyText(btn.dataset.copy || '');
    if (ok) {
      btn.classList.add('is-copied');
      btn.querySelector('use')?.setAttribute('href', '#i-check');
      setTimeout(() => {
        btn.classList.remove('is-copied');
        btn.querySelector('use')?.setAttribute('href', '#i-copy');
      }, 1400);
      toast('Path copied');
    } else {
      toast('Could not copy the path', 'err');
    }
  });
})();

/* ═══════════════════════════════════════════════════════
   PHPMYADMIN PANEL
   The card menu's "phpMyAdmin" opens the panel on that site's database;
   Reload / New tab sit in the header while the panel is open.
═══════════════════════════════════════════════════════ */
(() => {
  const frame = $('#pma-frame');
  const base  = frame?.dataset.src || 'phpmyadmin/';

  document.addEventListener('click', e => {
    const link = e.target.closest('.js-pma-open');
    if (!link) return;
    e.preventDefault();
    $$('.sc-menu.open').forEach(m => m.classList.remove('open'));
    const db = link.dataset.db || '';
    if (frame) {
      frame.src = db
        ? `${base}index.php?route=/database/structure&db=${encodeURIComponent(db)}`
        : (frame.getAttribute('src') || base);
    }
    switchTab('pma');
  });

  $('#pma-reload')?.addEventListener('click', () => {
    if (!frame) return;
    try { frame.contentWindow.location.reload(); }
    catch (err) { frame.src = frame.src; }
  });

  // "New tab" follows whatever page the frame is on.
  $('#pma-newtab')?.addEventListener('click', e => {
    try {
      const href = frame?.contentWindow?.location.href;
      if (href && href !== 'about:blank') e.currentTarget.href = href;
    } catch (err) { /* cross-origin: keep the default */ }
  });
})();

/* phpMyAdmin panel: "Allow and open" adds AllowThirdPartyFraming to its config. */
$('#pma-allow')?.addEventListener('click', async e => {
  const btn = e.currentTarget;
  btn.disabled = true;
  const r = await api('pma_enable_embed', {});
  if (!r.ok) { btn.disabled = false; toast(r.error || 'Could not update the phpMyAdmin config', 'err'); return; }
  toast('phpMyAdmin can now open here');
  location.hash = 'pma';
  location.reload();
});

/* phpMyAdmin panel: "Stop showing here" undoes "Allow and open" (click twice). */
(() => {
  const btn = $('#pma-disallow');
  if (!btn) return;
  const label = btn.querySelector('span');
  let armed = false, timer = null;
  btn.addEventListener('click', async () => {
    if (!armed) {
      armed = true;
      label.textContent = 'Click again to confirm';
      btn.classList.add('is-armed');
      timer = setTimeout(() => { armed = false; label.textContent = 'Stop showing here'; btn.classList.remove('is-armed'); }, 3000);
      return;
    }
    clearTimeout(timer);
    btn.disabled = true;
    const r = await api('pma_disable_embed', {});
    if (!r.ok) { btn.disabled = false; toast(r.error || 'Could not update the phpMyAdmin config', 'err'); return; }
    toast('phpMyAdmin will no longer open inside Site Manager');
    location.hash = 'pma';
    location.reload();
  });
})();
