<?php
declare(strict_types=1);

/*
 * Facts shown in a site card's meta row.
 *
 * quick() is read straight from files and runs while the page renders.
 * slow() talks to the site's database and walks its code folders, so the
 * card fetches it after it scrolls into view (api.php `card_meta`); its
 * result is cached for a few minutes in Storage/cache/card-meta/.
 */
final class SiteMeta
{
    private const TTL = 300;

    /** Folders that are never "your" edits and can hold tens of thousands of files. */
    private const SKIP_DIRS = ['node_modules', '.git', 'vendor', '.svn', 'cache', 'et-cache', 'upgrade'];

    /** Stop walking after this many entries per site, so a giant tree cannot stall the request. */
    private const MAX_ENTRIES = 40000;

    /** @return array{wp:string,db:string,plugins:int,themes:int} */
    public static function quick(string $path, string $type): array
    {
        $out = ['wp' => '', 'db' => '', 'plugins' => 0, 'themes' => 0];
        if ($type !== 'wordpress') return $out;

        $ver = (string)@file_get_contents($path . '/wp-includes/version.php', false, null, 0, 4096);
        if (preg_match('/\$wp_version\s*=\s*[\'"]([^\'"]+)[\'"]/', $ver, $m)) $out['wp'] = $m[1];

        $out['db']      = self::config($path)['DB_NAME'] ?? '';
        $out['plugins'] = self::countDirs($path . '/wp-content/plugins');
        $out['themes']  = self::countDirs($path . '/wp-content/themes');
        return $out;
    }

    /**
     * @return array{theme:string,db_bytes:?int,activity:?int,db_error:string}
     */
    public static function slow(string $site, string $path, string $type, bool $fresh = false): array
    {
        $cacheFile = self::cacheFile($site);
        if (!$fresh && is_file($cacheFile) && filemtime($cacheFile) > time() - self::TTL) {
            $hit = json_decode((string)@file_get_contents($cacheFile), true);
            if (is_array($hit) && ($hit['path'] ?? '') === $path) return $hit['data'];
        }

        $data = ['theme' => '', 'db_bytes' => null, 'activity' => null, 'db_error' => ''];

        if ($type === 'wordpress') {
            $content  = $path . '/wp-content';
            $activity = max(
                self::newest($content . '/plugins'),
                self::newest($content . '/themes'),
                self::newest($content . '/mu-plugins'),
                (int)@filemtime($path . '/wp-config.php'),
                self::uploadsMtime($content . '/uploads')
            );
            $data['activity'] = $activity ?: null;

            try {
                $pdo = self::connect(self::config($path));
                $pre = self::config($path)['table_prefix'] ?? 'wp_';
                if (!preg_match('/^\w+$/', $pre)) $pre = 'wp_';

                $st = $pdo->prepare('SELECT SUM(DATA_LENGTH + INDEX_LENGTH) FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?');
                $st->execute([self::config($path)['DB_NAME'] ?? '']);
                $data['db_bytes'] = (int)$st->fetchColumn();

                $theme = $pdo->query("SELECT option_value FROM `{$pre}options` WHERE option_name = 'stylesheet' LIMIT 1")->fetchColumn();
                if (is_string($theme) && $theme !== '') $data['theme'] = self::themeName($content . '/themes/' . $theme) ?: $theme;

                // Content edits made in wp-admin or the builder count as activity too.
                $gmt = $pdo->query(
                    "SELECT MAX(post_modified_gmt) FROM `{$pre}posts`
                     WHERE post_type NOT IN ('revision','customize_changeset','oembed_cache')
                       AND post_status NOT IN ('auto-draft','trash')"
                )->fetchColumn();
                if (is_string($gmt) && $gmt !== '' && $gmt !== '0000-00-00 00:00:00') {
                    $ts = strtotime($gmt . ' UTC');
                    if ($ts !== false && $ts <= time() + 60) $data['activity'] = max((int)$data['activity'], $ts);
                }
            } catch (Throwable $e) {
                $data['db_error'] = $e->getMessage();
            }
        } else {
            $data['activity'] = self::newest($path) ?: null;
        }

        if (!is_dir(dirname($cacheFile))) @mkdir(dirname($cacheFile), 0700, true);
        @file_put_contents($cacheFile, json_encode(['path' => $path, 'data' => $data]), LOCK_EX);

        return $data;
    }

