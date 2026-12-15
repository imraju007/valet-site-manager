/* ═══════════════════════════════════════════════════════
   LIVE URL
   Shares a site on the internet through a Cloudflare quick
   tunnel (api.php tunnel_* → includes/Tunnel.inc.php).
   Renders into the site page's "Live URL" tab (mount) or,
   without the site page, into the #modal-live sheet.
   Live sites get .is-live (row badge, sidebar "Live now").
═══════════════════════════════════════════════════════ */
const liveUrl = (() => {
  const modal = { body: $('#live-body'), foot: $('#live-foot'), inline: false };
  let cur = modal;                    // where render() draws
  let site = '', poll = null, tick = null;
  let tunnels = {};

  const siteEntry = s => (typeof SITES !== 'undefined' ? SITES : []).find(x => x.name === s);
  const ago = t => {
    const s = Math.max(0, Math.floor(Date.now() / 1000 - t));
    return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m`;
  };

  /** Mark every live site (rows, cards, buttons) and tell the shell. */
  function markCards(list) {
    tunnels = list || {};
    const on = s => { const t = tunnels[s]; return !!(t && (t.running || t.starting)); };
    $$('.js-live').forEach(b => {
      b.classList.toggle('is-live', on(b.dataset.site));
      b.title = on(b.dataset.site) ? `Live: ${tunnels[b.dataset.site].url || 'starting…'}` : 'Share a public live URL (Cloudflare tunnel)';
    });
    $$('.sc[data-site]').forEach(c => c.classList.toggle('is-live', on(c.dataset.site)));
    document.dispatchEvent(new CustomEvent('livechange', { detail: tunnels }));
  }
  async function refreshCards() {
    const r = await api('tunnel_list', null, 'GET');
    if (r.ok) markCards(r.tunnels);
  }

  function stopPolling() { clearInterval(poll); clearInterval(tick); poll = tick = null; }

  // ── Views ─────────────────────────────────────────────────────────────
  function render(s) {
    stopPolling();
    const { body, foot, inline } = cur;
    if (!body) return;
    const close = inline ? '' : '<button class="btn js-mclose">Close</button>';
    if (!inline) $('#live-hdr-dot').className = 'live-dot' + (s.running ? ' on' : s.starting ? ' wait' : '');
    const wp = siteEntry(site)?.type === 'wordpress';

    if (!s.installed) {
      body.innerHTML = `
        <p class="live-p">Live URLs use <b>cloudflared</b>, Cloudflare’s free tunnel app. It isn’t installed on this computer yet.</p>
        <div class="live-cmd"><code>${esc(s.install)}</code><button class="btn" data-a="copy" data-v="${esc(s.install)}"><svg><use href="#i-copy"/></svg></button></div>
        <p class="live-note">Install it from the setup wizard (it’s the <b>Cloudflare Tunnel</b> item), or run the command above in Terminal — then come back here.</p>`;
      foot.innerHTML = `${close}<a class="btn" href="?setup">Open setup wizard</a><button class="btn btn-c" data-a="recheck">Check again</button>`;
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
        <div class="live-meta">Live for <b class="live-age">${ago(s.started)}</b> · anyone with the link can open it until you stop sharing or this Mac sleeps/restarts.</div>
        ${wp ? `<p class="live-note">Links to <b>${esc(site)}.test</b> are rewritten to the live address for visitors only — the site itself isn’t changed. One-click <b>Admin</b> login doesn’t work through the live URL; log in with the WordPress username and password.</p>` : ''}`;
      foot.innerHTML = `${close}<button class="btn btn-r" data-a="stop"><svg><use href="#i-x"/></svg> Stop sharing</button>`;
      tick = setInterval(() => { const a = $('.live-age', body); if (a) a.textContent = ago(s.started); }, 1000);
      return;
    }

    // Not running (maybe after an error)
    body.innerHTML = `
      ${s.error ? `<div class="live-err"><b>The tunnel stopped.</b> ${esc(s.error)}</div>` : ''}
      <p class="live-p">Get a public <b>https://…trycloudflare.com</b> address for <b>${esc(site)}.test</b> — for showing a client, testing on your phone, or a webhook. Free, no Cloudflare account needed; you get a new random address each time.</p>
      <label class="live-chk"><input type="checkbox" class="live-protect" ${wp ? '' : 'disabled'}>
        <span><b>Ask visitors for a password</b>${wp ? ' — recommended if the site has test data or a simple admin password.' : ' — WordPress sites only.'}</span></label>
      <ul class="live-warn">
        <li>Anyone with the link can see the site while it’s shared${wp ? ', including the login page' : ''}.</li>
        ${wp ? '<li>Files served directly (uploads, <code>debug.log</code> if debug logging is on) are reachable too, even with a password.</li>' : ''}
        <li>Keep this Mac awake — the link stops when it sleeps, restarts, or you stop sharing.</li>
      </ul>`;
    foot.innerHTML = `${inline ? '' : '<button class="btn js-mclose">Cancel</button>'}<button class="btn btn-c" data-a="start"><svg><use href="#i-live"/></svg> Go live</button>`;
  }

  async function load(s) {
    site = s;
    cur.body.innerHTML = '<div class="live-wait"><span class="spin"></span></div>';
    cur.foot.innerHTML = '';
    const r = await api('tunnel_status', { site }, 'GET');
    if (!r.ok) { cur.body.innerHTML = `<div class="live-err">${esc(r.error || 'Could not check the tunnel')}</div>`; return; }
    render(r);
  }

  /** Sheet version (used when the site page isn't available). */
  function openModal_(s) {
    cur = modal;
    $('#live-site').textContent = `${s}.test`;
    openModal('modal-live');
    load(s);
  }

  /** Inline version: draws into the site page's Live URL tab. */
  function mount(container, s) {
    let box = $('.sv-live', container);
    if (!box) {
      container.innerHTML = '<div class="sv-live live-scope"><div class="live-b"></div><div class="mfoot live-f"></div></div>';
      box = $('.sv-live', container);
    }
    cur = { body: $('.live-b', box), foot: $('.live-f', box), inline: true };
    load(s);
  }

  // ── Actions (sheet + inline) ─────────────────────────────────────────
  document.addEventListener('click', async e => {
    const b = e.target.closest('#modal-live [data-a], .live-scope [data-a]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'copy') {
      if (await copyToClipboard(b.dataset.v || '')) {
        toast('Copied');
        const u = b.querySelector('use');
        u?.setAttribute('href', '#i-check');
        setTimeout(() => u?.setAttribute('href', '#i-copy'), 1400);
      } else toast('Could not copy', 'err');
    } else if (a === 'open') {
      window.open($('.live-link', cur.body).href, '_blank', 'noopener');
    } else if (a === 'recheck') {
      load(site);
    } else if (a === 'start') {
      b.disabled = true;
      const r = await api('tunnel_start', { site, protect: !!$('.live-protect', cur.body)?.checked }, 'POST');
      if (!r.ok) { toast(r.error || 'Could not start the tunnel', 'err'); b.disabled = false; return; }
      render({ ...r, installed: true });
      refreshCards();
    } else if (a === 'stop') {
      b.disabled = true;
      const r = await api('tunnel_stop', { site }, 'POST');
      if (!r.ok) { toast(r.error || 'Could not stop the tunnel', 'err'); b.disabled = false; return; }
      toast(`${site}.test is no longer live`);
      refreshCards();
      load(site);
    }
  });

  // Stop polling when the sheet closes (any close button, Esc, backdrop).
  if ($('#modal-live')) {
    new MutationObserver(() => { if (!$('#modal-live').classList.contains('open') && !cur.inline) stopPolling(); })
      .observe($('#modal-live'), { attributes: true, attributeFilter: ['class'] });
  }

  document.addEventListener('click', e => {
    const b = e.target.closest('.js-live');
    if (!b) return;
    e.preventDefault();
    if (typeof siteView !== 'undefined') siteView.open(b.dataset.site, 'live');
    else openModal_(b.dataset.site);
  });

  refreshCards();
  // A tunnel also ends when the Mac sleeps — keep the badges honest.
  setInterval(refreshCards, 30000);

  return { mount, stop: stopPolling, refresh: refreshCards, tunnels: () => tunnels, openSheet: openModal_ };
})();
