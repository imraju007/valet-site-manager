<?php
/**
 * Router for PHP's built-in server, used by setup.sh / setup.ps1 before
 * Valet or Herd exists, and by the desktop app (desktop-tauri/):
 *
 *   php -S 127.0.0.1:8090 -t . includes/router.php
 *
 * Same rules as LocalValetDriver: the entry scripts and the asset folders,
 * plus the local phpMyAdmin under /phpmyadmin/. Storage/ (passwords,
 * snapshots), includes/ and docs are 404.
 */
$root = dirname(__DIR__);
$uri = '/' . ltrim(rawurldecode(strtok($_SERVER['REQUEST_URI'] ?? '/', '?') ?: '/'), '/');

$notFound = static function (): bool {
    http_response_code(404);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Not found';
    return true;
};

if (str_contains($uri, '..')) return $notFound();

// ── phpMyAdmin (same-origin, for the phpMyAdmin panel) ──────────────────────
if ($uri === '/phpmyadmin' || str_starts_with($uri, '/phpmyadmin/')) {
    $ip = (string)($_SERVER['REMOTE_ADDR'] ?? '');
    if ($ip !== '::1' && !str_starts_with($ip, '127.')) return $notFound();

    $rel = substr($uri, strlen('/phpmyadmin'));
    if ($rel === '') {
        $q = (string)($_SERVER['QUERY_STRING'] ?? '');
        header('Location: /phpmyadmin/' . ($q !== '' ? '?' . $q : ''), true, 301);
        return true;
    }
    require_once __DIR__ . '/pma-locate.php';
    $dir = vsm_pma_dir($root);
    if ($dir === null) return $notFound();
    if (str_ends_with($rel, '/')) $rel .= 'index.php';

    $file = realpath($dir . $rel);
    if ($file === false || !is_file($file) || !str_starts_with($file, $dir . DIRECTORY_SEPARATOR)) return $notFound();

    $ext = strtolower(pathinfo($file, PATHINFO_EXTENSION));
    if ($ext === 'php') {
        // front scripts only: the phpMyAdmin root and js/
        // (not dirname(): on Windows dirname('/index.php') is '\', which blocked every page)
        $sub = substr($rel, 0, (int)strrpos($rel, '/'));
        if (!in_array($sub === '' ? '/' : $sub, ['/', '/js'], true)) return $notFound();
        $_SERVER['SCRIPT_FILENAME'] = $file;
        $_SERVER['SCRIPT_NAME'] = $_SERVER['PHP_SELF'] = '/phpmyadmin' . $rel;
        $_SERVER['DOCUMENT_ROOT'] = $dir;
        // PHP's built-in server sets PATH_INFO to the whole path here; phpMyAdmin strips it from
        // PHP_SELF and then thinks it lives at / (wrong cookie path, redirects into the dashboard).
        unset($_SERVER['PATH_INFO'], $_SERVER['ORIG_PATH_INFO']);
        chdir(dirname($file));
        require $file;
        return true;
    }

    $types = ['css' => 'text/css', 'js' => 'text/javascript', 'map' => 'application/json', 'json' => 'application/json',
              'png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'gif' => 'image/gif',
              'svg' => 'image/svg+xml', 'ico' => 'image/x-icon', 'webp' => 'image/webp', 'woff' => 'font/woff',
              'woff2' => 'font/woff2', 'ttf' => 'font/ttf', 'eot' => 'application/vnd.ms-fontobject',
              'txt' => 'text/plain', 'html' => 'text/html'];
    if (!isset($types[$ext])) return $notFound();
    header('Content-Type: ' . $types[$ext] . (in_array($ext, ['css', 'js', 'txt', 'html'], true) ? '; charset=utf-8' : ''));
    header('Content-Length: ' . filesize($file));
    header('Cache-Control: max-age=3600');
    readfile($file);
    return true;
}

// ── Site Manager ────────────────────────────────────────────────────────────
$entry = ['/', '/index.php', '/api.php', '/login.php', '/auto-login.php'];
$isAsset = (str_starts_with($uri, '/assets/') || str_starts_with($uri, '/dist/'))
        && !str_ends_with(strtolower($uri), '.php');

if (!in_array($uri, $entry, true) && !$isAsset) return $notFound();

if ($uri === '/') {
    require $root . '/index.php';
    return true;
}
return false; // let the built-in server serve the file
