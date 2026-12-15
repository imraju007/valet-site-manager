<?php
declare(strict_types=1);

/*
 * Live URL: share a local site on the internet through a Cloudflare quick
 * tunnel (`cloudflared tunnel --url …`, no account needed). Each site gets a
 * random https://<words>.trycloudflare.com address that lasts until the
 * tunnel is stopped (or the Mac restarts).
 *
 * cloudflared sends `Host: <site>.test` to Valet/Herd's nginx so the right
 * site answers. WordPress would still print links to <site>.test, which no
 * visitor can open, so while a WordPress site is shared a must-use plugin
 * (wp-content/mu-plugins/vsm-live-url.php) rewrites them — only on requests
 * that come through Cloudflare. It can also ask visitors for a password.
 *
 * State lives in Storage/tunnels/<site>.json (+ .log). Storage/ is never served.
 */
final class TunnelError extends RuntimeException {}

final class Tunnel
{
    private const MU_FILE = 'vsm-live-url.php';

    private static function dir(): string
    {
        $d = STORAGE_DIR . '/tunnels';
        if (!is_dir($d)) @mkdir($d, 0700, true);
        return $d;
    }

    private static function base(string $site): string
    {
        return self::dir() . '/' . preg_replace('/[^A-Za-z0-9._-]/', '_', $site);
    }

    /** Path to cloudflared, or '' when it is not installed. */
    public static function bin(): string
    {
        $cands = IS_WINDOWS
            ? [getenv('ProgramFiles') . '\\cloudflared\\cloudflared.exe', getenv('ProgramFiles(x86)') . '\\cloudflared\\cloudflared.exe',
               getenv('LOCALAPPDATA') . '\\Microsoft\\WinGet\\Links\\cloudflared.exe']
            : ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared', SYS_HOME . '/.local/bin/cloudflared'];
        foreach ($cands as $c) if ($c && is_file($c)) return $c;

        $out = (string)@shell_exec(IS_WINDOWS ? 'where cloudflared 2>NUL' : 'command -v cloudflared 2>/dev/null');
        $first = trim(strtok($out, "\r\n") ?: '');
        return $first !== '' && is_file($first) ? $first : '';
    }

    public static function installHint(): string
    {
        return IS_WINDOWS ? 'winget install --id Cloudflare.cloudflared' : 'brew install cloudflared';
    }

    // ── Process helpers ─────────────────────────────────────────────────

    private static function alive(int $pid): bool
    {
        if ($pid <= 0) return false;
        if (IS_WINDOWS) {
            $out = (string)@shell_exec('tasklist /FI "PID eq ' . $pid . '" /NH 2>NUL');
            return stripos($out, 'cloudflared') !== false;
        }
        // Must still be *our* cloudflared — a recycled PID is not.
        $cmd = trim((string)@shell_exec('ps -p ' . $pid . ' -o comm= 2>/dev/null'));
        return $cmd !== '' && str_ends_with($cmd, 'cloudflared');
    }

    private static function kill(int $pid): void
    {
        if (!self::alive($pid)) return;
        if (IS_WINDOWS) { @shell_exec('taskkill /PID ' . $pid . ' /F 2>NUL'); return; }
        @shell_exec('kill ' . $pid . ' 2>/dev/null');
    }

    // ── State ───────────────────────────────────────────────────────────

    /**
     * @return array{running:bool,starting:bool,url:string,started:int,password:string,error:string}
     */
    public static function status(string $site, string $path = ''): array
    {
        $st = json_decode((string)@file_get_contents(self::base($site) . '.json'), true);
        $out = ['running' => false, 'starting' => false, 'url' => '', 'started' => 0, 'password' => '', 'error' => ''];
        if (!is_array($st)) return $out;

        $alive = self::alive((int)($st['pid'] ?? 0));
        $url   = (string)($st['url'] ?? '');
        $log   = (string)@file_get_contents(self::base($site) . '.log', false, null, 0, 200000);

        if ($url === '' && preg_match('#https://[a-z0-9-]+\.trycloudflare\.com#', $log, $m)) {
            $url = $m[0];
            $st['url'] = $url;
            file_put_contents(self::base($site) . '.json', json_encode($st), LOCK_EX);
            if (($st['wp'] ?? false) && ($st['path'] ?? '') !== '') {
                self::writeMu((string)$st['path'], $site, $url, (string)($st['password'] ?? ''));
            }
        }

        if (!$alive) {
            // Stopped by a restart or a crash: tidy up, and say why if it never came up.
            $why = '';
            if ($url === '') {
                preg_match_all('/(?:ERR|error)[^\n]*/i', $log, $mm);
                $why = trim((string)end($mm[0])) ?: 'cloudflared stopped before the tunnel was ready.';
                if (preg_match('/status 429|Too Many Requests/i', $log)) {
                    // Cloudflare rate-limits account-less quick tunnels
                    $why = 'Cloudflare is limiting new live links from this network right now. Wait a few minutes and try again.';
                } elseif (preg_match('/failed to (?:request|provision)|dial tcp|no such host|network is unreachable/i', $log)) {
                    $why = 'Could not reach Cloudflare. Check the internet connection and try again.';
                }
            }
            self::cleanup($site, (string)($st['path'] ?? $path));
            return ['error' => $why] + $out;
        }

        return [
            'running'  => $url !== '',
            'starting' => $url === '',
            'url'      => $url,
            'started'  => (int)($st['started'] ?? 0),
            'password' => (string)($st['password'] ?? ''),
            'error'    => '',
        ];
    }

