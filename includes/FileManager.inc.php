<?php
declare(strict_types=1);

/*
 * File explorer back end (api.php `fm_*` actions).
 *
 * Every path is relative to one site's root folder. A path may not contain
 * "..", so nothing outside the site can be named. Folders that are symlinks
 * (e.g. a plugin linked to a repo) are listed and their files can be edited,
 * but deleting or moving one acts on the link, never on what it points to.
 *
 * Deleted items go to Storage/trash/<site>/ and can be restored for 7 days.
 */
final class FmError extends RuntimeException {}

final class FileManager
{
    /** Largest file the editor opens. */
    public const MAX_EDIT = 5 * 1024 * 1024;

    /** Entries returned for one folder. */
    private const MAX_LIST = 3000;

    private const TRASH_DAYS = 7;

    /** Folders skipped by "Go to file" (huge, and not hand-edited). */
    private const FIND_SKIP = ['node_modules', '.git', '.svn'];

    private const PREVIEW = [
        'png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'gif' => 'image/gif',
        'webp' => 'image/webp', 'avif' => 'image/avif', 'bmp' => 'image/bmp', 'ico' => 'image/x-icon',
        'svg' => 'image/svg+xml',
        'mp4' => 'video/mp4', 'webm' => 'video/webm', 'mov' => 'video/quicktime',
        'mp3' => 'audio/mpeg', 'wav' => 'audio/wav', 'ogg' => 'audio/ogg', 'm4a' => 'audio/mp4',
        'pdf' => 'application/pdf',
    ];

    public function __construct(private string $root, private string $site) {}

    // ── Paths ────────────────────────────────────────────────────────────

    /** Normalise a site-relative path: forward slashes, no "." / "" parts, never "..". */
    public static function rel(string $rel): string
    {
        if (str_contains($rel, "\0")) throw new FmError('Invalid path');
        $parts = [];
        foreach (explode('/', str_replace('\\', '/', $rel)) as $p) {
            if ($p === '' || $p === '.') continue;
            if ($p === '..') throw new FmError('Invalid path');
            $parts[] = $p;
        }
        return implode('/', $parts);
    }

    public static function validName(string $name): string
    {
        $name = trim($name);
        if ($name === '' || $name === '.' || $name === '..' || strlen($name) > 255
            || preg_match('#[/\\\\\x00-\x1f]#', $name)
            || (IS_WINDOWS && preg_match('/[<>:"|?*]/', $name))) {
            throw new FmError('Invalid name: use letters, numbers, dots, dashes — no slashes');
        }
        return $name;
    }

    private function abs(string $rel): string
    {
        $rel = self::rel($rel);
        return $rel === '' ? $this->root : $this->root . '/' . $rel;
    }

    /** Absolute path of something that must already exist. */
    private function existing(string $rel): string
    {
        $abs = $this->abs($rel);
        if (!file_exists($abs) && !is_link($abs)) throw new FmError('Not found: ' . self::rel($rel));
        return $abs;
    }

    private static function joinRel(string $dir, string $name): string
    {
        $dir = self::rel($dir);
        return $dir === '' ? $name : $dir . '/' . $name;
    }

    // ── Read ─────────────────────────────────────────────────────────────

    public function entry(string $abs, string $name): array
    {
        $link  = Fs::isLink($abs);
        $isDir = is_dir($abs);
        return [
            'name'  => $name,
            'dir'   => $isDir,
            'link'  => $link,
            'size'  => $isDir ? null : (int)@filesize($abs),
            'mtime' => (int)@filemtime($abs),
            'perms' => substr(sprintf('%o', (int)@fileperms($abs)), -3),
            'w'     => is_writable($abs),
        ];
    }

    public function listDir(string $rel): array
    {
        $abs = $this->existing($rel);
        if (!is_dir($abs)) throw new FmError('Not a folder');

        $items = [];
        $truncated = false;
        foreach (@scandir($abs) ?: [] as $name) {
            if ($name === '.' || $name === '..') continue;
            if (count($items) >= self::MAX_LIST) { $truncated = true; break; }
            $items[] = $this->entry($abs . '/' . $name, $name);
        }
        usort($items, fn($a, $b) => [$b['dir'], 0] <=> [$a['dir'], 0] ?: strnatcasecmp($a['name'], $b['name']));
        return ['path' => self::rel($rel), 'items' => $items, 'truncated' => $truncated];
    }

