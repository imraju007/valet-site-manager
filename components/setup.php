<?php
/**
 * First-run setup wizard — a standalone page rendered by index.php before
 * the dashboard (which needs Valet, a database and WP-CLI to be useful).
 *
 * Steps: 1 System → 2 Applications → 3 Install → 4 Start.
 * Everything dynamic comes from api.php?action=setup_detect.
 *
 * Expects: $csrf
 */
$setup_asset = function (string $rel): string {
    $abs = APP_DIR . '/' . $rel;
    return $rel . (file_exists($abs) ? '?v=' . filemtime($abs) : '');
};
$host_os = Setup::hostOs();
?>
<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Set up · <?= htmlspecialchars(APP_NAME, ENT_QUOTES, 'UTF-8') ?></title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
<script>
try { document.documentElement.dataset.theme = localStorage.getItem('sh-theme') || 'dark'; } catch (e) {}
</script>
<link rel="icon" type="image/svg+xml" href="assets/favicon.svg">
<?php
preg_match_all("/@import url\\('([^']+)'\\)/", (string)file_get_contents(APP_DIR . '/dist/styles/css/styles.css'), $css_m);
foreach ($css_m[1] as $css_rel): ?>
<link rel="stylesheet" href="<?= $setup_asset('dist/styles/css/' . $css_rel) ?>">
<?php endforeach; ?>
<link rel="stylesheet" href="<?= $setup_asset('dist/styles/css/components/setup.css') ?>">
</head>
<body class="setup-page">

<?php require APP_DIR . '/components/svg-sprite.php'; ?>
<?php require APP_DIR . '/components/bg-art.php'; ?>

