<?php

/**
 * Valet / Herd driver for Site Manager.
 *
 * Without it Valet serves every file in this folder — including
 * Storage/db.json (MySQL + WP admin passwords), DB snapshots, includes/ and
 * the docs. This driver whitelists the four entry scripts and the asset
 * folders; everything else gets a 404.
 *
 * It also serves the local phpMyAdmin under /phpmyadmin/ so the dashboard
 * can show it in a same-origin iframe (the phpMyAdmin panel). Embedding
 * phpmyadmin.test directly does not work: it is another site, so the
 * browser withholds phpMyAdmin's SameSite login cookies inside the frame.
 * Framing also needs $cfg['AllowThirdPartyFraming'] = 'sameorigin' in the
 * phpMyAdmin config (the panel offers to add it). Only requests from this
 * machine are served.
 */

use Valet\Drivers\BasicValetDriver;

class LocalValetDriver extends BasicValetDriver
{
    private const ENTRY_SCRIPTS = ['/index.php', '/api.php', '/login.php', '/auto-login.php'];
    private const ASSET_DIRS    = ['/assets/', '/dist/'];

    private const PMA_PREFIX = '/phpmyadmin';
    /** phpMyAdmin's front scripts may live in its root or js/ only. */
    private const PMA_PHP_DIRS = ['/', '/js'];
    private const PMA_STATIC_EXT = ['css', 'js', 'map', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'ico', 'webp',
                                    'woff', 'woff2', 'ttf', 'eot', 'json', 'txt', 'html'];

    private function cleanUri(string $uri): string
    {
        return '/' . ltrim(rawurldecode(strtok($uri, '?') ?: '/'), '/');
    }

    private function allowed(string $uri): bool
    {
        $uri = $this->cleanUri($uri);
        if (str_contains($uri, '..')) return false;
        if ($uri === '/' || in_array($uri, self::ENTRY_SCRIPTS, true)) return true;

        foreach (self::ASSET_DIRS as $dir) {
            if (str_starts_with($uri, $dir) && !str_ends_with(strtolower($uri), '.php')) return true;
        }
        return false;
    }

    // ── phpMyAdmin ────────────────────────────────────────────────────────

    /** Path inside phpMyAdmin ('' or '/…') for a /phpmyadmin URI, else null. */
    private function pmaRel(string $uri): ?string
    {
        $u = $this->cleanUri($uri);
        if ($u === self::PMA_PREFIX) return '';
        if (!str_starts_with($u, self::PMA_PREFIX . '/')) return null;
        return substr($u, strlen(self::PMA_PREFIX));
    }

    /** Real file for $rel inside the phpMyAdmin install, never outside it. */
    private function pmaFile(string $sitePath, string $rel): ?string
    {
        require_once $sitePath . '/includes/pma-locate.php';
        $dir = vsm_pma_dir($sitePath);
        if ($dir === null || str_contains($rel, '..')) return null;

        $real = realpath($dir . $rel);
        if ($real === false || !is_file($real)) return null;
        return str_starts_with($real, $dir . DIRECTORY_SEPARATOR) ? $real : null;
    }

    private function isLocalRequest(): bool
    {
        $ip = (string)($_SERVER['REMOTE_ADDR'] ?? '');
        return $ip === '::1' || str_starts_with($ip, '127.');
    }

    private function notFound(string $sitePath): string
    {
        $_SERVER['SCRIPT_FILENAME'] = $sitePath . '/includes/http-404.php';
        $_SERVER['SCRIPT_NAME']     = '/index.php';
        $_SERVER['DOCUMENT_ROOT']   = $sitePath;
        return $sitePath . '/includes/http-404.php';
    }

    // ── Valet hooks ───────────────────────────────────────────────────────

    public function serves(string $sitePath, string $siteName, string $uri): bool
    {
        return true;
    }

    public function isStaticFile(string $sitePath, string $siteName, string $uri)/* : string|false */
    {
        $rel = $this->pmaRel($uri);
        if ($rel !== null) {
            if (!$this->isLocalRequest()) return false;
            $ext = strtolower(pathinfo($rel, PATHINFO_EXTENSION));
            if (!in_array($ext, self::PMA_STATIC_EXT, true)) return false;
            return $this->pmaFile($sitePath, $rel) ?? false;
        }

        if (!$this->allowed($uri)) return false;
        return parent::isStaticFile($sitePath, $siteName, $uri);
    }

    public function frontControllerPath(string $sitePath, string $siteName, string $uri): ?string
    {
        $rel = $this->pmaRel($uri);
        if ($rel !== null) {
            if (!$this->isLocalRequest()) return $this->notFound($sitePath);

            // /phpmyadmin → /phpmyadmin/ so its relative URLs resolve
            if ($rel === '') {
                $q = (string)($_SERVER['QUERY_STRING'] ?? '');
                header('Location: ' . self::PMA_PREFIX . '/' . ($q !== '' ? '?' . $q : ''), true, 301);
                exit;
            }

            if (str_ends_with($rel, '/')) $rel .= 'index.php';
            if (strtolower(pathinfo($rel, PATHINFO_EXTENSION)) !== 'php'
                // (not dirname(): on Windows dirname('/index.php') is '\', which blocked every page)
                || !in_array(substr($rel, 0, (int)strrpos($rel, '/')) ?: '/', self::PMA_PHP_DIRS, true)) {
                return $this->notFound($sitePath);
            }

            $file = $this->pmaFile($sitePath, $rel);
            if ($file === null) return $this->notFound($sitePath);

            $_SERVER['SCRIPT_FILENAME'] = $file;
            $_SERVER['SCRIPT_NAME']     = self::PMA_PREFIX . $rel;
            $_SERVER['PHP_SELF']        = self::PMA_PREFIX . $rel;
            $_SERVER['DOCUMENT_ROOT']   = dirname($file, substr_count(trim($rel, '/'), '/') + 1);
            return $file;
        }

        if (!$this->allowed($uri)) return $this->notFound($sitePath);
        return parent::frontControllerPath($sitePath, $siteName, $uri);
    }
}
