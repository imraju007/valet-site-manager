<?php
declare(strict_types=1);
header('Content-Type: application/json; charset=utf-8');

require_once __DIR__ . '/app.php';

$root = SITES_ROOT;
$db   = new Database(DB_FILE);

const JSON_FLAGS = JSON_INVALID_UTF8_SUBSTITUTE | JSON_UNESCAPED_SLASHES | JSON_PARTIAL_OUTPUT_ON_ERROR;

function ok(array $extra = []): never {
    echo json_encode(['ok' => true, ...$extra], JSON_FLAGS);
    exit;
}

function fail(string $msg, int $code = 400): never {
    http_response_code($code);
    echo json_encode(['ok' => false, 'error' => $msg], JSON_FLAGS);
    exit;
}

// Any uncaught error (corrupt db.json, TypeError, …) still answers in JSON.
set_exception_handler(static function (Throwable $e): void {
    fail($e->getMessage() ?: get_class($e), 500);
});

$action = trim((string)($_REQUEST['action'] ?? ''));
$body   = [];
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $decoded = json_decode((string)file_get_contents('php://input'), true);
    $body    = is_array($decoded) ? $decoded : $_POST;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    if (session_status() === PHP_SESSION_NONE) session_start();
    $tok = (string)($_SERVER['HTTP_X_CSRF_TOKEN'] ?? ($body['_csrf'] ?? ''));
    if (!isset($_SESSION['csrf']) || !hash_equals($_SESSION['csrf'], $tok)) {
        fail('Invalid CSRF token', 403);
    }
}

/** String field from the POST body (never an array). */
$str = static fn(string $k, string $default = ''): string =>
    is_scalar($body[$k] ?? null) ? trim((string)$body[$k]) : $default;

// ── File explorer (fm_*) ──────────────────────────────────────────────────
// Reads are GET; anything that changes a file is POST (so it needs the CSRF
// token above). Paths are relative to the site folder — see FileManager.
if (str_starts_with($action, 'fm_')) {
    $isPost = $_SERVER['REQUEST_METHOD'] === 'POST';
    $site   = $isPost ? $str('site') : (string)($_GET['site'] ?? '');
    $sitePath = SiteScanner::sitePath($site, $root);
    if (!$sitePath) fail('Invalid site', 404);

    $fm  = new FileManager($sitePath, $site);
    $get = static fn(string $k): string => is_scalar($_GET[$k] ?? null) ? (string)$_GET[$k] : '';
    $raw = static fn(string $k): string => is_scalar($body[$k] ?? null) ? (string)$body[$k] : '';

    // fm_index only writes the code index cache (Storage/), never the site
    $reads = ['fm_info', 'fm_list', 'fm_read', 'fm_raw', 'fm_download', 'fm_find', 'fm_grep', 'fm_index', 'fm_sym', 'fm_sym_search'];
    if (!$isPost && !in_array($action, $reads, true)) fail('POST required', 405);

    try {
        switch ($action) {
            case 'fm_info':     ok(['root' => $sitePath, 'upload_max' => FileManager::uploadLimit(), 'max_edit' => FileManager::MAX_EDIT]);
            case 'fm_list':     ok($fm->listDir($get('path')));
            case 'fm_read':     ok($fm->read($get('path')));
            case 'fm_find':     ok($fm->find($get('q')));
            case 'fm_grep':     ok($fm->grep($get('q'), $get('case') === '1', $get('word') === '1', $get('regex') === '1', $get('include')));
            case 'fm_raw':      $fm->sendRaw($get('path'));
            case 'fm_download': $fm->sendDownload($get('path'));

            // Code navigation (⌘-click, hover docs, Go to symbol) — SymbolIndex
            case 'fm_index':
            case 'fm_sym':
            case 'fm_sym_search':
                try {
                    $ix = new SymbolIndex($sitePath, $site);
                    if ($action === 'fm_index') ok($ix->refresh(4.0, $get('force') === '1'));
                    if ($action === 'fm_sym_search') ok(['items' => $ix->search($get('q'))]);
                    ok(['items' => $ix->lookup($get('name'), $get('kind') ?: 'code', $get('pref'), FileManager::rel($get('from')))]);
                } catch (PDOException $e) {
                    fail('Code index error: ' . $e->getMessage());
                }

            case 'fm_save':
                $saved = $fm->save($raw('path'), $raw('content'), $raw('hash'), !empty($body['force']), $platform);
                if (empty($saved['conflict'])) {
                    try { (new SymbolIndex($sitePath, $site))->updateFile($raw('path')); } catch (Throwable) {}   // keep navigation current
                }
                ok($saved);
            case 'fm_lint':     ok(['error' => $fm->lint($raw('content'), $platform)]);
            case 'fm_create':   ok($fm->create($raw('dir'), $raw('name'), ($body['type'] ?? '') === 'folder'));
            case 'fm_move':     ok($fm->move($raw('from'), $raw('to')));
            case 'fm_copy':     ok($fm->copy($raw('from'), $raw('dir')));
            case 'fm_delete':   ok($fm->delete($raw('path')));
            case 'fm_restore':  ok($fm->restore($raw('id')));
            case 'fm_chmod':    ok($fm->chmod($raw('path'), $raw('mode')));
            case 'fm_exists':   ok(['existing' => $fm->existingOf($raw('dir'), (array)($body['paths'] ?? []))]);
            case 'fm_upload':
                if (!isset($_FILES['file']) || !is_array($_FILES['file'])) {
                    fail('No file received — it may be larger than PHP allows (' . ini_get('post_max_size') . ')');
                }
                ok($fm->upload($raw('dir'), $raw('relpath'), $_FILES['file'], !empty($body['overwrite'])));
        }
    } catch (FmError $e) {
        fail($e->getMessage());
    }
    fail('Unknown action');
}

