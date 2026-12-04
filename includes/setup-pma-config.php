<?php
/**
 * CLI helper: make a phpMyAdmin config work with Site Manager.
 *
 *   php setup-pma-config.php /path/to/config.inc.php
 *
 * Adds only the settings that are missing, so an existing config keeps its
 * own values (a changed blowfish secret would log everyone out):
 *   - blowfish_secret          cookie auth needs one
 *   - Servers[1] host          127.0.0.1
 *   - Servers[1] AllowNoPassword  root without a password (local default)
 *   - AllowThirdPartyFraming   'sameorigin' — lets Site Manager show
 *                              phpMyAdmin in its panel; other sites still
 *                              cannot frame it
 * Running it again changes nothing.
 */
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

$file = $argv[1] ?? '';
if ($file === '') { fwrite(STDERR, "usage: php setup-pma-config.php <config.inc.php> [--disable-framing]\n"); exit(2); }

$cfg = is_file($file) ? (string)file_get_contents($file) : "<?php\n";

// --disable-framing: undo "Allow and open" — drop the framing line (and the
// Site Manager marker when nothing else is left under it).
if (in_array('--disable-framing', $argv, true)) {
    $new = preg_replace("/^[ \\t]*\\\$cfg\\['AllowThirdPartyFraming'\\]\\s*=\\s*(true|'sameorigin')\\s*;[ \\t]*\\R?/mi", '', $cfg);
    $new = preg_replace("/\\R*\\/\\* Added by Site Manager \\*\\/\\s*$/", "\n", (string)$new);
    if ($new === $cfg) { echo "Framing was not enabled: $file\n"; exit(0); }
    if (file_put_contents($file, $new) === false) { fwrite(STDERR, "Cannot write $file\n"); exit(1); }
    echo "phpMyAdmin framing disabled: $file\n";
    exit(0);
}

$want = [];
if (!preg_match("/^\\s*\\\$cfg\\['blowfish_secret'\\]\\s*=\\s*'[^']+'/m", $cfg)) {
    $want[] = "\$cfg['blowfish_secret'] = '" . bin2hex(random_bytes(16)) . "';";
}
if (!preg_match("/^\\s*\\\$cfg\\['Servers'\\]\\[[^\\]]+\\]\\['host'\\]\\s*=/m", $cfg)) {
    $want[] = "\$cfg['Servers'][1]['host'] = '127.0.0.1';";
}
if (!preg_match("/^\\s*\\\$cfg\\['Servers'\\]\\[[^\\]]+\\]\\['AllowNoPassword'\\]\\s*=/m", $cfg)) {
    $want[] = "\$cfg['Servers'][1]['AllowNoPassword'] = true;";
}
if (!preg_match("/^\\s*\\\$cfg\\['AllowThirdPartyFraming'\\]\\s*=\\s*(true|'sameorigin')/mi", $cfg)) {
    $want[] = "\$cfg['AllowThirdPartyFraming'] = 'sameorigin';";
}

if (!$want) { echo "phpMyAdmin config already set: $file\n"; exit(0); }

// Appending after a closing tag would print the block as text.
$cfg = preg_replace('/\?>\s*$/', '', rtrim($cfg)) . "\n\n"
     . "/* Added by Site Manager */\n" . implode("\n", $want) . "\n";

if (file_put_contents($file, $cfg) === false) { fwrite(STDERR, "Cannot write $file\n"); exit(1); }
echo "phpMyAdmin config updated: $file\n";
