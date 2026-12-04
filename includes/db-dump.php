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
    $passArg = $pass !== '' ? '-p' . escapeshellarg($pass) : '';
    $sql     = "SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = '"
             . str_replace(["\\", "'"], ["\\\\", "\\'"], $dbName) . "'";
    [$out, $code] = $platform->exec(sprintf(
        'mysql -h%s -u%s %s -N -e %s',
        escapeshellarg($host), escapeshellarg($user), $passArg, escapeshellarg($sql)
    ), APP_DIR);
    // Output may also carry mysql's "password on the command line" warning.
    return $code === 0 && preg_match('/^' . preg_quote($dbName, '/') . '$/m', $out) === 1;
}

/**
 * Export a site's database to $file.
 * --set-gtid-purged=OFF keeps MySQL 8/9 from writing a GTID_PURGED line the
 * dump cannot be re-imported with; MariaDB's mysqldump lacks the flag, so
 * retry without it.
 */
function db_export(Platform $platform, string $file, string $cwd): array
{
    $base = 'wp db export ' . escapeshellarg($file) . ' --add-drop-table';
    [$out, $code] = $platform->exec($base . ' --set-gtid-purged=OFF', $cwd);
    if ($code !== 0) [$out, $code] = $platform->exec($base, $cwd);
    return [$out, $code];
}

/**
 * Import $file into a site's database.
 *
 * Not `wp db import`: WP-CLI runs it as `mysql --execute="SET …; SOURCE f"`,
 * which the MySQL 9 client rejects (ERROR 1064 near 'SOURCE'). Piping the
 * file into `wp db query` works with every client. GTID_PURGED statements
 * (from dumps made before --set-gtid-purged=OFF) are filtered out first.
 */
function db_import(Platform $platform, string $file, string $cwd): array
{
    $clean = tempnam(sys_get_temp_dir(), 'vsm_imp_');
    if ($clean === false) return ['Cannot create temp file', 1];

    try {
        $in  = @fopen($file, 'rb');
        $out = @fopen($clean, 'wb');
        if (!$in || !$out) return ['Cannot read ' . basename($file), 1];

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

        return $platform->exec('wp db query < ' . escapeshellarg($clean), $cwd);
    } finally {
        @unlink($clean);
    }
}