    public function read(string $rel): array
    {
        $abs = $this->existing($rel);
        if (is_dir($abs)) throw new FmError('That is a folder');

        $size = (int)filesize($abs);
        $ext  = strtolower(pathinfo($abs, PATHINFO_EXTENSION));
        $out  = ['path' => self::rel($rel), 'size' => $size, 'mtime' => (int)filemtime($abs),
                 'writable' => is_writable($abs), 'kind' => 'text'];

        if (isset(self::PREVIEW[$ext]) && $ext !== 'svg') {
            return ['kind' => 'media', 'mime' => self::PREVIEW[$ext]] + $out;
        }
        if ($size > self::MAX_EDIT) return ['kind' => 'large'] + $out;

        $content = (string)@file_get_contents($abs);
        if (str_contains(substr($content, 0, 8000), "\0")) return ['kind' => 'binary'] + $out;
        if (!mb_check_encoding($content, 'UTF-8')) return ['kind' => 'encoding'] + $out;

        return $out + ['content' => $content, 'hash' => sha1($content), 'svg' => $ext === 'svg'];
    }

    // ── Write ────────────────────────────────────────────────────────────

    /**
     * Save a text file. $expect is the hash the editor loaded; if the file
     * changed on disk since then the save is refused unless $force.
     * PHP files are syntax-checked first; a failing check is refused unless $force.
     */
    public function save(string $rel, string $content, string $expect, bool $force, Platform $platform): array
    {
        $abs = $this->abs($rel);
        if (is_dir($abs)) throw new FmError('That is a folder');
        if (!is_dir(dirname($abs))) throw new FmError('Its folder no longer exists');
        if (strlen($content) > self::MAX_EDIT) throw new FmError('File too large for the editor');

        if (!$force && is_file($abs)) {
            $now = sha1((string)@file_get_contents($abs));
            if ($expect !== '' && $now !== $expect) return ['conflict' => true];
        }

        if (!$force && strtolower(pathinfo($abs, PATHINFO_EXTENSION)) === 'php') {
            $lint = self::lintPhp($content, $platform);
            if ($lint !== '') return ['lint' => $lint];
        }

        if (is_file($abs) && !is_writable($abs)) throw new FmError('File is read-only (check its permissions)');
        if (@file_put_contents($abs, $content, LOCK_EX) === false) throw new FmError('Could not write the file');
        clearstatcache(true, $abs);

        return ['saved' => true, 'hash' => sha1($content), 'size' => strlen($content), 'mtime' => (int)filemtime($abs)];
    }

    /** Check unsaved PHP while it's being edited (the editor's problems counter). */
    public function lint(string $content, Platform $platform): string
    {
        if (strlen($content) > self::MAX_EDIT) throw new FmError('File too large to check');
        return self::lintPhp($content, $platform);
    }

    /** "" when the PHP parses, otherwise the parser's message. */
    private static function lintPhp(string $content, Platform $platform): string
    {
        $tmp = tempnam(sys_get_temp_dir(), 'vsm-lint-');
        if ($tmp === false) return '';
        file_put_contents($tmp, $content);
        try {
            [$out, $code] = $platform->exec('php -l ' . escapeshellarg($tmp), sys_get_temp_dir());
        } catch (Throwable) {
            return '';
        } finally {
            @unlink($tmp);
        }
        if ((int)$code === 0) return '';
        $msg = trim(preg_replace('/^No syntax errors.*$/m', '', (string)$out));
        // Drop the temp file name and the trailing "Errors parsing …" line.
        $msg = preg_replace('/^Errors parsing.*$/m', '', $msg);
        $msg = str_replace([$tmp, basename($tmp)], 'this file', $msg);
        $msg = trim(preg_replace('/^PHP\s+/m', '', $msg));
        // `php` missing from PATH is not a syntax error.
        if ($msg === '' || stripos($msg, 'command not found') !== false || stripos($msg, 'not recognized') !== false) return '';
        return $msg;
    }