<div class="su">
  <!-- ── Left: brand + stepper ─────────────────────────────────────────── -->
  <aside class="su-side">
    <div class="su-brand">
      <span class="su-logo"><svg width="18" height="18"><use href="#i-globe"/></svg></span>
      <div>
        <div class="su-brand-name"><?= htmlspecialchars(APP_NAME, ENT_QUOTES, 'UTF-8') ?></div>
        <div class="su-brand-sub">First-time setup</div>
      </div>
    </div>

    <ol class="su-steps" id="su-steps">
      <li data-step="1"><span class="su-step-n">1</span><span><b>System</b><small>Your operating system</small></span></li>
      <li data-step="2"><span class="su-step-n">2</span><span><b>Applications</b><small>What to install</small></span></li>
      <li data-step="3"><span class="su-step-n">3</span><span><b>Install</b><small>Missing pieces only</small></span></li>
      <li data-step="4"><span class="su-step-n">4</span><span><b>Start</b><small>Park sites and open</small></span></li>
    </ol>

    <button class="su-skip" id="su-skip" type="button">Skip setup — I'll configure it myself</button>
  </aside>

  <!-- ── Right: step panes ─────────────────────────────────────────────── -->
  <main class="su-main">

    <!-- 1 · System -->
    <section class="su-pane" data-pane="1">
      <h1>Which system are you on?</h1>
      <p class="su-lead">Site Manager installs a different local server stack on each. We detected your system — confirm it to continue.</p>

      <div class="su-os" role="radiogroup" aria-label="Operating system">
        <?php foreach ([
          ['macos',   'macOS',   'Laravel Valet + Homebrew, MySQL, WP-CLI, phpMyAdmin, Cloudflare Tunnel'],
          ['windows', 'Windows', 'Laravel Herd (Valet for Windows), MariaDB, WP-CLI, phpMyAdmin, Cloudflare Tunnel'],
        ] as [$key, $name, $stack]):
          $is_host = $key === $host_os; ?>
        <button class="su-os-card<?= $is_host ? ' active' : ' is-off' ?>" type="button" role="radio"
                aria-checked="<?= $is_host ? 'true' : 'false' ?>" data-os="<?= $key ?>" <?= $is_host ? '' : 'disabled' ?>>
          <span class="su-os-ic">
            <?php if ($key === 'macos'): ?>
            <svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor"><path d="M16.37 12.6c-.02-2.2 1.8-3.26 1.88-3.31-1.03-1.5-2.62-1.7-3.18-1.73-1.35-.14-2.64.8-3.33.8-.69 0-1.74-.78-2.87-.76-1.47.02-2.83.86-3.59 2.18-1.53 2.66-.39 6.6 1.1 8.76.73 1.06 1.6 2.24 2.73 2.2 1.1-.05 1.51-.71 2.84-.71 1.32 0 1.7.71 2.86.69 1.18-.02 1.93-1.07 2.65-2.13.84-1.22 1.18-2.41 1.2-2.47-.03-.01-2.3-.88-2.32-3.5zM14.2 6.16c.6-.73 1.01-1.75.9-2.76-.87.04-1.92.58-2.55 1.31-.56.64-1.05 1.68-.92 2.67.97.08 1.96-.49 2.57-1.22z"/></svg>
            <?php else: ?>
            <svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><path d="M3 5.1 10.4 4v7.3H3V5.1zm0 13.8 7.4 1.1v-7.2H3v6.1zm8.2 1.2L21 21.5v-8.7h-9.8v7.3zm0-16.2v7.4H21V2.5l-9.8 1.4z"/></svg>
            <?php endif; ?>
          </span>
          <span class="su-os-name"><?= $name ?></span>
          <span class="su-os-stack"><?= $stack ?></span>
          <?php if ($is_host): ?><span class="su-pill su-pill-ok">Detected</span>
          <?php else: ?><span class="su-os-note">Run Site Manager on <?= $name ?> to set it up there</span><?php endif; ?>
        </button>
        <?php endforeach; ?>
      </div>

      <?php if ($host_os === 'other'): ?>
      <p class="su-warn">This system (<?= htmlspecialchars(PHP_OS_FAMILY, ENT_QUOTES, 'UTF-8') ?>) is not supported — Site Manager runs on macOS and Windows.</p>
      <?php endif; ?>

      <div class="su-actions">
        <span></span>
        <button class="pill" id="su-next-1" type="button" <?= $host_os === 'other' ? 'disabled' : '' ?>>Continue</button>
      </div>
    </section>

    <!-- 2 · Applications -->
    <section class="su-pane" data-pane="2" hidden>
      <h1>Choose your applications</h1>
      <p class="su-lead">Already-installed pieces are detected and left alone. Required tools are added automatically.</p>

      <div class="su-loading" id="su-detecting"><span class="su-spin"></span> Checking what's installed…</div>
      <div class="su-apps" id="su-apps"></div>

      <div class="su-deps" id="su-deps-wrap" hidden>
        <div class="su-deps-h">Also needed</div>
        <div class="su-deps-list" id="su-deps"></div>
      </div>

      <div class="su-actions">
        <button class="su-btn-ghost" data-back="1" type="button">Back</button>
        <button class="pill" id="su-next-2" type="button" disabled>Continue</button>
      </div>
    </section>

    <!-- 3 · Install -->
    <section class="su-pane" data-pane="3" hidden>
      <h1 id="su-install-h">Install</h1>
      <p class="su-lead" id="su-install-lead">Each piece installs in the background — you can watch the output below.</p>

      <div class="su-sudo" id="su-sudo" hidden>
        <label for="su-sudo-pass">
          <svg width="14" height="14"><use href="#i-lock"/></svg>
          Your Mac password
        </label>
        <p>Laravel Valet needs it once to configure Nginx and the <code>.test</code> DNS resolver. It is used for this install only and never stored.</p>
        <input type="password" id="su-sudo-pass" autocomplete="current-password" placeholder="Password">
      </div>

      <ol class="su-queue" id="su-queue"></ol>

      <div class="su-log-wrap">
        <div class="su-log-h"><span id="su-log-title">Output</span><button class="su-btn-ghost su-btn-sm" id="su-log-toggle" type="button">Hide</button></div>
        <pre class="su-log" id="su-log">Waiting to start…</pre>
      </div>

      <div class="su-actions">
        <button class="su-btn-ghost" data-back="2" type="button" id="su-back-3">Back</button>
        <button class="pill" id="su-install" type="button">Install</button>
      </div>
    </section>

    <!-- 4 · Start -->
    <section class="su-pane" data-pane="4" hidden>
      <h1>Start Site Manager</h1>
      <p class="su-lead">Parks your sites folder so every folder inside it gets its own <code>.test</code> address, starts the database, then opens the dashboard.</p>

      <div class="su-park">
        <div class="su-park-ic"><svg width="18" height="18"><use href="#i-folder"/></svg></div>
        <div>
          <div class="su-park-l">Sites folder</div>
          <div class="su-park-path" id="su-root"></div>
        </div>
      </div>
      <p class="su-warn" id="su-root-warn" hidden></p>

      <pre class="su-log" id="su-start-log" hidden></pre>
      <div id="su-start-man" hidden></div>

      <div class="su-actions">
        <button class="su-btn-ghost" data-back="3" type="button">Back</button>
        <button class="pill" id="su-start" type="button">Start &amp; open dashboard</button>
      </div>
    </section>

  </main>
</div>

<div id="toasts"></div>

<script>
const CSRF_TOKEN = <?= json_encode($csrf) ?>;
const SETUP_HOST_OS = <?= json_encode($host_os) ?>;
</script>
<script src="<?= $setup_asset('dist/styles/js/setup.js') ?>"></script>
</body>
</html>
