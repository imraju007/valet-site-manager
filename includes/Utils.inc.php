<?php
declare(strict_types=1);

class SiteScanner
{
    private static Platform $platform;

    /** Must be called once from app.php after the platform is instantiated */
    public static function init(Platform $p): void
    {
        self::$platform = $p;
    }

    public static function detectInstalledApps(): array
    {
        return [
            'browsers' => self::$platform->detectBrowsers(),
            'ides'     => self::$platform->detectIDEs(),
        ];
    }

    public static function valetSites(): array
    {
        $results = [];
        foreach (self::$platform->sitesDirs() as $dir) {
            if (!is_dir($dir)) continue;
            foreach (scandir($dir) as $name) {
                if ($name === '.' || $name === '..') continue;
                $link = $dir . DIRECTORY_SEPARATOR . $name;
                $real = realpath($link);
                // Windows: Herd may link with a junction, which is_link() does not always report;
                // a folder whose real path is elsewhere is a link all the same.
                $isLink = is_link($link) || (IS_WINDOWS && $real !== false && strcasecmp($real, (realpath($dir) ?: $dir) . DIRECTORY_SEPARATOR . $name) !== 0);
                if (!$isLink) continue;
                if ($real && is_dir($real)) $results[$name] = self::projectRoot($real);
            }
            if (!empty($results)) break;
        }
        return $results;
    }

    /**
     * Site Manager works on the project root only, never on an inner folder.
     * A Valet link may point into the project (`valet link` run inside dist/,
     * build/, public/ …) so Valet serves the build; the editor, terminal, Git,
     * card path, IDE links and every action still target the project itself.
     *
     * Walks up from the link target to the nearest folder that looks like a
     * project (.git, package.json, composer.json, .idea, .vscode) and keeps
     * going while the parent is part of the same project; inside a Git repo
     * its root wins. Never walks past the home folder or Valet's own folders,
     * and only for folders inside the home folder. A WordPress install is
     * always its own root (WP-CLI, one-click login and Live URL need it), and
     * phpMyAdmin is left alone.
     */
    private static function projectRoot(string $dir): string
    {
        if (is_file($dir . '/wp-config.php') || vsm_is_phpmyadmin($dir)) return $dir;
        $home = rtrim(SYS_HOME, '/\\');
        // Only projects inside the home folder (never Homebrew's own Git repo & co.).
        if (!str_starts_with($dir, $home . DIRECTORY_SEPARATOR)) return $dir;
        $stop = [$home => true, dirname($home) => true];
        foreach (array_merge(self::$platform->sitesDirs(), [SITES_ROOT]) as $d) {
            if ($d !== '' && ($r = realpath($d))) $stop[$r] = true;
        }
        $isProject = static function (string $d): bool {
            foreach (['.git', 'package.json', 'composer.json', '.idea', '.vscode'] as $m) {
                if (file_exists($d . DIRECTORY_SEPARATOR . $m)) return true;
            }
            return false;
        };
        // Inside a Git repo (below the stop folders)? Then its root wins.
        $git = false;
        for ($cur = $dir; ; $cur = $up) {
            if (file_exists($cur . DIRECTORY_SEPARATOR . '.git')) { $git = true; break; }
            $up = dirname($cur);
            if ($up === $cur || isset($stop[$up])) break;
        }
        $best = null;
        for ($cur = $dir; ; $cur = $up) {
            if (file_exists($cur . DIRECTORY_SEPARATOR . '.git')) return $cur;
            if ($isProject($cur)) {
                $best = $cur;
            } elseif ($best !== null && !$git) {
                break;
            }
            $up = dirname($cur);
            if ($up === $cur || isset($stop[$up])) break;
        }
        return $best ?? $dir;
    }