    public function create(string $dir, string $name, bool $folder): array
    {
        $parent = $this->existing($dir);
        if (!is_dir($parent)) throw new FmError('Not a folder');
        $name = self::validName($name);
        $abs  = $parent . '/' . $name;
        if (file_exists($abs) || is_link($abs)) throw new FmError("“{$name}” already exists here");

        $ok = $folder ? @mkdir($abs, 0755) : (@file_put_contents($abs, '') !== false);
        if (!$ok) throw new FmError('Could not create it (check folder permissions)');
        return ['path' => self::joinRel($dir, $name), 'entry' => $this->entry($abs, $name)];
    }

    /** Rename or move. $to is the full new site-relative path. */
    public function move(string $from, string $to): array
    {
        $fromRel = self::rel($from);
        $toRel   = self::rel($to);
        if ($fromRel === '') throw new FmError('The site folder itself cannot be moved');
        $src = $this->existing($fromRel);
        self::validName(basename($toRel));
        $dst = $this->abs($toRel);

        if ($toRel === $fromRel) return ['path' => $toRel];
        if (str_starts_with($toRel . '/', $fromRel . '/')) throw new FmError('A folder cannot be moved into itself');
        if (!is_dir(dirname($dst))) throw new FmError('Destination folder does not exist');
        // Allow a case-only rename on case-insensitive disks.
        $caseOnly = strcasecmp($toRel, $fromRel) === 0;
        if (!$caseOnly && (file_exists($dst) || is_link($dst))) throw new FmError('“' . basename($toRel) . '” already exists there');

        if (!@rename($src, $dst)) throw new FmError('Could not move it (check permissions)');
        return ['path' => $toRel];
    }

    /** Copy $from into folder $dir; picks "name copy.ext", "name copy 2.ext" … if taken. */
    public function copy(string $from, string $dir): array
    {
        $fromRel = self::rel($from);
        if ($fromRel === '') throw new FmError('The site folder itself cannot be copied');
        $src    = $this->existing($fromRel);
        $parent = $this->existing($dir);
        if (!is_dir($parent)) throw new FmError('Not a folder');
        if (is_dir($src) && !Fs::isLink($src) && str_starts_with(self::rel($dir) . '/', $fromRel . '/')) {
            throw new FmError('A folder cannot be copied into itself');
        }

        $name = basename($fromRel);
        $dst  = $parent . '/' . $name;
        if (file_exists($dst) || is_link($dst)) {
            // "style.css" → "style copy.css"; folders and ".htaccess" → "<name> copy".
            $dot  = strrpos($name, '.');
            $split = !is_dir($src) && $dot !== false && $dot > 0;
            $base = $split ? substr($name, 0, $dot) : $name;
            $ext  = $split ? substr($name, $dot) : '';
            for ($i = 1; ; $i++) {
                $cand = $base . ' copy' . ($i > 1 ? " $i" : '') . $ext;
                $dst  = $parent . '/' . $cand;
                if (!file_exists($dst) && !is_link($dst)) { $name = $cand; break; }
            }
        }

        if (Fs::isLink($src)) {
            $target = is_link($src) ? readlink($src) : realpath($src);
            $ok = $target !== false && @symlink($target, $dst);
        } elseif (is_dir($src)) {
            $ok = Fs::copy($src, $dst);
        } else {
            $ok = @copy($src, $dst);
        }
        if (!$ok) throw new FmError('Could not copy everything (check permissions)');
        return ['path' => self::joinRel($dir, $name)];
    }

    public function chmod(string $rel, string $mode): array
    {
        if (!preg_match('/^[0-7]{3,4}$/', $mode)) throw new FmError('Permissions must look like 644 or 755');
        $abs = $this->existing($rel);
        if (Fs::isLink($abs)) throw new FmError('Permissions of a link cannot be changed here');
        if (!@chmod($abs, octdec($mode))) throw new FmError('Could not change permissions');
        clearstatcache(true, $abs);
        return ['entry' => $this->entry($abs, basename($abs))];
    }

    // ── Trash ────────────────────────────────────────────────────────────

    private function trashDir(): string
    {
        return STORAGE_DIR . '/trash/' . preg_replace('/[^A-Za-z0-9._-]/', '_', $this->site);
    }

