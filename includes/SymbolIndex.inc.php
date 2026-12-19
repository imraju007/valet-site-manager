<?php
declare(strict_types=1);

/**
 * SymbolIndex — where things are defined in a site, for the editor's
 * "go to definition" (⌘-click / F12), hover docs and "Go to symbol".
 *
 * Indexed: PHP (classes, interfaces, traits, enums, functions, methods,
 * constants, define(), WordPress hooks fired with do_action / apply_filters),
 * JavaScript / TypeScript / Vue / Svelte (functions, classes, methods,
 * arrow-function constants, interfaces, types, enums, wp.hooks), CSS / SCSS /
 * Less (custom properties, class selectors, $variables, mixins, keyframes),
 * Python, Ruby, Go, Rust, Java / Kotlin / C# / Dart, Swift and shell scripts.
 *
 * It reads the code with patterns, not a full parser, so it is quick and
 * works for every language, and is right for normal code style.
 *
 * Stored per site in Storage/cache/symbols/<site>-<hash>.sqlite. Updated
 * incrementally: only files whose size or time changed are read again, a few
 * seconds at a time (refresh() returns done:false until it has caught up),
 * and a saved file is re-read straight away (updateFile()).
 */
final class SymbolIndex
{
    private const VERSION = 4;                 // bump when the parsers change → rebuilt
    private const MAX_FILE = 1536 * 1024;
    private const MAX_FILES = 80000;
    private const MAX_PER_FILE = 4000;
    private const DOC_MAX = 1800;
    private const SIG_MAX = 320;

    /** Folder names never indexed (anywhere). */
    private const SKIP_NAMES = ['node_modules', '.git', '.svn', '.hg', '.idea', '.vscode', '.next', '.nuxt', '.turbo',
        '.sass-cache', 'bower_components', 'coverage', '__pycache__', '.venv', 'venv', '.cache', '.parcel-cache'];
    /** Site-relative folders never indexed (uploads, caches, backups). */
    private const SKIP_PATHS = ['wp-content/uploads', 'wp-content/cache', 'wp-content/et-cache', 'wp-content/ai1wm-backups',
        'wp-content/upgrade', 'wp-content/backups', 'wp-content/backups-dup-lite', 'wp-content/updraft',
        'storage/framework', 'storage/logs', 'bootstrap/cache'];

    /** extension → parser */
    private const LANG = [
        'php' => 'php', 'phtml' => 'php', 'inc' => 'php', 'module' => 'php',
        'js' => 'js', 'mjs' => 'js', 'cjs' => 'js', 'jsx' => 'js', 'ts' => 'js', 'tsx' => 'js', 'mts' => 'js', 'cts' => 'js',
        'vue' => 'vue', 'svelte' => 'vue', 'html' => 'vue', 'htm' => 'vue',
        'css' => 'css', 'scss' => 'css', 'sass' => 'css', 'less' => 'css', 'pcss' => 'css',
        'py' => 'py', 'rb' => 'rb', 'go' => 'go', 'rs' => 'rs',
        'java' => 'java', 'kt' => 'java', 'kts' => 'java', 'cs' => 'java', 'dart' => 'java', 'scala' => 'java',
        'swift' => 'swift', 'sh' => 'sh', 'bash' => 'sh', 'zsh' => 'sh',
    ];
    /** Language family of a file, for ranking (a PHP file prefers PHP results). */
    private const FAMILY = ['php' => 'php', 'js' => 'js', 'vue' => 'js', 'css' => 'css', 'py' => 'py', 'rb' => 'rb', 'go' => 'go',
        'rs' => 'rs', 'java' => 'java', 'swift' => 'swift', 'sh' => 'sh'];

    /** What "code" lookups (functions, classes …) match. */
    private const CODE_KINDS = ['class', 'interface', 'trait', 'enum', 'function', 'method', 'const', 'type', 'mixin', 'module', 'struct', 'keyframes'];

    private ?PDO $pdo = null;

    public function __construct(private string $root, private string $site) {}

    public static function available(): bool
    {
        return class_exists('PDO') && in_array('sqlite', PDO::getAvailableDrivers(), true);
    }

    public static function langOf(string $path): string
    {
        return self::LANG[strtolower(pathinfo($path, PATHINFO_EXTENSION))] ?? '';
    }

    // ── Storage ──────────────────────────────────────────────────────────

    private function file(): string
    {
        $dir = STORAGE_DIR . '/cache/symbols';
        if (!is_dir($dir)) @mkdir($dir, 0700, true);
        return $dir . '/' . preg_replace('/[^\w.-]/', '_', $this->site) . '-' . substr(sha1($this->root), 0, 10) . '.sqlite';
    }

    private function db(): PDO
    {
        if ($this->pdo) return $this->pdo;
        if (!self::available()) throw new FmError('Code navigation needs PHP’s pdo_sqlite extension');
        $pdo = new PDO('sqlite:' . $this->file(), null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
        $pdo->exec('PRAGMA busy_timeout = 4000; PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF');
        $pdo->exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)');
        $ver = $pdo->query("SELECT v FROM meta WHERE k = 'version'")->fetchColumn();
        if ((int)$ver !== self::VERSION) {
            $pdo->exec('DROP TABLE IF EXISTS files; DROP TABLE IF EXISTS syms; DELETE FROM meta');
            $pdo->exec('CREATE TABLE files (id INTEGER PRIMARY KEY, path TEXT UNIQUE, mtime INTEGER, size INTEGER)');
            $pdo->exec('CREATE TABLE syms (name TEXT, lname TEXT, kind TEXT, lang TEXT, fid INTEGER, line INTEGER, col INTEGER, sig TEXT, doc TEXT, scope TEXT)');
            $pdo->exec('CREATE INDEX syms_lname ON syms (lname); CREATE INDEX syms_fid ON syms (fid)');
            $pdo->prepare("INSERT INTO meta (k, v) VALUES ('version', ?)")->execute([(string)self::VERSION]);
        }
        return $this->pdo = $pdo;
    }

