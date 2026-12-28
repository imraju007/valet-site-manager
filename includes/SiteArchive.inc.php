<?php
declare(strict_types=1);

/**
 * Site export / import ("move a site in one file").
 *
 * An export is one .vsm.tar.gz:
 *
 *   vsm-export/manifest.json     what the site was: name, folder, path, type,
 *                                HTTPS, isolated PHP, WP version, home URL …
 *   vsm-export/sitemanager.json  this dashboard's note, tasks, archived flag
 *   vsm-export/database.sql      the whole database: WordPress via WP-CLI; any other
 *                                site the MySQL database its config names (.env,
 *                                DB_NAME …) or one called like the site
 *   vsm-export/snapshots/        the site's saved DB snapshots
 *   <folder>/                    the site folder, wp-config.php included
 *
 * manifest.json is written first, so `tar -q` can read it without
 * decompressing the rest of a multi-GB archive.
 *
 * Both directions run in a background job (includes/site-archive-cli.php,
 * started through Setup::startJob) and print their progress to the job log.
 * An import that fails undoes every step it took; replacing a site first
 * saves its database as a snapshot and keeps its folder until the end.
 */
/** An error the import has already written to the job log. */
final class SiteArchivePrinted extends RuntimeException {}

final class SiteArchive
{
    public const FORMAT   = 1;
    public const META_DIR = 'vsm-export';
    public const EXT      = '.vsm.tar.gz';

    /** Folders left out with "skip developer folders". */
    private const DEV_EXCLUDES = ['node_modules', '.git'];
    /**
     * Never exported: files the operating system adds to folders by itself
     * (macOS Finder / Spotlight / AppleDouble, Windows Explorer). Not part of
     * any project, and not shown as "left out" (always applied).
     */
    private const OS_JUNK = ['.DS_Store', '._*', '.AppleDouble', '.LSOverride', '__MACOSX', '.Spotlight-V100', '.Trashes',
                             '.fseventsd', '.TemporaryItems', '.DocumentRevisions-V100', 'Thumbs.db', 'ehthumbs.db', 'desktop.ini'];
    /** Paths inside the site left out with "skip caches" (regenerated on demand). */
    private const CACHE_EXCLUDES = ['wp-content/cache', 'wp-content/et-cache'];

    // ── Archive files ─────────────────────────────────────────────────────

    /** Where exports are saved (inside Storage/, which the Valet driver never serves). */
    public static function dir(): string
    {
        $dir = STORAGE_DIR . '/exports';
        if (!is_dir($dir)) @mkdir($dir, 0700, true);
        return $dir;
    }

    /** Saved exports, newest first: [ {file, path, size, created} ]. */
    public static function list(): array
    {
        $out = [];
        foreach (glob(self::dir() . '/*' . self::EXT) ?: [] as $f) {
            $out[] = ['file' => basename($f), 'path' => $f, 'size' => filesize($f), 'created' => filemtime($f)];
        }
        usort($out, fn($a, $b) => $b['created'] <=> $a['created']);
        return $out;
    }

    /** A saved export by its file name, or null (never a path outside exports/). */
    public static function savedFile(string $name): ?string
    {
        if ($name !== basename($name) || !str_ends_with($name, self::EXT)) return null;
        $f = self::dir() . '/' . $name;
        return is_file($f) ? $f : null;
    }

    /** An archive the user picked anywhere on disk, or null. */
    public static function archivePath(string $path): ?string
    {
        $real = realpath($path);
        if ($real === false || !is_file($real) || !is_readable($real)) return null;
        $lc = strtolower($real);
        return (str_ends_with($lc, '.tar.gz') || str_ends_with($lc, '.tgz')) ? $real : null;
    }

    /** manifest.json of an export, or null when the file is not one. */
    public static function readManifest(string $archive): ?array
    {
        $cmd = 'tar -xqzOf ' . escapeshellarg($archive) . ' ' . self::META_DIR . '/manifest.json';
        [$out, $code] = self::run($cmd, dirname($archive));
        if ($code !== 0) return null;
        $m = json_decode($out, true);
        if (!is_array($m) || ($m['format'] ?? null) !== self::FORMAT || !is_array($m['site'] ?? null)) return null;
        return $m;
    }

    // ── Helpers ───────────────────────────────────────────────────────────

    /** PHP CLI binary for the background worker (the web PHP may be php-fpm). */
    public static function phpCli(): string
    {
        if (PHP_SAPI === 'cli') return PHP_BINARY;
        $bin = PHP_BINARY;
        if (str_contains(basename($bin), 'fpm')) {
            $cand = dirname($bin, 2) . (IS_WINDOWS ? '\\php.exe' : '/bin/php');
            if (is_file($cand)) return $cand;
        }
        return basename($bin) === 'php' || basename($bin) === 'php.exe' ? $bin : 'php';
    }

