<?php
/**
 * Where phpMyAdmin is installed. Shared by the app and LocalValetDriver
 * (which runs inside Valet's server.php, without app.php), so it has no
 * dependencies and no side effects.
 */

if (!function_exists('vsm_is_phpmyadmin')) {
    /** Does this folder hold a phpMyAdmin install? */
    function vsm_is_phpmyadmin(string $dir): bool
    {
        // Version.php: libraries/classes/ in 5.x, src/ in 6.x. (Homebrew drops
        // config.sample.inc.php, so that file is no signature.)
        return is_file($dir . '/index.php')
            && (is_file($dir . '/libraries/classes/Version.php') || is_file($dir . '/src/Version.php'));
    }

    /**
     * Real path of the phpMyAdmin install, or null.
     * Order: next to this app (a parked sibling or symlink), Valet/Herd's
     * linked site, the setup wizard's Windows location, Homebrew.
     */
    function vsm_pma_dir(string $appDir): ?string
    {
        static $cache = [];
        if (array_key_exists($appDir, $cache)) return $cache[$appDir];

        $home = (string)(getenv('HOME') ?: getenv('USERPROFILE') ?: ($_SERVER['HOME'] ?? ''));
        if ($home === '' && function_exists('posix_getpwuid') && function_exists('posix_geteuid')) {
            $home = (string)(posix_getpwuid(posix_geteuid())['dir'] ?? '');
        }

        $candidates = [dirname($appDir) . '/phpmyadmin', dirname($appDir) . '/phpMyAdmin'];
        // desktop app: not next to the sites — look in the sites folder too
        if (defined('SITES_ROOT') && SITES_ROOT !== '') array_push($candidates, SITES_ROOT . '/phpmyadmin', SITES_ROOT . '/phpMyAdmin');
        if ($home !== '') {
            array_push($candidates,
                $home . '/.config/valet/Sites/phpmyadmin',
                $home . '/.config/herd/Sites/phpmyadmin',
                $home . '/.phpmyadmin',
                $home . '/Sites/phpmyadmin'
            );
        }
        array_push($candidates, '/opt/homebrew/share/phpmyadmin', '/usr/local/share/phpmyadmin');

        foreach ($candidates as $c) {
            $real = realpath($c);
            if ($real !== false && vsm_is_phpmyadmin($real)) return $cache[$appDir] = $real;
        }
        return $cache[$appDir] = null;
    }
}

if (!function_exists('vsm_pma_config_file')) {
    /** The config.inc.php phpMyAdmin reads (symlinks resolved), or null. */
    function vsm_pma_config_file(string $pmaDir): ?string
    {
        $f = realpath($pmaDir . '/config.inc.php');
        return $f !== false ? $f : null;
    }

    /** May phpMyAdmin run inside a same-origin frame? (AllowThirdPartyFraming) */
    function vsm_pma_embeddable(string $pmaDir): bool
    {
        $f = vsm_pma_config_file($pmaDir);
        if ($f === null) return false;
        return preg_match(
            "/^\\s*\\\$cfg\\['AllowThirdPartyFraming'\\]\\s*=\\s*(true|'sameorigin')/mi",
            (string)@file_get_contents($f)
        ) === 1;
    }
}
