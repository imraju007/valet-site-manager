<?php
declare(strict_types=1);

/*
 * Site helpers (parked dirs, database checks, dumps) shared by api.php and the export/import worker
 * (includes/site-archive-cli.php).
 */

/** Is the parent folder one of Valet's parked paths (so no `valet link` is needed)? */
function is_parked_dir(Platform $platform, string $dir): bool
{
    $cfg    = json_decode((string)@file_get_contents($platform->valetConfigFile()), true);
    $parked = array_filter(array_map('realpath', (array)($cfg['paths'] ?? [])));
    return in_array(realpath($dir), $parked, true);
}

/** Does a database with this name already exist? */
function db_exists(Platform $platform, string $dbName, string $host, string $user, string $pass): bool
{
    $sql = "SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = '"
         . str_replace(["\\", "'"], ["\\\\", "\\'"], $dbName) . "'";
    [$out, $code] = db_sql($platform, ['host' => $host, 'user' => $user, 'pass' => $pass], $sql);
    // Output may also carry mysql's "password on the command line" warning.
    return $code === 0 && preg_match('/^' . preg_quote($dbName, '/') . '$/m', $out) === 1;
}

/*
 * WordPress databases: Site Manager reads the login from wp-config.php (WP-CLI
 * does that in PHP, no MySQL needed) and runs mysql / mysqldump itself.
 * Not `wp db create|drop|reset|export|query`: on Windows WP-CLI starts the
 * MySQL client by its full path unquoted, so "C:\Program Files\MariaDB …\mysql.exe"
 * fails with "'C:\Program' is not recognized". And `wp db import` breaks with
 * the MySQL 9 client (ERROR 1064 near 'SOURCE').
 */

/** DB_NAME / DB_HOST / DB_USER / DB_PASSWORD of a WordPress site, or null. */
function wp_db_conn(Platform $platform, string $cwd): ?array
{
    [$out, $code] = $platform->exec('wp config list DB_NAME DB_HOST DB_USER DB_PASSWORD --strict --format=json', $cwd);
    $rows = $code === 0 ? json_decode(substr($out, (int)strpos($out, '[')), true) : null;
    if (!is_array($rows)) return null;
    $v = [];
    foreach ($rows as $r) if (isset($r['name'])) $v[$r['name']] = (string)($r['value'] ?? '');
    if (($v['DB_NAME'] ?? '') === '') return null;
    return ['name' => $v['DB_NAME'], 'host' => ($v['DB_HOST'] ?? '') ?: 'localhost', 'user' => $v['DB_USER'] ?? '', 'pass' => $v['DB_PASSWORD'] ?? ''];
}

const WP_DB_NOCONF = ['Cannot read the database settings (DB_NAME …) from wp-config.php', 1];