    private function meta(string $k, ?string $v = null): ?string
    {
        if ($v === null) {
            $s = $this->db()->prepare('SELECT v FROM meta WHERE k = ?');
            $s->execute([$k]);
            $r = $s->fetchColumn();
            return $r === false ? null : (string)$r;
        }
        $this->db()->prepare('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)')->execute([$k, $v]);
        return $v;
    }

    // ── Building ─────────────────────────────────────────────────────────

    /**
     * Bring the index up to date, for at most $budget seconds.
     * Returns ['done' => bool, 'pending' => files left, 'files' => indexed files, 'symbols' => n].
     */
    public function refresh(float $budget = 5.0, bool $force = false): array
    {
        $db = $this->db();
        $lock = @fopen($this->file() . '.lock', 'c');
        if ($lock && !flock($lock, LOCK_EX | LOCK_NB)) {        // another request is indexing
            fclose($lock);
            return $this->stats(false, (int)($this->meta('pending') ?? 0));
        }
        try {
            // Nothing pending and walked a moment ago → nothing to do.
            if (!$force && (int)($this->meta('pending') ?? 1) === 0 && time() - (int)($this->meta('walked') ?? 0) < 20) {
                return $this->stats(true, 0);
            }
            @set_time_limit((int)$budget + 30);
            $deadline = microtime(true) + $budget;

            $seen = $this->walk();
            $known = [];
            foreach ($db->query('SELECT path, mtime, size FROM files', PDO::FETCH_NUM) as [$p, $m, $s]) $known[$p] = [(int)$m, (int)$s];

            // removed files
            $gone = array_diff_key($known, $seen);
            if ($gone) {
                $db->beginTransaction();
                $d1 = $db->prepare('DELETE FROM syms WHERE fid = (SELECT id FROM files WHERE path = ?)');
                $d2 = $db->prepare('DELETE FROM files WHERE path = ?');
                foreach (array_keys($gone) as $p) { $d1->execute([$p]); $d2->execute([$p]); }
                $db->commit();
            }

            $todo = [];
            foreach ($seen as $p => $ms) if (($known[$p] ?? null) !== $ms) $todo[] = $p;
            // the folders people work in first: themes/plugins before WordPress itself
            usort($todo, fn($a, $b) => self::priority($a) <=> self::priority($b) ?: strcmp($a, $b));

            $left = count($todo);
            $db->beginTransaction();
            $n = 0;
            foreach ($todo as $p) {
                if (microtime(true) > $deadline) break;
                $this->indexFile($p, $seen[$p]);
                $left--;
                if (++$n % 250 === 0) { $db->commit(); $db->beginTransaction(); }
            }
            $db->commit();
            $this->meta('pending', (string)$left);
            $this->meta('walked', (string)time());
            return $this->stats($left === 0, $left);
        } finally {
            if ($lock) { flock($lock, LOCK_UN); fclose($lock); }
        }
    }

    private static function priority(string $p): int
    {
        if (str_starts_with($p, 'wp-content/themes/') || str_starts_with($p, 'wp-content/plugins/')) return 0;
        if (str_starts_with($p, 'wp-includes/') || str_starts_with($p, 'wp-admin/')) return 2;
        if (str_contains($p, 'vendor/')) return 3;
        return 1;
    }

    private function stats(bool $done, int $pending): array
    {
        $db = $this->db();
        return [
            'done'    => $done,
            'pending' => $pending,
            'files'   => (int)$db->query('SELECT COUNT(*) FROM files')->fetchColumn(),
            'symbols' => (int)$db->query('SELECT COUNT(*) FROM syms')->fetchColumn(),
        ];
    }

    /** Re-read one file now (after it is saved in the editor). */
    public function updateFile(string $rel): void
    {
        if (!is_file($this->file())) return;                // no index yet: built when navigation is used
        $rel = FileManager::rel($rel);
        if (self::langOf($rel) === '') return;
        $abs = $this->root . '/' . $rel;
        $db = $this->db();
        $db->beginTransaction();
        if (is_file($abs)) $this->indexFile($rel, [(int)filemtime($abs), (int)filesize($abs)]);
        $db->commit();
    }

    /** Every indexable file: site-relative path → [mtime, size]. Follows symlinked folders once. */
    private function walk(): array
    {
        $out = [];
        $visited = [];
        $stack = [''];
        $skip = array_flip(self::SKIP_PATHS);
        while ($stack) {
            $rel = array_pop($stack);
            $abs = $rel === '' ? $this->root : $this->root . '/' . $rel;
            $real = realpath($abs);
            if ($real === false || isset($visited[$real])) continue;
            $visited[$real] = true;
            foreach (@scandir($abs) ?: [] as $name) {
                if ($name === '.' || $name === '..') continue;
                $childRel = $rel === '' ? $name : "$rel/$name";
                $childAbs = $abs . '/' . $name;
                if (is_dir($childAbs)) {
                    if (!in_array($name, self::SKIP_NAMES, true) && !isset($skip[$childRel])) $stack[] = $childRel;
                    continue;
                }
                $lang = self::LANG[strtolower(pathinfo($name, PATHINFO_EXTENSION))] ?? '';
                // minified, bundled, and right-to-left copies of stylesheets (same names as the original)
                if ($lang === '' || preg_match('/\.min\.(js|css)$|\.bundle\.js$|\.map$|-rtl\.css$|\.rtl\.css$/i', $name)) continue;
                $st = @stat($childAbs);
                if (!$st || $st['size'] === 0 || $st['size'] > self::MAX_FILE) continue;
                $out[$childRel] = [(int)$st['mtime'], (int)$st['size']];
                if (count($out) >= self::MAX_FILES) return $out;
            }
        }
        return $out;
    }

