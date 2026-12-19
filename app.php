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
define('STORAGE_DIR', APP_DIR . '/Storage');
define('DB_FILE',     STORAGE_DIR . '/db.json');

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
require_once APP_DIR . '/includes/SymbolIndex.inc.php';

/** @var Platform $platform */
$platform = IS_WINDOWS ? new WindowsPlatform() : new MacosPlatform();

// Wire platform into SiteScanner so it can resolve paths without knowing the OS
SiteScanner::init($platform);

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
