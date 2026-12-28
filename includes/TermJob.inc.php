<?php
declare(strict_types=1);

/**
 * TermJob — commands run from the editor's terminal panel.
 *
 * Unlike run_cmd (wait, then return all output), a job runs in the
 * background so long-running things work: `npm run dev`, `npm install`,
 * `composer update`, watchers. The page polls the job's output log and can
 * stop it, which ends the whole process group (npm's child processes too).
 *
 * Files in Storage/term/: <id>.json (site, cwd, cmd, pid), <id>.log
 * (stdout + stderr), <id>.exit (exit code, written when the command ends).
 * The program gets no keyboard input (stdin is empty): commands that ask
 * questions should be given their answers as flags (npm init -y …).
 *
 * macOS / Linux only. Windows: the panel falls back to run_cmd.
 */
final class TermJobError extends RuntimeException {}

final class TermJob
{
    private const KEEP_SECONDS = 86400;      // finished jobs are cleaned after a day
    private const READ_MAX     = 262144;     // bytes of output per poll

    public static function supported(): bool { return !IS_WINDOWS; }

    private static function dir(): string
    {
        $d = STORAGE_DIR . '/term';
        if (!is_dir($d)) @mkdir($d, 0700, true);
        return $d;
    }

    private static function file(string $id, string $ext): string
    {
        if (!preg_match('/^[a-f0-9]{16}$/', $id)) throw new TermJobError('Unknown job');
        return self::dir() . "/$id.$ext";
    }

    /** Site-relative folder → absolute path inside the site, or error. */
    public static function folder(string $sitePath, string $rel): string
    {
        $rel = FileManager::rel($rel);
        $abs = realpath($sitePath . ($rel === '' ? '' : '/' . $rel));
        $root = realpath($sitePath);
        if ($abs === false || !is_dir($abs) || $root === false
            || ($abs !== $root && !str_starts_with($abs, $root . DIRECTORY_SEPARATOR))) {
            throw new TermJobError('That folder does not exist in this site');
        }
        return $abs;
    }

    /** `cd` for the panel: resolve $to from $cwd, staying inside the site. Returns the new site-relative folder. */
    public static function cd(string $sitePath, string $cwd, string $to): string
    {
        $root = (string)realpath($sitePath);
        $from = self::folder($sitePath, $cwd);
        $to = trim($to);
        if ($to === '' || $to === '~' || $to === '/') return '';
        if (preg_match('/^(["\'])(.*)\1$/', $to, $m)) $to = $m[2];
        $target = str_starts_with($to, '/') ? $to : $from . '/' . $to;
        $abs = realpath($target);
        if ($abs === false || !is_dir($abs)) throw new TermJobError("cd: no such folder: $to");
        if ($abs !== $root && !str_starts_with($abs, $root . DIRECTORY_SEPARATOR)) {
            throw new TermJobError('cd: the terminal stays inside this site’s folder');
        }
        return ltrim(substr($abs, strlen($root)), DIRECTORY_SEPARATOR);
    }

