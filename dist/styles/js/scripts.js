/* ═══════════════════════════════════════════════════════
   DATA + CONFIG
═══════════════════════════════════════════════════════ */
const QUICK_CMDS = {
  bash:  ['ls -la','pwd','php -v','cat wp-config.php | grep DB_NAME','df -h .'],
  wpcli: ['wp status','wp plugin list','wp theme list --status=active',
          'wp user list','wp post list --post_type=post --posts_per_page=5',
          'wp option get siteurl','wp db size','wp cron event list',
          'wp cache flush','wp transient delete --all'],
};

/* ═══════════════════════════════════════════════════════
   STATE
═══════════════════════════════════════════════════════ */
const S = {
  theme:      localStorage.getItem('sh-theme') || 'light',
  view:       localStorage.getItem('sh-view')  || 'grid-4',
  filter:     'all',
  sort:       'az',
  typeFilter: 'all',
  project:  localStorage.getItem('sh-proj')  || '',
  tasks:    {},
  dbg:      {},           // { [site]: bool|'?' }
  tp: {
    open:   false,
    site:   null,
    mode:   'bash',
    hist:   [],
    hIdx:   -1,
  },
  logSite:  null,
  dragging: null,
  php:      {},   // { [site]: 'X.Y' }
};

/* ═══════════════════════════════════════════════════════
   UTILITIES
═══════════════════════════════════════════════════════ */
const $  = (sel, ctx=document) => ctx.querySelector(sel);
const $$ = (sel, ctx=document) => [...ctx.querySelectorAll(sel)];
const esc = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

/* Copy to the clipboard. navigator.clipboard only exists on secure origins
   (https / localhost) and site-manager.test is usually plain http, so fall
   back to a hidden textarea + execCommand. Resolves true/false. */
async function copyToClipboard(text) {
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
  // inside an open modal <dialog> the textarea must sit in the dialog to be selectable
  (document.querySelector('dialog[open]') || document.body).appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  ta.remove();
  return ok;
}