function wp_db_create(Platform $platform, string $cwd): array
{
    $c = wp_db_conn($platform, $cwd);
    return $c ? db_sql($platform, $c, 'CREATE DATABASE ' . db_ident($c['name']) . ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci') : WP_DB_NOCONF;
}

function wp_db_drop(Platform $platform, string $cwd): array
{
    $c = wp_db_conn($platform, $cwd);
    return $c ? db_sql($platform, $c, 'DROP DATABASE ' . db_ident($c['name'])) : WP_DB_NOCONF;
}

/** Empty the database (drop + create), like `wp db reset`. */
function wp_db_reset(Platform $platform, string $cwd): array
{
    $c = wp_db_conn($platform, $cwd);
    if (!$c) return WP_DB_NOCONF;
    db_sql($platform, $c, 'DROP DATABASE IF EXISTS ' . db_ident($c['name']));
    return db_sql($platform, $c, 'CREATE DATABASE ' . db_ident($c['name']) . ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
}

function wp_db_exists(Platform $platform, string $cwd): bool
{
    $c = wp_db_conn($platform, $cwd);
    return $c !== null && db_exists($platform, $c['name'], $c['host'], $c['user'], $c['pass']);
}

/** Size of the site's tables in MB, as a number like "13.3" ('' when unknown). */
function wp_db_size_mb(Platform $platform, string $cwd): string
{
    $c = wp_db_conn($platform, $cwd);
    if (!$c) return '';
    [$out, $code] = db_sql($platform, $c, "SELECT ROUND(COALESCE(SUM(data_length + index_length), 0) / 1048576, 1) FROM information_schema.TABLES WHERE table_schema = '"
        . str_replace(["\\", "'"], ["\\\\", "\\'"], $c['name']) . "'");
    return $code === 0 && preg_match('/^\s*([\d.]+)\s*$/m', $out, $m) ? $m[1] : '';
}

/** Export a WordPress site's database to $file. */
function db_export(Platform $platform, string $file, string $cwd): array
{
    $c = wp_db_conn($platform, $cwd);
    return $c ? db_dump_named($platform, $c, $c['name'], $file) : WP_DB_NOCONF;
}

/** Import $file into a WordPress site's database (GTID_PURGED lines filtered out). */
function db_import(Platform $platform, string $file, string $cwd): array
{
    $c = wp_db_conn($platform, $cwd);
    return $c ? db_import_named($platform, $c, $c['name'], $file) : WP_DB_NOCONF;
}

/** Copy of a dump without GTID_PURGED statements (temp file path), or [error, 1]. */
function db_clean_dump(string $file): string|array
{
    $clean = tempnam(sys_get_temp_dir(), 'vsm_imp_');
    if ($clean === false) return ['Cannot create temp file', 1];
    $in  = @fopen($file, 'rb');
    $out = @fopen($clean, 'wb');
    if (!$in || !$out) { @unlink($clean); return ['Cannot read ' . basename($file), 1]; }

    $skipping = false;
    while (($line = fgets($in)) !== false) {
        if (!$skipping && stripos($line, 'SET @@GLOBAL.GTID_PURGED') === 0) $skipping = true;
        if ($skipping) {
            if (str_ends_with(rtrim($line), ';')) $skipping = false;
            continue;
        }
        fwrite($out, $line);
    }
    fclose($in);
    fclose($out);
    return $clean;
}

// ── Any site's database (not only WordPress): by name, with Settings → Database credentials ──

/** Connection options for mysql / mysqldump: ['host' => …, 'user' => …, 'pass' => …]. */
function db_conn(Database $db): array
{
    $dc = $db->getSettings()['db_config'] ?? [];
    return [
        'host' => trim((string)($dc['host'] ?? '')) ?: '127.0.0.1',
        'user' => trim((string)($dc['user'] ?? '')) ?: 'root',
        'pass' => (string)($dc['password'] ?? ''),
    ];
}

function db_args(array $c): string
{
    // DB_HOST may be "host:3307" or "localhost:/tmp/mysql.sock"
    $host = $c['host']; $extra = '';
    if (preg_match('/^(.*):(\d+)$/', $host, $m))     { $host = $m[1] !== '' ? $m[1] : '127.0.0.1'; $extra = ' -P' . $m[2]; }
    elseif (preg_match('/^(.*?):(.+)$/', $host, $m)) { $host = $m[1] !== '' ? $m[1] : 'localhost'; $extra = ' -S' . escapeshellarg($m[2]); }
    return '-h' . escapeshellarg($host) . $extra . ' -u' . escapeshellarg($c['user']) . ($c['pass'] !== '' ? ' -p' . escapeshellarg($c['pass']) : '');
}

/** Run one SQL statement (no database selected). [output, exit] */
function db_sql(Platform $platform, array $c, string $sql): array
{
    return $platform->exec('mysql ' . db_args($c) . ' -N -e ' . escapeshellarg($sql), APP_DIR);
}

function db_ident(string $name): string
{
    return '`' . str_replace('`', '``', $name) . '`';
}

/**
 * Dump database $name to $file (tables, data, routines, triggers).
 * --set-gtid-purged=OFF for MySQL 8/9; MariaDB lacks the flag, so retry without it.
 */
function db_dump_named(Platform $platform, array $c, string $name, string $file): array
{
    $base = 'mysqldump ' . db_args($c) . ' --add-drop-table --routines --triggers --single-transaction --default-character-set=utf8mb4'
          . ' --result-file=' . escapeshellarg($file) . ' ' . escapeshellarg($name);
    [$out, $code] = $platform->exec($base . ' --set-gtid-purged=OFF', APP_DIR);
    if ($code !== 0) [$out, $code] = $platform->exec($base, APP_DIR);
    return [$out, $code];
}

/** Import $file into the (existing) database $name. */
function db_import_named(Platform $platform, array $c, string $name, string $file): array
{
    $clean = db_clean_dump($file);
    if (is_array($clean)) return $clean;
    try {
        return $platform->exec('mysql ' . db_args($c) . ' --default-character-set=utf8mb4 ' . escapeshellarg($name) . ' < ' . escapeshellarg($clean), APP_DIR);
    } finally {
        @unlink($clean);
    }
}