    /** Sites with a tunnel up (or coming up): [site => status]. */
    public static function all(): array
    {
        $out = [];
        foreach (glob(self::dir() . '/*.json') ?: [] as $f) {
            $site = basename($f, '.json');
            $s = self::status($site);
            if ($s['running'] || $s['starting']) $out[$site] = $s;
        }
        return $out;
    }

    // ── Start / stop ────────────────────────────────────────────────────

    public static function start(string $site, string $path, bool $ssl, bool $wp, bool $protect, string $tld): array
    {
        $now = self::status($site, $path);
        if ($now['running'] || $now['starting']) return $now;

        $bin = self::bin();
        if ($bin === '') throw new TunnelError('cloudflared is not installed. Install it with: ' . self::installHint());

        $host = $site . '.' . $tld;
        // A secured Valet site redirects :80 to https://<site>.test, which a
        // visitor can't follow — so talk to it on :443 (its local cert is not
        // publicly trusted; the hop is loopback-only, so skip verification).
        $args = $ssl
            ? ['tunnel', '--no-autoupdate', '--url', 'https://127.0.0.1:443', '--http-host-header', $host,
               '--origin-server-name', $host, '--no-tls-verify']
            : ['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:80', '--http-host-header', $host];

        $base = self::base($site);
        $log  = $base . '.log';
        file_put_contents($log, '');
        $password = $protect ? self::password() : '';

        $pid = IS_WINDOWS ? self::spawnWindows($bin, $args, $log) : self::spawnUnix($bin, $args, $log, $base . '.pid');
        if ($pid <= 0) throw new TunnelError('Could not start cloudflared.');

        file_put_contents($base . '.json', json_encode([
            'pid' => $pid, 'url' => '', 'started' => time(), 'path' => $path, 'wp' => $wp, 'ssl' => $ssl, 'password' => $password,
        ]), LOCK_EX);

        return self::status($site, $path);
    }

    public static function stop(string $site, string $path = ''): void
    {
        $st = json_decode((string)@file_get_contents(self::base($site) . '.json'), true);
        if (is_array($st)) self::kill((int)($st['pid'] ?? 0));
        self::cleanup($site, is_array($st) ? (string)($st['path'] ?? $path) : $path);
    }

    private static function cleanup(string $site, string $path): void
    {
        $base = self::base($site);
        @unlink($base . '.json');
        @unlink($base . '.pid');
        if ($path !== '') self::removeMu($path);
    }