    /** Move to the trash. Returns the id that restore() takes. */
    public function delete(string $rel): array
    {
        $rel = self::rel($rel);
        if ($rel === '') throw new FmError('The site folder itself cannot be deleted here');
        $src = $this->existing($rel);

        $this->pruneTrash();
        $id   = date('Ymd-His') . '-' . bin2hex(random_bytes(3));
        $slot = $this->trashDir() . '/' . $id;
        if (!@mkdir($slot, 0700, true)) throw new FmError('Could not create the trash folder');
        file_put_contents($slot . '/meta.json', json_encode(['path' => $rel, 'deleted' => time()]));

        $dst = $slot . '/item';
        if (!@rename($src, $dst)) {
            // Different disk (a linked site elsewhere): copy, then remove.
            if (is_link($src))   $ok = @symlink((string)readlink($src), $dst);
            elseif (is_dir($src)) $ok = Fs::copy($src, $dst);
            else                  $ok = @copy($src, $dst);
            if (!$ok || !Fs::remove($src)) {
                Fs::remove($slot);
                throw new FmError('Could not delete it (check permissions)');
            }
        }
        return ['trash' => $id];
    }

    public function restore(string $id): array
    {
        if (!preg_match('/^\d{8}-\d{6}-[0-9a-f]{6}$/', $id)) throw new FmError('Invalid trash id');
        $slot = $this->trashDir() . '/' . $id;
        $meta = json_decode((string)@file_get_contents($slot . '/meta.json'), true);
        if (!is_array($meta) || !isset($meta['path'])) throw new FmError('Nothing to restore');

        $rel = self::rel((string)$meta['path']);
        $dst = $this->abs($rel);
        if (file_exists($dst) || is_link($dst)) throw new FmError('Something new already exists at ' . $rel);
        if (!is_dir(dirname($dst))) @mkdir(dirname($dst), 0755, true);
        if (!@rename($slot . '/item', $dst)) throw new FmError('Could not restore it');
        Fs::remove($slot);
        return ['path' => $rel];
    }

    private function pruneTrash(): void
    {
        $cut = time() - self::TRASH_DAYS * 86400;
        foreach (glob($this->trashDir() . '/*', GLOB_ONLYDIR) ?: [] as $slot) {
            if ((int)@filemtime($slot) < $cut) Fs::remove($slot);
        }
    }

    // ── Upload ───────────────────────────────────────────────────────────

    /** Which of these paths (relative to $dir) already exist. */
    public function existingOf(string $dir, array $paths): array
    {
        $out = [];
        foreach (array_slice($paths, 0, 5000) as $p) {
            if (!is_string($p)) continue;
            try { $rel = self::joinRel($dir, self::rel($p)); } catch (FmError) { continue; }
            $abs = $this->abs($rel);
            if (file_exists($abs) || is_link($abs)) $out[] = $p;
        }
        return $out;
    }

    /** Store one uploaded file at $dir/$relPath (sub-folders are created). */
    public function upload(string $dir, string $relPath, array $file, bool $overwrite): array
    {
        $err = (int)($file['error'] ?? UPLOAD_ERR_NO_FILE);
        if ($err === UPLOAD_ERR_INI_SIZE || $err === UPLOAD_ERR_FORM_SIZE) {
            throw new FmError('File is larger than PHP allows (' . ini_get('upload_max_filesize') . ')');
        }
        if ($err !== UPLOAD_ERR_OK || !is_uploaded_file((string)$file['tmp_name'])) throw new FmError('Upload failed');

        $parent = $this->existing($dir);
        if (!is_dir($parent)) throw new FmError('Not a folder');

        $parts = explode('/', self::rel($relPath));
        if ($parts === [''] ) throw new FmError('Missing file name');
        foreach ($parts as $p) self::validName($p);

        $rel = self::joinRel($dir, implode('/', $parts));
        $abs = $this->abs($rel);
        if (is_dir($abs)) throw new FmError('A folder with that name exists');
        if ((file_exists($abs) || is_link($abs)) && !$overwrite) throw new FmError('Already exists: ' . $rel);
        if (!is_dir(dirname($abs)) && !@mkdir(dirname($abs), 0755, true)) throw new FmError('Could not create its folder');
        if (!@move_uploaded_file((string)$file['tmp_name'], $abs)) throw new FmError('Could not save the upload');
        @chmod($abs, 0644);
        return ['path' => $rel];
    }