    /** DB credentials and table prefix from wp-config.php. @return array<string,string> */
    private static function config(string $path): array
    {
        static $memo = [];
        if (isset($memo[$path])) return $memo[$path];

        $src = (string)@file_get_contents($path . '/wp-config.php', false, null, 0, 65536);
        $cfg = [];
        foreach (['DB_NAME', 'DB_USER', 'DB_PASSWORD', 'DB_HOST'] as $k) {
            if (preg_match('/define\(\s*[\'"]' . $k . '[\'"]\s*,\s*([\'"])(.*?)\1\s*\)/s', $src, $m)) {
                $cfg[$k] = stripcslashes($m[2]);
            }
        }
        if (preg_match('/\$table_prefix\s*=\s*[\'"]([^\'"]*)[\'"]/', $src, $m)) $cfg['table_prefix'] = $m[1];

        return $memo[$path] = $cfg;
    }

    private static function connect(array $cfg): PDO
    {
        if (($cfg['DB_NAME'] ?? '') === '') throw new RuntimeException('No DB_NAME in wp-config.php');

        // DB_HOST may be "host", "host:port" or "host:/path/to.sock".
        $host = $cfg['DB_HOST'] ?? 'localhost';
        $dsn  = 'mysql:dbname=' . $cfg['DB_NAME'] . ';charset=utf8mb4';
        if (str_contains($host, ':')) {
            [$h, $rest] = explode(':', $host, 2);
            $dsn .= ctype_digit($rest) ? ';host=' . ($h ?: '127.0.0.1') . ';port=' . $rest : ';unix_socket=' . $rest;
        } else {
            // "localhost" makes PDO look for a socket at a path Homebrew MySQL may not use.
            $dsn .= ';host=' . ($host === 'localhost' ? '127.0.0.1' : $host);
        }

        return new PDO($dsn, $cfg['DB_USER'] ?? 'root', $cfg['DB_PASSWORD'] ?? '', [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_TIMEOUT => 2,
        ]);
    }

    private static function themeName(string $dir): string
    {
        $css = (string)@file_get_contents($dir . '/style.css', false, null, 0, 8192);
        return preg_match('/^[ \t\/*#@]*Theme Name:\s*(.+)$/mi', $css, $m) ? trim($m[1]) : '';
    }

    private static function countDirs(string $dir): int
    {
        $n = 0;
        foreach (@scandir($dir) ?: [] as $item) {
            if ($item[0] !== '.' && is_dir($dir . '/' . $item)) $n++;
        }
        return $n;
    }

    /** Upload folders change when media is added; only the year/month folders are checked. */
    private static function uploadsMtime(string $dir): int
    {
        $max = 0;
        foreach (@scandir($dir) ?: [] as $year) {
            if (!preg_match('/^\d{4}$/', $year)) continue;
            foreach (@scandir("$dir/$year") ?: [] as $month) {
                if (preg_match('/^\d{2}$/', $month)) $max = max($max, (int)@filemtime("$dir/$year/$month"));
            }
        }
        return $max;
    }

    /** Newest file modification time below $dir, skipping dependency and cache folders. */
    private static function newest(string $dir): int
    {
        if (!is_dir($dir)) return 0;
        $max   = 0;
        $seen  = 0;
        $stack = [$dir];
        while ($stack && $seen < self::MAX_ENTRIES) {
            $cur = array_pop($stack);
            $dh  = @opendir($cur);
            if (!$dh) continue;
            while (($item = readdir($dh)) !== false) {
                if ($item === '.' || $item === '..' || $item === '.DS_Store') continue;
                $full = $cur . '/' . $item;
                if (++$seen >= self::MAX_ENTRIES) break;
                if (is_link($full)) continue;
                if (is_dir($full)) {
                    if (!in_array($item, self::SKIP_DIRS, true)) $stack[] = $full;
                    continue;
                }
                $t = (int)@filemtime($full);
                if ($t > $max) $max = $t;
            }
            closedir($dh);
        }
        return $max;
    }

    private static function cacheFile(string $site): string
    {
        return STORAGE_DIR . '/cache/card-meta/' . preg_replace('/[^A-Za-z0-9._-]/', '_', $site) . '.json';
    }
}