    private static function spawnUnix(string $bin, array $args, string $log, string $pidFile): int
    {
        // Same detaching trick as Setup::startJob (nohup fails under php-fpm):
        // the shell writes its PID, then exec's cloudflared, which keeps it.
        @unlink($pidFile);
        $cmd = 'echo $$ > ' . escapeshellarg($pidFile) . '; exec ' . escapeshellarg($bin) . ' '
             . implode(' ', array_map('escapeshellarg', $args)) . ' >> ' . escapeshellarg($log) . ' 2>&1';
        $proc = proc_open(
            "/bin/bash -c 'trap \"\" HUP; eval \"\$0\"' " . escapeshellarg($cmd) . ' < /dev/null > /dev/null 2>&1 &',
            [0 => ['file', '/dev/null', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']],
            $pipes, sys_get_temp_dir(), WpExecutor::env()
        );
        if (is_resource($proc)) proc_close($proc);
        for ($i = 0; $i < 30 && !is_file($pidFile); $i++) usleep(100000);
        return (int)trim((string)@file_get_contents($pidFile));
    }

    /** Untested: no Windows machine was available. */
    private static function spawnWindows(string $bin, array $args, string $log): int
    {
        $argList = implode(',', array_map(fn($a) => "'" . str_replace("'", "''", $a) . "'", $args));
        $ps = "(Start-Process -FilePath '" . str_replace("'", "''", $bin) . "' -ArgumentList $argList"
            . " -RedirectStandardError '" . str_replace("'", "''", $log) . "' -WindowStyle Hidden -PassThru).Id";
        return (int)trim((string)@shell_exec('powershell -NoProfile -Command "' . str_replace('"', '\"', $ps) . '"'));
    }

    private static function password(): string
    {
        // Easy to read out loud: no 0/O, 1/l/I.
        $abc = 'abcdefghjkmnpqrstuvwxyz23456789';
        $p = '';
        for ($i = 0; $i < 10; $i++) $p .= $abc[random_int(0, strlen($abc) - 1)];
        return $p;
    }

    // ── WordPress must-use plugin ───────────────────────────────────────

    private static function writeMu(string $path, string $site, string $url, string $password): void
    {
        if (!is_file($path . '/wp-config.php')) return;
        $dir = $path . '/wp-content/mu-plugins';
        if (!is_dir($dir) && !@mkdir($dir, 0755, true)) return;

        $pub   = var_export(parse_url($url, PHP_URL_HOST), true);
        $local = var_export($site . '.' . self::tld(), true);
        $hash  = var_export($password === '' ? '' : password_hash($password, PASSWORD_DEFAULT), true);

        $code = <<<PHP
<?php
/*
 * Plugin Name: Site Manager — live URL
 * Description: Added by Site Manager while this site is shared on a public Cloudflare tunnel, and removed when sharing stops. It only changes requests that arrive through the tunnel: links to the local address are rewritten to the public one.
 */
if (empty(\$_SERVER['HTTP_CF_RAY']) && empty(\$_SERVER['HTTP_CF_CONNECTING_IP'])) return;

(static function () {
    \$pub   = {$pub};
    \$local = {$local};
    \$hash  = {$hash};

    // Optional password (Site Manager → Live URL → "Ask visitors for a password").
    if (\$hash !== '') {
        \$given = \$_SERVER['PHP_AUTH_PW'] ?? '';
        if (\$given === '' && !empty(\$_SERVER['HTTP_AUTHORIZATION']) && stripos(\$_SERVER['HTTP_AUTHORIZATION'], 'basic ') === 0) {
            [, \$given] = array_pad(explode(':', (string)base64_decode(substr(\$_SERVER['HTTP_AUTHORIZATION'], 6)), 2), 2, '');
        }
        if (!password_verify((string)\$given, \$hash)) {
            header('WWW-Authenticate: Basic realm="Preview", charset="UTF-8"');
            http_response_code(401);
            exit('This preview is password-protected.');
        }
    }

    \$_SERVER['HTTP_HOST']   = \$pub;
    \$_SERVER['SERVER_NAME'] = \$pub;
    \$_SERVER['HTTPS']       = 'on';
    \$_SERVER['SERVER_PORT'] = '443';

    \$swap = static function (\$s) use (\$pub, \$local) {
        if (!is_string(\$s) || \$s === '') return \$s;
        return str_replace(
            ['https://' . \$local, 'http://' . \$local, 'https:\\/\\/' . \$local, 'http:\\/\\/' . \$local, '//' . \$local],
            ['https://' . \$pub,   'https://' . \$pub,  'https:\\/\\/' . \$pub,   'https:\\/\\/' . \$pub,   '//' . \$pub],
            \$s
        );
    };

    // After WP_HOME / WP_SITEURL constants (priority 10) have been applied.
    foreach (['option_home', 'option_siteurl', 'wp_redirect', 'login_url', 'logout_url'] as \$f) add_filter(\$f, \$swap, 99);
    add_filter('allowed_redirect_hosts', static fn(\$h) => array_merge((array)\$h, [\$pub]));

    // Everything else (content, builder CSS, JSON) on the way out.
    ob_start(\$swap);
})();

PHP;
        @file_put_contents($dir . '/' . self::MU_FILE, $code, LOCK_EX);
    }

    private static function removeMu(string $path): void
    {
        $file = $path . '/wp-content/mu-plugins/' . self::MU_FILE;
        if (is_file($file)) @unlink($file);
    }

    private static function tld(): string
    {
        global $platform;
        $cfg = isset($platform) ? json_decode((string)@file_get_contents($platform->valetConfigFile()), true) : null;
        return strtolower((string)($cfg['tld'] ?? 'test')) ?: 'test';
    }

    public static function siteTld(): string { return self::tld(); }
}