    public static function uploadLimit(): int
    {
        $bytes = static function (string $v): int {
            $n = (int)$v;
            return match (strtolower(substr(trim($v), -1))) { 'g' => $n << 30, 'm' => $n << 20, 'k' => $n << 10, default => $n };
        };
        $a = $bytes((string)ini_get('upload_max_filesize'));
        $b = $bytes((string)ini_get('post_max_size'));
        return $b > 0 ? min($a, $b) : $a;
    }

    // ── Search ───────────────────────────────────────────────────────────

    /** File and folder names containing $q (case-insensitive), up to 100. */
    public function find(string $q): array
    {
        $q = mb_strtolower(trim($q));
        if ($q === '') return ['items' => [], 'truncated' => false];

        $hits  = [];
        $seen  = 0;
        $stack = [''];
        while ($stack && $seen < 60000 && count($hits) < 100) {
            $rel = array_pop($stack);
            $abs = $this->abs($rel);
            foreach (@scandir($abs) ?: [] as $name) {
                if ($name === '.' || $name === '..') continue;
                $seen++;
                $childRel = $rel === '' ? $name : "$rel/$name";
                $childAbs = $abs . '/' . $name;
                $isDir = is_dir($childAbs);
                // "functions" matches names; "themes/func" matches paths.
                $hay = str_contains($q, '/') ? $childRel : $name;
                if (str_contains(mb_strtolower($hay), $q)) {
                    $hits[] = ['path' => $childRel, 'dir' => $isDir];
                    if (count($hits) >= 100) break;
                }
                if ($isDir && !Fs::isLink($childAbs) && !in_array($name, self::FIND_SKIP, true)) $stack[] = $childRel;
            }
        }
        // Shorter paths and name-prefix matches first.
        usort($hits, function ($a, $b) use ($q) {
            $pa = str_starts_with(mb_strtolower(basename($a['path'])), $q) ? 0 : 1;
            $pb = str_starts_with(mb_strtolower(basename($b['path'])), $q) ? 0 : 1;
            return $pa <=> $pb ?: strlen($a['path']) <=> strlen($b['path']);
        });
        return ['items' => $hits, 'truncated' => count($hits) >= 100 || $seen >= 60000];
    }

    /**
     * Search file contents (the editor's "Search in files").
     * Text files only (no NUL byte in the first 8 KB, under 2 MB, valid UTF-8),
     * skipping node_modules/.git; stops at 500 matches, 30 000 files or ~6 s.
     * $include limits to paths containing that text (e.g. "themes/" or ".php").
     */
    public function grep(string $q, bool $case, bool $word, bool $regex, string $include = ''): array
    {
        if ($q === '') return ['matches' => [], 'files' => 0, 'scanned' => 0, 'truncated' => false];
        if (strlen($q) > 500) throw new FmError('Search text is too long');

        $pat = $regex ? str_replace('~', '\~', $q) : preg_quote($q, '~');
        if ($word) $pat = '\b(?:' . $pat . ')\b';
        $pat = '~' . $pat . '~u' . ($case ? '' : 'i');
        if (@preg_match($pat, '') === false) throw new FmError('That is not a valid regular expression');

        $include  = mb_strtolower(trim($include));
        $deadline = microtime(true) + 6;
        $out = [];
        $files = 0;
        $scanned = 0;
        $stop = false;
        $stack = [''];
        while ($stack && !$stop) {
            $rel = array_pop($stack);
            $abs = $this->abs($rel);
            $names = @scandir($abs) ?: [];
            sort($names, SORT_NATURAL | SORT_FLAG_CASE);
            $sub = [];
            foreach ($names as $name) {
                if ($name === '.' || $name === '..') continue;
                $childRel = $rel === '' ? $name : "$rel/$name";
                $childAbs = $abs . '/' . $name;
                if (Fs::isLink($childAbs)) continue;
                if (is_dir($childAbs)) {
                    if (!in_array($name, self::FIND_SKIP, true)) $sub[] = $childRel;
                    continue;
                }
                if ($include !== '' && !str_contains(mb_strtolower($childRel), $include)) continue;
                if (++$scanned > 30000 || microtime(true) > $deadline) { $stop = true; break; }
                $size = @filesize($childAbs);
                if ($size === false || $size === 0 || $size > 2 * 1024 * 1024) continue;
                $text = @file_get_contents($childAbs);
                if ($text === false || str_contains(substr($text, 0, 8192), "\0") || !mb_check_encoding($text, 'UTF-8')) continue;
                if (!preg_match($pat, $text)) continue;

                $files++;
                $inFile = 0;
                foreach (preg_split('/\r\n|\n|\r/', $text) as $i => $line) {
                    if (!preg_match_all($pat, $line, $mm, PREG_OFFSET_CAPTURE)) continue;
                    foreach ($mm[0] as [$hit, $byte]) {
                        if ($hit === '') continue;
                        $col  = mb_strlen(substr($line, 0, $byte));
                        $len  = mb_strlen($hit);
                        $from = max(0, $col - 60);          // short preview around the match
                        $out[] = [
                            'path' => $childRel,
                            'line' => $i + 1,
                            'col'  => $col,
                            'len'  => $len,
                            'pre'  => ($from > 0 ? '…' : '') . ltrim(mb_substr($line, $from, $col - $from)),
                            'hit'  => mb_substr($hit, 0, 200),
                            'post' => mb_substr($line, $col + $len, 120),
                        ];
                        if (count($out) >= 500) { $stop = true; break 3; }
                        if (++$inFile >= 100) break 2;     // enough from one file
                    }
                }
            }
            foreach (array_reverse($sub) as $s) $stack[] = $s;   // depth-first, alphabetical
        }
        return ['matches' => $out, 'files' => $files, 'scanned' => min($scanned, 30000), 'truncated' => $stop];
    }