    /**
     * Resolve a site name to its real directory, or false.
     *
     * Only real sites qualify (a detectable type: wp-config.php, index.php or
     * index.html) and never this app's own directory, so no action — delete,
     * clean, run command — can be pointed at the manager itself or at an
     * arbitrary folder that happens to sit in the parked root.
     */
    public static function sitePath(string $name, string $root): string|false
    {
        $clean = preg_replace('/[^a-z0-9_-]/i', '', $name);
        if ($clean === '' || $clean !== $name) return false;

        // A link wins over a same-named folder in the parked root: Valet / Herd
        // look in their link folder first, so that is the folder they serve
        // (and where one-click login must drop its file).
        $resolved = false;
        $linked   = false;
        foreach (self::valetSites() as $vName => $vPath) {
            if ($vName === $clean) { $resolved = $vPath; $linked = true; break; }
        }
        $path = $root !== '' ? $root . DIRECTORY_SEPARATOR . $clean : '';
        if ($resolved === false && $path !== '' && is_dir($path)) {
            $resolved = realpath($path) ?: false;
        }

        if ($resolved === false) return false;
        if ($resolved === realpath(APP_DIR)) return false;
        // A linked site is a real Valet site even when its project root has no
        // index file of its own (Valet serves an inner folder of it).
        if (!$linked && self::detectType($resolved) === null) return false;

        return $resolved;
    }

    /** Full scanner entry (url, ssl, …) for one site, or null. */
    public static function entry(string $name, string $root): ?array
    {
        $path = self::sitePath($name, $root);
        if ($path === false) return null;
        return self::buildEntry($name, $path, self::detectType($path) ?? 'static', false);
    }

    public static function detectType(string $path): ?string
    {
        if (file_exists($path . '/wp-config.php'))                              return 'wordpress';
        if (file_exists($path . '/index.php') || file_exists($path . '/index.html')) return 'static';
        // Laravel & co.: Valet serves the public/ folder
        if (file_exists($path . '/public/index.php') || file_exists($path . '/public/index.html')) return 'static';
        return null;
    }

    public static function allSites(string $root): array
    {
        $entries = [];

        if ($root !== '') {
            $dirs = array_filter(scandir($root) ?: [], static function ($item) use ($root) {
                if ($item === '.' || $item === '..' || (!IS_DESKTOP && $item === basename(APP_DIR))) return false;
                return is_dir($root . DIRECTORY_SEPARATOR . $item);
            });
            foreach ($dirs as $dir) {
                $path = $root . DIRECTORY_SEPARATOR . $dir;
                if (self::isTool($path)) continue;
                $type = self::detectType($path);
                if (!$type) continue;
                $entries[$dir] = self::buildEntry($dir, $path, $type, false);
            }

            foreach (self::valetSites() as $vName => $vPath) {
                if (self::isTool($vPath)) continue;
                if (isset($entries[$vName]) && realpath($entries[$vName]['path']) === $vPath) {
                    $entries[$vName]['linked'] = true;
                } else {
                    // New, or a link that shadows a same-named parked folder: Valet / Herd serve the link.
                    $type = self::detectType($vPath) ?? 'static';
                    $entries[$vName] = self::buildEntry($vName, $vPath, $type, true);
                }
            }
        }

        usort($entries, static fn($a, $b) => strcmp($a['name'], $b['name']));
        return array_values($entries);
    }

    /**
     * phpMyAdmin has its own panel and Site Manager is this app (a Valet copy
     * of it, seen from the desktop app) — neither is listed as a site.
     */
    private static function isTool(string $path): bool
    {
        $real = realpath($path);
        if ($real === false) return false;
        if (vsm_is_phpmyadmin($real)) return true;
        return is_file($real . '/app.php') && is_file($real . '/includes/router.php') && is_file($real . '/includes/TermJob.inc.php');
    }

