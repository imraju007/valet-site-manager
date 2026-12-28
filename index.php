<?php
require_once __DIR__ . '/app.php';

Auth::startSession();
$csrf    = Auth::csrfToken();
$db      = new Database(DB_FILE);

// ── First-run setup wizard ───────────────────────────────────────────────────
// Shown once on a new install (no db.json yet), or on demand with ?setup.
// An existing install that predates the wizard is marked as set up silently.
$show_setup = isset($_GET['setup']);
if (!$show_setup && $db->getSetup() === null) {
    if ($db->isFresh()) {
        $show_setup = true;
    } else {
        $db->saveSetup(['done' => true, 'auto' => true, 'os' => Setup::hostOs(), 'finished_at' => date('c')]);
    }
}
if ($show_setup) {
    require __DIR__ . '/components/setup.php';
    exit;
}

$root    = SITES_ROOT;
$entries = SiteScanner::allSites($root ?: '');
$archived         = $db->getArchived();
$active_entries   = array_values(array_filter($entries, fn($e) => !in_array($e['name'], $archived)));
$archived_entries = array_values(array_filter($entries, fn($e) =>  in_array($e['name'], $archived)));
$installed        = SiteScanner::detectInstalledApps();
$notes            = $db->getNotes();
$pma_url          = $db->getSettings()['db_config']['pma_url'] ?? 'http://phpmyadmin.test';

// Overview tiles
$open_tasks = 0;
foreach ($db->getAllTasks() as $site => $tasks) {
    foreach ((array)$tasks as $t) {
        if (($t['status'] ?? 'todo') !== 'done') $open_tasks++;
    }
}
$stats = [
    'all'    => count($active_entries),
    'wp'     => count(array_filter($active_entries, fn($e) => $e['type'] === 'wordpress')),
    'static' => count(array_filter($active_entries, fn($e) => $e['type'] === 'static')),
    'ssl'    => count(array_filter($active_entries, fn($e) => $e['ssl'])),
    'logs'   => array_sum(array_column($active_entries, 'log_size')),
    'tasks'  => $open_tasks,
];

/** Append the file's mtime so the browser can never serve a stale asset. */
$asset = function (string $rel): string {
    $abs = __DIR__ . '/' . $rel;
    return $rel . (file_exists($abs) ? '?v=' . filemtime($abs) : '');
};
?>
<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title><?= htmlspecialchars(APP_NAME, ENT_QUOTES, 'UTF-8') ?></title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
<script>
/* Apply the saved theme before first paint — no dark→light flash. */
try { document.documentElement.dataset.theme = localStorage.getItem('sh-theme') || 'light'; } catch (e) {}
/* Calm desktop look by default; background art and a collapsed sidebar are opt-in. */
try {
  if (localStorage.getItem('vsm-art') === '1') document.documentElement.classList.add('has-art');
  if (localStorage.getItem('vsm-side') === '0') document.documentElement.classList.add('side-collapsed');
} catch (e) {}
</script>
<link rel="icon" type="image/svg+xml" href="assets/favicon.svg">
<link rel="shortcut icon" href="assets/favicon.svg">
<link rel="apple-touch-icon" href="assets/favicon.svg">
<?php
// Link each stylesheet listed in styles.css directly, each with its own
// mtime stamp — @import'ed files are not cache-busted by styles.css?v=….
preg_match_all("/@import url\\('([^']+)'\\)/", (string)file_get_contents(__DIR__ . '/dist/styles/css/styles.css'), $css_m);
foreach ($css_m[1] as $css_rel): ?>
<link rel="stylesheet" href="<?= $asset('dist/styles/css/' . $css_rel) ?>">
<?php endforeach; ?>
</head>
<body>

<?php require_once __DIR__ . '/components/svg-sprite.php'; ?>
<?php require_once __DIR__ . '/components/bg-art.php'; ?>
<!-- Window: sidebar | toolbar + content | status bar (desktop.css) -->
<div class="shell win">
  <?php require_once __DIR__ . '/components/header.php'; ?>

  <main class="app">
    <?php require_once __DIR__ . '/components/panel-sites.php'; ?>
    <?php require_once __DIR__ . '/components/site-view.php'; ?>
    <?php require_once __DIR__ . '/components/panel-tasks.php'; ?>
    <?php require_once __DIR__ . '/components/panel-settings.php'; ?>
    <?php require_once __DIR__ . '/components/panel-archive.php'; ?>
    <?php require_once __DIR__ . '/components/panel-pma.php'; ?>
  </main>
</div>

<?php require_once __DIR__ . '/components/terminal.php'; ?>
<?php require_once __DIR__ . '/components/file-explorer.php'; ?>
<?php require_once __DIR__ . '/components/modals.php'; ?>
<?php require_once __DIR__ . '/components/live-url.php'; ?>
<?php require_once __DIR__ . '/components/tooltips.php'; ?>
<?php require_once __DIR__ . '/components/activity-log.php'; ?>

<div id="toasts"></div>

<script>
const SITES = <?php echo json_encode($active_entries, JSON_HEX_TAG | JSON_HEX_AMP); ?>;
// archived sites still open their site page (Files, Terminal … from the Archived cards)
const SITES_ARCHIVED = <?php echo json_encode($archived_entries, JSON_HEX_TAG | JSON_HEX_AMP); ?>;
const CSRF_TOKEN = <?php echo json_encode($csrf); ?>;
const IS_DESKTOP_APP = <?= IS_DESKTOP ? 'true' : 'false' ?>;
</script>
<?php foreach ([
  'dist/styles/js/scripts.js',
  'dist/styles/js/components/api.js',
  'dist/styles/js/components/activity-log.js',
  'dist/styles/js/components/theme.js',
  'dist/styles/js/components/terminal.js',
  'dist/styles/js/components/sites.js',
  'dist/styles/js/components/tasks.js',
  'dist/styles/js/components/settings.js',
  'dist/styles/js/components/modals.js',
  'dist/styles/js/components/overview.js',
  'dist/styles/js/components/archive.js',
  'dist/styles/js/components/file-explorer.js',
  'dist/styles/js/components/live-url.js',
  'dist/styles/js/components/site-view.js',
  'dist/styles/js/components/desktop-shell.js',
] as $js): ?>
<script src="<?= $asset($js) ?>"></script>
<?php endforeach; ?>
</body>
</html>