    // ── Streams (send a response and exit) ───────────────────────────────

    public function sendRaw(string $rel): never
    {
        $abs = $this->existing($rel);
        $ext = strtolower(pathinfo($abs, PATHINFO_EXTENSION));
        if (is_dir($abs) || !isset(self::PREVIEW[$ext])) throw new FmError('No preview for this file type');

        header_remove('Content-Type');
        header('Content-Type: ' . self::PREVIEW[$ext]);
        header('Content-Length: ' . filesize($abs));
        header('X-Content-Type-Options: nosniff');
        // An SVG opened directly must not run script on this origin. (Chrome
        // will not show a PDF in a sandbox; its viewer runs no page script.)
        header($ext === 'pdf'
            ? "Content-Security-Policy: default-src 'none'; object-src 'self'"
            : "Content-Security-Policy: default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
        header('Cache-Control: no-store');
        readfile($abs);
        exit;
    }

    public function sendDownload(string $rel): never
    {
        $abs  = $this->existing($rel);
        $name = basename(self::rel($rel)) ?: $this->site;
        header_remove('Content-Type');
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: no-store');

        if (!is_dir($abs)) {
            header('Content-Type: application/octet-stream');
            header('Content-Length: ' . filesize($abs));
            header("Content-Disposition: attachment; filename*=UTF-8''" . rawurlencode($name));
            readfile($abs);
            exit;
        }

        if (!class_exists('ZipArchive')) throw new FmError('Folder download needs the PHP zip extension');
        $tmp = tempnam(sys_get_temp_dir(), 'vsm-zip-');
        $zip = new ZipArchive();
        if ($tmp === false || $zip->open($tmp, ZipArchive::OVERWRITE) !== true) throw new FmError('Could not build the zip');
        $base = strlen($abs) + 1;
        $it = new RecursiveIteratorIterator(
            new RecursiveDirectoryIterator($abs, FilesystemIterator::SKIP_DOTS),
            RecursiveIteratorIterator::SELF_FIRST
        );
        foreach ($it as $f) {
            $inner = $name . '/' . str_replace('\\', '/', substr($f->getPathname(), $base));
            if ($f->isDir() && !$f->isLink()) $zip->addEmptyDir($inner);
            elseif ($f->isFile()) $zip->addFile($f->getPathname(), $inner);
        }
        $zip->close();

        header('Content-Type: application/zip');
        header('Content-Length: ' . filesize($tmp));
        header("Content-Disposition: attachment; filename*=UTF-8''" . rawurlencode($name . '.zip'));
        readfile($tmp);
        @unlink($tmp);
        exit;
    }
}
