<?php
declare(strict_types=1);

/**
 * GitRepo — the branch switcher in the editor's status bar.
 *
 * The page sends a site-relative folder (the terminal's folder or the open
 * file's); find() walks up from it to the site root looking for `.git`, so a
 * repo that only covers wp-content/plugins/foo is found too. Everything stays
 * inside the site folder. git runs without a shell (argument list), with no
 * password prompts and with the user's ssh-agent (see TermJob::env()).
 */
final class GitError extends RuntimeException {}

final class GitRepo
{
    private const TIMEOUT = 25;      // seconds; fetch is the slow one

    /** Site-relative folder of the repo that contains $rel, or null. */
    public static function find(string $sitePath, string $rel): ?string
    {
        $root = realpath($sitePath);
        if ($root === false) return null;
        try { $abs = TermJob::folder($sitePath, $rel); } catch (Throwable) { $abs = $root; }
        while (true) {
            if (file_exists($abs . DIRECTORY_SEPARATOR . '.git')) {
                return ltrim(str_replace('\\', '/', substr($abs, strlen($root))), '/');
            }
            if ($abs === $root) return null;
            $up = dirname($abs);
            if ($up === $abs || strlen($up) < strlen($root)) return null;
            $abs = $up;
        }
    }

    /** Branch, ahead/behind, changes and every local / remote branch. */
    public static function status(string $sitePath, string $rel): array
    {
        $repo = self::find($sitePath, $rel);
        if ($repo === null) return ['repo' => null];
        $dir = self::repoDir($sitePath, $repo);

        [$code, $out, $err] = self::git($dir, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=normal']);
        if ($code !== 0) {
            if ($code === 127 || $code === -1) return ['repo' => null, 'nogit' => true];
            throw new GitError(self::msg($err ?: $out));
        }
        $info = ['repo' => $repo, 'name' => basename($dir), 'branch' => '', 'detached' => false, 'oid' => '',
                 'upstream' => '', 'ahead' => 0, 'behind' => 0, 'changes' => 0];
        foreach (explode("\0", $out) as $line) {
            if ($line === '') continue;
            if (str_starts_with($line, '# branch.oid ')) $info['oid'] = substr($line, 13, 7);
            elseif (str_starts_with($line, '# branch.head ')) $info['branch'] = substr($line, 14);
            elseif (str_starts_with($line, '# branch.upstream ')) $info['upstream'] = substr($line, 18);
            elseif (preg_match('/^# branch\.ab \+(\d+) -(\d+)/', $line, $m)) { $info['ahead'] = (int)$m[1]; $info['behind'] = (int)$m[2]; }
            elseif (preg_match('/^[12u?] /', $line)) $info['changes']++;
        }
        if ($info['branch'] === '(detached)') { $info['detached'] = true; $info['branch'] = $info['oid']; }

        [, $refs] = self::git($dir, ['for-each-ref', '--format=%(refname)%00%(upstream:short)%00%(HEAD)%00%(upstream:track,nobracket)',
            'refs/heads', 'refs/remotes']);
        $local = $remote = [];
        foreach (explode("\n", trim($refs)) as $row) {
            if ($row === '') continue;
            [$ref, $up, $head, $track] = array_pad(explode("\0", $row), 4, '');
            if (str_starts_with($ref, 'refs/heads/')) {
                $local[] = ['name' => substr($ref, 11), 'upstream' => $up, 'current' => $head === '*', 'track' => $track];
            } elseif (str_starts_with($ref, 'refs/remotes/') && !str_ends_with($ref, '/HEAD')) {
                $full = substr($ref, 13);
                $i = strpos($full, '/');
                if ($i === false) continue;
                $remote[] = ['remote' => substr($full, 0, $i), 'name' => substr($full, $i + 1), 'full' => $full];
            }
        }
        $info['local'] = $local;
        $info['remote'] = $remote;
        return $info;
    }

    /** Switch to a local branch, or to a remote one (makes a local branch that tracks it). */
    public static function switchTo(string $sitePath, string $repo, string $branch, bool $isRemote): string
    {
        $dir = self::repoDir($sitePath, $repo);
        self::checkName($dir, $branch);
        if ($isRemote) {
            $refs = self::refs($dir, 'refs/remotes');
            if (!in_array($branch, $refs, true)) throw new GitError("No remote branch $branch — try Fetch");
            $localName = substr($branch, strpos($branch, '/') + 1);
            // already have it locally: just switch (git would refuse --track)
            $args = in_array($localName, self::refs($dir, 'refs/heads'), true)
                ? ['switch', $localName] : ['switch', '--track', $branch];
        } else {
            if (!in_array($branch, self::refs($dir, 'refs/heads'), true)) throw new GitError("No branch $branch");
            $args = ['switch', $branch];
        }
        return self::run($dir, $args);
    }

    /** New branch from the current one (or from commit $from), and switch to it. */
    public static function create(string $sitePath, string $repo, string $name, string $from = ''): string
    {
        $dir = self::repoDir($sitePath, $repo);
        self::checkName($dir, $name);
        if (in_array($name, self::refs($dir, 'refs/heads'), true)) throw new GitError("A branch named $name already exists");
        $args = ['switch', '-c', $name];
        if ($from !== '') $args[] = self::commit($dir, $from);
        return self::run($dir, $args);
    }

    public static function fetch(string $sitePath, string $repo): string
    {
        return self::run(self::repoDir($sitePath, $repo), ['fetch', '--all', '--prune']);
    }

    // ── Git log tool window ─────────────────────────────────────────────

    private const LOG_FMT = '%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s%x1e';

    /**
     * A page of commits, newest first (date order, so the graph reads like an IDE's).
     * $o: skip, limit, refs (full ref names; empty = all branches, remotes, tags),
     * q (message text or a hash), regex, case, author (email), since (days), path.
     */
    public static function log(string $sitePath, string $repo, array $o): array
    {
        $dir = self::repoDir($sitePath, $repo);
        $limit = max(1, min(500, (int)($o['limit'] ?? 200)));
        $skip = max(0, (int)($o['skip'] ?? 0));
        $args = ['log', '--date-order', '--format=' . self::LOG_FMT, "--max-count=$limit", "--skip=$skip"];

        $q = trim((string)($o['q'] ?? ''));
        $regex = !empty($o['regex']);
        $fixed = $q !== '' && !$regex;
        if ($q !== '') {
            $args[] = '--grep=' . $q;
            if ($fixed) $args[] = '--fixed-strings';
            else $args[] = '--extended-regexp';
            if (empty($o['case'])) $args[] = '--regexp-ignore-case';
        }
        $author = trim((string)($o['author'] ?? ''));
        if ($author !== '') $args[] = '--author=' . ($fixed ? $author : preg_quote($author));
        $since = (int)($o['since'] ?? 0);
        if ($since > 0) $args[] = '--since=' . min($since, 36500) . '.days.ago';

        $refs = array_values(array_filter((array)($o['refs'] ?? []), 'is_string'));
        if ($refs) {
            $valid = array_merge(['HEAD'], self::refs($dir, 'refs/heads refs/remotes refs/tags', '%(refname)'));
            foreach ($refs as $r) {
                if (!in_array($r, $valid, true)) throw new GitError("Unknown branch or tag: $r");
                $args[] = $r;
            }
        } else {
            array_push($args, '--branches', '--remotes', '--tags', 'HEAD');
        }
        $path = (string)($o['path'] ?? '');
        if ($path !== '') {
            $path = FileManager::rel($path);
            $args[] = '--parents';             // parents as the history of that path sees them (the graph)
            array_push($args, '--', $path === '' ? '.' : $path);
        }

        [$code, $out, $err] = self::git($dir, $args);
        if ($code !== 0) {
            // a repo with no commits yet
            if (preg_match('/does not have any commits|unknown revision|bad default revision/i', $err)) return ['commits' => [], 'more' => false];
            throw new GitError(self::msg($err ?: $out));
        }
        $commits = self::parseLog($out);

        // a hash typed in the search box: show that commit first
        if ($q !== '' && $skip === 0 && preg_match('/^[0-9a-f]{4,40}$/i', $q)) {
            [$c2, $one] = self::git($dir, ['log', '-1', '--format=' . self::LOG_FMT, $q . '^{commit}', '--']);
            if ($c2 === 0 && ($hit = self::parseLog($one)) && !in_array($hit[0]['h'], array_column($commits, 'h'), true)) {
                array_unshift($commits, $hit[0]);
            }
        }
        $res = ['commits' => $commits, 'more' => count($commits) >= $limit];
        if ($skip === 0) {
            [, $tags] = self::git($dir, ['for-each-ref', '--sort=-creatordate', '--count=300', '--format=%(refname:short)', 'refs/tags']);
            $res['tags'] = array_values(array_filter(explode("\n", trim($tags))));
            [, $sl] = self::git($dir, ['shortlog', '-sne', '--all']);
            $authors = [];
            foreach (explode("\n", trim($sl)) as $l) {
                if (preg_match('/^\s*(\d+)\s+(.*?)\s*<([^>]*)>$/', $l, $m)) $authors[] = ['name' => $m[2], 'email' => $m[3], 'n' => (int)$m[1]];
                if (count($authors) >= 200) break;
            }
            $res['authors'] = $authors;
            [, $me] = self::git($dir, ['config', 'user.email']);
            $res['me'] = trim($me);
        }
        return $res;
    }

    /** One commit: full message, people, refs, the branches that contain it, changed files. */
    public static function show(string $sitePath, string $repo, string $hash): array
    {
        $dir = self::repoDir($sitePath, $repo);
        $h = self::commit($dir, $hash);
        [$code, $out, $err] = self::git($dir, ['show', '-s', '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%ce%x1f%ct%x1f%D%x1f%B', $h, '--']);
        if ($code !== 0) throw new GitError(self::msg($err));
        [$H, $P, $an, $ae, $at, $cn, $ce, $ct, $D, $B] = array_pad(explode("\x1f", rtrim($out, "\n"), 10), 10, '');
        // changed files: against the first parent (merges too), renames detected
        $p1 = explode(' ', trim($P))[0] ?? '';
        $range = $p1 !== '' ? [$p1, $h] : ['--root', $h];
        [, $ns] = self::git($dir, array_merge(['diff-tree', '--no-commit-id', '-r', '-M', '-z', '--name-status'], $range));
        [, $num] = self::git($dir, array_merge(['diff-tree', '--no-commit-id', '-r', '-M', '-z', '--numstat'], $range));
        $stat = [];
        $nparts = explode("\0", $num);
        for ($i = 0; $i < count($nparts); $i++) {
            if (!preg_match('/^(\d+|-)\t(\d+|-)\t(.*)$/s', $nparts[$i], $m)) continue;
            $file = $m[3];
            if ($file === '') { $i += 2; $file = $nparts[$i] ?? ''; }   // rename: old\0new follow
            $stat[$file] = [$m[1] === '-' ? null : (int)$m[1], $m[2] === '-' ? null : (int)$m[2]];
        }
        $files = [];
        $parts = explode("\0", $ns);
        for ($i = 0; $i < count($parts); $i++) {
            $st = $parts[$i];
            if ($st === '' || !preg_match('/^[ACDMRTUX]\d*$/', $st)) continue;
            $f = ['st' => $st[0], 'path' => $parts[++$i] ?? ''];
            if ($st[0] === 'R' || $st[0] === 'C') { $f['from'] = $f['path']; $f['path'] = $parts[++$i] ?? ''; }
            [$f['add'], $f['del']] = $stat[$f['path']] ?? [null, null];
            $files[] = $f;
            if (count($files) >= 3000) break;
        }
        [, $br] = self::git($dir, ['for-each-ref', '--contains', $h, '--format=%(refname)', 'refs/heads', 'refs/remotes']);
        $br = implode("\n", array_map(fn($r) => preg_replace('#^refs/(heads|remotes)/#', '', $r), explode("\n", trim($br))));
        return [
            'h' => $H, 'parents' => array_values(array_filter(explode(' ', $P))), 'an' => $an, 'ae' => $ae, 'at' => (int)$at,
            'cn' => $cn, 'ce' => $ce, 'ct' => (int)$ct, 'refs' => $D, 'msg' => rtrim($B),
            'branches' => array_slice(array_values(array_filter(explode("\n", trim($br)), fn($b) => !str_ends_with($b, '/HEAD') && !str_starts_with($b, '('))), 0, 100),
            'files' => $files,
        ];
    }

    /** Unified diff of one file in a commit (against its first parent). */
    public static function diff(string $sitePath, string $repo, string $hash, string $path): array
    {
        $dir = self::repoDir($sitePath, $repo);
        $h = self::commit($dir, $hash);
        $path = FileManager::rel($path);
        if ($path === '') throw new GitError('No file given');
        [, $p] = self::git($dir, ['rev-parse', '--verify', '--quiet', $h . '^1']);
        $p = trim($p);
        $args = $p !== '' ? ['diff', '-M', '--no-ext-diff', '--no-textconv', $p, $h] : ['show', '--format=', '--no-ext-diff', '--no-textconv', $h];
        [$code, $out, $err] = self::git($dir, array_merge($args, ['--', $path]));
        if ($code !== 0) throw new GitError(self::msg($err));
        $max = 600000;
        return ['diff' => strlen($out) > $max ? substr($out, 0, $max) : $out, 'cut' => strlen($out) > $max];
    }

    /** A commit id the page sent → full hash, or error. */
    private static function commit(string $dir, string $hash): string
    {
        if (!preg_match('/^[0-9a-f]{4,40}$/i', $hash)) throw new GitError('Invalid commit');
        [$code, $out] = self::git($dir, ['rev-parse', '--verify', '--quiet', $hash . '^{commit}']);
        if ($code !== 0) throw new GitError("No commit $hash");
        return trim($out);
    }

    private static function parseLog(string $out): array
    {
        $list = [];
        foreach (explode("\x1e", $out) as $rec) {
            $rec = ltrim($rec, "\n");
            if ($rec === '') continue;
            [$h, $p, $an, $ae, $at, $d, $s] = array_pad(explode("\x1f", $rec, 7), 7, '');
            if (strlen($h) < 40) continue;
            $list[] = ['h' => $h, 'p' => $p === '' ? [] : explode(' ', $p), 'an' => $an, 'ae' => $ae, 'at' => (int)$at, 'd' => $d, 's' => rtrim($s, "\n")];
        }
        return $list;
    }

    // ── helpers ─────────────────────────────────────────────────────────

    /** Absolute folder of a repo the page named; must be a repo root inside the site. */
    private static function repoDir(string $sitePath, string $repo): string
    {
        try { $dir = TermJob::folder($sitePath, $repo); } catch (Throwable) { throw new GitError('That repository is not in this site'); }
        if (!file_exists($dir . DIRECTORY_SEPARATOR . '.git')) throw new GitError('That folder is not a Git repository');
        return $dir;
    }

    private static function checkName(string $dir, string $name): void
    {
        if ($name === '' || strlen($name) > 250 || str_starts_with($name, '-')) throw new GitError('Invalid branch name');
        [$code] = self::git($dir, ['check-ref-format', '--branch', $name]);
        if ($code !== 0) throw new GitError("“{$name}” is not a valid branch name");
    }

    /** Ref names under the (space-separated) prefixes. */
    private static function refs(string $dir, string $prefixes, string $fmt = '%(refname:short)'): array
    {
        [, $out] = self::git($dir, array_merge(['for-each-ref', '--format=' . $fmt], explode(' ', $prefixes)));
        return array_values(array_filter(explode("\n", trim($out))));
    }

    /** Run, and return git's message; throw with it on failure. */
    private static function run(string $dir, array $args): string
    {
        [$code, $out, $err] = self::git($dir, $args);
        $text = trim(trim($out) . "\n" . trim($err));
        if ($code !== 0) throw new GitError(self::msg($text) ?: 'git failed');
        return $text;
    }

    /** Readable error: drop git's hint lines, keep it short. */
    private static function msg(string $s): string
    {
        $lines = array_filter(array_map('rtrim', explode("\n", $s)), fn($l) => $l !== '' && !str_starts_with($l, 'hint:'));
        $s = implode("\n", $lines);
        return strlen($s) > 1500 ? substr($s, 0, 1500) . '…' : $s;
    }

    /** [exitCode, stdout, stderr]; exit 127 when git isn't installed. */
    private static function git(string $dir, array $args): array
    {
        $env = IS_WINDOWS ? WpExecutor::env() : TermJob::env();
        $env['GIT_TERMINAL_PROMPT'] = '0';
        $env['GIT_OPTIONAL_LOCKS'] = '0';          // status must not fight a git running in the terminal
        $env['LC_ALL'] = 'C';
        $errFile = tempnam(sys_get_temp_dir(), 'vsm_git_');
        if ($errFile === false) return [1, '', 'cannot create temp file'];
        try {
            $proc = @proc_open(array_merge(['git', '-c', 'color.ui=false', '-c', 'core.quotepath=false'], $args),
                [0 => ['file', IS_WINDOWS ? 'NUL' : '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => ['file', $errFile, 'w']],
                $pipes, $dir, $env);
            if (!is_resource($proc)) return [127, '', 'git is not installed'];
            stream_set_blocking($pipes[1], false);
            $out = '';
            $end = microtime(true) + self::TIMEOUT;
            while (true) {
                $chunk = fread($pipes[1], 65536);
                if ($chunk !== false && $chunk !== '') { $out .= $chunk; continue; }
                if (feof($pipes[1])) break;
                if (microtime(true) > $end) {
                    proc_terminate($proc);
                    fclose($pipes[1]); proc_close($proc);
                    return [1, $out, 'git took too long (no network, or it is waiting for a password)'];
                }
                usleep(20000);
            }
            fclose($pipes[1]);
            $code = proc_close($proc);
            $err = (string)@file_get_contents($errFile);
        } finally {
            @unlink($errFile);
        }
        if ($code !== 0 && preg_match('/not recognized|command not found|No such file/i', $err) && $out === '') $code = 127;
        return [$code, $out, $err];
    }
}