    /** PHP version Valet is told to serve $site with, or null when not isolated. */
    public static function isolatedPhp(Platform $p, string $site): ?string
    {
        $conf = $p->configDir() . '/Nginx/' . $site . '.test';
        $head = is_readable($conf) ? (string)@file_get_contents($conf, false, null, 0, 512) : '';
        return preg_match('/ISOLATED_PHP_VERSION=php@?(\d+\.\d+)/', $head, $m) ? $m[1] : null;
    }

    private static function hasCert(Platform $p, string $site): bool
    {
        $dir = $p->certsDir();
        return $dir !== '' && file_exists($dir . DIRECTORY_SEPARATOR . $site . '.test.crt');
    }

    /** Print one progress line to the job log. */
    private static function say(string $msg): void
    {
        echo $msg, "\n";
        @flush();
    }

    private static function human(int $b): string
    {
        if ($b >= 1073741824) return round($b / 1073741824, 2) . ' GB';
        if ($b >= 1048576)    return round($b / 1048576, 1) . ' MB';
        if ($b >= 1024)       return round($b / 1024) . ' KB';
        return $b . ' B';
    }

    /** Environment for tar & co.: the app's PATH (php-fpm may have none). */
    private static function env(): array
    {
        if (IS_WINDOWS) return getenv() ?: [];
        // macOS tar stores each file's Mac metadata (quarantine, Finder info …) as an
        // extra "._name" entry; on Windows / Linux those unpack as junk ._.htaccess files.
        return ['COPYFILE_DISABLE' => '1'] + WpExecutor::env();
    }

    /** Run a short command. [output, exit] */
    private static function run(string $cmd, string $cwd): array
    {
        return ProcRunner::run($cmd, $cwd, self::env());
    }