switch ($action) {

    // ── Status bar: are the local services answering? ─────────────────────
    case 'services_status': {
        $port = static function (int $p): bool {
            $s = @fsockopen('127.0.0.1', $p, $errno, $errstr, 0.4);
            if (!$s) return false;
            fclose($s);
            return true;
        };
        // This request itself is served by nginx + PHP-FPM, so those are up;
        // the database is the one that is often stopped.
        ok([
            'web'   => $port(80),
            'php'   => PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION,
            'mysql' => $port(3306),
        ]);
    }

    // ── Sudo pre-flight check ─────────────────────────────────────────────
    case 'check_sudo': {
        ok(['needs_password' => $platform->needsSudoPassword()]);
    }

    // ── Inline command runner ─────────────────────────────────────────────
    case 'run_cmd': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $path = SiteScanner::sitePath($body['site'] ?? '', $root);
        if (!$path) fail('Invalid site', 404);
        $cmd = trim($body['cmd'] ?? '');
        if ($cmd === '' || strlen($cmd) > 2000) fail('Invalid command');
        [$output, $code] = $platform->exec($cmd, $path);
        ok(['output' => $output, 'exit_code' => $code]);
    }

    // ── Editor terminal: background jobs with live output (TermJob) ───────
    case 'term_start':
    case 'term_poll':
    case 'term_stop':
    case 'term_cd':
    case 'term_list': {
        $isGet = in_array($action, ['term_poll', 'term_list'], true);
        if (!$isGet && $_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $in   = $isGet ? $_GET : $body;
        $site = is_scalar($in['site'] ?? null) ? (string)$in['site'] : '';
        $path = SiteScanner::sitePath($site, $root);
        if (!$path) fail('Invalid site', 404);
        $s = static fn(string $k): string => is_scalar($in[$k] ?? null) ? (string)$in[$k] : '';
        try {
            switch ($action) {
                case 'term_start': ok(['job' => TermJob::start($site, $path, $s('cwd'), $s('cmd'))]);
                case 'term_poll':  ok(TermJob::poll($site, $s('id'), (int)$s('offset')));
                case 'term_stop':  TermJob::stop($site, $s('id')); ok();
                case 'term_cd':    ok(['cwd' => TermJob::cd($path, $s('cwd'), $s('to'))]);
                case 'term_list':  ok(['jobs' => TermJob::running($site), 'supported' => TermJob::supported()] + TermJob::who());
            }
        } catch (TermJobError $e) {
            fail($e->getMessage());
        }
    }

    // ── Editor status bar: Git branch switcher (GitRepo) ──────────────────
    case 'git_status':
    case 'git_switch':
    case 'git_new':
    case 'git_fetch':
    case 'git_log':
    case 'git_show':
    case 'git_diff': {
        $isGet = in_array($action, ['git_status', 'git_log', 'git_show', 'git_diff'], true);
        if (!$isGet && $_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $in   = $isGet ? $_GET : $body;
        $site = is_scalar($in['site'] ?? null) ? (string)$in['site'] : '';
        $path = SiteScanner::sitePath($site, $root);
        if (!$path) fail('Invalid site', 404);
        $s = static fn(string $k): string => is_scalar($in[$k] ?? null) ? (string)$in[$k] : '';
        try {
            switch ($action) {
                case 'git_status': ok(GitRepo::status($path, $s('cwd')));
                case 'git_switch': ok(['msg' => GitRepo::switchTo($path, $s('repo'), $s('branch'), $s('remote') === '1')]);
                case 'git_new':    ok(['msg' => GitRepo::create($path, $s('repo'), $s('name'), $s('from'))]);
                case 'git_fetch':  ok(['msg' => GitRepo::fetch($path, $s('repo'))]);
                case 'git_log':    ok(GitRepo::log($path, $s('repo'), [
                    'skip' => (int)$s('skip'), 'limit' => (int)($s('limit') ?: 200), 'q' => $s('q'), 'regex' => $s('regex') === '1',
                    'case' => $s('case') === '1', 'author' => $s('author'), 'since' => (int)$s('since'), 'path' => $s('path'),
                    'refs' => json_decode($s('refs') ?: '[]', true) ?: [],
                ]));
                case 'git_show':   ok(GitRepo::show($path, $s('repo'), $s('hash')));
                case 'git_diff':   ok(GitRepo::diff($path, $s('repo'), $s('hash'), $s('path')));
            }
        } catch (GitError | TermJobError | FmError $e) {
            fail($e->getMessage());
        }
    }

    // ── Open URL in browser ───────────────────────────────────────────────
    case 'open_browser': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $url = filter_var($body['url'] ?? '', FILTER_VALIDATE_URL);
        if (!$url) fail('Invalid URL');
        $app = preg_replace('/[^a-z]/i', '', strtolower($body['app'] ?? ''));
        $platform->openInBrowser($url, $app);
        ok();
    }

    // ── Debug log viewer ─────────────────────────────────────────────────
    case 'debug_log': {
        $path = SiteScanner::sitePath($_GET['site'] ?? '', $root);
        if (!$path) fail('Invalid site', 404);
        $log = $path . '/wp-content/debug.log';
        if (!file_exists($log)) ok(['exists' => false, 'content' => '', 'bytes' => 0, 'total_lines' => 0]);
        $bytes = (int)filesize($log);
        // Tail without loading the whole file — debug.log can be gigabytes.
        [$content, $total] = Fs::tail($log, 300);
        ok(['exists' => true, 'content' => $content, 'bytes' => $bytes, 'total_lines' => $total]);
    }

    case 'clear_log': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $path = SiteScanner::sitePath($body['site'] ?? '', $root);
        if (!$path) fail('Invalid site', 404);
        $log = $path . '/wp-content/debug.log';
        if (file_exists($log)) file_put_contents($log, '');
        ok();
    }

    // ── Batch log size poll ───────────────────────────────────────────────
    case 'log_sizes': {
        $names = array_filter(array_map('trim', explode(',', $_GET['sites'] ?? '')));
        $sizes = [];
        foreach ($names as $name) {
            $path = SiteScanner::sitePath($name, $root);
            if (!$path) continue;
            $log = $path . '/wp-content/debug.log';
            $sizes[$name] = file_exists($log) ? (int)filesize($log) : 0;
        }
        ok(['sizes' => $sizes]);
    }

    // ── Debug toggle ─────────────────────────────────────────────────────
    case 'debug_status': {
        $path = SiteScanner::sitePath($_GET['site'] ?? '', $root);
        if (!$path) fail('Invalid site', 404);
        [$out, $code] = $platform->exec('wp config get WP_DEBUG_LOG', $path);
        $val = strtolower(trim($out));
        // WP_DEBUG_LOG may also hold a custom log path (a string) → enabled.
        $enabled = $code === 0 && !in_array($val, ['', '0', 'false', 'null'], true);
        ok(['enabled' => $enabled]);
    }

    case 'toggle_debug': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $path   = SiteScanner::sitePath($body['site'] ?? '', $root);
        if (!$path) fail('Invalid site', 404);
        $enable = filter_var($body['enable'] ?? false, FILTER_VALIDATE_BOOLEAN);
        $flag   = $enable ? 'true' : 'false';
        $steps  = [];
        $allOk  = true;
        // Turning debug off turns WP_DEBUG off too — otherwise notices keep
        // printing on the front end after "disable".
        $cmds = [
            "Set WP_DEBUG {$flag}"     => "wp config set WP_DEBUG {$flag} --raw --type=constant",
            "Set WP_DEBUG_LOG {$flag}" => "wp config set WP_DEBUG_LOG {$flag} --raw --type=constant",
        ];
        if ($enable) {
            // Log to the file without printing notices into pages.
            $cmds['Set WP_DEBUG_DISPLAY false'] = 'wp config set WP_DEBUG_DISPLAY false --raw --type=constant';
        }
        foreach ($cmds as $label => $cmd) {
            [$out, $c] = $platform->exec($cmd, $path);
            $steps[] = ['label' => $label, 'ok' => $c === 0, 'cmd' => $cmd, 'output' => trim($out)];
            $allOk = $allOk && $c === 0;
        }
        if (!$allOk) {
            http_response_code(500);
            echo json_encode(['ok' => false, 'error' => 'Could not update wp-config.php', 'steps' => $steps], JSON_FLAGS);
            exit;
        }
        ok(['enabled' => $enable, 'steps' => $steps]);
    }

    // ── Terminal launchers ────────────────────────────────────────────────
    case 'open_terminal': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $path = SiteScanner::sitePath($body['site'] ?? '', $root);
        if (!$path) fail('Invalid site', 404);
        $platform->openTerminal($path);
        ok();
    }

    case 'open_wpcli': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $path = SiteScanner::sitePath($body['site'] ?? '', $root);
        if (!$path) fail('Invalid site', 404);
        $platform->openWpCli($path);
        ok();
    }

    // ── Clean database ────────────────────────────────────────────────────
    case 'clean_db': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $path = SiteScanner::sitePath($body['site'] ?? '', $root);
        if (!$path) fail('Invalid site', 404);
        $results = [];

        [$msg, $c] = $platform->exec('wp cache flush', $path);
        $results[] = ['label' => 'Flush object cache', 'ok' => $c === 0, 'cmd' => 'wp cache flush', 'msg' => trim($msg)];

        [$msg, $c] = $platform->exec('wp transient delete --all', $path);
        $results[] = ['label' => 'Delete transients', 'ok' => $c === 0, 'cmd' => 'wp transient delete --all', 'msg' => trim($msg)];

        [$ids_str] = $platform->exec('wp post list --post_type=revision --format=ids', $path);
        $ids = trim($ids_str);
        if ($ids !== '' && preg_match('/^\d[\d\s]*$/', $ids)) {
            $count = count(explode(' ', trim($ids)));
            $delCmd = "wp post delete {$ids} --force";
            [$msg, $c] = $platform->exec($delCmd, $path);
            $results[] = ['label' => "Delete {$count} revision(s)", 'ok' => $c === 0, 'cmd' => $delCmd, 'msg' => trim($msg)];
        } else {
            $results[] = ['label' => 'Post revisions', 'ok' => true, 'cmd' => 'wp post list --post_type=revision --format=ids', 'msg' => 'No revisions found'];
        }

        ok(['results' => $results]);
    }

    // ── Tasks CRUD ────────────────────────────────────────────────────────
    case 'get_tasks': {
        $site = preg_replace('/[^a-z0-9_-]/i', '', $_GET['site'] ?? '');
        if ($site === '') fail('Site required');
        ok(['tasks' => $db->getTasks($site)]);
    }

    case 'save_task': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $site = preg_replace('/[^a-z0-9_-]/i', '', $body['site'] ?? '');
        $task = $body['task'] ?? null;
        if ($site === '' || !is_array($task)) fail('Invalid payload');
        try {
            $saved = $db->saveTask($site, $task);
        } catch (RuntimeException $e) {
            fail($e->getMessage(), 404);
        }
        ok(['task' => $saved]);
    }

    case 'delete_task': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $site = preg_replace('/[^a-z0-9_-]/i', '', $body['site'] ?? '');
        $tid  = $body['task_id'] ?? '';
        if ($site === '' || $tid === '') fail('Invalid payload');
        $db->deleteTask($site, $tid);
        ok();
    }

    // ── Delete site ───────────────────────────────────────────────────────
    case 'delete_site': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $siteName = $str('site');
        $path     = SiteScanner::sitePath($siteName, $root);
        if (!$path) fail('Invalid site', 404);
        $steps    = [];
        $sudoPass = $str('sudo_pass');

        // Drop the WordPress database first. If that fails for any reason
        // other than "already gone", stop: deleting wp-config.php would
        // orphan the database with no record of its name.
        if (file_exists($path . '/wp-config.php')) {
            [$dbOut, $dbCode] = $platform->exec('wp db drop --yes', $path);
            $gone = $dbCode !== 0 && preg_match("/Unknown database|doesn't exist|database exists/i", $dbOut);
            $steps[] = ['label' => 'Drop database', 'ok' => $dbCode === 0 || $gone, 'cmd' => 'wp db drop --yes', 'output' => trim($dbOut)];
            if ($dbCode !== 0 && !$gone) {
                ok(['ok' => false, 'error' => 'Could not drop the database — site files were left untouched.', 'steps' => $steps]);
            }
        }

        // Valet/Herd unlink — only for linked sites; parked ones vanish with the folder.
        $linked = array_key_exists($siteName, SiteScanner::valetSites());
        if ($linked) {
            $unlinkCmd = $platform->valetBin() . ' unlink ' . escapeshellarg($siteName);
            [$uOut, $uCode] = $platform->exec($unlinkCmd, $path, $sudoPass);
            $steps[] = ['label' => 'Unlink', 'ok' => $uCode === 0, 'cmd' => $unlinkCmd, 'output' => trim($uOut)];
        } else {
            $steps[] = ['label' => 'Unlink', 'ok' => true, 'cmd' => 'skipped — site is served from a parked directory', 'output' => ''];
        }

        // Remove files. Symlinks inside the site are removed as links; their
        // targets (e.g. a plugin repo linked into wp-content/plugins) survive.
        $removed = Fs::remove($path);
        $steps[] = ['label' => 'Remove site files', 'ok' => $removed, 'cmd' => "rm -rf {$path}", 'output' => $removed ? '' : 'Some files could not be removed (permissions?)'];

        $db->unarchiveSite($siteName);
        ok(['ok' => $removed, 'steps' => $steps] + ($removed ? [] : ['error' => 'Some files could not be removed']));
    }

    // ── Create site ───────────────────────────────────────────────────────
    case 'create_site': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $name      = preg_replace('/[^a-z0-9-]/', '', strtolower($body['name'] ?? ''));
        $type      = in_array($body['type'] ?? '', ['wordpress','static']) ? $body['type'] : 'wordpress';
        $parentDir = trim($body['parent_dir'] ?? $root);
        $plugins   = array_filter(array_map('trim', explode("\n", $body['plugins'] ?? '')));
        $themes    = array_filter(array_map('trim', explode("\n", $body['themes']  ?? '')));
        $structure = trim($body['structure'] ?? '');

        // Fall back to saved new_site_default when fields are left empty
        $nsd = $db->getSettings()['new_site_default'] ?? [];
        if (empty($plugins) && !empty($nsd['plugins']))            $plugins   = (array)$nsd['plugins'];
        if (empty($themes)  && !empty($nsd['themes']))             $themes    = (array)$nsd['themes'];
        if ($structure === '' && !empty($nsd['folder_structure'])) $structure = json_encode($nsd['folder_structure']);
        if (($body['parent_dir'] ?? '') === '') {
            $savedDir = $type === 'wordpress'
                ? trim($nsd['wp_parent_dir']     ?? '')
                : trim($nsd['static_parent_dir'] ?? '');
            if ($savedDir !== '' && is_dir($savedDir)) $parentDir = $savedDir;
        }

        if ($name === '' || strlen($name) > 60) fail('Invalid site name');
        $parentDir = realpath($parentDir) ?: $root;
        $sitePath  = $parentDir . DIRECTORY_SEPARATOR . $name;

        if (is_dir($sitePath)) fail('Site already exists', 409);
        // A same-named site elsewhere (another parked dir or a link) would
        // collide on the same .test host name.
        if (SiteScanner::sitePath($name, $root) !== false) fail("A site called {$name} already exists", 409);

        $sudoPass = $str('sudo_pass');
        $isParked = is_parked_dir($platform, $parentDir);

        $steps = [];
        $step  = function(string $label, bool $ok, string $cmd = '', string $out = '') use (&$steps): void {
            $steps[] = ['label' => $label, 'ok' => $ok, 'cmd' => $cmd, 'output' => trim($out)];
        };

        // Undo a half-finished create so the same name can simply be retried.
        $dbCreated = false;
        $rollback  = function (string $error) use (&$steps, &$dbCreated, $platform, $sitePath, $step): never {
            if ($dbCreated) {
                [$o, $c] = $platform->exec('wp db drop --yes', $sitePath);
                $step('Rollback: drop database', $c === 0, 'wp db drop --yes', $o);
            }
            $removed = Fs::remove($sitePath);
            $step('Rollback: remove folder', $removed, "rm -rf {$sitePath}");
            ok(['ok' => false, 'error' => $error, 'steps' => $steps]);
        };

        if (!@mkdir($sitePath, 0755, true)) {
            $step('Create directory', false, "mkdir -p {$sitePath}", 'mkdir failed');
            ok(['ok' => false, 'error' => 'mkdir failed', 'steps' => $steps]);
        }
        $step('Create directory', true, "mkdir -p {$sitePath}");

        if ($type === 'static') {
            // Build folder structure from JSON or default
            if ($structure !== '') {
                $tree = json_decode($structure, true);
                if (!is_array($tree)) {
                    $step('Parse folder structure', false, '', 'Invalid JSON');
                    $rollback('Invalid JSON structure');
                }
                function build_tree(string $base, array $tree): void {
                    foreach ($tree as $itemName => $val) {
                        // Names only — no "../" escaping out of the new site.
                        $itemName = basename(str_replace('\\', '/', (string)$itemName));
                        if ($itemName === '' || $itemName === '.' || $itemName === '..') continue;
                        $p = $base . DIRECTORY_SEPARATOR . $itemName;
                        if (is_array($val)) { @mkdir($p, 0755, true); build_tree($p, $val); }
                        else { @file_put_contents($p, ''); }
                    }
                }
                build_tree($sitePath, $tree);
                $step('Create folder structure', true, 'mkdir (from JSON)');
            } else {
                $siteName = ucwords(str_replace('-', ' ', $name));
                file_put_contents($sitePath . '/index.php', "<?php\necho 'Hello, {$siteName}!';\n");
                $step('Create index.php', true, "echo '<?php …' > index.php");
            }
            // Link (only needed when parent is not a parked directory)
            if ($isParked) {
                $step('Link', true, 'skipped — parent directory is parked', '');
            } else {
                $vlinkCmd = $platform->valetBin() . ' link ' . escapeshellarg($name);
                [$out, $code] = $platform->exec($vlinkCmd, $sitePath, $sudoPass);
                $step('Link', $code === 0, $vlinkCmd, trim($out));
            }
            ok(['ok' => true, 'steps' => $steps, 'url' => 'http://' . $name . '.test']);
        }

        // WordPress flow — read credential/DB defaults from settings
        $sDb        = $db->getSettings();
        $wa         = $sDb['wp_admin_config'] ?? [];
        $dc         = $sDb['db_config']       ?? [];
        $adminUser  = trim($wa['user']     ?? '') ?: 'admin';
        $adminPass  = trim($wa['password'] ?? '') ?: 'admin';
        $adminEmail = trim($wa['email']    ?? '');
        $adminEmail = $adminEmail !== ''
            ? str_replace('{sitename}', $name, $adminEmail)
            : 'admin@' . $name . '.test';
        $dbHost     = trim($dc['host']     ?? '') ?: '127.0.0.1';
        $dbUser     = trim($dc['user']     ?? '') ?: 'root';
        $dbPass     = trim($dc['password'] ?? '');

        $dbName = str_replace('-', '_', $name);
        $url    = 'http://' . $name . '.test';

        // Never adopt (and later drop on delete) a database that belongs to someone else.
        if (db_exists($platform, $dbName, $dbHost, $dbUser, $dbPass)) {
            $step('Check database name', false, "SHOW DATABASES LIKE '{$dbName}'", "Database {$dbName} already exists");
            $rollback("Database {$dbName} already exists — pick another site name or drop that database first");
        }

        [$out, $code] = $platform->exec('wp core download', $sitePath);
        $step('Download WordPress', $code === 0, 'wp core download', $out);
        if ($code !== 0) $rollback('Core download failed');

        $cfgCmd = sprintf(
            'wp config create --dbname=%s --dbuser=%s --dbpass=%s --dbhost=%s --skip-check',
            escapeshellarg($dbName), escapeshellarg($dbUser),
            escapeshellarg($dbPass), escapeshellarg($dbHost)
        );
        [$out, $code] = $platform->exec($cfgCmd, $sitePath);
        $step('Create wp-config.php', $code === 0, 'wp config create --dbname=' . $dbName . ' …', $out);
        if ($code !== 0) $rollback('Config failed');

        [$out, $code] = $platform->exec('wp db create', $sitePath);
        $step('Create database', $code === 0, 'wp db create', $out);
        if ($code !== 0) $rollback('DB creation failed');
        $dbCreated = true;

        $installCmd = sprintf(
            'wp core install --url=%s --title=%s --admin_user=%s --admin_password=%s --admin_email=%s --skip-email',
            escapeshellarg($url), escapeshellarg(ucwords(str_replace('-',' ',$name))),
            escapeshellarg($adminUser), escapeshellarg($adminPass), escapeshellarg($adminEmail)
        );
        [$out, $code] = $platform->exec($installCmd, $sitePath);
        $step('Install WordPress', $code === 0, 'wp core install --url=' . $url . ' …', $out);
        if ($code !== 0) $rollback('Install failed');

        foreach ($plugins as $plugin) {
            $pCmd = 'wp plugin install ' . escapeshellarg($plugin) . ' --activate';
            [$out, $code] = $platform->exec($pCmd, $sitePath);
            $step('Plugin: ' . basename($plugin), $code === 0, $pCmd, trim($out));
        }
        foreach ($themes as $theme) {
            $tCmd = 'wp theme install ' . escapeshellarg($theme);
            [$out, $code] = $platform->exec($tCmd, $sitePath);
            $step('Theme: ' . basename($theme), $code === 0, $tCmd, trim($out));
        }

        // Link (only needed when parent is not a parked directory)
        if ($isParked) {
            $step('Link', true, 'skipped — parent directory is parked', '');
        } else {
            $vlinkCmd2 = $platform->valetBin() . ' link ' . escapeshellarg($name);
            [$out, $code] = $platform->exec($vlinkCmd2, $sitePath, $sudoPass);
            $step('Link', $code === 0, $vlinkCmd2, trim($out));
        }

        ok(['ok' => true, 'steps' => $steps, 'url' => $url, 'admin_url' => APP_URL . '/auto-login.php?site=' . rawurlencode($name)]);
    }

    // ── Open in file browser (Finder / Explorer) ─────────────────────────
    case 'open_finder': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $path = SiteScanner::sitePath($body['site'] ?? '', $root);
        if (!$path) fail('Invalid site', 404);
        $platform->openExplorer($path);
        ok();
    }

    // ── Settings ──────────────────────────────────────────────────────────
    case 'get_settings': {
        ok(['settings' => $db->getSettings()]);
    }

    case 'save_settings': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $section = trim($body['section'] ?? '');
        $data    = $body['data'] ?? null;
        if ($section === '' || !is_array($data)) fail('Invalid payload');
        try {
            $db->saveSettings($section, $data);
        } catch (InvalidArgumentException $e) {
            fail($e->getMessage());
        }
        ok();
    }

    // ── Native folder picker ──────────────────────────────────────────────
    case 'pick_path': {
        $type = ($_REQUEST['type'] ?? 'folder') === 'file' ? 'file' : 'folder';

        if ($type === 'file') {
            // Comma-separated extension whitelist for the dialog; '*' = any file
            $extRaw = trim((string)($_REQUEST['ext'] ?? 'zip'));
            $exts   = [];
            if ($extRaw !== '' && $extRaw !== '*') {
                foreach (explode(',', $extRaw) as $e) {
                    $e = preg_replace('/[^a-z0-9]/', '', strtolower(trim($e)));
                    if ($e !== '') $exts[] = $e;
                }
            }
            $paths = $platform->pickFiles($exts);
            if (!$paths) ok(['path' => null, 'paths' => [], 'cancelled' => true]);
            ok(['path' => $paths[0], 'paths' => $paths]);
        }

        $result = $platform->pickFolder();
        if ($result === null) ok(['path' => null, 'paths' => [], 'cancelled' => true]);
        ok(['path' => $result, 'paths' => [$result]]);
    }

    case 'toggle_ssl': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        set_time_limit(0);
        $name     = $str('name');
        $secure   = filter_var($body['secure'] ?? false, FILTER_VALIDATE_BOOLEAN);
        $sudoPass = $str('sudo_pass');
        if (SiteScanner::sitePath($name, $root) === false) fail('Invalid site', 404);
        $verb = $secure ? 'secure' : 'unsecure';
        $cmd  = $platform->valetBin() . ' ' . $verb . ' ' . escapeshellarg($name);
        [$out, $code] = $platform->exec($cmd, APP_DIR, $sudoPass);
        // On macOS, valet/herd secure restarts PHP-FPM — if we get here it completed before restart
        if ($code !== 0) fail($out ?: ($secure ? 'secure failed' : 'unsecure failed'));
        ok(['output' => $out]);
    }

    case 'toggle_archive': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $name    = preg_replace('/[^a-z0-9_-]/i', '', $str('name'));
        // filter_var: the string "false" must mean false, not (bool)"false" === true.
        $archive = filter_var($body['archive'] ?? true, FILTER_VALIDATE_BOOLEAN);
        if ($name === '') fail('Missing name');
        if ($archive) $db->archiveSite($name);
        else          $db->unarchiveSite($name);
        ok();
    }

    // ── Site Notes ────────────────────────────────────────────────────────
    case 'save_note': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $site = preg_replace('/[^a-z0-9_-]/i', '', $body['site'] ?? '');
        if ($site === '') fail('Site required');
        $text = mb_substr($str('text'), 0, 2000);
        $db->saveNote($site, $text);
        ok(['text' => $text]);
    }

    case 'get_note': {
        $site = preg_replace('/[^a-z0-9_-]/i', '', $_GET['site'] ?? '');
        if ($site === '') fail('Site required');
        ok(['text' => $db->getNote($site)]);
    }

    // ── Site Info ─────────────────────────────────────────────────────────
    case 'site_info': {
        $path = SiteScanner::sitePath($_GET['site'] ?? '', $root);
        if (!$path) fail('Invalid site', 404);

        [$wpVer]  = $platform->exec('wp core version', $path);
        // The version Valet serves the site with (isolation-aware), not the CLI's.
        $phpVer   = $platform->sitePhp(basename($path))
                 ?? $platform->exec('php -r "echo PHP_MAJOR_VERSION.\'.\'.PHP_MINOR_VERSION;"', $path)[0];
        [$dbSize] = $platform->exec('wp db size --size_format=mb', $path);
        [$theme]  = $platform->exec('wp theme list --status=active --field=name', $path);
        [$blog]   = $platform->exec('wp option get blogname', $path);
        [$plOut]  = $platform->exec('wp plugin list --status=active --field=name', $path);

        $flags = [];
        foreach (['WP_DEBUG','WP_DEBUG_LOG','SCRIPT_DEBUG','SAVEQUERIES','DISALLOW_FILE_EDIT','WP_POST_REVISIONS'] as $flag) {
            [$val, $c] = $platform->exec("wp config get {$flag}", $path);
            $val = trim($val);
            if ($c !== 0) $flags[$flag] = null;
            elseif (in_array(strtolower($val), ['true','1'], true)) $flags[$flag] = true;
            elseif (in_array(strtolower($val), ['false','0'], true)) $flags[$flag] = false;
            else $flags[$flag] = $val;
        }

        ok([
            'wp_version'  => trim($wpVer),
            'php_version' => trim($phpVer),
            'db_size_mb'  => trim($dbSize),
            'theme'       => trim($theme),
            'blogname'    => trim($blog),
            'plugins'     => array_values(array_filter(explode("\n", trim($plOut)))),
            'flags'       => $flags,
        ]);
    }

    case 'set_config_flag': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $path = SiteScanner::sitePath($body['site'] ?? '', $root);
        if (!$path) fail('Invalid site', 404);
        $flag  = preg_replace('/[^A-Z_]/', '', strtoupper($body['flag'] ?? ''));
        $value = $body['value'] ?? null;
        if ($flag === '') fail('Invalid flag');

        $allowed = ['WP_DEBUG','WP_DEBUG_LOG','SCRIPT_DEBUG','SAVEQUERIES','DISALLOW_FILE_EDIT','WP_POST_REVISIONS'];
        if (!in_array($flag, $allowed, true)) fail('Flag not allowed');

        if ($flag === 'WP_POST_REVISIONS' && is_numeric($value) && !is_bool($value)) {
            // A count: 1 must stay 1 (keep one revision), not become true (= unlimited).
            $cmd = 'wp config set WP_POST_REVISIONS ' . max(0, (int)$value) . ' --raw --type=constant';
        } elseif (is_bool($value) || in_array($value, ['true', 'false', 1, 0, '1', '0'], true)) {
            $raw = filter_var($value, FILTER_VALIDATE_BOOLEAN) ? 'true' : 'false';
            $cmd = "wp config set {$flag} {$raw} --raw --type=constant";
        } else {
            $cmd = 'wp config set ' . $flag . ' ' . escapeshellarg((string)$value) . ' --type=constant';
        }
        [$out, $code] = $platform->exec($cmd, $path);
        if ($code !== 0) fail(trim($out) ?: 'Failed to set flag');
        ok();
    }

    // ── Live URL (Cloudflare quick tunnel) ────────────────────────────────
    case 'tunnel_list': {
        ok(['tunnels' => Tunnel::all(), 'installed' => Tunnel::bin() !== '', 'install' => Tunnel::installHint()]);
    }

    case 'tunnel_status': {
        $site = (string)($_GET['site'] ?? '');
        $path = SiteScanner::sitePath($site, $root);
        if (!$path) fail('Invalid site', 404);
        ok(Tunnel::status($site, $path) + ['installed' => Tunnel::bin() !== '', 'install' => Tunnel::installHint()]);
    }

    case 'tunnel_start': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $site = $str('site');
        $e    = SiteScanner::entry($site, $root);
        if (!$e) fail('Invalid site', 404);
        try {
            ok(Tunnel::start($site, $e['path'], (bool)$e['ssl'], $e['type'] === 'wordpress', !empty($body['protect']), Tunnel::siteTld()));
        } catch (TunnelError $err) {
            fail($err->getMessage());
        }
    }

    case 'tunnel_stop': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $site = $str('site');
        $path = SiteScanner::sitePath($site, $root);
        if (!$path) fail('Invalid site', 404);
        Tunnel::stop($site, $path);
        ok();
    }

    // ── PHP Version ───────────────────────────────────────────────────────
    case 'card_meta': {
        // Slower card facts (active theme, DB size, last activity); cached 5 min.
        $site = (string)($_GET['site'] ?? '');
        $path = SiteScanner::sitePath($site, $root);
        if (!$path) fail('Invalid site', 404);
        $type = is_file($path . '/wp-config.php') || is_dir($path . '/wp-includes') ? 'wordpress' : 'static';
        ok(SiteMeta::slow($site, $path, $type, !empty($_GET['fresh'])));
    }

    case 'php_version': {
        $path = SiteScanner::sitePath($_GET['site'] ?? '', $root);
        if (!$path) fail('Invalid site', 404);
        // Isolation-aware: what Valet/Herd actually serves this site with.
        $ver = $platform->sitePhp(basename($path));
        if ($ver === null) {
            [$ver] = $platform->exec('php -r "echo PHP_MAJOR_VERSION.\'.\'.PHP_MINOR_VERSION;"', $path);
        }
        ok(['version' => trim((string)$ver)]);
    }

    case 'available_php': {
        // [ { id: 'default' | 'X.Y', label: '…' }, … ]
        ok(['versions' => $platform->availablePhp()]);
    }

    case 'set_php_version': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $site = $str('site');
        $id   = $str('version');
        if (SiteScanner::sitePath($site, $root) === false) fail('Invalid site', 404);
        $ids = array_column($platform->availablePhp(), 'id');
        if (!in_array($id, $ids, true)) fail('Unknown PHP version');
        $cmd = $platform->phpSwitchCommand($site, $id);
        [$out, $code] = $platform->exec($cmd, APP_DIR, $str('sudo_pass'));
        if ($code !== 0) fail(trim($out) ?: 'Failed to set PHP version');
        ok(['version' => $platform->sitePhp($site) ?? $id]);
    }

    // ── DB Snapshots ──────────────────────────────────────────────────────
    case 'list_snapshots': {
        $site = preg_replace('/[^a-z0-9_-]/i', '', $_GET['site'] ?? '');
        if ($site === '') fail('Site required');
        $snapDir = STORAGE_DIR . '/snapshots/' . $site;
        $snaps   = [];
        if (is_dir($snapDir)) {
            foreach (glob($snapDir . '/*.sql') ?: [] as $f) {
                $snaps[] = [
                    'name'    => basename($f, '.sql'),
                    'size'    => filesize($f),
                    'created' => filemtime($f),
                ];
            }
            usort($snaps, fn($a, $b) => $b['created'] <=> $a['created']);
        }
        ok(['snapshots' => $snaps]);
    }

    case 'create_snapshot': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $path = SiteScanner::sitePath($body['site'] ?? '', $root);
        if (!$path) fail('Invalid site', 404);
        $site    = basename($path);
        $label   = preg_replace('/[^a-z0-9_-]/i', '-', trim($body['name'] ?? ''));
        if ($label === '') $label = 'snap-' . date('YmdHis');
        $snapDir = STORAGE_DIR . '/snapshots/' . $site;
        if (!is_dir($snapDir)) mkdir($snapDir, 0755, true);
        $file    = $snapDir . '/' . $label . '.sql';
        [$out, $code] = db_export($platform, $file, $path);
        if ($code !== 0) { @unlink($file); fail(trim($out) ?: 'Export failed'); }
        ok(['name' => $label, 'size' => filesize($file), 'created' => filemtime($file)]);
    }

    case 'restore_snapshot': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $path = SiteScanner::sitePath($body['site'] ?? '', $root);
        if (!$path) fail('Invalid site', 404);
        $site    = basename($path);
        $name    = preg_replace('/[^a-z0-9_-]/i', '-', trim($body['name'] ?? ''));
        $file    = STORAGE_DIR . '/snapshots/' . $site . '/' . $name . '.sql';
        if (!file_exists($file)) fail('Snapshot not found', 404);
        [$out, $code] = db_import($platform, $file, $path);
        if ($code !== 0) fail(trim($out) ?: 'Import failed');
        ok();
    }

    case 'delete_snapshot': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $site = preg_replace('/[^a-z0-9_-]/i', '', $body['site'] ?? '');
        $name = preg_replace('/[^a-z0-9_-]/i', '-', trim($body['name'] ?? ''));
        if ($site === '' || $name === '') fail('Invalid payload');
        $file = STORAGE_DIR . '/snapshots/' . $site . '/' . $name . '.sql';
        if (file_exists($file)) unlink($file);
        ok();
    }

    // ── Clone Site ────────────────────────────────────────────────────────
    case 'clone_site': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $srcName = $str('source');
        $srcPath = SiteScanner::sitePath($srcName, $root);
        if (!$srcPath) fail('Source site not found', 404);
        $isWp = SiteScanner::detectType($srcPath) === 'wordpress';

        $newName = preg_replace('/[^a-z0-9-]/', '', strtolower($str('name')));
        if ($newName === '' || strlen($newName) > 60) fail('Invalid site name');

        $parentDir = realpath(dirname($srcPath)) ?: $root;
        $dstPath   = $parentDir . DIRECTORY_SEPARATOR . $newName;
        if (is_dir($dstPath) || SiteScanner::sitePath($newName, $root) !== false) {
            fail('A site with that name already exists', 409);
        }

        $sudoPass = $str('sudo_pass');
        $dstUrl   = 'http://' . $newName . '.test';

        $steps = [];
        $step  = function(string $label, bool $ok, string $cmd = '', string $out = '') use (&$steps): void {
            $steps[] = ['label' => $label, 'ok' => $ok, 'cmd' => $cmd, 'output' => trim($out)];
        };

        $dbCreated = false;
        $tmpDump   = '';
        $rollback  = function (string $error) use (&$steps, &$dbCreated, &$tmpDump, $platform, $dstPath, $step): never {
            if ($tmpDump !== '') @unlink($tmpDump);
            if ($dbCreated) {
                [$o, $c] = $platform->exec('wp db drop --yes', $dstPath);
                $step('Rollback: drop clone database', $c === 0, 'wp db drop --yes', $o);
            }
            $removed = Fs::remove($dstPath);
            $step('Rollback: remove clone folder', $removed, "rm -rf {$dstPath}");
            ok(['ok' => false, 'error' => $error, 'steps' => $steps]);
        };

        // Copy files — symlinks are recreated, never followed.
        $copied = Fs::copy($srcPath, $dstPath);
        $step('Copy files', $copied, "cp -R {$srcPath} {$dstPath}", $copied ? '' : 'Some files could not be copied');
        if (!$copied) $rollback('Copying files failed');

        if ($isWp) {
            // Point the clone at its own database — through WP-CLI, and then
            // VERIFIED. If this were to silently fail, every later step would
            // run against the SOURCE database.
            $dbName = str_replace('-', '_', $newName);
            [$srcDb]      = $platform->exec('wp config get DB_NAME', $srcPath);
            [$out, $code] = $platform->exec('wp config set DB_NAME ' . escapeshellarg($dbName) . ' --type=constant', $dstPath);
            [$now]        = $platform->exec('wp config get DB_NAME', $dstPath);
            $pointed = $code === 0 && trim($now) === $dbName && trim($now) !== trim($srcDb);
            $step('Point wp-config at ' . $dbName, $pointed, "wp config set DB_NAME {$dbName}", $pointed ? '' : ($out ?: "DB_NAME is still '" . trim($now) . "'"));
            if (!$pointed) $rollback('Could not change DB_NAME in the clone\'s wp-config.php');

            // Hard-coded WP_HOME / WP_SITEURL in wp-config.php.
            $cfgFile = $dstPath . '/wp-config.php';
            $cfg     = (string)file_get_contents($cfgFile);
            $newCfg  = str_replace('//' . $srcName . '.test', '//' . $newName . '.test', $cfg);
            if ($newCfg !== $cfg) {
                file_put_contents($cfgFile, $newCfg);
                $step('Update URLs in wp-config.php', true, "{$srcName}.test → {$newName}.test");
            }

            // Refuse to import into a database that already exists.
            [, $exists] = $platform->exec('wp db query "SELECT 1" --skip-column-names', $dstPath);
            if ($exists === 0) {
                $step('Check database name', false, '', "Database {$dbName} already exists");
                $rollback("Database {$dbName} already exists — pick another name or drop it first");
            }

            [$out, $code] = $platform->exec('wp db create', $dstPath);
            $step('Create database ' . $dbName, $code === 0, 'wp db create', $out);
            if ($code !== 0) $rollback('DB create failed');
            $dbCreated = true;

            $tmpDump = (string)tempnam(sys_get_temp_dir(), 'vsm_clone_');
            [$out, $code] = db_export($platform, $tmpDump, $srcPath);
            $step('Export source DB', $code === 0, 'wp db export', $out);
            if ($code !== 0) $rollback('DB export failed');

            [$out, $code] = db_import($platform, $tmpDump, $dstPath);
            $step('Import into ' . $dbName, $code === 0, 'wp db import', $out);
            @unlink($tmpDump);
            $tmpDump = '';
            if ($code !== 0) $rollback('DB import failed');

            // Replace the host in every form: http, https and JSON-escaped
            // (http:\/\/site.test — page builders such as Divi store these).
            foreach ([
                ['//' . $srcName . '.test',   '//' . $newName . '.test'],
                ['\/\/' . $srcName . '.test', '\/\/' . $newName . '.test'],
            ] as [$from, $to]) {
                $srCmd = 'wp search-replace ' . escapeshellarg($from) . ' ' . escapeshellarg($to) . ' --all-tables-with-prefix --precise';
                [$out, $code] = $platform->exec($srCmd, $dstPath);
                $step("Search-replace {$from}", $code === 0, $srCmd, $code === 0 ? '' : $out);
            }

            // The clone has no certificate yet: serve it over http (path kept).
            foreach (['home', 'siteurl'] as $opt) {
                [$v, $c] = $platform->exec("wp option get {$opt}", $dstPath);
                $v = trim($v);
                if ($c === 0 && str_starts_with($v, 'https://' . $newName . '.test')) {
                    $platform->exec("wp option update {$opt} " . escapeshellarg('http://' . substr($v, 8)), $dstPath);
                }
            }
        }

        // Valet link
        $isParked = is_parked_dir($platform, $parentDir);
        if ($isParked) {
            $step('Link', true, 'skipped — parent directory is parked', '');
        } else {
            $vlinkCmd = $platform->valetBin() . ' link ' . escapeshellarg($newName);
            [$out, $code] = $platform->exec($vlinkCmd, $dstPath, $sudoPass);
            $step('Link', $code === 0, $vlinkCmd, trim($out));
        }

        ok(['ok' => true, 'steps' => $steps, 'url' => $dstUrl]);
    }

    // ── Site export / import (SiteArchive, run as a background job) ───────
    case 'archive_list': {
        ok(['exports' => array_map(fn($x) => array_diff_key($x, ['path' => 1]), SiteArchive::list()),
            'dir'     => SiteArchive::dir()]);
    }

    case 'archive_export': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $sites = [];
        foreach ((array)($body['sites'] ?? []) as $s) {
            if (!is_string($s) || SiteScanner::sitePath($s, $root) === false) fail('Unknown site: ' . (is_string($s) ? $s : '?'), 404);
            $sites[] = $s;
        }
        $sites = array_values(array_unique($sites));
        if (!$sites) fail('Choose at least one site');

        $token = bin2hex(random_bytes(8));
        file_put_contents(Setup::jobDir() . DIRECTORY_SEPARATOR . $token . '.args.json', json_encode([
            'op'      => 'export',
            'sites'   => $sites,
            'options' => [
                'skip_dev'   => filter_var($body['skip_dev'] ?? true, FILTER_VALIDATE_BOOLEAN),
                'skip_cache' => filter_var($body['skip_cache'] ?? true, FILTER_VALIDATE_BOOLEAN),
            ],
        ]));
        $cmd = escapeshellarg(SiteArchive::phpCli()) . ' ' . escapeshellarg(APP_DIR . '/includes/site-archive-cli.php') . ' ' . $token;
        ok(['job' => Setup::startJob('export', $cmd), 'token' => $token]);
    }

    case 'archive_inspect': {
        $file    = (string)($_GET['file'] ?? '');
        $archive = $file !== '' ? SiteArchive::savedFile($file) : SiteArchive::archivePath((string)($_GET['path'] ?? ''));
        if ($archive === null) fail('Choose a .tar.gz export', 404);
        $m = SiteArchive::readManifest($archive);
        if ($m === null) fail('This file is not a Site Manager export');

        $orig = preg_replace('/[^a-z0-9-]/', '', strtolower((string)($m['site']['name'] ?? 'site'))) ?: 'site';
        $name = $orig;
        for ($i = 2; SiteScanner::sitePath($name, $root) !== false || is_dir($root . DIRECTORY_SEPARATOR . $name); $i++) {
            $name = $orig . '-' . $i;
        }
        $origParent = dirname((string)($m['site']['path'] ?? ''));
        $nsd        = $db->getSettings()['new_site_default'] ?? [];
        $parent     = is_dir($origParent) ? $origParent
                    : ((is_dir((string)($nsd['wp_parent_dir'] ?? '')) ? $nsd['wp_parent_dir'] : $root));

        ok([
            'archive'  => $archive,
            'size'     => filesize($archive),
            'manifest' => $m,
            'name'     => $name,
            'parent'   => $parent,
            'existing' => SiteScanner::sitePath($orig, $root) !== false ? $orig : null,
        ]);
    }

    case 'archive_import': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $archive = SiteArchive::archivePath($str('archive'));
        if ($archive === null) fail('Archive not found', 404);
        $name = $str('name');
        if (!preg_match('/^[a-z0-9-]{1,60}$/', $name)) fail('Use lowercase letters, numbers and dashes for the name');
        $mode = $str('mode') === 'replace' ? 'replace' : 'copy';
        $exists = SiteScanner::sitePath($name, $root) !== false;
        if ($mode === 'copy' && $exists) fail("A site called {$name} already exists", 409);
        if ($mode === 'replace' && !$exists) fail("There is no site called {$name} to replace", 404);

        $token = bin2hex(random_bytes(8));
        file_put_contents(Setup::jobDir() . DIRECTORY_SEPARATOR . $token . '.args.json', json_encode([
            'op' => 'import', 'archive' => $archive, 'name' => $name, 'parent' => $str('parent'), 'mode' => $mode,
        ]));
        $cmd = escapeshellarg(SiteArchive::phpCli()) . ' ' . escapeshellarg(APP_DIR . '/includes/site-archive-cli.php') . ' ' . $token;
        ok(['job' => Setup::startJob('import', $cmd, $str('sudo_pass')), 'token' => $token]);
    }

    case 'archive_job': {
        $st = Setup::jobStatus((string)($_GET['job'] ?? ''));
        if ($st === null) fail('Unknown job', 404);
        $token = (string)($_GET['token'] ?? '');
        if ($st['done'] && preg_match('/^[a-f0-9]{16}$/', $token)) {
            $res = json_decode((string)@file_get_contents(Setup::jobDir() . DIRECTORY_SEPARATOR . $token . '.result.json'), true);
            $st['result'] = is_array($res) ? $res : ['ok' => false, 'error' => 'The job stopped without a result — see the log'];
        }
        ok($st);
    }

    case 'archive_download': {
        $f = SiteArchive::savedFile((string)($_GET['file'] ?? ''));
        if ($f === null) fail('Export not found', 404);
        while (ob_get_level()) ob_end_clean();
        header('Content-Type: application/gzip');
        header('Content-Length: ' . filesize($f));
        header('Content-Disposition: attachment; filename="' . basename($f) . '"');
        header('X-Content-Type-Options: nosniff');
        readfile($f);
        exit;
    }

    case 'archive_reveal': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $platform->openExplorer(SiteArchive::dir());
        ok();
    }

    case 'archive_delete': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $f = SiteArchive::savedFile($str('file'));
        if ($f === null) fail('Export not found', 404);
        @unlink($f) ? ok() : fail('Could not delete ' . basename($f));
    }

    // ── phpMyAdmin panel: allow it in a same-origin frame ──────────────────
    case 'pma_enable_embed': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $dir = vsm_pma_dir(APP_DIR);
        if ($dir === null) fail('phpMyAdmin is not installed', 404);
        $cfgFile = vsm_pma_config_file($dir) ?? ($dir . DIRECTORY_SEPARATOR . 'config.inc.php');
        $helper  = APP_DIR . DIRECTORY_SEPARATOR . 'includes' . DIRECTORY_SEPARATOR . 'setup-pma-config.php';
        [$out, $code] = $platform->exec('php ' . escapeshellarg($helper) . ' ' . escapeshellarg($cfgFile), APP_DIR);
        if ($code !== 0 || !vsm_pma_embeddable($dir)) fail(trim($out) ?: 'Could not update the phpMyAdmin config', 500);
        ok(['output' => trim($out), 'config' => $cfgFile]);
    }

    // Undo the above: phpMyAdmin goes back to refusing to be framed.
    case 'pma_disable_embed': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $dir = vsm_pma_dir(APP_DIR);
        if ($dir === null) fail('phpMyAdmin is not installed', 404);
        $cfgFile = vsm_pma_config_file($dir);
        if ($cfgFile === null) ok();
        $helper  = APP_DIR . DIRECTORY_SEPARATOR . 'includes' . DIRECTORY_SEPARATOR . 'setup-pma-config.php';
        [$out, $code] = $platform->exec('php ' . escapeshellarg($helper) . ' ' . escapeshellarg($cfgFile) . ' --disable-framing', APP_DIR);
        if ($code !== 0 || vsm_pma_embeddable($dir)) fail(trim($out) ?: 'Could not update the phpMyAdmin config', 500);
        ok(['output' => trim($out), 'config' => $cfgFile]);
    }

    // ── First-run setup wizard ────────────────────────────────────────────
    case 'setup_detect': {
        $os = Setup::hostOs();
        ok([
            'os'           => $os,
            'catalog'      => Setup::catalog($os),
            'status'       => Setup::detect($platform),
            'needs_sudo'   => !IS_WINDOWS && $platform->needsSudoPassword(),
            'sites_root'   => Setup::sitesRoot(),
            'root_warning' => Setup::sitesRootWarning(),
        ]);
    }

    case 'setup_check_sudo': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        if (IS_WINDOWS) ok();
        [, $code] = $platform->exec('sudo -k; sudo true', APP_DIR, $str('sudo_pass'));
        $code === 0 ? ok() : fail('That password was not accepted', 403);
    }

    case 'setup_run': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $os   = Setup::hostOs();
        $id   = $str('step');

        if ($id === 'start') {
            ok(['job' => Setup::startJob('start', Setup::startCommand($platform), $str('sudo_pass'))]);
        }

        $step = Setup::step($os, $id);
        if (!$step) fail('Unknown setup step', 404);

        if (($step['mode'] ?? 'job') === 'terminal') {
            Setup::openHomebrewTerminal($platform);
            ok(['terminal' => true]);
        }

        $cmd = Setup::command($id, $platform);
        if ($cmd === null) fail('No installer for this step on ' . $os);
        ok(['job' => Setup::startJob($id, $cmd, !empty($step['sudo']) ? $str('sudo_pass') : '')]);
    }

    case 'setup_status': {
        $st = Setup::jobStatus((string)($_GET['job'] ?? ''));
        $st === null ? fail('Unknown job', 404) : ok($st);
    }

    case 'setup_finish': {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('POST required');
        $status = Setup::detect($platform);
        if (!empty($status['phpmyadmin']['installed'])) $db->setPmaUrl('http://phpmyadmin.test');

        $db->saveSetup([
            'done'        => true,
            'skipped'     => !empty($body['skipped']),
            'os'          => Setup::hostOs(),
            'finished_at' => date('c'),
        ]);

        $cfg = json_decode((string)@file_get_contents($platform->valetConfigFile()), true);
        $tld = (string)($cfg['tld'] ?? 'test') ?: 'test';
        // Desktop app: stay in the app's own server (setup.js reloads './').
        ok(['dashboard_url' => IS_DESKTOP ? './' : 'http://' . basename(APP_DIR) . '.' . $tld . '/']);
    }

    default:
        fail('Unknown action', 404);
}
