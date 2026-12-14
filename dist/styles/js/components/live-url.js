/* ═══════════════════════════════════════════════════════
   LIVE URL
   A card's "Live" button shares the site on the internet
   through a Cloudflare quick tunnel (api.php tunnel_* →
   includes/Tunnel.inc.php). Live cards get a pulsing dot.
═══════════════════════════════════════════════════════ */
(() => {
  const body = $('#live-body'), foot = $('#live-foot');
  if (!body) return;
  let site = '', poll = null, tick = null;

  const siteEntry = s => (typeof SITES !== 'undefined' ? SITES : []).find(x => x.name === s);
  const ago = t => {
    const s = Math.max(0, Math.floor(Date.now() / 1000 - t));
    return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m`;
  };

  /** Mark every card that is live (also run on page load). */
  function markCards(tunnels) {
    $$('.js-live').forEach(b => {
      const t = tunnels[b.dataset.site];
      const on = !!(t && (t.running || t.starting));
      b.classList.toggle('is-live', on);
      b.title = on ? `Live: ${t.url || 'starting…'}` : 'Share a public live URL (Cloudflare tunnel)';
    });
  }
  async function refreshCards() {
    const r = await api('tunnel_list', null, 'GET');
    if (r.ok) markCards(r.tunnels);
  }

  function stopPolling() { clearInterval(poll); clearInterval(tick); poll = tick = null; }

  // ── Views ─────────────────────────────────────────────────────────────
  function render(s) {
    stopPolling();
    $('#live-hdr-dot').className = 'live-dot' + (s.running ? ' on' : s.starting ? ' wait' : '');
    const wp = siteEntry(site)?.type === 'wordpress';

    if (!s.installed) {
      body.innerHTML = `
        <p class="live-p">Live URLs use <b>cloudflared</b>, Cloudflare’s free tunnel app. It isn’t installed on this computer yet.</p>
        <div class="live-cmd"><code>${esc(s.install)}</code><button class="btn" data-a="copy" data-v="${esc(s.install)}"><svg><use href="#i-copy"/></svg></button></div>
        <p class="live-note">Install it from the setup wizard (it’s the <b>Cloudflare Tunnel</b> item), or run the command above in Terminal — then come back here.</p>`;
      foot.innerHTML = `<button class="btn js-mclose">Close</button><a class="btn" href="?setup">Open setup wizard</a><button class="btn btn-c" data-a="recheck">Check again</button>`;
      return;
    }

    if (s.starting) {
      body.innerHTML = `<div class="live-wait"><span class="spin"></span><div><b>Connecting to Cloudflare…</b><span>This usually takes 5–15 seconds.</span></div></div>`;
      foot.innerHTML = `<button class="btn btn-r" data-a="stop">Cancel</button>`;
      poll = setInterval(async () => {
        const r = await api('tunnel_status', { site }, 'GET');
        if (!r.ok) return;
        if (!r.starting) { render(r); refreshCards(); }
      }, 1200);
      return;
    }

    if (s.running) {
      body.innerHTML = `
        <div class="live-url">
          <span class="live-dot on"></span>
          <a href="${esc(s.url)}" target="_blank" rel="noreferrer" class="live-link">${esc(s.url.replace('https://', ''))}</a>
          <button class="btn" data-a="copy" data-v="${esc(s.url)}" title="Copy link"><svg><use href="#i-copy"/></svg></button>
          <button class="btn" data-a="open" title="Open in browser"><svg><use href="#i-arrow-ur"/></svg></button>
        </div>
        ${s.password ? `<div class="live-pass"><span>Visitors are asked for a password</span>
          <span class="live-pass-v">user <b>preview</b> · password <b>${esc(s.password)}</b></span>
          <button class="btn" data-a="copy" data-v="${esc(s.password)}" title="Copy password"><svg><use href="#i-copy"/></svg></button></div>` : ''}
        <div class="live-meta">Live for <b id="live-age">${ago(s.started)}</b> · anyone with the link can open it until you stop sharing or this Mac sleeps/restarts.</div>
        ${wp ? `<p class="live-note">Links to <b>${esc(site)}.test</b> are rewritten to the live address for visitors only — the site itself isn’t changed. One-click <b>Admin</b> login doesn’t work through the live URL; log in with the WordPress username and password.</p>` : ''}`;
      foot.innerHTML = `<button class="btn js-mclose">Close</button><button class="btn btn-r" data-a="stop"><svg><use href="#i-x"/></svg> Stop sharing</button>`;
      tick = setInterval(() => { const a = $('#live-age'); if (a) a.textContent = ago(s.started); }, 1000);
      return;
    }

    // Not running (maybe after an error)
    body.innerHTML = `
      ${s.error ? `<div class="live-err"><b>The tunnel stopped.</b> ${esc(s.error)}</div>` : ''}
      <p class="live-p">Get a public <b>https://…trycloudflare.com</b> address for <b>${esc(site)}.test</b> — for showing a client, testing on your phone, or a webhook. Free, no Cloudflare account needed; you get a new random address each time.</p>
      <label class="live-chk"><input type="checkbox" id="live-protect" ${wp ? '' : 'disabled'}>
        <span><b>Ask visitors for a password</b>${wp ? ' — recommended if the site has test data or a simple admin password.' : ' — WordPress sites only.'}</span></label>
      <ul class="live-warn">
        <li>Anyone with the link can see the site while it’s shared${wp ? ', including the login page' : ''}.</li>
        ${wp ? '<li>Files served directly (uploads, <code>debug.log</code> if debug logging is on) are reachable too, even with a password.</li>' : ''}
        <li>Keep this Mac awake — the link stops when it sleeps, restarts, or you stop sharing.</li>
      </ul>`;
    foot.innerHTML = `<button class="btn js-mclose">Cancel</button><button class="btn btn-c" data-a="start"><svg><use href="#i-live"/></svg> Go live</button>`;
  }

  async function open(s) {
    site = s;
    $('#live-site').textContent = `${s}.test`;
    body.innerHTML = '<div class="live-wait"><span class="spin"></span></div>';
    foot.innerHTML = '';
    openModal('modal-live');
    const r = await api('tunnel_status', { site }, 'GET');
    if (!r.ok) { body.innerHTML = `<div class="live-err">${esc(r.error || 'Could not check the tunnel')}</div>`; return; }
    render(r);
  }

  // ── Actions ───────────────────────────────────────────────────────────
  $('#modal-live').addEventListener('click', async e => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'copy') {
      navigator.clipboard?.writeText(b.dataset.v).then(() => toast('Copied'), () => toast('Could not copy', 'err'));
    } else if (a === 'open') {
      window.open($('.live-link').href, '_blank', 'noopener');
    } else if (a === 'recheck') {
      open(site);
    } else if (a === 'start') {
      b.disabled = true;
      const r = await api('tunnel_start', { site, protect: !!$('#live-protect')?.checked }, 'POST');
      if (!r.ok) { toast(r.error || 'Could not start the tunnel', 'err'); b.disabled = false; return; }
      render({ ...r, installed: true });
      refreshCards();
    } else if (a === 'stop') {
      b.disabled = true;
      const r = await api('tunnel_stop', { site }, 'POST');
      if (!r.ok) { toast(r.error || 'Could not stop the tunnel', 'err'); b.disabled = false; return; }
      toast(`${site}.test is no longer live`);
      refreshCards();
      open(site);
    }
  });

  // Stop polling when the modal closes (any close button, Esc, backdrop).
  new MutationObserver(() => { if (!$('#modal-live').classList.contains('open')) stopPolling(); })
    .observe($('#modal-live'), { attributes: true, attributeFilter: ['class'] });

  document.addEventListener('click', e => {
    const b = e.target.closest('.js-live');
    if (!b) return;
    e.preventDefault();
    open(b.dataset.site);
  });

  refreshCards();
})();