    private function indexFile(string $rel, array $ms): void
    {
        $db = $this->db();
        $q = $db->prepare('SELECT id FROM files WHERE path = ?');
        $q->execute([$rel]);
        $fid = $q->fetchColumn();
        if ($fid === false) {
            $db->prepare('INSERT INTO files (path, mtime, size) VALUES (?, ?, ?)')->execute([$rel, $ms[0], $ms[1]]);
            $fid = (int)$db->lastInsertId();
        } else {
            $fid = (int)$fid;
            $db->prepare('DELETE FROM syms WHERE fid = ?')->execute([$fid]);
            $db->prepare('UPDATE files SET mtime = ?, size = ? WHERE id = ?')->execute([$ms[0], $ms[1], $fid]);
        }

        $text = @file_get_contents($this->root . '/' . $rel);
        if ($text === false || $text === '' || str_contains(substr($text, 0, 4096), "\0")) return;
        if (!mb_check_encoding($text, 'UTF-8')) return;
        $lines = preg_split('/\r\n|\n|\r/', $text);
        // minified / bundled (very long lines): skip
        if (count($lines) < 4 && strlen($text) > 3000) return;
        if (strlen($text) / max(1, count($lines)) > 400) return;

        $lang = self::langOf($rel);
        $syms = match ($lang) {
            'php'   => self::parsePhp($lines),
            'js'    => self::parseJs($lines),
            'vue'   => array_merge(self::parseJs($lines), self::parseCss($text)),
            'css'   => self::parseCss($text),
            'py'    => self::parsePy($lines),
            default => self::parseGeneric($lines, $lang),
        };
        if (!$syms) return;
        $ins = $db->prepare('INSERT INTO syms (name, lname, kind, lang, fid, line, col, sig, doc, scope) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        $fam = self::FAMILY[$lang] ?? $lang;
        foreach (array_slice($syms, 0, self::MAX_PER_FILE) as $s) {
            [$name, $kind, $line, $sig, $doc, $scope] = $s + [5 => ''];
            $src = $lines[$line - 1] ?? '';
            $col = $kind === 'selector' ? self::colOf($src, '.' . $name) + 1 : self::colOf($src, $name);
            $ins->execute([$name, mb_strtolower($name), $kind, $fam, $fid, $line, max(0, $col),
                mb_substr($sig, 0, self::SIG_MAX), $doc === '' ? null : mb_substr($doc, 0, self::DOC_MAX), $scope]);
        }
    }

    /** Character column of $needle as a whole word in $line (0 when not found). */
    private static function colOf(string $line, string $needle): int
    {
        if (preg_match('/(?<![\w$-])' . preg_quote($needle, '/') . '(?![\w-])/u', $line, $m, PREG_OFFSET_CAPTURE)) {
            return mb_strlen(substr($line, 0, $m[0][1]));
        }
        $p = strpos($line, $needle);
        return $p === false ? 0 : mb_strlen(substr($line, 0, $p));
    }

    // ── Parsers: each returns [name, kind, line (1-based), signature, doc, scope][] ──

    /** Text of a /** … *​/ block or of // and # comment lines, cleaned. */
    private static function cleanDoc(array $raw): string
    {
        $out = [];
        foreach ($raw as $l) {
            $l = preg_replace('~^\s*(/\*\*?|\*/|\*(?!/)|///?|#)\s?~', '', $l);
            $l = preg_replace('~\s*\*/\s*$~', '', $l);
            $out[] = rtrim($l);
        }
        while ($out && trim($out[0]) === '') array_shift($out);
        while ($out && trim(end($out)) === '') array_pop($out);
        return implode("\n", $out);
    }

    /** Declaration text from $i on, until its parameters close (joins wrapped lines). */
    private static function sigFrom(array $lines, int $i, string $stop = '{'): string
    {
        $sig = '';
        $depth = 0;
        for ($j = $i; $j < min(count($lines), $i + 10); $j++) {
            $l = trim($lines[$j]);
            $sig .= ($sig === '' ? '' : ' ') . $l;
            $depth += substr_count($l, '(') - substr_count($l, ')');
            if ($depth <= 0 && ($j > $i || str_contains($l, ')') || !str_contains($l, '('))) break;
        }
        $sig = preg_replace('/\s+/', ' ', $sig);
        if ($stop !== '' && ($p = strpos($sig, $stop)) !== false && $p > 0) $sig = substr($sig, 0, $p);
        return rtrim($sig, " \t;:");
    }

    /** Strip strings and comments from a line (for brace counting). */
    private static function bare(string $l, bool &$inBlock): string
    {
        $out = '';
        $n = strlen($l);
        for ($i = 0; $i < $n; $i++) {
            if ($inBlock) {
                $e = strpos($l, '*/', $i);
                if ($e === false) return $out;
                $inBlock = false;
                $i = $e + 1;
                continue;
            }
            $c = $l[$i];
            if ($c === '/' && ($l[$i + 1] ?? '') === '*') { $inBlock = true; $i++; continue; }
            if (($c === '/' && ($l[$i + 1] ?? '') === '/') || ($c === '#' && ($l[$i + 1] ?? '') !== '[')) return $out;
            if ($c === '"' || $c === "'" || $c === '`') {
                for ($i++; $i < $n && $l[$i] !== $c; $i++) if ($l[$i] === '\\') $i++;
                continue;
            }
            $out .= $c;
        }
        return $out;
    }

    private static function parsePhp(array $lines): array
    {
        $out = [];
        $doc = []; $docEnd = -5; $inDoc = false;
        $ns = '';
        $classes = [];            // stack of [name, depth at open, opened]
        $depth = 0; $inBlock = false;
        $hooks = 'do_action|do_action_ref_array|do_action_deprecated|apply_filters|apply_filters_ref_array|apply_filters_deprecated';
        foreach ($lines as $i => $l) {
            $t = ltrim($l);
            // doc comments
            if ($inDoc) {
                $doc[] = $l;
                if (str_contains($l, '*/')) { $inDoc = false; $docEnd = $i; }
                continue;
            }
            if (str_starts_with($t, '/**')) {
                $doc = [$l];
                if (str_contains(substr($t, 3), '*/')) $docEnd = $i; else $inDoc = true;
                continue;
            }
            if (str_starts_with($t, '//') || (str_starts_with($t, '#') && !str_starts_with($t, '#['))) {
                if ($docEnd !== $i - 1 || !$doc || !preg_match('~^\s*(//|#)~', end($doc))) $doc = [];
                $doc[] = $l; $docEnd = $i;
                continue;
            }
            $hasDoc = $docEnd === $i - 1 || ($docEnd >= $i - 3 && self::onlyAttrs($lines, $docEnd + 1, $i));
            $d = $hasDoc ? self::cleanDoc($doc) : '';
            $cls = $classes ? end($classes)[0] : '';
            $inClass = $classes && $depth > end($classes)[1];

            if (preg_match('/^namespace\s+([\w\\\\]+)/', $t, $m)) $ns = $m[1];
            if (preg_match('/^(?:(?:abstract|final|readonly)\s+)*(class|interface|trait|enum)\s+(\w+)/i', $t, $m)) {
                $out[] = [$m[2], strtolower($m[1]), $i + 1, self::sigFrom($lines, $i), $d, $ns];
                $classes[] = [$m[2], $depth, false];
            } elseif (preg_match('/^(?:(?:public|protected|private|static|abstract|final)\s+)*function\s+&?(\w+)\s*\(/i', $t, $m)) {
                $method = $inClass || preg_match('/^(public|protected|private|static|abstract|final)\b/i', $t);
                $out[] = [$m[1], $method ? 'method' : 'function', $i + 1, self::sigFrom($lines, $i), $d, $method ? $cls : $ns];
            } elseif ($inClass && preg_match('/^(?:(?:public|protected|private|final)\s+)*const\s+(?:\w+\s+)?(\w+)\s*=/i', $t, $m)) {
                $out[] = [$m[1], 'const', $i + 1, rtrim(trim($l), ';'), $d, $cls];
            } elseif (preg_match('/^const\s+(\w+)\s*=/i', $t, $m)) {
                $out[] = [$m[1], 'const', $i + 1, rtrim(trim($l), ';'), $d, $ns];
            }
            if (preg_match('/\bdefine\s*\(\s*([\'"])([A-Za-z_]\w*)\1/', $l, $m)) {
                $out[] = [$m[2], 'const', $i + 1, rtrim(trim($l), ';'), $d, ''];
            }
            if (preg_match_all('/\b(' . $hooks . ')\s*\(\s*([\'"])([^\'"]+)\2/', $l, $mm, PREG_SET_ORDER)) {
                foreach ($mm as $m) $out[] = [$m[3], 'hook', $i + 1, trim($l), $d, $m[1]];
            }
            if (trim($l) !== '' && !str_starts_with($t, '#[')) { $doc = []; $docEnd = -5; }

            // braces → which class we are in
            $b = self::bare($l, $inBlock);
            $depth += substr_count($b, '{') - substr_count($b, '}');
            if ($classes) {
                $k = count($classes) - 1;
                if ($depth > $classes[$k][1]) $classes[$k][2] = true;
                elseif ($classes[$k][2] && $depth <= $classes[$k][1]) array_pop($classes);
            }
        }
        return $out;
    }

    /** Lines $from..$to-1 are only attributes / decorators / blank. */
    private static function onlyAttrs(array $lines, int $from, int $to): bool
    {
        for ($j = $from; $j < $to; $j++) {
            $t = trim($lines[$j] ?? '');
            if ($t !== '' && !str_starts_with($t, '#[') && !str_starts_with($t, '@')) return false;
        }
        return true;
    }

    private static function parseJs(array $lines): array
    {
        $out = [];
        $doc = []; $docEnd = -5; $inDoc = false;
        $classes = []; $depth = 0; $inBlock = false;
        $kw = '/^(if|for|while|switch|catch|function|return|else|with|do|try|typeof|new|await|yield|super|constructor)$/';
        foreach ($lines as $i => $l) {
            $t = ltrim($l);
            if ($inDoc) {
                $doc[] = $l;
                if (str_contains($l, '*/')) { $inDoc = false; $docEnd = $i; }
                continue;
            }
            if (str_starts_with($t, '/**')) {
                $doc = [$l];
                if (str_contains(substr($t, 3), '*/')) $docEnd = $i; else $inDoc = true;
                continue;
            }
            if (str_starts_with($t, '//')) {
                if ($docEnd !== $i - 1 || !$doc || !preg_match('~^\s*//~', end($doc))) $doc = [];
                $doc[] = $l; $docEnd = $i;
                continue;
            }
            $hasDoc = $docEnd === $i - 1 || ($docEnd >= $i - 3 && self::onlyAttrs($lines, $docEnd + 1, $i));
            $d = $hasDoc ? self::cleanDoc($doc) : '';
            $cls = $classes ? end($classes)[0] : '';
            $inClassBody = $classes && $depth === end($classes)[1] + 1;
            $x = '(?:export\s+)?(?:default\s+)?(?:declare\s+)?';

            if (preg_match('/^' . $x . '(?:async\s+)?function\s*\*?\s*([\w$]+)\s*[<(]/', $t, $m)) {
                $out[] = [$m[1], 'function', $i + 1, self::sigFrom($lines, $i), $d, ''];
            } elseif (preg_match('/^' . $x . '(?:abstract\s+)?class\s+([\w$]+)/', $t, $m)) {
                $out[] = [$m[1], 'class', $i + 1, self::sigFrom($lines, $i), $d, ''];
                $classes[] = [$m[1], $depth, false];
            } elseif (preg_match('/^' . $x . '(interface|enum|type)\s+([\w$]+)/', $t, $m)) {
                $out[] = [$m[2], $m[1] === 'type' ? 'type' : $m[1], $i + 1, self::sigFrom($lines, $i), $d, ''];
            } elseif (preg_match('/^' . $x . '(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[\w$]+\s*=>|\(\s*$)/', $t, $m)) {
                $out[] = [$m[1], 'function', $i + 1, self::sigFrom($lines, $i, '=>'), $d, ''];
            } elseif (preg_match('/^' . $x . '(?:const|let|var)\s+([A-Z][A-Z0-9_]+|[\w$]+(?=\s*=\s*(?:\{|class\b|new\b)))\s*(?::[^=]+)?=/', $t, $m)) {
                $out[] = [$m[1], 'const', $i + 1, mb_substr(rtrim(trim($l), ';'), 0, 160), $d, ''];
            } elseif (preg_match('/^((?:[\w$]+\.)+)([\w$]+)\s*=\s*(?:async\s+)?function\b/', $t, $m)) {
                $out[] = [$m[2], 'method', $i + 1, self::sigFrom($lines, $i), $d, rtrim(preg_replace('/\.prototype\.$/', '.', $m[1]), '.')];
            } elseif (preg_match('/^(?:async\s+)?([\w$]+)\s*:\s*(?:async\s+)?function\s*\*?\s*\(/', $t, $m)) {
                $out[] = [$m[1], 'method', $i + 1, self::sigFrom($lines, $i), $d, $cls];
            } elseif (preg_match('/^(?:(?:public|private|protected|static|async|readonly|override|abstract|get|set)\s+)*\*?(#?[\w$]+)\s*(?:<[^>]*>)?\s*\([^;]*\)\s*(?::\s*[^{;]+)?\{\s*(?:\}|$)/', $t, $m)
                && !preg_match($kw, $m[1]) && strlen($m[1]) > 1 && ($inClassBody || $depth > 0)
                && !preg_match('/\bfunction\b|=>/', $t)) {
                $out[] = [ltrim($m[1], '#'), 'method', $i + 1, self::sigFrom($lines, $i), $d, $inClassBody ? $cls : ''];
            } elseif ($inClassBody && preg_match('/^(?:(?:public|private|protected|static|readonly)\s+)*(#?[\w$]+)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[\w$]+)\s*=>/', $t, $m)) {
                $out[] = [ltrim($m[1], '#'), 'method', $i + 1, self::sigFrom($lines, $i, '=>'), $d, $cls];
            }
            // wp.hooks.doAction( 'name' ) / applyFilters( 'name' )
            if (preg_match_all('/\b(doAction|applyFilters|doActionAsync|applyFiltersAsync)\s*\(\s*([\'"`])([^\'"`]+)\2/', $l, $mm, PREG_SET_ORDER)) {
                foreach ($mm as $m) $out[] = [$m[3], 'hook', $i + 1, trim($l), $d, $m[1]];
            }
            if (trim($l) !== '' && !str_starts_with($t, '@')) { $doc = []; $docEnd = -5; }

            $b = self::bare($l, $inBlock);
            $depth += substr_count($b, '{') - substr_count($b, '}');
            if ($classes) {
                $k = count($classes) - 1;
                if ($depth > $classes[$k][1]) $classes[$k][2] = true;
                elseif ($classes[$k][2] && $depth <= $classes[$k][1]) array_pop($classes);
            }
        }
        return $out;
    }

    private static function parseCss(string $text): array
    {
        $out = [];
        // comments → spaces (keeps offsets and line numbers); keep the text for docs
        $clean = preg_replace_callback('~/\*.*?\*/~s', fn($m) => preg_replace('/[^\n]/', ' ', $m[0]), $text);
        $lineAt = static function (int $off) use ($clean): int { return substr_count($clean, "\n", 0, $off) + 1; };
        $lines = preg_split('/\r\n|\n|\r/', $text);
        $docAbove = static function (int $line) use ($lines): string {
            $j = $line - 2;
            if ($j < 0 || !str_contains($lines[$j], '*/')) return '';
            $buf = [];
            for (; $j >= 0 && $j >= $line - 30; $j--) {
                array_unshift($buf, $lines[$j]);
                if (str_contains($lines[$j], '/*')) return self::cleanDoc($buf);
            }
            return '';
        };

        // selector blocks: "<selector> {"
        $blocks = [];
        if (preg_match_all('/(?:^|[{};])\s*([^{};@\s][^{};]*?)\s*\{/', $clean, $mm, PREG_OFFSET_CAPTURE)) {
            foreach ($mm[1] as [$sel, $off]) {
                if (preg_match('/^[\w-]+\s*:\s*[^:]/', $sel) && !preg_match('/^[\w-]+:(hover|focus|active|before|after|not|is|where|has|root|first|last|nth)/', $sel)) continue;   // a nested property (SCSS)
                $blocks[] = [$off, trim(preg_replace('/\s+/', ' ', $sel)), $sel];
            }
        }
        $seen = [];
        foreach ($blocks as [$off, $sel, $raw]) {
            // [attr=".pdf"] and quoted text are not classes
            $rawNoAttr = preg_replace_callback('/\[[^\]]*\]|"[^"]*"|\'[^\']*\'/', fn($m) => str_repeat(' ', strlen($m[0])), $raw);
            if (!preg_match_all('/\.(-?[_a-zA-Z][\w-]*)/', $rawNoAttr, $cm, PREG_OFFSET_CAPTURE)) continue;
            foreach ($cm[1] as [$c, $co]) {
                $line = $lineAt($off + $co);
                if (isset($seen["$c:$line"])) continue;
                $seen["$c:$line"] = true;
                // just the part of a "a, .b, c" list that has this class
                $part = $sel;
                foreach (explode(',', $sel) as $one) if (preg_match('/\.' . preg_quote($c, '/') . '(?![\w-])/', $one)) { $part = trim($one); break; }
                $out[] = [$c, 'selector', $line, mb_substr($part, 0, 120) . ' { … }', $docAbove($lineAt($off)), ''];
            }
        }
        $scopeAt = static function (int $off) use ($blocks): string {
            $s = '';
            foreach ($blocks as [$o, $sel]) { if ($o > $off) break; $s = $sel; }
            return $s;
        };
        // custom properties
        if (preg_match_all('/(?<![\w-])(--[A-Za-z_][\w-]*)\s*:(?!:)\s*([^;{}]*)/', $clean, $mm, PREG_SET_ORDER | PREG_OFFSET_CAPTURE)) {
            foreach ($mm as $m) {
                $line = $lineAt($m[1][1]);
                $out[] = [$m[1][0], 'cssvar', $line, $m[1][0] . ': ' . trim(mb_substr($m[2][0], 0, 160)), $docAbove($line), $scopeAt($m[1][1])];
            }
        }
        // SCSS $variables, Less @variables, mixins, functions, keyframes
        $pats = [
            ['/(?<![\w$#{])\$([A-Za-z_][\w-]*)\s*:\s*([^;{}]*)/', 'var', '$'],
            ['/(?:^|[;{}\s])@([A-Za-z_][\w-]*)\s*:\s*([^;{}]*)/', 'var', '@'],
            ['/@mixin\s+([\w-]+)\s*(\([^)]*\))?/', 'mixin', '@mixin '],
            ['/@function\s+([\w-]+)\s*(\([^)]*\))?/', 'function', '@function '],
            ['/@keyframes\s+([\w-]+)()/', 'keyframes', '@keyframes '],
        ];
        foreach ($pats as [$re, $kind, $pre]) {
            if (!preg_match_all($re, $clean, $mm, PREG_SET_ORDER | PREG_OFFSET_CAPTURE)) continue;
            foreach ($mm as $m) {
                if ($kind === 'var' && $pre === '@' && preg_match('/^(media|import|include|extend|use|forward|charset|supports|font-face|page|layer|container|if|else|each|for|while|return|warn|error|debug)$/', $m[1][0])) continue;
                $line = $lineAt($m[1][1]);
                $sig = $kind === 'var' ? $pre . $m[1][0] . ': ' . trim(mb_substr($m[2][0] ?? '', 0, 160)) : $pre . $m[1][0] . ($m[2][0] ?? '');
                $out[] = [$m[1][0], $kind, $line, $sig, $docAbove($line), $scopeAt($m[1][1])];
            }
        }
        return $out;
    }

    private static function parsePy(array $lines): array
    {
        $out = [];
        $classes = [];   // [name, indent]
        $com = []; $comEnd = -5;
        foreach ($lines as $i => $l) {
            $t = ltrim($l);
            if (str_starts_with($t, '#')) {
                if ($comEnd !== $i - 1) $com = [];
                $com[] = $l; $comEnd = $i;
                continue;
            }
            if ($t === '') continue;
            $ind = strlen($l) - strlen($t);
            while ($classes && $ind <= end($classes)[1]) array_pop($classes);
            if (preg_match('/^(?:async\s+)?def\s+(\w+)\s*\(/', $t, $m) || preg_match('/^class\s+(\w+)/', $t, $mc)) {
                $isClass = isset($mc) && $mc;
                $name = $isClass ? $mc[1] : $m[1];
                $doc = self::pyDocstring($lines, $i) ?: ($comEnd >= $i - 1 - self::decorators($lines, $i) ? self::cleanDoc($com) : '');
                $kind = $isClass ? 'class' : ($classes ? 'method' : 'function');
                $out[] = [$name, $kind, $i + 1, self::sigFrom($lines, $i, ''), $doc, $classes ? end($classes)[0] : ''];
                if ($isClass) $classes[] = [$name, $ind];
            } elseif (!$classes && $ind === 0 && preg_match('/^([A-Z][A-Z0-9_]+)\s*(?::[^=]+)?=/', $t, $m)) {
                $out[] = [$m[1], 'const', $i + 1, mb_substr(trim($l), 0, 160), '', ''];
            }
            unset($mc);
            if (!str_starts_with($t, '@')) { $com = []; $comEnd = -5; }
        }
        return $out;
    }

    private static function decorators(array $lines, int $i): int
    {
        $n = 0;
        for ($j = $i - 1; $j >= 0 && str_starts_with(ltrim($lines[$j]), '@'); $j--) $n++;
        return $n;
    }

    private static function pyDocstring(array $lines, int $i): string
    {
        // the def may span lines: find the line ending with ':'
        for ($j = $i; $j < min(count($lines), $i + 10) && !preg_match('/:\s*(#.*)?$/', $lines[$j]); $j++);
        $k = $j + 1;
        while ($k < count($lines) && trim($lines[$k]) === '') $k++;
        $t = ltrim($lines[$k] ?? '');
        if (!preg_match('/^[rRuU]?("""|\'\'\')/', $t, $m)) return '';
        $q = $m[1];
        $body = substr($t, strpos($t, $q) + 3);
        if (($e = strpos($body, $q)) !== false) return trim(substr($body, 0, $e));
        $buf = [$body];
        for ($k++; $k < count($lines) && $k < $j + 80; $k++) {
            if (($e = strpos($lines[$k], $q)) !== false) { $buf[] = substr($lines[$k], 0, $e); break; }
            $buf[] = $lines[$k];
        }
        // dedent
        $min = PHP_INT_MAX;
        foreach (array_slice($buf, 1) as $b) if (trim($b) !== '') $min = min($min, strlen($b) - strlen(ltrim($b)));
        return trim(implode("\n", array_map(fn($b, $x) => $x === 0 ? $b : substr($b, $min === PHP_INT_MAX ? 0 : $min), $buf, array_keys($buf))));
    }

    /** Ruby, Go, Rust, Java-like, Swift, shell. */
    private static function parseGeneric(array $lines, string $lang): array
    {
        $pats = match ($lang) {
            'rb'    => [['/^\s*def\s+(?:self\.)?([\w?!=]+)/', 'method'], ['/^\s*class\s+([\w:]+)/', 'class'], ['/^\s*module\s+([\w:]+)/', 'module'],
                        ['/^\s*([A-Z][A-Z0-9_]+)\s*=/', 'const']],
            'go'    => [['/^func\s+\([^)]*\)\s*(\w+)\s*[\[(]/', 'method'], ['/^func\s+(\w+)\s*[\[(]/', 'function'],
                        ['/^type\s+(\w+)\s+(?:struct|interface)\b/', 'struct'], ['/^type\s+(\w+)\s/', 'type'], ['/^\s*(?:const|var)\s+(\w+)\s/', 'const']],
            'rs'    => [['/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:const\s+)?(?:unsafe\s+)?(?:extern\s+"\w+"\s+)?fn\s+(\w+)/', 'function'],
                        ['/^\s*(?:pub(?:\([^)]*\))?\s+)?(struct|enum|trait|union)\s+(\w+)/', '$1'], ['/^\s*(?:pub(?:\([^)]*\))?\s+)?type\s+(\w+)/', 'type'],
                        ['/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:const|static)\s+(\w+)\s*:/', 'const'], ['/^\s*(?:pub\s+)?mod\s+(\w+)/', 'module'],
                        ['/^\s*macro_rules!\s*(\w+)/', 'function']],
            'swift' => [['/^\s*(?:(?:public|private|internal|open|fileprivate|static|class|final|override|mutating|@\w+)\s+)*func\s+(\w+)/', 'function'],
                        ['/^\s*(?:(?:public|private|internal|open|fileprivate|final)\s+)*(class|struct|protocol|enum|extension|actor)\s+(\w+)/', '$1']],
            'sh'    => [['/^\s*function\s+([\w:.-]+)/', 'function'], ['/^\s*([\w:.-]+)\s*\(\)\s*\{?/', 'function']],
            default => [   // java, kotlin, c#, dart, scala
                ['/^\s*(?:(?:public|private|protected|internal|static|final|abstract|sealed|open|data|partial|export)\s+)*(class|interface|enum|record|struct|object|trait|mixin)\s+(\w+)/', '$1'],
                ['/^\s*(?:(?:public|private|protected|internal|static|final|abstract|override|suspend|inline|open|virtual|async|synchronized|native)\s+)*fun\s+(?:<[^>]+>\s*)?(?:[\w.]+\.)?(\w+)\s*\(/', 'function'],
                ['/^\s*(?:(?:public|private|protected|internal|static|final|abstract|override|virtual|async|synchronized|native|sealed|extern|unsafe|new)\s+)+[\w<>\[\],.?\s]+?\s+(\w+)\s*\([^;]*$/', 'method'],
                ['/^\s*def\s+(\w+)/', 'function'],
            ],
        };
        $out = [];
        $doc = []; $docEnd = -5; $inDoc = false;
        foreach ($lines as $i => $l) {
            $t = ltrim($l);
            if ($inDoc) { $doc[] = $l; if (str_contains($l, '*/')) { $inDoc = false; $docEnd = $i; } continue; }
            if (str_starts_with($t, '/**') || str_starts_with($t, '/*!')) {
                $doc = [$l];
                if (str_contains(substr($t, 3), '*/')) $docEnd = $i; else $inDoc = true;
                continue;
            }
            if (str_starts_with($t, '//') || (str_starts_with($t, '#') && !str_starts_with($t, '#!') && !str_starts_with($t, '#['))) {
                if ($docEnd !== $i - 1) $doc = [];
                $doc[] = $l; $docEnd = $i;
                continue;
            }
            $d = ($docEnd === $i - 1 || ($docEnd >= $i - 3 && self::onlyAttrs($lines, $docEnd + 1, $i))) ? self::cleanDoc($doc) : '';
            foreach ($pats as [$re, $kind]) {
                if (!preg_match($re, $l, $m)) continue;
                if ($kind === '$1') { $kind = strtolower($m[1]); $name = $m[2]; } else $name = $m[1];
                if (in_array($name, ['if', 'for', 'while', 'switch', 'catch', 'return', 'new', 'else', 'using', 'lock'], true)) continue;
                $out[] = [$name, $kind === 'record' || $kind === 'object' || $kind === 'actor' ? 'class' : ($kind === 'protocol' ? 'interface' : $kind), $i + 1, self::sigFrom($lines, $i), $d, ''];
                break;
            }
            if (trim($l) !== '' && !str_starts_with($t, '@') && !str_starts_with($t, '#[')) { $doc = []; $docEnd = -5; }
        }
        return $out;
    }

    // ── Queries ──────────────────────────────────────────────────────────

    /**
     * Definitions of $name. $kind: code | hook | cssvar | selector | var.
     * $pref: method | class | function (ranks those first). $from: the file asking.
     */
    public function lookup(string $name, string $kind, string $pref, string $from, int $line = 0): array
    {
        $name = trim($name);
        if ($name === '' || strlen($name) > 200) return [];
        $kinds = match ($kind) {
            'hook'     => ['hook'],
            'cssvar'   => ['cssvar'],
            'selector' => ['selector'],
            'var'      => ['var'],
            default    => self::CODE_KINDS,
        };
        $in = implode(',', array_fill(0, count($kinds), '?'));
        $q = $this->db()->prepare("SELECT s.name, s.kind, s.lang, f.path, s.line, s.col, s.sig, s.doc, s.scope FROM syms s JOIN files f ON f.id = s.fid WHERE s.lname = ? AND s.kind IN ($in) LIMIT 400");
        $q->execute([mb_strtolower($name), ...$kinds]);
        $rows = $q->fetchAll(PDO::FETCH_ASSOC);

        $fam = self::FAMILY[self::langOf($from)] ?? '';
        foreach ($rows as &$r) {
            $s = 0;
            if ($r['name'] === $name) $s += 6;
            elseif ($r['lang'] !== 'php') $s -= 6;                      // only PHP names ignore case
            if ($fam !== '' && $r['lang'] === $fam) $s += 10;
            if ($r['path'] === $from) $s += 4;
            if ($pref !== '' && $r['kind'] === $pref) $s += 3;
            if ($pref === 'class' && in_array($r['kind'], ['class', 'interface', 'trait', 'enum', 'struct', 'type'], true)) $s += 3;
            if ($pref === 'function' && $r['kind'] === 'function') $s += 2;
            if ($r['doc'] !== null && $r['doc'] !== '') $s += 1;
            // ".name {" itself before ".parent .name:hover {"
            if ($r['kind'] === 'selector' && preg_match('/^\.' . preg_quote($r['name'], '/') . ' \{/', (string)$r['sig'])) $s += 3;
            if (str_contains($r['path'], 'vendor/') || str_contains($r['path'], '/tests/') || str_contains($r['path'], '/test/')) $s -= 2;
            if (str_contains($r['path'], 'node_modules/')) $s -= 3;
            $r['score'] = $s;
            $r['line'] = (int)$r['line'];
            $r['col'] = (int)$r['col'];
        }
        unset($r);
        usort($rows, fn($a, $b) => $b['score'] <=> $a['score'] ?: strcmp($a['path'], $b['path']) ?: $a['line'] <=> $b['line']);
        // a family that matches beats ones that don't (PHP code → hide the JS function of the same name)
        if ($fam !== '' && $kind === 'code' && array_filter($rows, fn($r) => $r['lang'] === $fam)) {
            $rows = array_values(array_filter($rows, fn($r) => $r['lang'] === $fam));
        }
        $rows = array_slice($rows, 0, 80);

        if (!$rows && $kind === 'code' && ($fam === 'php' || $fam === '')) {
            $b = self::phpBuiltin($name, $pref);
            if ($b) $rows[] = $b;
        }
        return $rows;
    }

    /** "Go to symbol": names that start with (then contain) $q. */
    public function search(string $q, int $limit = 80): array
    {
        $q = trim($q);
        if ($q === '') return [];
        $lq = mb_strtolower(ltrim($q, '.$'));
        $like = str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $lq);
        $s = $this->db()->prepare("SELECT s.name, s.kind, s.lang, f.path, s.line, s.col, s.sig, s.scope FROM syms s JOIN files f ON f.id = s.fid
            WHERE s.lname LIKE ? ESCAPE '\\' AND s.kind != 'selector'
            ORDER BY (s.lname = ?) DESC, (substr(s.lname, 1, ?) = ?) DESC, length(s.name), f.path LIMIT ?");
        $s->execute(['%' . $like . '%', $lq, mb_strlen($lq), $lq, $limit]);
        $rows = $s->fetchAll(PDO::FETCH_ASSOC);
        foreach ($rows as &$r) { $r['line'] = (int)$r['line']; $r['col'] = (int)$r['col']; }
        return $rows;
    }

    /** PHP's own functions and classes: signature from Reflection, docs on php.net. */
    private static function phpBuiltin(string $name, string $pref): ?array
    {
        if (!preg_match('/^[A-Za-z_]\w*$/', $name)) return null;
        try {
            if ($pref !== 'class' && function_exists($name)) {
                $f = new ReflectionFunction($name);
                if (!$f->isInternal()) return null;
                $params = array_map(static function (ReflectionParameter $p) {
                    $t = $p->getType();
                    $s = ($t ? $t . ' ' : '') . ($p->isVariadic() ? '...' : '') . ($p->isPassedByReference() ? '&' : '') . '$' . $p->getName();
                    if ($p->isOptional() && !$p->isVariadic()) {
                        try { $s .= ' = ' . ($p->isDefaultValueAvailable() ? var_export($p->getDefaultValue(), true) : '?'); } catch (Throwable) {}
                    }
                    return $s;
                }, $f->getParameters());
                $ret = $f->getReturnType();
                return ['name' => $f->getName(), 'kind' => 'function', 'lang' => 'php', 'path' => '', 'line' => 0, 'col' => 0,
                    'sig' => 'function ' . $f->getName() . '(' . implode(', ', $params) . ')' . ($ret ? ': ' . $ret : ''),
                    'doc' => 'Built into PHP (' . ($f->getExtensionName() ?: 'core') . ').', 'scope' => '', 'builtin' => true,
                    'url' => 'https://www.php.net/manual/en/function.' . str_replace('_', '-', strtolower($f->getName())) . '.php'];
            }
            if (class_exists($name) || interface_exists($name)) {
                $c = new ReflectionClass($name);
                if (!$c->isInternal()) return null;
                return ['name' => $c->getName(), 'kind' => $c->isInterface() ? 'interface' : 'class', 'lang' => 'php', 'path' => '', 'line' => 0, 'col' => 0,
                    'sig' => ($c->isInterface() ? 'interface ' : 'class ') . $c->getName()
                        . (($p = $c->getParentClass()) ? ' extends ' . $p->getName() : ''),
                    'doc' => 'Built into PHP (' . ($c->getExtensionName() ?: 'core') . ').', 'scope' => '', 'builtin' => true,
                    'url' => 'https://www.php.net/manual/en/class.' . strtolower($c->getName()) . '.php'];
            }
        } catch (Throwable) {}
        return null;
    }
}