    private static function buildEntry(string $name, string $path, string $type, bool $linked): array
    {
        $certsDir = self::$platform->certsDir();
        $ssl      = $certsDir !== '' && file_exists($certsDir . DIRECTORY_SEPARATOR . $name . '.test.crt');
        $logFile  = $type === 'wordpress' ? $path . '/wp-content/debug.log' : '';
        $logSize  = ($logFile !== '' && file_exists($logFile)) ? (int)filesize($logFile) : 0;

        return [
            'name'     => $name,
            'url'      => ($ssl ? 'https://' : 'http://') . $name . '.test',
            'admin'    => APP_URL . '/auto-login.php?site=' . rawurlencode($name),
            'path'     => $path,
            'type'     => $type,
            'phpstorm' => 'phpstorm://open?file=' . rawurlencode($path),
            'vscode'   => 'vscode://file/' . str_replace('%2F', '/', rawurlencode($path)),
            'cursor'   => 'cursor://file/' . str_replace('%2F', '/', rawurlencode($path)),
            'linked'   => $linked,
            'ssl'      => $ssl,
            'log_size' => $logSize,
        ];
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// WpExecutor — macOS sudo-aware command runner (used by MacosPlatform::exec)
// ─────────────────────────────────────────────────────────────────────────────

class WpExecutor
{
    /**
     * Execute a shell command on macOS.
     *
     * When $sudoPass is provided a temporary sudo wrapper is injected at the
     * front of PATH so that any sudo call inside the command receives the
     * password non-interactively via stdin (-S).  The password travels through
     * the _VSM_SUDO_PASS env var — never via argv.
     */
    public static function exec(string $cmd, string $cwd, string $sudoPass = ''): array
    {
        $tmpDir = $sudoPass !== '' ? self::sudoWrapperDir() : null;
        $env    = self::env($tmpDir, $sudoPass);

        try {
            return ProcRunner::run($cmd, $cwd, $env);
        } finally {
            if ($tmpDir) { @unlink($tmpDir . '/sudo'); @rmdir($tmpDir); }
        }
    }

    /**
     * Environment for every macOS command: Homebrew + Composer bins on PATH,
     * WP-CLI on the running PHP. $sudoDir (from sudoWrapperDir()) goes first
     * on PATH so its `sudo` shim answers password prompts from $sudoPass.
     */
    public static function env(?string $sudoDir = null, string $sudoPass = ''): array
    {
        $phpBin = CLI_PHP;
        $home   = SYS_HOME;
        $env = array_merge(getenv() ?: [], [
            'WP_CLI_PHP'      => $phpBin,
            'WP_CLI_PHP_ARGS' => '-d error_reporting=24575',
            'PATH'            => ($sudoDir ? $sudoDir . ':' : '') . dirname($phpBin)
                               . ':' . $home . '/.composer/vendor/bin'
                               . ':/usr/local/bin:/opt/homebrew/bin:/opt/homebrew/sbin'
                               . ':/usr/bin:/bin:/usr/sbin:/sbin',
            'HOME'            => $home,
        ]);
        if ($sudoPass !== '') $env['_VSM_SUDO_PASS'] = $sudoPass;
        return $env;
    }

    /** Temp dir holding a `sudo` shim that feeds $_VSM_SUDO_PASS to sudo -S. */
    public static function sudoWrapperDir(): string
    {
        $tmpDir = sys_get_temp_dir() . '/vsm_' . bin2hex(random_bytes(4));
        @mkdir($tmpDir, 0700, true);
        file_put_contents(
            $tmpDir . '/sudo',
            "#!/bin/bash\nprintf '%s\\n' \"\$_VSM_SUDO_PASS\" | /usr/bin/sudo -S \"\$@\" 2>/dev/null\n"
        );
        chmod($tmpDir . '/sudo', 0700);
        return $tmpDir;
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// ProcRunner — shared process runner for both platforms
// ─────────────────────────────────────────────────────────────────────────────

class ProcRunner
{
    /**
     * Run a command and return [combinedOutput, exitCode].
     *
     * stderr goes to a temp file rather than a second pipe: reading two pipes
     * one after the other deadlocks as soon as the child fills the unread
     * pipe's buffer (~64 KB of warnings from a plugin install or db import),
     * and stream_select() does not work on pipes on Windows.
     */
    public static function run(string $cmd, string $cwd, array $env): array
    {
        $errFile = tempnam(sys_get_temp_dir(), 'vsm_err_');
        if ($errFile === false) return ['[error: cannot create temp file]', 1];

        try {
            $desc = [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['file', $errFile, 'w']];
            $proc = @proc_open($cmd, $desc, $pipes, is_dir($cwd) ? $cwd : null, $env);
            if (!is_resource($proc)) return ['[error: proc_open failed]', 1];

            fclose($pipes[0]);
            $out = stream_get_contents($pipes[1]);
            fclose($pipes[1]);
            $code = proc_close($proc);
            $err  = (string)@file_get_contents($errFile);
        } finally {
            @unlink($errFile);
        }

        $combined = rtrim((string)$out . ($err !== '' && $err !== $out ? "\n" . $err : ''));
        $combined = preg_replace('/^(Deprecated|Notice|Warning|PHP Deprecated|PHP Notice|PHP Warning):[ \t].+\r?\n?/m', '', $combined);
        $combined = preg_replace('/^[ \t]*in phar:\/\/.+on line[ \t]+\d+\r?\n?/m', '', $combined);
        return [trim((string)$combined), $code];
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Fs — filesystem helpers that never follow symlinks out of a site
// ─────────────────────────────────────────────────────────────────────────────

class Fs
{
    /** Is this a link (symlink, or a Windows junction)? */
    public static function isLink(string $p): bool
    {
        if (is_link($p)) return true;
        // Junctions are not reported by is_link() on older PHP builds.
        if (IS_WINDOWS && is_dir($p)) {
            $real = realpath($p);
            return $real !== false && strcasecmp(rtrim($real, '\\/'), rtrim($p, '\\/')) !== 0;
        }
        return false;
    }

    /**
     * Recursively delete $path. A symlink is removed as a link — its target
     * (e.g. a plugin repo linked into wp-content/plugins) is never touched.
     * Returns false if anything could not be removed.
     */
    public static function remove(string $path): bool
    {
        if (self::isLink($path)) {
            // A directory symlink/junction needs rmdir on Windows, unlink elsewhere.
            return @unlink($path) || @rmdir($path);
        }
        if (!is_dir($path)) {
            return !file_exists($path) || @unlink($path);
        }
        $ok = true;
        foreach (scandir($path) ?: [] as $item) {
            if ($item === '.' || $item === '..') continue;
            $ok = self::remove($path . DIRECTORY_SEPARATOR . $item) && $ok;
        }
        return @rmdir($path) && $ok;
    }

    /**
     * Recursively copy $src to $dst. Symlinks are recreated as symlinks
     * (pointing at the same target), never followed — so no loops and no
     * copying of a linked repo's contents.
     */
    public static function copy(string $src, string $dst): bool
    {
        if (!is_dir($dst) && !@mkdir($dst, 0755, true)) return false;
        $ok = true;
        foreach (scandir($src) ?: [] as $item) {
            if ($item === '.' || $item === '..') continue;
            $s = $src . DIRECTORY_SEPARATOR . $item;
            $d = $dst . DIRECTORY_SEPARATOR . $item;
            if (self::isLink($s)) {
                $target = is_link($s) ? readlink($s) : realpath($s);
                $ok = ($target !== false && @symlink($target, $d)) && $ok;
            } elseif (is_dir($s)) {
                $ok = self::copy($s, $d) && $ok;
            } else {
                $ok = @copy($s, $d) && $ok;
            }
        }
        return $ok;
    }

    /** Last $n lines of a file without loading it all, plus its total line count. */
    public static function tail(string $file, int $n): array
    {
        $fh = @fopen($file, 'rb');
        if (!$fh) return ['', 0];

        // Count lines by streaming — constant memory on a 1 GB log.
        $total = 0;
        $last  = '';
        while (!feof($fh)) {
            $chunk = fread($fh, 1048576);
            if ($chunk === '' || $chunk === false) break;
            $total += substr_count($chunk, "\n");
            $last   = substr($chunk, -1);
        }
        if ($last !== '' && $last !== "\n") $total++;

        // Read backwards until we have $n line breaks.
        $size = ftell($fh);
        $buf  = '';
        $pos  = $size;
        while ($pos > 0 && substr_count($buf, "\n") <= $n) {
            $len  = min(65536, $pos);
            $pos -= $len;
            fseek($fh, $pos);
            $buf = fread($fh, $len) . $buf;
        }
        fclose($fh);

        $lines = explode("\n", rtrim($buf, "\n"));
        return [implode("\n", array_slice($lines, -$n)), $total];
    }
}
