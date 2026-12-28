<?php
declare(strict_types=1);

// ── Platform detection ────────────────────────────────────────────────────────
define('IS_WINDOWS', PHP_OS_FAMILY === 'Windows');
define('IS_MACOS',   PHP_OS_FAMILY === 'Darwin');

// Unified HOME constant — getenv('HOME') is empty on Windows
define('SYS_HOME', IS_WINDOWS
    ? (getenv('USERPROFILE') ?: 'C:\\Users\\Default')
    : (getenv('HOME') ?: '/tmp')
);

// ── App constants ─────────────────────────────────────────────────────────────
define('APP_NAME',    'Valet Site Manager');
define('APP_VERSION', '1.0.0');
define('APP_URL',
    (isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off' ? 'https' : 'http')
    . '://' . ($_SERVER['HTTP_HOST'] ?? 'site-manager.test')
);
define('APP_DIR',     __DIR__);

// Desktop app (desktop-tauri/ — Tauri + the system PHP): the app folder is
// read-only inside the installed app, so data lives in the user's app-data
// folder, passed in VSM_STORAGE_DIR. Under Valet / Herd it stays in Storage/.
define('IS_DESKTOP',  getenv('VSM_DESKTOP') === '1');
define('STORAGE_DIR', (function (): string {
    $dir = rtrim((string)getenv('VSM_STORAGE_DIR'), '/\\');
    if ($dir === '') return APP_DIR . '/Storage';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir;
})());
define('DB_FILE',     STORAGE_DIR . '/db.json');

// PHP that runs WP-CLI and other site commands. In the desktop app PHP_BINARY
// is whatever PHP the app found (usually the same one); still prefer
// the PHP that serves the sites: Homebrew's on macOS, Herd's on Windows.
define('CLI_PHP', (function (): string {
    if (!IS_DESKTOP) return PHP_BINARY;
    $cands = IS_WINDOWS
        ? [SYS_HOME . '\\.config\\herd\\bin\\php.exe', 'C:\\ProgramData\\herd\\bin\\php.exe']
        : ['/opt/homebrew/bin/php', '/usr/local/bin/php'];
    foreach ($cands as $c) if (is_file($c)) return $c;
    return PHP_BINARY;
})());

// ── Core includes ─────────────────────────────────────────────────────────────
require_once APP_DIR . '/includes/Auth.inc.php';
require_once APP_DIR . '/includes/Database.inc.php';
require_once APP_DIR . '/includes/Utils.inc.php';
require_once APP_DIR . '/includes/Setup.inc.php';
require_once APP_DIR . '/includes/pma-locate.php';

// ── Platform layer ────────────────────────────────────────────────────────────
require_once APP_DIR . '/includes/Platform.inc.php';
require_once APP_DIR . '/includes/platforms/MacosPlatform.inc.php';
require_once APP_DIR . '/includes/platforms/WindowsPlatform.inc.php';
require_once APP_DIR . '/includes/db-dump.php';
require_once APP_DIR . '/includes/SiteArchive.inc.php';
require_once APP_DIR . '/includes/SiteMeta.inc.php';
require_once APP_DIR . '/includes/FileManager.inc.php';
require_once APP_DIR . '/includes/Tunnel.inc.php';
require_once APP_DIR . '/includes/TermJob.inc.php';
require_once APP_DIR . '/includes/GitRepo.inc.php';
require_once APP_DIR . '/includes/SymbolIndex.inc.php';

/** @var Platform $platform */
$platform = IS_WINDOWS ? new WindowsPlatform() : new MacosPlatform();

// Wire platform into SiteScanner so it can resolve paths without knowing the OS
SiteScanner::init($platform);

// The folder whose sub-folders are the sites. Under Valet / Herd that's the
// folder this app sits in. The desktop app lives elsewhere, so it uses
// VSM_SITES_ROOT (File › Choose Sites Folder…), else the first folder
// parked in Valet / Herd, else ~/Sites (~/Herd on Windows).
define('SITES_ROOT', (function () use ($platform): string {
    if (!IS_DESKTOP) return realpath(APP_DIR . '/..') ?: '';
    $env = (string)getenv('VSM_SITES_ROOT');
    if ($env !== '' && is_dir($env)) return realpath($env) ?: $env;
    $cfg = json_decode((string)@file_get_contents($platform->valetConfigFile()), true);
    $own = array_map(fn($d) => realpath($d) ?: $d, $platform->sitesDirs());   // Valet's internal link folders
    foreach ((array)($cfg['paths'] ?? []) as $p) {
        $real = is_string($p) ? realpath($p) : false;
        if ($real !== false && is_dir($real) && !in_array($real, $own, true)) return $real;
    }
    return realpath($platform->defaultSitesRootDir()) ?: '';
})());

// ── Local-only guard ──────────────────────────────────────────────────────────
// This dashboard can run shell commands, so it only answers requests made on
// this machine to a local host name. That blocks `valet share` / tunnels
// (remote host name) and DNS-rebinding pages (foreign host name).
(function () use ($platform): void {
    if (PHP_SAPI === 'cli') return;

    $remote = (string)($_SERVER['REMOTE_ADDR'] ?? '');
    $isLoop = $remote === '::1' || str_starts_with($remote, '127.');

    $host   = strtolower(preg_replace('/:\d+$/', '', (string)($_SERVER['HTTP_HOST'] ?? '')));
    $cfg    = json_decode((string)@file_get_contents($platform->valetConfigFile()), true);
    $tld    = strtolower((string)($cfg['tld'] ?? 'test')) ?: 'test';
    $isHost = $host === 'localhost' || $host === '127.0.0.1'
           || str_ends_with($host, '.' . $tld) || str_ends_with($host, '.localhost');

    if (!$isLoop || !$isHost) {
        http_response_code(403);
        header('Content-Type: text/plain; charset=utf-8');
        exit('Site Manager only accepts local requests.');
    }
})();
