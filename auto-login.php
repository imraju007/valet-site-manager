<?php
declare(strict_types=1);

/**
 * One-click WP Admin login.
 *
 * The login has to run on the site's own domain: WordPress sets host-only
 * auth cookies, so cookies set while answering site-manager.test never reach
 * my-site.test. So this script drops a one-shot login file into the site's
 * root and redirects the browser to it. That file deletes itself on its first
 * request, refuses to run once it is older than 60 seconds, logs in as the
 * configured admin user (falling back to the first administrator) and
 * redirects to wp-admin. No password is needed, so it keeps working after
 * the site's admin password is changed.
 */

require_once __DIR__ . '/app.php';

// ?json=1 (the desktop app): answer {ok, url} instead of redirecting, so the
// dashboard hands the login URL straight to the browser. Opened in an app window,
// the redirect target was fetched there first, using up the one-shot file before
// the browser got it ("page not found"). Needs the dashboard's CSRF token.
$json = isset($_GET['json']);
if ($json) {
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    if (session_status() === PHP_SESSION_NONE) session_start();
    $tok = (string)($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '');
    if (!isset($_SESSION['csrf']) || !hash_equals($_SESSION['csrf'], $tok)) {
        http_response_code(403);
        exit(json_encode(['ok' => false, 'error' => 'Invalid CSRF token']));
    }
}

$fail = static function (string $msg, int $code = 404) use ($json): never {
    http_response_code($code);
    if ($json) exit(json_encode(['ok' => false, 'error' => $msg]));
    $m = htmlspecialchars($msg, ENT_QUOTES, 'UTF-8');
    echo "<!doctype html><meta charset=utf-8><title>WP Admin login</title>"
       . "<body style=\"font:15px system-ui;display:grid;place-items:center;min-height:90vh;background:#ecedeb;color:#1c1d1b\">"
       . "<p>{$m}</p></body>";
    exit;
};

$root  = SITES_ROOT;
$site  = (string)($_GET['site'] ?? '');
$entry = SiteScanner::entry($site, $root);

if ($entry === null || $entry['type'] !== 'wordpress') {
    $fail('Site not found.');
}

$path = $entry['path'];
if (!file_exists($path . '/wp-load.php')) {
    if ($json) exit(json_encode(['ok' => true, 'url' => $entry['url'] . '/wp-login.php']));
    header('Location: ' . $entry['url'] . '/wp-login.php');
    exit;
}

$db       = new Database(DB_FILE);
$username = trim((string)($db->getSettings()['wp_admin_config']['user'] ?? '')) ?: 'admin';

// Sweep login files abandoned by an earlier click that never arrived.
foreach (glob($path . '/vsm-login-*.php') ?: [] as $old) {
    if (time() - (int)@filemtime($old) > 60) @unlink($old);
}

$token = bin2hex(random_bytes(16));
$name  = "vsm-login-{$token}.php";
$user  = var_export($username, true);

$code = <<<PHP
<?php
// One-shot login created by Site Manager. Self-deletes; expires after 60 s.
\$__vsm_fresh = (time() - (int)@filemtime(__FILE__)) < 60;
@unlink(__FILE__);
if (!\$__vsm_fresh) { http_response_code(410); exit('This login link has expired.'); }
// Never through a live-URL tunnel: one-click login is for this Mac only.
if (!empty(\$_SERVER['HTTP_CF_RAY']) || !empty(\$_SERVER['HTTP_CF_CONNECTING_IP'])) { http_response_code(403); exit; }

require __DIR__ . '/wp-load.php';

\$u = get_user_by('login', {$user});
if (!\$u || !user_can(\$u, 'manage_options')) {
    \$admins = get_users(['role' => 'administrator', 'number' => 1, 'orderby' => 'ID', 'order' => 'ASC']);
    \$u = \$admins[0] ?? null;
}
if (!\$u) { wp_safe_redirect(wp_login_url(admin_url())); exit; }

wp_set_current_user(\$u->ID);
wp_set_auth_cookie(\$u->ID, true, is_ssl());
do_action('wp_login', \$u->user_login, \$u);
wp_safe_redirect(admin_url());
exit;
PHP;

if (@file_put_contents($path . '/' . $name, $code) === false) {
    $fail('Could not write the login file into the site folder.', 500);
}

if ($json) exit(json_encode(['ok' => true, 'url' => $entry['url'] . '/' . $name]));
header('Cache-Control: no-store');
header('Location: ' . $entry['url'] . '/' . $name);
exit;