    public static function start(string $site, string $sitePath, string $cwd, string $cmd): array
    {
        if (!self::supported()) throw new TermJobError('Background commands are not available on Windows yet');
        $cmd = trim($cmd);
        if ($cmd === '' || strlen($cmd) > 4000) throw new TermJobError('Invalid command');
        $abs = self::folder($sitePath, $cwd);
        self::prune();

        $id = bin2hex(random_bytes(8));
        $log = self::file($id, 'log');
        $exit = self::file($id, 'exit');
        $pidFile = self::file($id, 'pid');
        file_put_contents($log, '');

        // The wrapper runs the command in its own process group (perl setpgrp)
        // so Stop can end everything it started, then records the exit code.
        // nvm is a shell function: load it so `nvm use …` works in commands and
        // a project's .nvmrc picks its Node version (else nvm's default).
        $nvm = 'export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"; if [ -s "$NVM_DIR/nvm.sh" ]; then . "$NVM_DIR/nvm.sh";'
             . ' nvm use --silent >/dev/null 2>&1; fi; ';
        $wrapper = 'cd ' . escapeshellarg($abs) . ' || exit 1; '
                 . '/bin/bash -c ' . escapeshellarg($nvm . $cmd) . ' < /dev/null; '
                 . 'echo $? > ' . escapeshellarg($exit);
        $script = 'echo $$ > ' . escapeshellarg($pidFile) . '; exec /usr/bin/perl -e ' . escapeshellarg('setpgrp(0,0); exec @ARGV')
                . ' /bin/bash -c ' . escapeshellarg($wrapper) . ' >> ' . escapeshellarg($log) . ' 2>&1';
        $proc = proc_open(
            "/bin/bash -c 'trap \"\" HUP; eval \"\$0\"' " . escapeshellarg($script) . ' < /dev/null > /dev/null 2>&1 &',
            [0 => ['file', '/dev/null', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']],
            $pipes, $abs, self::env()
        );
        if (is_resource($proc)) proc_close($proc);
        for ($i = 0; $i < 30 && !is_file($pidFile); $i++) usleep(50000);
        $pid = (int)trim((string)@file_get_contents($pidFile));
        @unlink($pidFile);
        if ($pid <= 0) throw new TermJobError('Could not start the command');

        $meta = ['id' => $id, 'site' => $site, 'cwd' => FileManager::rel($cwd), 'cmd' => $cmd, 'pid' => $pid, 'started' => time()];
        file_put_contents(self::file($id, 'json'), json_encode($meta));
        return $meta;
    }

    /** New output since $offset, and whether the job is still running. */
    public static function poll(string $site, string $id, int $offset): array
    {
        $meta = self::meta($site, $id);
        $log = self::file($id, 'log');
        $size = (int)@filesize($log);
        $offset = max(0, min($offset, $size));
        $out = '';
        if ($size > $offset) {
            $fh = @fopen($log, 'rb');
            if ($fh) {
                fseek($fh, $offset);
                $out = (string)fread($fh, self::READ_MAX);
                fclose($fh);
            }
        }
        $next = $offset + strlen($out);
        // Don't split a UTF-8 character across polls.
        $cut = self::utf8Tail($out);
        if ($cut > 0) { $out = substr($out, 0, -$cut); $next -= $cut; }

        $exitFile = self::file($id, 'exit');
        $code = is_file($exitFile) ? (int)trim((string)file_get_contents($exitFile)) : null;
        $running = $code === null && self::alive((int)$meta['pid']);
        return ['out' => $out, 'offset' => $next, 'running' => $running, 'exit' => $code, 'more' => $next < $size];
    }

    public static function stop(string $site, string $id): void
    {
        $meta = self::meta($site, $id);
        $pid = (int)$meta['pid'];
        if (!self::alive($pid)) return;
        @shell_exec('kill -INT -' . $pid . ' 2>/dev/null');       // like ⌃C, to the whole group
        for ($i = 0; $i < 15 && self::alive($pid); $i++) usleep(100000);
        if (self::alive($pid)) @shell_exec('kill -TERM -' . $pid . ' 2>/dev/null');
        for ($i = 0; $i < 15 && self::alive($pid); $i++) usleep(100000);
        if (self::alive($pid)) @shell_exec('kill -KILL -' . $pid . ' 2>/dev/null');
        @file_put_contents(self::file($id, 'log'), "\n^C — stopped\n", FILE_APPEND);
    }

    /** user@host for the terminal prompt, like zsh's default "%n@%m". */
    public static function who(): array
    {
        $user = function_exists('posix_geteuid') && function_exists('posix_getpwuid')
            ? (string)(posix_getpwuid(posix_geteuid())['name'] ?? '') : '';
        if ($user === '') $user = (string)(getenv('USER') ?: get_current_user());
        $host = preg_replace('/\..*$/', '', (string)gethostname());
        return ['user' => $user, 'host' => $host];
    }

    /** Jobs of a site still running (so a reloaded page can reattach). */
    public static function running(string $site): array
    {
        $out = [];
        foreach (glob(self::dir() . '/*.json') ?: [] as $f) {
            $m = json_decode((string)file_get_contents($f), true);
            if (!is_array($m) || ($m['site'] ?? '') !== $site) continue;
            if (is_file(self::file($m['id'], 'exit')) || !self::alive((int)$m['pid'])) continue;
            $out[] = $m;
        }
        usort($out, fn($a, $b) => $a['started'] <=> $b['started']);
        return $out;
    }

    // ── helpers ─────────────────────────────────────────────────────────

    private static function meta(string $site, string $id): array
    {
        $m = json_decode((string)@file_get_contents(self::file($id, 'json')), true);
        if (!is_array($m) || ($m['site'] ?? '') !== $site) throw new TermJobError('Unknown job');
        return $m;
    }

    private static function alive(int $pid): bool
    {
        if ($pid <= 0) return false;
        // The group leader may be gone while children still run (rare); check the group.
        $out = trim((string)@shell_exec('ps -o pid= -g ' . $pid . ' 2>/dev/null'));
        return $out !== '';
    }

    /** Bytes at the end of $s that start an incomplete UTF-8 character. */
    private static function utf8Tail(string $s): int
    {
        $n = strlen($s);
        for ($i = 1; $i <= min(3, $n); $i++) {
            $b = ord($s[$n - $i]);
            if (($b & 0xC0) === 0x80) continue;          // continuation byte
            if ($b >= 0xC0) {
                $need = $b >= 0xF0 ? 4 : ($b >= 0xE0 ? 3 : 2);
                return $need > $i ? $i : 0;
            }
            return 0;
        }
        return 0;
    }

    private static function prune(): void
    {
        $old = time() - self::KEEP_SECONDS;
        foreach (glob(self::dir() . '/*.json') ?: [] as $f) {
            if (filemtime($f) > $old) continue;
            $id = basename($f, '.json');
            $m = json_decode((string)file_get_contents($f), true);
            if (is_array($m) && self::alive((int)($m['pid'] ?? 0)) && !is_file(self::dir() . "/$id.exit")) continue;
            foreach (['json', 'log', 'exit', 'pid'] as $e) @unlink(self::dir() . "/$id.$e");
        }
    }

    /**
     * Environment: the user's login-shell PATH (so node/npm from nvm, volta,
     * bun, pnpm … are found), read once a day and cached, plus the app's usual
     * PATH. Colours off — the panel shows plain text.
     */
    public static function env(): array
    {
        $env = WpExecutor::env();
        $cache = STORAGE_DIR . '/cache/shell-path.txt';
        $path = (is_file($cache) && filemtime($cache) > time() - 86400) ? trim((string)file_get_contents($cache)) : '';
        if ($path === '') {
            $shell = getenv('SHELL') ?: (is_file('/bin/zsh') ? '/bin/zsh' : '/bin/bash');
            // interactive login shell (that's where nvm & co. hook in), killed after 6 s
            [$out] = ProcRunner::run('/usr/bin/perl -e ' . escapeshellarg('alarm 6; exec @ARGV') . ' ' . escapeshellarg($shell)
                . ' -ilc ' . escapeshellarg('echo "__VSM_PATH__=$PATH"') . ' < /dev/null', SYS_HOME, $env);
            if (preg_match('/__VSM_PATH__=(\S+)/', (string)$out, $m)) $path = $m[1];
            // nvm without a login shell hook: add its default node
            if (!str_contains($path, '/.nvm/') && is_dir(SYS_HOME . '/.nvm/versions/node')) {
                $vers = glob(SYS_HOME . '/.nvm/versions/node/*/bin') ?: [];
                natsort($vers);
                if ($vers) $path = end($vers) . ($path !== '' ? ':' . $path : '');
            }
            if ($path !== '') { @mkdir(dirname($cache), 0700, true); @file_put_contents($cache, $path); }
        }
        if ($path !== '') {
            $parts = array_unique(array_merge(explode(':', $path), explode(':', $env['PATH'])));
            $env['PATH'] = implode(':', array_filter($parts));
        }
        $env['TERM'] = 'dumb';
        $env['NO_COLOR'] = '1';
        $env['FORCE_COLOR'] = '0';
        $env['npm_config_color'] = 'false';
        $env['PYTHONUNBUFFERED'] = '1';          // print live, not when the buffer fills
        $env['CI'] = $env['CI'] ?? '';
        // git push/pull/fetch: no password prompts (there is no keyboard), and
        // the user's ssh-agent so passphrase-protected keys work.
        $env['GIT_TERMINAL_PROMPT'] = '0';
        if (($sock = self::agentSocket($env['SSH_AUTH_SOCK'] ?? '')) !== '') $env['SSH_AUTH_SOCK'] = $sock;
        return $env;
    }

    /**
     * The login session's ssh-agent socket. Valet's PHP-FPM is started by a
     * root service, so its workers don't inherit SSH_AUTH_SOCK (nor the
     * keychain): ssh then has no keys and GitHub says "Permission denied
     * (publickey)". macOS keeps the agent socket in a per-user launchd folder.
     */
    public static function agentSocket(string $current = ''): string
    {
        if ($current !== '' && @filetype($current) === 'socket') return $current;
        if (IS_WINDOWS) return '';
        $uid = function_exists('posix_geteuid') ? posix_geteuid() : -1;
        // launchd's agent first (macOS keeps keys added with UseKeychain there), then OpenSSH's own
        foreach (['/private/var/run/com.apple.launchd.*/Listeners', '/private/tmp/com.apple.launchd.*/Listeners', SYS_HOME . '/.ssh/agent/*'] as $pat) {
            $best = ''; $bestTime = 0;
            foreach (glob($pat) ?: [] as $s) {
                if (@filetype($s) !== 'socket' || ($uid >= 0 && @fileowner($s) !== $uid)) continue;
                $t = (int)@filemtime($s);
                if ($t >= $bestTime) { $best = $s; $bestTime = $t; }
            }
            if ($best !== '') return $best;
        }
        return '';
    }
}
