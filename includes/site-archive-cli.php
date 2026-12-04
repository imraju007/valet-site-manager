<?php
/**
 * Background worker for site export / import.
 *
 *   php includes/site-archive-cli.php <token>
 *
 * Started by api.php through Setup::startJob(). Reads its job from
 * Storage/setup/<token>.args.json (deleted on read), prints progress to the
 * job log and writes the outcome to Storage/setup/<token>.result.json.
 * The sudo password, when given, arrives in $_VSM_SUDO_PASS — never on disk.
 */
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

require dirname(__DIR__) . '/app.php';

set_time_limit(0);
ignore_user_abort(true);

$token = (string)($argv[1] ?? '');
if (!preg_match('/^[a-f0-9]{16}$/', $token)) { fwrite(STDERR, "bad token\n"); exit(2); }

$base     = Setup::jobDir() . DIRECTORY_SEPARATOR . $token;
$args     = json_decode((string)@file_get_contents($base . '.args.json'), true);
@unlink($base . '.args.json');
if (!is_array($args)) { fwrite(STDERR, "job arguments missing\n"); exit(2); }

$root   = realpath(APP_DIR . '/..') ?: '';
$db     = new Database(DB_FILE);
$result = ['ok' => false];

try {
    if (($args['op'] ?? '') === 'export') {
        $files  = [];
        $errors = [];
        $sites  = array_values(array_filter((array)($args['sites'] ?? []), 'is_string'));
        foreach ($sites as $i => $site) {
            echo "\n══ Export {$site} (" . ($i + 1) . '/' . count($sites) . ") ══\n";
            try {
                $r = SiteArchive::export($platform, $db, $root, $site, (array)($args['options'] ?? []));
                $files[] = ['site' => $site, 'file' => basename($r['file']), 'size' => $r['size'], 'warnings' => $r['warnings']];
            } catch (Throwable $e) {
                echo '✗ ' . $e->getMessage() . "\n";
                $errors[] = ['site' => $site, 'error' => $e->getMessage()];
            }
        }
        $result = ['ok' => !$errors, 'files' => $files, 'errors' => $errors];
        echo "\n" . count($files) . ' exported' . ($errors ? ', ' . count($errors) . ' failed' : '') . "\n";
    } elseif (($args['op'] ?? '') === 'import') {
        $args['sudo'] = (string)getenv('_VSM_SUDO_PASS');
        $r = SiteArchive::import($platform, $db, $root, $args);
        $result = ['ok' => true] + $r;
        echo "\n✓ Imported as {$r['url']}\n";
    } else {
        throw new RuntimeException('Unknown job');
    }
} catch (Throwable $e) {
    $result = ['ok' => false, 'error' => $e->getMessage()];
    // An import that got as far as undoing has printed the error already.
    if (!$e instanceof SiteArchivePrinted) echo "\n✗ " . $e->getMessage() . "\n";
}

file_put_contents($base . '.result.json', json_encode($result, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
exit($result['ok'] ? 0 : 1);
