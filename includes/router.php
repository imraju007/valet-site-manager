<?php
/**
 * Router for PHP's built-in server, used by setup.sh / setup.ps1 before
 * Valet or Herd exists:
 *
 *   php -S 127.0.0.1:8090 -t . includes/router.php
 *
 * Same whitelist as LocalValetDriver: the entry scripts and the asset
 * folders. Storage/ (passwords, snapshots), includes/ and docs are 404.
 */
$uri = '/' . ltrim(rawurldecode(strtok($_SERVER['REQUEST_URI'] ?? '/', '?') ?: '/'), '/');

$entry = ['/', '/index.php', '/api.php', '/login.php', '/auto-login.php'];
$isAsset = (str_starts_with($uri, '/assets/') || str_starts_with($uri, '/dist/'))
        && !str_ends_with(strtolower($uri), '.php');

if (str_contains($uri, '..') || (!in_array($uri, $entry, true) && !$isAsset)) {
    http_response_code(404);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Not found';
    return true;
}

if ($uri === '/') {
    require dirname(__DIR__) . '/index.php';
    return true;
}
return false; // let the built-in server serve the file