    /**
     * Run a long command (tar) and print a live progress line while it runs.
     * $progress() returns extra text, e.g. the size written so far.
     */
    private static function runLong(string $cmd, string $cwd, string $label, ?callable $progress = null): array
    {
        $log = tempnam(sys_get_temp_dir(), 'vsm_tar_');
        if ($log === false) return ['Cannot create temp file', 1];
        $null = IS_WINDOWS ? 'NUL' : '/dev/null';

        try {
            $proc = proc_open($cmd, [0 => ['file', $null, 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']],
                $pipes, $cwd, self::env());
            if (!is_resource($proc)) return ['proc_open failed', 1];

            $start = time();
            $code  = -1;
            for (;;) {
                $st = proc_get_status($proc);
                if (!$st['running']) { $code = $st['exitcode']; break; }
                sleep(2);
                $extra = $progress ? $progress() : '';
                // \r: the job log keeps only the latest state of this line.
                echo "\r  {$label}" . ($extra !== '' ? " · {$extra}" : '') . ' · ' . (time() - $start) . 's';
                @flush();
            }
            $closed = proc_close($proc);
            if ($code === -1) $code = $closed;
            echo "\n";
            return [trim((string)file_get_contents($log)), (int)$code];
        } finally {
            @unlink($log);
        }
    }

    /** Config files a non-WordPress site may name its database in (site-relative). */
    private const DB_CONFIG_FILES = ['.env', 'config.local.php', 'config.php', 'app.php', 'config/database.php', 'config/config.php', 'includes/config.php', 'inc/config.php'];

    /**
     * The MySQL database a non-WordPress site uses: ['name' => …, 'file' => config file or null].
     * Reads .env (DB_DATABASE) and PHP configs (define / config_default / 'DB_NAME' => …),
     * first match wins; else a database called like the site (dashes → underscores).
     * Only a database that exists on this server counts.
     */
    private static function findDatabase(Platform $p, array $conn, string $path, string $site): ?array
    {
        $exists = fn(string $n): bool => db_exists($p, $n, $conn['host'], $conn['user'], $conn['pass']);
        foreach (self::DB_CONFIG_FILES as $rel) {
            $name = self::dbNameIn($path . '/' . $rel);
            if ($name !== null && $exists($name)) return ['name' => $name, 'file' => $rel];
        }
        foreach (array_unique([str_replace('-', '_', $site), $site]) as $name) {
            if ($exists($name)) return ['name' => $name, 'file' => null];
        }
        return null;
    }

    /** Database name a config file sets, or null. */
    private static function dbNameIn(string $file): ?string
    {
        if (!is_file($file) || filesize($file) > 262144) return null;
        $s = (string)@file_get_contents($file);
        if (str_ends_with($file, '.env')) {
            if (preg_match('/^\s*DB_CONNECTION\s*=\s*["\']?(sqlite|pgsql|sqlsrv)/mi', $s)) return null;
            return preg_match('/^\s*DB_DATABASE\s*=\s*["\']?([A-Za-z0-9_$-]+)/m', $s, $m) ? $m[1] : null;
        }
        // define('DB_NAME', 'x') · config_default("DB_NAME", "x") · 'DB_DATABASE' => 'x' — not in // or # comments
        foreach (preg_split('/\R/', $s) as $line) {
            if (preg_match('~^\s*(//|#|\*)~', $line)) continue;
            if (preg_match('/["\']DB_(?:NAME|DATABASE)["\']\s*(?:,|=>)\s*["\']([A-Za-z0-9_$-]+)["\']/', $line, $m)) return $m[1];
        }
        return null;
    }

    /**
     * Delete macOS "AppleDouble" files (._name: Finder info, quarantine, resource
     * forks) under $dir. tar's --exclude ._* normally keeps them out; this catches
     * any that got through (a tar that ignores it, or real ._ files in the site).
     * Only files that start with the AppleDouble signature 00 05 16 07 are removed,
     * never an ordinary file whose name happens to start with "._". Links are not followed.
     */
    private static function removeAppleDouble(string $dir): int
    {
        $n  = 0;
        $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::LEAVES_ONLY);
        foreach ($it as $f) {
            /** @var SplFileInfo $f */
            if (!str_starts_with($f->getFilename(), '._') || $f->isLink() || !$f->isFile()) continue;
            $fh = @fopen($f->getPathname(), 'rb');
            if (!$fh) continue;
            $head = (string)fread($fh, 4);
            fclose($fh);
            if ($head === "\x00\x05\x16\x07" && @unlink($f->getPathname())) $n++;
        }
        return $n;
    }

    /**
     * Import a non-WordPress site's database. Keeps the original name when it is
     * free (the site's config names it). Replace: the current database is saved as
     * a snapshot, then emptied. Copy with the name taken: a new name, written into
     * the config file the export found it in.
     */
    private static function importOtherDb(Platform $p, Database $db, array $info, string $sql, string $site, string $target,
                                          bool $replace, array &$undo, array &$warnings): void
    {
        $orig = (string)($info['name'] ?? '');
        if (!preg_match('/^[A-Za-z0-9_$-]{1,64}$/', $orig)) throw new RuntimeException('The archive has an invalid database name');
        $c      = db_conn($db);
        $exists = fn(string $n): bool => db_exists($p, $n, $c['host'], $c['user'], $c['pass']);
        [$o, $code] = db_sql($p, $c, 'SELECT 1');
        if ($code !== 0) throw new RuntimeException('Cannot reach the database server (' . $c['user'] . '@' . $c['host'] . '): ' . trim($o)
            . ' — is MySQL / MariaDB running? Check Settings → Database.');

        $name     = $orig;
        $restores = false;   // replace: the undo restores the backup instead of dropping
        if ($exists($orig) && $replace) {
            $restores = true;
            self::say("▸ Backing up the current {$orig} database");
            $snapDir = STORAGE_DIR . '/snapshots/' . $site;
            if (!is_dir($snapDir)) @mkdir($snapDir, 0755, true);
            $backup = $snapDir . '/before-import-' . date('Ymd-His') . '.sql';
            [$o, $code] = db_dump_named($p, $c, $orig, $backup);
            if ($code !== 0) { @unlink($backup); throw new RuntimeException('Backup failed: ' . trim($o)); }
            self::say('  ✓ saved as snapshot ' . basename($backup, '.sql'));
            [$o, $code] = db_sql($p, $c, 'DROP DATABASE ' . db_ident($orig));
            if ($code !== 0) throw new RuntimeException("Could not empty database {$orig}: " . trim($o));
            $undo[] = function () use ($p, $c, $orig, $backup): void {
                db_sql($p, $c, 'DROP DATABASE IF EXISTS ' . db_ident($orig));
                db_sql($p, $c, 'CREATE DATABASE ' . db_ident($orig) . ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
                [, $code] = db_import_named($p, $c, $orig, $backup);
                self::say($code === 0 ? '  ↺ restored the original database' : '  ✗ could not restore the database — use snapshot ' . basename($backup, '.sql'));
            };
        } elseif ($exists($orig)) {
            $base = str_replace('-', '_', $site);
            $name = $base;
            for ($i = 2; $exists($name); $i++) $name = $base . '_' . $i;
        }

        [$o, $code] = db_sql($p, $c, 'CREATE DATABASE ' . db_ident($name) . ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
        if ($code !== 0) throw new RuntimeException("Could not create database {$name}: " . trim($o));
        if (!$restores) {
            $undo[] = function () use ($p, $c, $name): void {
                [, $code] = db_sql($p, $c, 'DROP DATABASE IF EXISTS ' . db_ident($name));
                if ($code === 0) self::say("  ↺ dropped database {$name}");
            };
        }

        self::say("▸ Importing database {$name} · " . self::human((int)filesize($sql)));
        [$o, $code] = db_import_named($p, $c, $name, $sql);
        if ($code !== 0) throw new RuntimeException('Database import failed: ' . trim($o));
        self::say('  ✓ imported');

        if ($name !== $orig) {
            $rel  = (string)($info['file'] ?? '');
            $file = $rel !== '' ? $target . '/' . $rel : '';
            $cfg  = $file !== '' && is_file($file) ? (string)file_get_contents($file) : '';
            $q    = preg_quote($orig, '/');
            $new  = $cfg === '' ? '' : (str_ends_with($rel, '.env')
                ? preg_replace('/^(\s*DB_DATABASE\s*=\s*["\']?)' . $q . '(?=["\']?\s*$)/m', '${1}' . $name, $cfg)
                : preg_replace('/(["\']DB_(?:NAME|DATABASE)["\']\s*(?:,|=>)\s*["\'])' . $q . '(["\'])/', '${1}' . $name . '${2}', $cfg));
            if ($new !== '' && $new !== $cfg && file_put_contents($file, $new) !== false) {
                self::say("  ✓ {$orig} was taken here: database is {$name}, set in {$rel}");
            } else {
                $warnings[] = "Database {$orig} already exists here, so this site's database is {$name}. Point the site's config at {$name}.";
            }
        }
        if ($c['user'] !== 'root' || $c['pass'] !== '' || $c['host'] !== '127.0.0.1') {
            $warnings[] = "The database was imported as {$c['user']}@{$c['host']}. If the site's own config uses other credentials, update them.";
        }
    }

    /** Recreate JSON-escaped forms (http:\/\/x) that page builders store. */
    private static function forms(string $from, string $to): array
    {
        return [[$from, $to], [str_replace('/', '\/', $from), str_replace('/', '\/', $to)]];
    }

    // ── Export ────────────────────────────────────────────────────────────

    /**
     * Export one site. $opt: skip_dev (bool), skip_cache (bool).
     * Returns ['file' => path, 'size' => int, 'warnings' => [...]].
     */
    public static function export(Platform $p, Database $db, string $root, string $site, array $opt): array
    {
        $path = SiteScanner::sitePath($site, $root);
        if ($path === false) throw new RuntimeException("Site {$site} not found");
        $type   = SiteScanner::detectType($path) ?? 'static';
        $isWp   = $type === 'wordpress';
        $folder = basename($path);
        $parent = dirname($path);
        if ($folder === self::META_DIR) throw new RuntimeException("A site folder cannot be named " . self::META_DIR);

        $warnings = [];
        $work = self::dir() . '/.work-' . bin2hex(random_bytes(4));
        $meta = $work . '/' . self::META_DIR;
        $out  = self::dir() . '/' . $site . '-' . date('Ymd-His') . self::EXT;
        $part = $out . '.part';
        if (!@mkdir($meta . '/snapshots', 0700, true)) throw new RuntimeException('Cannot create a work folder in Storage/exports');

        try {
            $manifest = [
                'format'      => self::FORMAT,
                'app'         => APP_NAME . ' ' . APP_VERSION,
                'exported_at' => date('c'),
                'host_os'     => PHP_OS_FAMILY,
                'site'        => [
                    'name'         => $site,
                    'folder'       => $folder,
                    'path'         => $path,
                    'type'         => $type,
                    'ssl'          => self::hasCert($p, $site),
                    'php_isolated' => self::isolatedPhp($p, $site),
                ],
                'excludes'    => [],
            ];

            if ($isWp) {
                [$ms, $msCode] = $p->exec('wp config get MULTISITE', $path);
                if ($msCode === 0 && in_array(strtolower(trim($ms)), ['1', 'true'], true)) {
                    throw new RuntimeException('Multisite installs are not supported yet');
                }
                $get = fn(string $cmd): string => ($r = $p->exec($cmd, $path))[1] === 0 ? trim($r[0]) : '';
                $manifest['wordpress'] = [
                    'version'      => $get('wp core version'),
                    'db_name'      => $get('wp config get DB_NAME'),
                    'table_prefix' => $get('wp config get table_prefix'),
                    'home'         => $get('wp option get home'),
                    'siteurl'      => $get('wp option get siteurl'),
                ];

                self::say('▸ Exporting the database');
                [$o, $c] = db_export($p, $meta . '/database.sql', $path);
                if ($c !== 0) throw new RuntimeException('Database export failed: ' . $o);
                self::say('  ✓ database.sql · ' . self::human((int)filesize($meta . '/database.sql')));
            } else {
                // Any other site: the MySQL database its config names, if it exists here.
                $conn  = db_conn($db);
                $found = self::findDatabase($p, $conn, $path, $site);
                if ($found === null) {
                    self::say('  · no database found for this site (none named in its config, none called ' . str_replace('-', '_', $site) . ')');
                } else {
                    self::say('▸ Exporting database ' . $found['name'] . ($found['file'] ? ' (named in ' . $found['file'] . ')' : ''));
                    [$o, $c] = db_dump_named($p, $conn, $found['name'], $meta . '/database.sql');
                    if ($c !== 0) throw new RuntimeException('Database export failed: ' . trim($o));
                    $manifest['database'] = $found;
                    self::say('  ✓ database.sql · ' . self::human((int)filesize($meta . '/database.sql')));
                }
            }

            // Dashboard data + saved snapshots
            $snaps = glob(STORAGE_DIR . '/snapshots/' . $site . '/*.sql') ?: [];
            foreach ($snaps as $s) @copy($s, $meta . '/snapshots/' . basename($s));
            file_put_contents($meta . '/sitemanager.json', json_encode($db->siteData($site), JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
            self::say('  ✓ notes, tasks and ' . count($snaps) . ' snapshot(s)');

            // Linked folders are saved as links, not their contents.
            foreach (['', '/wp-content', '/wp-content/plugins', '/wp-content/themes', '/wp-content/mu-plugins', '/wp-content/uploads'] as $sub) {
                if (!is_dir($path . $sub) || Fs::isLink($path . $sub)) continue;
                foreach (scandir($path . $sub) ?: [] as $item) {
                    if ($item === '.' || $item === '..') continue;
                    $f = $path . $sub . '/' . $item;
                    if (Fs::isLink($f)) {
                        $warnings[] = 'Linked folder saved as a link only: ' . ltrim($sub . '/' . $item, '/')
                                    . ' → ' . (is_link($f) ? readlink($f) : realpath($f));
                    }
                }
            }

            $excl = [];
            if (!empty($opt['skip_dev'])) {
                $excl = array_merge($excl, self::DEV_EXCLUDES);
                // Composer's vendor/ only at the project root, next to composer.json: the import
                // runs `composer install` to get it back. A plugin's own vendor/ (WordPress plugins
                // ship theirs and need it to run) is kept.
                if (is_file($path . '/composer.json') && is_dir($path . '/vendor') && !Fs::isLink($path . '/vendor')) {
                    $excl[] = $folder . '/vendor';
                    $manifest['composer_install'] = true;
                }
            }
            if (!empty($opt['skip_cache'])) foreach (self::CACHE_EXCLUDES as $c) $excl[] = $folder . '/' . $c;
            $manifest['excludes'] = $excl;
            file_put_contents($meta . '/manifest.json', json_encode($manifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));

            // manifest.json first, so readManifest() stops right away.
            // Only what Site Manager reads back: no empty snapshots folder.
            $members = [self::META_DIR . '/manifest.json', self::META_DIR . '/sitemanager.json'];
            if (glob($meta . '/snapshots/*.sql')) $members[] = self::META_DIR . '/snapshots';
            if (is_file($meta . '/database.sql')) $members[] = self::META_DIR . '/database.sql';
            // macOS: no ._ metadata entries, extended attributes or ACLs — files and folders only.
            $cmd = 'tar -czf ' . escapeshellarg($part) . (IS_MACOS ? ' --no-mac-metadata --no-xattrs --no-acls --no-fflags' : '');
            foreach (array_merge(self::OS_JUNK, $excl) as $e) $cmd .= ' --exclude=' . escapeshellarg($e);
            $cmd .= ' -C ' . escapeshellarg($work) . ' ' . implode(' ', array_map('escapeshellarg', $members))
                  . ' -C ' . escapeshellarg($parent) . ' ' . escapeshellarg($folder);

            self::say('▸ Packing files' . ($excl ? ' (leaving out ' . implode(', ', $excl) . ')' : ''));
            [$o, $c] = self::runLong($cmd, $work, 'Packing', function () use ($part): string {
                clearstatcache(true, $part);
                return is_file($part) ? self::human((int)filesize($part)) : '';
            });
            if ($c !== 0) throw new RuntimeException('Packing failed: ' . $o);
            if (!@rename($part, $out)) throw new RuntimeException('Cannot save ' . basename($out));

            $size = (int)filesize($out);
            self::say('  ✓ ' . basename($out) . ' · ' . self::human($size));
            foreach ($warnings as $w) self::say('  ! ' . $w);
            return ['file' => $out, 'size' => $size, 'warnings' => $warnings];
        } finally {
            Fs::remove($work);
            if (is_file($part)) @unlink($part);
        }
    }

    // ── Import ────────────────────────────────────────────────────────────

    /**
     * Import an export. $opt: archive, name, parent, mode ('copy'|'replace'), sudo.
     * Returns ['name', 'url', 'warnings'].
     */
    public static function import(Platform $p, Database $db, string $root, array $opt): array
    {
        $archive = self::archivePath((string)($opt['archive'] ?? ''));
        if ($archive === null) throw new RuntimeException('Archive not found');
        $m = self::readManifest($archive);
        if ($m === null) throw new RuntimeException('This file is not a Site Manager export');

        $src     = $m['site'];
        $isWp    = ($src['type'] ?? '') === 'wordpress';
        $name    = (string)($opt['name'] ?? '');
        $replace = ($opt['mode'] ?? 'copy') === 'replace';
        $sudo    = (string)($opt['sudo'] ?? '');
        if (!preg_match('/^[a-z0-9-]{1,60}$/', $name)) throw new RuntimeException('Invalid site name');
        if (!preg_match('/^[A-Za-z0-9._-]+$/', (string)($src['folder'] ?? ''))) throw new RuntimeException('The archive has an invalid folder name');

        $existing = SiteScanner::sitePath($name, $root);
        if ($replace) {
            if ($existing === false) throw new RuntimeException("There is no site called {$name} to replace");
            $target = $existing;
            $parent = dirname($existing);
        } else {
            if ($existing !== false) throw new RuntimeException("A site called {$name} already exists");
            $parent = realpath((string)($opt['parent'] ?? '')) ?: '';
            if ($parent === '' || !is_dir($parent) || !is_writable($parent)) throw new RuntimeException('Choose a folder you can write to');
            $target = $parent . DIRECTORY_SEPARATOR . $name;
            if (file_exists($target)) throw new RuntimeException("{$target} already exists");
        }

        $dc     = $db->getSettings()['db_config'] ?? [];
        $dbHost = trim((string)($dc['host'] ?? '')) ?: '127.0.0.1';
        $dbUser = trim((string)($dc['user'] ?? '')) ?: 'root';
        $dbPass = (string)($dc['password'] ?? '');

        $warnings = [];
        $undo     = [];   // closures, run in reverse when a step fails
        $stage    = $parent . DIRECTORY_SEPARATOR . '.vsm-import-' . bin2hex(random_bytes(4));
        $oldDir   = '';

        try {
            // ── Database name (and a backup when replacing) ──────────────
            $dbName  = '';
            $reuseDb = false;
            $backup  = '';
            if ($isWp) {
                $existingWp = $replace && SiteScanner::detectType($existing) === 'wordpress';
                if ($existingWp) {
                    [$cur, $c] = $p->exec('wp config get DB_NAME', $existing);
                    $cur = trim($cur);
                    if ($c === 0 && preg_match('/^[A-Za-z0-9_$-]+$/', $cur)) { $dbName = $cur; $reuseDb = true; }
                }
                if (!$reuseDb) {
                    $dbName = str_replace('-', '_', $name);
                    if (db_exists($p, $dbName, $dbHost, $dbUser, $dbPass)) {
                        throw new RuntimeException("Database {$dbName} already exists — pick another name or drop it first");
                    }
                }
                if ($existingWp) {
                    self::say("▸ Backing up the current {$name} database");
                    $snapDir = STORAGE_DIR . '/snapshots/' . $name;
                    if (!is_dir($snapDir)) @mkdir($snapDir, 0755, true);
                    $backup = $snapDir . '/before-import-' . date('Ymd-His') . '.sql';
                    [$o, $c] = db_export($p, $backup, $existing);
                    if ($c !== 0) { @unlink($backup); throw new RuntimeException('Backup failed, nothing was changed: ' . $o); }
                    self::say('  ✓ saved as snapshot ' . basename($backup, '.sql'));
                }
            }

            // ── Unpack ───────────────────────────────────────────────────
            if (!@mkdir($stage, 0755)) throw new RuntimeException("Cannot write to {$parent}");
            $undo[] = fn() => Fs::remove($stage);

            self::say('▸ Unpacking ' . basename($archive) . ' · ' . self::human((int)filesize($archive)));
            // --exclude ._*: Mac metadata entries in exports made before COPYFILE_DISABLE (see env()).
            [$o, $c] = self::runLong('tar -xzf ' . escapeshellarg($archive) . ' --exclude=' . escapeshellarg('._*')
                . ' -C ' . escapeshellarg($stage), $stage, 'Unpacking');
            if ($c !== 0) throw new RuntimeException('Unpacking failed: ' . $o);
            $meta    = $stage . '/' . self::META_DIR;
            $unpacked = $stage . '/' . $src['folder'];
            if (!is_dir($unpacked)) throw new RuntimeException('The archive has no site folder');
            if ($isWp && !is_file($meta . '/database.sql')) throw new RuntimeException('The archive has no database.sql');
            self::say('  ✓ unpacked');
            $junk = self::removeAppleDouble($unpacked);
            if ($junk > 0) self::say("  ✓ removed {$junk} Mac metadata file(s) (._name)");

            // ── Put the folder in place ──────────────────────────────────
            if ($replace) {
                $oldDir = $parent . DIRECTORY_SEPARATOR . '.' . basename($existing) . '.vsm-old-' . date('His');
                if (!@rename($existing, $oldDir)) throw new RuntimeException('Cannot move the current site folder aside');
                $undo[] = function () use ($oldDir, $existing): void {
                    if (@rename($oldDir, $existing)) self::say('  ↺ restored the original folder');
                };
            }
            if (!@rename($unpacked, $target)) throw new RuntimeException("Cannot create {$target}");
            $undo[] = fn() => Fs::remove($target);
            self::say("  ✓ files in {$target}");

            // ── Composer vendor/ (left out of the export) ────────────────
            if (!empty($m['composer_install']) && is_file($target . '/composer.json') && !is_dir($target . '/vendor')) {
                self::say('▸ Installing Composer packages (vendor/ was left out of the export)');
                [$o, $c] = $p->exec('composer install --no-interaction --no-progress', $target);
                if ($c === 0) self::say('  ✓ composer install');
                else $warnings[] = 'Could not run composer install (' . (trim((string)strtok(trim($o), "\n")) ?: 'exit ' . $c)
                                 . '). Run it in ' . $target . ' to restore vendor/.';
            }

            $oldHost = (string)(parse_url((string)($m['wordpress']['home'] ?? ''), PHP_URL_HOST) ?: (($src['name'] ?? $name) . '.test'));
            $newHost = $name . '.test';
            $oldPath = (string)($src['path'] ?? '');

            if ($isWp) {
                // ── wp-config.php ────────────────────────────────────────
                self::say('▸ Pointing wp-config.php at database ' . $dbName);
                foreach (['DB_NAME' => $dbName, 'DB_USER' => $dbUser, 'DB_PASSWORD' => $dbPass, 'DB_HOST' => $dbHost] as $k => $v) {
                    [$o, $c] = $p->exec('wp config set ' . $k . ' ' . escapeshellarg($v) . ' --type=constant', $target);
                    if ($c !== 0) throw new RuntimeException("Could not set {$k} in wp-config.php: {$o}");
                }
                [$now] = $p->exec('wp config get DB_NAME', $target);
                if (trim($now) !== $dbName) throw new RuntimeException("DB_NAME is still '" . trim($now) . "'");

                $cfgFile = $target . '/wp-config.php';
                $cfg     = (string)@file_get_contents($cfgFile);
                $newCfg  = str_replace('//' . $oldHost, '//' . $newHost, $cfg);
                if ($oldPath !== '' && $oldPath !== $target) $newCfg = str_replace($oldPath, $target, $newCfg);
                if ($newCfg !== $cfg) file_put_contents($cfgFile, $newCfg);
                self::say('  ✓ wp-config.php updated');

                // ── Database ─────────────────────────────────────────────
                if ($reuseDb) {
                    [$o, $c] = wp_db_reset($p, $target);
                    if ($c !== 0) throw new RuntimeException('Could not empty database ' . $dbName . ': ' . $o);
                    $undo[] = function () use ($p, $backup, $target, $existing, $oldDir): void {
                        // Runs before the folders are swapped back, so use whichever holds a wp-config.
                        $cwd = is_file($target . '/wp-config.php') ? $target : (is_dir($oldDir) ? $oldDir : $existing);
                        [, $c] = db_import($p, $backup, $cwd);
                        self::say($c === 0 ? '  ↺ restored the original database' : '  ✗ could not restore the database — use snapshot ' . basename($backup, '.sql'));
                    };
                } else {
                    [$o, $c] = wp_db_create($p, $target);
                    if ($c !== 0) throw new RuntimeException('Could not create database ' . $dbName . ': ' . $o);
                    $undo[] = function () use ($p, $target): void {
                        [, $c] = wp_db_drop($p, $target);
                        if ($c === 0) self::say('  ↺ dropped the new database');
                    };
                }

                self::say('▸ Importing the database · ' . self::human((int)filesize($meta . '/database.sql')));
                [$o, $c] = db_import($p, $meta . '/database.sql', $target);
                if ($c !== 0) throw new RuntimeException('Database import failed: ' . $o);
                self::say('  ✓ imported');

                // ── New address / new path ───────────────────────────────
                $pairs = [];
                if ($oldHost !== $newHost) $pairs = array_merge($pairs, self::forms('//' . $oldHost, '//' . $newHost));
                if ($oldPath !== '' && $oldPath !== $target) $pairs = array_merge($pairs, self::forms($oldPath, $target));
                foreach ($pairs as [$from, $to]) {
                    $cmd = 'wp search-replace ' . escapeshellarg($from) . ' ' . escapeshellarg($to) . ' --all-tables-with-prefix --precise --report-changed-only';
                    [$o, $c] = $p->exec($cmd, $target);
                    if ($c !== 0) throw new RuntimeException("Search-replace {$from} failed: {$o}");
                    self::say("  ✓ replaced {$from} → {$to}");
                }

                $p->exec('wp cache flush', $target);
                $p->exec('wp rewrite flush', $target);
            } elseif (is_array($m['database'] ?? null) && is_file($meta . '/database.sql')) {
                self::importOtherDb($p, $db, $m['database'], $meta . '/database.sql', $name, $target, $replace, $undo, $warnings);
            }

            // ── Valet: link, HTTPS, PHP ──────────────────────────────────
            $bin = $p->valetBin();
            if (!$replace && !is_parked_dir($p, $parent)) {
                [$o, $c] = $p->exec($bin . ' link ' . escapeshellarg($name), $target, $sudo);
                if ($c !== 0) throw new RuntimeException("{$bin} link failed: {$o}");
                $undo[] = fn() => $p->exec($bin . ' unlink ' . escapeshellarg($name), $parent, $sudo);
                self::say("  ✓ linked as {$newHost}");
            }

            $wantSsl = !empty($src['ssl']);
            if ($wantSsl !== self::hasCert($p, $name)) {
                $verb = $wantSsl ? 'secure' : 'unsecure';
                [$o, $c] = $p->exec($bin . ' ' . $verb . ' ' . escapeshellarg($name), APP_DIR, $sudo);
                if ($c === 0) self::say('  ✓ HTTPS ' . ($wantSsl ? 'on' : 'off'));
                else $warnings[] = "Could not turn HTTPS " . ($wantSsl ? 'on' : 'off') . " ({$bin} {$verb}): " . trim($o);
            }

            $wantPhp = $src['php_isolated'] ?? null;
            if ($wantPhp !== self::isolatedPhp($p, $name)) {
                $ids = array_column($p->availablePhp(), 'id');
                $id  = $wantPhp === null ? 'default' : (in_array($wantPhp, $ids, true) ? $wantPhp : null);
                if ($id === null) {
                    $warnings[] = "PHP {$wantPhp} is not installed here — the site uses the default PHP";
                } else {
                    [$o, $c] = $p->exec($p->phpSwitchCommand($name, $id), APP_DIR, $sudo);
                    if ($c === 0) self::say('  ✓ PHP ' . ($wantPhp ?? 'default'));
                    else $warnings[] = 'Could not set PHP ' . ($wantPhp ?? 'default') . ': ' . trim($o);
                }
            }

            // ── Dashboard data + snapshots ───────────────────────────────
            $smData = json_decode((string)@file_get_contents($meta . '/sitemanager.json'), true);
            if (is_array($smData)) $db->restoreSiteData($name, $smData);
            $snapDir = STORAGE_DIR . '/snapshots/' . $name;
            $copied  = 0;
            foreach (glob($meta . '/snapshots/*.sql') ?: [] as $s) {
                if (!is_dir($snapDir)) @mkdir($snapDir, 0755, true);
                $dst = $snapDir . '/' . basename($s);
                if (!file_exists($dst) && @rename($s, $dst)) $copied++;
            }
            self::say('  ✓ notes, tasks and ' . $copied . ' snapshot(s)');
        } catch (Throwable $e) {
            self::say('✗ ' . $e->getMessage());
            if ($undo) self::say('▸ Undoing');
            foreach (array_reverse($undo) as $fn) {
                try { $fn(); } catch (Throwable) {}
            }
            throw new SiteArchivePrinted($e->getMessage(), 0, $e);
        }

        // ── Clean up ─────────────────────────────────────────────────────
        Fs::remove($stage);
        if ($oldDir !== '' && !Fs::remove($oldDir)) $warnings[] = "Could not delete the old folder {$oldDir}";
        foreach ($warnings as $w) self::say('  ! ' . $w);

        $scheme = self::hasCert($p, $name) ? 'https' : 'http';
        return ['name' => $name, 'url' => $scheme . '://' . $newHost, 'warnings' => $warnings];
    }
}
