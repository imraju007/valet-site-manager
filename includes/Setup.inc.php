<?php
declare(strict_types=1);

/**
 * First-run setup wizard: what to install per OS, what is already there,
 * the install command for each piece, and a background job runner.
 *
 * Installs run as detached background jobs that write to
 * Storage/setup/<job>.log and drop <job>.exit when they end; the browser
 * polls jobStatus(). A blocking request would hit the web server's timeout
 * on a multi-minute `brew install`, and `valet install` restarts the very
 * PHP-FPM that would be serving it.
 *
 * Every step is idempotent: detection runs again on each page load, so a
 * reload, a crash or a second visit just picks up from what is installed.
 */
final class Setup
{
    private const JOB_DIR = STORAGE_DIR . '/setup';

    /** 'macos' | 'windows' | 'other' — the OS this PHP is running on. */
    public static function hostOs(): string
    {
        return IS_MACOS ? 'macos' : (IS_WINDOWS ? 'windows' : 'other');
    }

    // ── Catalog ───────────────────────────────────────────────────────────

    /**
     * Installable pieces, in install order.
     *   kind:     'app' (shown as a choice) | 'dep' (pulled in by an app)
     *   locked:   app that cannot be unticked
     *   default:  ticked on first view
     *   requires: ids installed first
     *   mode:     'job' (background) | 'terminal' (needs the user in a terminal)
     *   sudo:     asks for the macOS password
     */
    public static function catalog(string $os): array
    {
        if ($os === 'macos') {
            return [
                ['id' => 'homebrew',   'kind' => 'dep', 'label' => 'Homebrew',     'desc' => 'Package manager every other piece is installed with.', 'requires' => [], 'mode' => 'terminal'],
                ['id' => 'php',        'kind' => 'dep', 'label' => 'PHP',          'desc' => 'Runs your sites and this dashboard.', 'requires' => ['homebrew']],
                ['id' => 'composer',   'kind' => 'dep', 'label' => 'Composer',     'desc' => 'Installs Laravel Valet.', 'requires' => ['homebrew', 'php']],
                ['id' => 'valet',      'kind' => 'app', 'label' => 'Laravel Valet', 'desc' => 'Serves every folder as <name>.test with Nginx + dnsmasq.', 'requires' => ['homebrew', 'php', 'composer'], 'locked' => true, 'sudo' => true],
                ['id' => 'mysql',      'kind' => 'app', 'label' => 'MySQL',        'desc' => 'Database server for WordPress sites.', 'requires' => ['homebrew'], 'default' => true],
                ['id' => 'wpcli',      'kind' => 'app', 'label' => 'WP-CLI',       'desc' => 'Creates sites, plugins, snapshots and debug toggles.', 'requires' => ['homebrew', 'php'], 'default' => true],
                ['id' => 'phpmyadmin', 'kind' => 'app', 'label' => 'phpMyAdmin',   'desc' => 'Browse databases at phpmyadmin.test.', 'requires' => ['homebrew', 'valet', 'mysql'], 'default' => true],
                ['id' => 'cloudflared', 'kind' => 'app', 'label' => 'Cloudflare Tunnel', 'desc' => 'Live URLs: share any site on a public https link (card → Live). Free, no account.', 'requires' => ['homebrew'], 'default' => true],
            ];
        }
        if ($os === 'windows') {
            return [
                ['id' => 'herd',       'kind' => 'app', 'label' => 'Laravel Herd', 'desc' => 'Valet for Windows: PHP, Composer, Nginx and <name>.test domains.', 'requires' => [], 'locked' => true],
                ['id' => 'mariadb',    'kind' => 'app', 'label' => 'MariaDB',      'desc' => 'MySQL-compatible database server for WordPress sites.', 'requires' => [], 'default' => true],
                ['id' => 'wpcli',      'kind' => 'app', 'label' => 'WP-CLI',       'desc' => 'Creates sites, plugins, snapshots and debug toggles.', 'requires' => ['herd'], 'default' => true],
                ['id' => 'phpmyadmin', 'kind' => 'app', 'label' => 'phpMyAdmin',   'desc' => 'Browse databases at phpmyadmin.test.', 'requires' => ['herd', 'mariadb'], 'default' => true],
                ['id' => 'cloudflared', 'kind' => 'app', 'label' => 'Cloudflare Tunnel', 'desc' => 'Live URLs: share any site on a public https link (card → Live). Free, no account.', 'requires' => [], 'default' => true],
            ];
        }
        return [];
    }

    public static function step(string $os, string $id): ?array
    {
        foreach (self::catalog($os) as $s) if ($s['id'] === $id) return $s;
        return null;
    }

    // ── Detection ─────────────────────────────────────────────────────────

    /** id => ['installed' => bool, 'note' => string] for the host OS. */
    public static function detect(Platform $platform): array
    {
        return IS_WINDOWS ? self::detectWindows($platform) : self::detectMac($platform);
    }

    private static function detectMac(Platform $platform): array
    {
        [$out] = WpExecutor::exec(
            'for b in brew composer valet herd mysql wp; do printf "%s=%s\n" "$b" "$(command -v $b 2>/dev/null)"; done',
            APP_DIR
        );
        $bin = [];
        foreach (preg_split('/\R/', $out) as $line) {
            if (str_contains($line, '=')) { [$k, $v] = explode('=', $line, 2); $bin[$k] = trim($v); }
        }
        $has = static fn(string $k): bool => ($bin[$k] ?? '') !== '';

        $brewPhp = null;
        foreach (['/opt/homebrew/Cellar', '/usr/local/Cellar'] as $cellar) {
            foreach (glob($cellar . '/php{,@*}/*', GLOB_BRACE | GLOB_ONLYDIR) ?: [] as $v) {
                if (preg_match('/^(\d+\.\d+(\.\d+)?)/', basename($v), $m)) { $brewPhp = $m[1]; break 2; }
            }
        }

        $herd       = $has('herd');
        $valetReady = $herd || ($has('valet') && is_file(SYS_HOME . '/.config/valet/config.json'));

        return [
            'homebrew'   => ['installed' => $has('brew'), 'note' => $has('brew') ? $bin['brew'] : ''],
            'php'        => ['installed' => $brewPhp !== null || $herd, 'note' => $brewPhp ? 'PHP ' . $brewPhp : ($herd ? 'Bundled with Herd' : '')],
            'composer'   => ['installed' => $has('composer'), 'note' => $bin['composer'] ?? ''],
            'valet'      => [
                'installed' => $valetReady,
                'note'      => $herd ? 'Laravel Herd' : ($valetReady ? 'Installed' : ($has('valet') ? 'Downloaded — `valet install` still needed' : '')),
            ],
            'mysql'      => ['installed' => $has('mysql'), 'note' => $bin['mysql'] ?? ''],
            'wpcli'      => ['installed' => $has('wp'), 'note' => $bin['wp'] ?? ''],
            'phpmyadmin' => ['installed' => self::pmaLinked($platform), 'note' => self::pmaLinked($platform) ? 'phpmyadmin.test' : ''],
            'cloudflared' => self::cloudflared(),
        ];
    }

    /** Shared by both OSes: Tunnel::bin() knows where each installer puts it. */
    private static function cloudflared(): array
    {
        $bin = Tunnel::bin();
        return ['installed' => $bin !== '', 'note' => $bin];
    }

    private static function detectWindows(Platform $platform): array
    {
        $herdBin = self::herdBinDir();
        $pf      = getenv('PROGRAMFILES') ?: 'C:\\Program Files';
        $db      = array_merge(
            glob($pf . '\\MariaDB*\\bin\\mysql.exe') ?: [],
            glob($pf . '\\MySQL\\MySQL Server*\\bin\\mysql.exe') ?: []
        );
        exec('where wp 2>nul', $wpOut, $wpCode);

        return [
            'herd'       => ['installed' => is_file($herdBin . '\\herd.bat'), 'note' => is_file($herdBin . '\\herd.bat') ? $herdBin : ''],
            'mariadb'    => ['installed' => $db !== [], 'note' => $db[0] ?? ''],
            'wpcli'      => ['installed' => is_file($herdBin . '\\wp.bat') || $wpCode === 0, 'note' => ''],
            'phpmyadmin' => ['installed' => self::pmaLinked($platform), 'note' => self::pmaLinked($platform) ? 'phpmyadmin.test' : ''],
            'cloudflared' => self::cloudflared(),
        ];
    }

    private static function pmaLinked(Platform $platform): bool
    {
        // A real install where the app looks for it (on Windows the setup step's
        // %USERPROFILE%\.phpmyadmin) — no guessing where Herd keeps its links.
        if (vsm_pma_dir(APP_DIR) !== null) return true;
        foreach ($platform->sitesDirs() as $dir) {
            if (is_link($dir . DIRECTORY_SEPARATOR . 'phpmyadmin') || is_dir($dir . DIRECTORY_SEPARATOR . 'phpmyadmin')) return true;
        }
        return SITES_ROOT !== '' && is_dir(SITES_ROOT . DIRECTORY_SEPARATOR . 'phpmyadmin');
    }

    private static function herdBinDir(): string
    {
        return SYS_HOME . '\\.config\\herd\\bin';
    }

    // ── Commands ──────────────────────────────────────────────────────────

    /** Shell command for one step on the host OS (bash on macOS, cmd on Windows). */
    public static function command(string $id, Platform $platform): ?string
    {
        $pmaHelper = APP_DIR . DIRECTORY_SEPARATOR . 'includes' . DIRECTORY_SEPARATOR . 'setup-pma-config.php';

        if (IS_MACOS) {
            $q = 'escapeshellarg';
            return match ($id) {
                'php'        => 'brew install php',
                'composer'   => 'brew install composer',
                // `valet install` alone when Valet is downloaded but not set up
                'valet'      => (is_file(SYS_HOME . '/.composer/vendor/bin/valet') ? '' : 'composer global require laravel/valet && ')
                              . 'valet install',
                'mysql'      => 'brew install mysql && brew services start mysql',
                'wpcli'      => 'brew install wp-cli',
                'phpmyadmin' => 'brew install phpmyadmin'
                              . ' && php ' . $q($pmaHelper) . ' "$(brew --prefix)/etc/phpmyadmin.config.inc.php"'
                              . ' && cd "$(brew --prefix)/share/phpmyadmin" && valet link phpmyadmin',
                'cloudflared' => 'brew install cloudflared',
                default      => null,
            };
        }

        if (IS_WINDOWS) {
            // Each step is one PowerShell script: no `&&` chains (Windows
            // PowerShell 5.1 has no `&&`, and in cmd a Herd shim like herd.bat
            // run without `call` never returns, so the job never finished).
            $pmaDir = SYS_HOME . '\\.phpmyadmin';
            return match ($id) {
                'herd'       => self::powershell(<<<'PS'
                    Install-Winget 'BeyondCode.Herd'
                    if (Test-Path "$herdBin\herd.bat") { Write-Output "Herd is ready: $herdBin"; exit 0 }

                    # winget only installs the app; Herd creates its command-line
                    # tools (herd.bat, php.bat ...) the first time it is opened.
                    $exe = Find-HerdExe
                    if ($exe) { Start-Process $exe; Write-Output "Opened Herd: $exe" }
                    else { Write-Output 'Open Laravel Herd from the Start menu.' }
                    Write-Output 'Finish the first-run window in Herd (it may ask for administrator access).'
                    Write-Output 'This step carries on by itself when Herd is ready (up to 15 minutes).'
                    $until = (Get-Date).AddMinutes(15)
                    while (-not (Test-Path "$herdBin\herd.bat")) {
                        if ((Get-Date) -gt $until) { throw "Herd's command-line tools did not appear in $herdBin. Open Herd once, finish its setup, then retry." }
                        Start-Sleep -Seconds 3
                    }
                    Write-Output "Herd is ready: $herdBin"
                    PS),
                'mariadb'    => self::powershell("Install-Winget 'MariaDB.Server'"),
                'cloudflared' => self::powershell("Install-Winget 'Cloudflare.cloudflared'"),
                'wpcli'      => self::powershell(<<<'PS'
                    New-Item -ItemType Directory -Force $herdBin | Out-Null
                    Write-Output 'Downloading WP-CLI...'
                    Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/wp-cli/builds/gh-pages/phar/wp-cli.phar' -OutFile "$herdBin\wp-cli.phar"
                    Set-Content "$herdBin\wp.bat" '@php "%~dp0wp-cli.phar" %*' -Encoding ascii
                    Write-Output "WP-CLI installed to $herdBin"
                    PS),
                'phpmyadmin' => self::powershell(
                    '$dst = ' . self::psq($pmaDir) . "\n"
                    . '$helper = ' . self::psq($pmaHelper) . "\n"
                    . <<<'PS'
                    $zip = Join-Path $env:TEMP 'pma.zip'
                    $tmp = Join-Path $env:TEMP 'pma-extract'
                    Write-Output 'Downloading phpMyAdmin...'
                    Invoke-WebRequest -UseBasicParsing 'https://www.phpmyadmin.net/downloads/phpMyAdmin-latest-all-languages.zip' -OutFile $zip
                    Write-Output 'Extracting...'
                    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
                    Expand-Archive -Force $zip $tmp
                    # The zip holds one folder (phpMyAdmin-<version>-all-languages) with the files.
                    $src = Get-ChildItem $tmp -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'index.php') } | Select-Object -First 1
                    if (-not $src) { throw 'The phpMyAdmin download has an unexpected layout (no index.php found).' }
                    # Move-Item into an existing folder nests the download inside it
                    # (.phpmyadmin\phpMyAdmin-...\), so the old copy must be gone first.
                    if (Test-Path $dst) {
                        Write-Output "Removing the old $dst"
                        Remove-Item -Recurse -Force $dst -ErrorAction SilentlyContinue
                        if (Test-Path $dst) { throw "Could not remove the old $dst (a file in it is in use). Stop Herd's services or close the programs using it, then retry." }
                    }
                    Move-Item $src.FullName $dst
                    if (-not (Test-Path "$dst\index.php")) { throw "phpMyAdmin's files did not end up in $dst" }
                    Copy-Item "$dst\config.sample.inc.php" "$dst\config.inc.php"
                    Remove-Item -Force $zip -ErrorAction SilentlyContinue
                    Write-Output "phpMyAdmin extracted to $dst"
                    Invoke-Tool php $helper "$dst\config.inc.php"
                    Set-Location $dst
                    Invoke-Tool herd link phpmyadmin
                    Write-Output 'phpMyAdmin linked: http://phpmyadmin.test'
                    PS),
                default      => null,
            };
        }
        return null;
    }

    // ── Manual install guides ─────────────────────────────────────────────

    /**
     * Do-it-yourself steps per item (and 'start': parking the sites folder),
     * shown in the wizard as soon as an automatic install fails. Each step: ['t' => text, 'c' => command to copy].
     * Paths are filled in for this machine. After the steps, "Sync with
     * Site Manager" runs detection, so a hand-made install is picked up ("connected").
     */
    public static function manual(): array
    {
        $helper = APP_DIR . DIRECTORY_SEPARATOR . 'includes' . DIRECTORY_SEPARATOR . 'setup-pma-config.php';

        if (IS_MACOS) {
            $term = 'Open Terminal and run:';
            return [
                'homebrew' => [
                    ['t' => 'Open Terminal and run the official Homebrew installer. Enter your Mac password when it asks.',
                     'c' => '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'],
                    ['t' => 'Put brew on your PATH (Apple Silicon; Intel Macs use /usr/local/bin/brew):',
                     'c' => 'echo \'eval "$(/opt/homebrew/bin/brew shellenv)"\' >> ~/.zprofile && eval "$(/opt/homebrew/bin/brew shellenv)"'],
                ],
                'php'      => [['t' => $term, 'c' => 'brew install php']],
                'composer' => [['t' => $term, 'c' => 'brew install composer']],
                'valet'    => [
                    ['t' => 'Download Valet with Composer:', 'c' => 'composer global require laravel/valet'],
                    ['t' => 'Put Composer\'s tools on your PATH:',
                     'c' => 'echo \'export PATH="$HOME/.composer/vendor/bin:$PATH"\' >> ~/.zprofile && export PATH="$HOME/.composer/vendor/bin:$PATH"'],
                    ['t' => 'Set Valet up (asks for your Mac password):', 'c' => 'valet install'],
                ],
                'mysql'    => [
                    ['t' => $term, 'c' => 'brew install mysql && brew services start mysql'],
                    ['t' => 'Check that it answers:', 'c' => 'mysql -u root -e "SELECT VERSION()"'],
                ],
                'wpcli'    => [
                    ['t' => $term, 'c' => 'brew install wp-cli'],
                    ['t' => 'Check it:', 'c' => 'wp --info'],
                ],
                'phpmyadmin' => [
                    ['t' => 'Install phpMyAdmin:', 'c' => 'brew install phpmyadmin'],
                    ['t' => 'Give it the settings Site Manager needs (login secret, 127.0.0.1, its panel):',
                     'c' => 'php ' . escapeshellarg($helper) . ' "$(brew --prefix)/etc/phpmyadmin.config.inc.php"'],
                    ['t' => 'Serve it at phpmyadmin.test:', 'c' => 'cd "$(brew --prefix)/share/phpmyadmin" && valet link phpmyadmin'],
                    ['t' => 'Open http://phpmyadmin.test: you should see the phpMyAdmin login.'],
                ],
                'cloudflared' => [['t' => $term, 'c' => 'brew install cloudflared']],
                'start'    => [
                    ['t' => 'Park your sites folder, so every folder in it gets a .test address:',
                     'c' => 'cd ' . escapeshellarg(self::sitesRoot()) . ' && valet park'],
                    ['t' => 'Start the database (skip this if you did not install MySQL):', 'c' => 'brew services start mysql'],
                ],
            ];
        }

        if (IS_WINDOWS) {
            $herdBin = self::herdBinDir();
            $pma     = SYS_HOME . '\\.phpmyadmin';
            $ps      = 'Open PowerShell and run:';
            return [
                'herd' => [
                    ['t' => 'Download Laravel Herd from https://herd.laravel.com/windows and run the installer.'],
                    ['t' => 'Open Herd once from the Start menu and finish its first-run window (it may ask for administrator access).'],
                    ['t' => 'Check that its command-line tools exist (should print True):', 'c' => 'Test-Path "' . $herdBin . '\\herd.bat"'],
                ],
                'mariadb' => [
                    ['t' => $ps, 'c' => 'winget install --id MariaDB.Server -e'],
                    ['t' => 'No winget? Download the Windows installer (.msi) from https://mariadb.org/download/ instead. Keep "run as a service" ticked. If you set a root password, enter it later in Site Manager → Settings → Database.'],
                    ['t' => 'Check it (should list mysql.exe):', 'c' => 'Get-ChildItem "$env:ProgramFiles\\MariaDB*\\bin\\mysql.exe"'],
                ],
                'wpcli' => [
                    ['t' => 'Download WP-CLI into Herd\'s tools folder:',
                     'c' => 'New-Item -ItemType Directory -Force "' . $herdBin . '" | Out-Null; Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/wp-cli/builds/gh-pages/phar/wp-cli.phar -OutFile "' . $herdBin . '\\wp-cli.phar"'],
                    ['t' => 'Add the wp command:', 'c' => 'Set-Content "' . $herdBin . '\\wp.bat" \'@php "%~dp0wp-cli.phar" %*\' -Encoding ascii'],
                    ['t' => 'Check it in a new PowerShell window:', 'c' => 'wp --info'],
                ],
                'phpmyadmin' => [
                    ['t' => 'Download and extract phpMyAdmin:',
                     'c' => 'Invoke-WebRequest -UseBasicParsing https://www.phpmyadmin.net/downloads/phpMyAdmin-latest-all-languages.zip -OutFile "$env:TEMP\\pma.zip"; Expand-Archive -Force "$env:TEMP\\pma.zip" "$env:TEMP\\pma-extract"'],
                    ['t' => 'Move the files to ' . $pma . '. The files must sit directly in that folder (' . $pma . '\\index.php), not in a phpMyAdmin-… folder inside it. Stop Herd first if an old copy cannot be removed.',
                     'c' => 'Remove-Item -Recurse -Force "' . $pma . '" -ErrorAction SilentlyContinue; Move-Item (Get-ChildItem "$env:TEMP\\pma-extract" -Directory | Select-Object -First 1).FullName "' . $pma . '"'],
                    ['t' => 'Check the layout (should print True):', 'c' => 'Test-Path "' . $pma . '\\index.php"'],
                    ['t' => 'Create its config with the settings Site Manager needs:',
                     'c' => 'Copy-Item "' . $pma . '\\config.sample.inc.php" "' . $pma . '\\config.inc.php"; php "' . $helper . '" "' . $pma . '\\config.inc.php"'],
                    ['t' => 'Serve it at phpmyadmin.test (run inside the folder):', 'c' => 'cd "' . $pma . '"; herd link phpmyadmin'],
                    ['t' => 'Open http://phpmyadmin.test: you should see the phpMyAdmin login.'],
                ],
                'cloudflared' => [
                    ['t' => $ps, 'c' => 'winget install --id Cloudflare.cloudflared -e'],
                    ['t' => 'No winget? Download cloudflared-windows-amd64.msi from https://github.com/cloudflare/cloudflared/releases/latest and run it.'],
                ],
                'start' => [
                    ['t' => 'Park your sites folder, so every folder in it gets a .test address. ' . $ps,
                     'c' => 'cd "' . self::sitesRoot() . '"; herd park'],
                    ['t' => 'Or open Herd → General → Herd Paths and add ' . self::sitesRoot() . '.'],
                ],
            ];
        }
        return [];
    }

    /** PowerShell single-quoted string literal. */
    private static function psq(string $s): string
    {
        return "'" . str_replace("'", "''", $s) . "'";
    }

    /**
     * Runs a PowerShell script from the job's cmd wrapper (written to a file,
     * so no quoting games). Every script stops at the first error and gets:
     *   $herdBin             Herd's tools folder
     *   Invoke-Tool n args   runs php / herd / wp from Herd (.bat or .exe), fails on a non-zero exit
     *   Install-Winget id    winget install; "already installed" counts as success
     *   Find-HerdExe         Herd.exe from the uninstall registry or the usual folders
     */
    private static function powershell(string $body): string
    {
        $prelude = '$ErrorActionPreference = \'Stop\'' . "\n"
            . '$ProgressPreference = \'SilentlyContinue\'   # PowerShell 5.1 downloads crawl while drawing a progress bar' . "\n"
            . '[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12' . "\n"
            . '$herdBin = ' . self::psq(self::herdBinDir()) . "\n"
            . <<<'PS'
            function Invoke-Tool([string]$name) {
                $exe = $null
                foreach ($ext in 'bat', 'exe', 'cmd') { $p = Join-Path $herdBin "$name.$ext"; if (Test-Path $p) { $exe = $p; break } }
                if (-not $exe) { $c = Get-Command $name -ErrorAction SilentlyContinue; if ($c) { $exe = $c.Source } }
                if (-not $exe) { throw "$name was not found (looked in $herdBin and PATH)" }
                Write-Output "> $name $($args -join ' ')"
                & $exe @args
                if ($LASTEXITCODE -ne 0) { throw "$name exited with code $LASTEXITCODE" }
            }
            function Install-Winget([string]$id) {
                if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
                    throw 'winget was not found. Install "App Installer" from the Microsoft Store, then retry.'
                }
                Write-Output "> winget install --id $id"
                winget install --id $id -e --silent --accept-package-agreements --accept-source-agreements --disable-interactivity
                # 0x8A15002B: no newer version, 0x8A150061: already installed
                if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne -1978335189 -and $LASTEXITCODE -ne -1978335135) {
                    throw "winget exited with code $LASTEXITCODE"
                }
            }
            function Find-HerdExe {
                $keys = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
                        'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
                        'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
                foreach ($e in (Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'Herd*' })) {
                    if ($e.InstallLocation) { $p = Join-Path $e.InstallLocation 'Herd.exe'; if (Test-Path $p) { return $p } }
                    if ($e.DisplayIcon) { $p = ($e.DisplayIcon -split ',')[0].Trim('"'); if ($p -like '*.exe' -and (Test-Path $p)) { return $p } }
                }
                foreach ($p in "$env:ProgramFiles\Herd\Herd.exe", "${env:ProgramFiles(x86)}\Herd\Herd.exe", "$env:LOCALAPPDATA\Programs\Herd\Herd.exe") {
                    if (Test-Path $p) { return $p }
                }
                return $null
            }

            PS;
        $file = self::jobDir() . '\\ps-' . bin2hex(random_bytes(4)) . '.ps1';
        // BOM: Windows PowerShell 5.1 reads a file without one as ANSI (breaks non-ASCII user folders)
        file_put_contents($file, "\xEF\xBB\xBF" . str_replace("\n", "\r\n", $prelude . $body . "\n"));
        return 'powershell -NoProfile -ExecutionPolicy Bypass -File "' . $file . '"';
    }

    /**
     * The folder that is parked: the one this app sits in, because the
     * dashboard lists the folders next to itself (desktop app: SITES_ROOT,
     * see app.php).
     */
    public static function sitesRoot(): string
    {
        return SITES_ROOT !== '' ? SITES_ROOT : dirname(APP_DIR);
    }

    /** Is the sites folder parked (listed in Valet's / Herd's config.json "paths")? */
    public static function isParked(Platform $platform): bool
    {
        $cfg  = json_decode((string)@file_get_contents($platform->valetConfigFile()), true);
        $norm = static fn(string $p): string => rtrim(str_replace('\\', '/', $p), '/');
        $root = $norm(self::sitesRoot());
        foreach ((array)($cfg['paths'] ?? []) as $p) {
            if (is_string($p) && strcasecmp($norm($p), $root) === 0) return true;
        }
        return false;
    }

    /** Parent folders that should not become the sites folder. */
    public static function sitesRootWarning(): string
    {
        if (IS_DESKTOP) return '';       // the desktop app is not inside the sites folder
        $root = rtrim(str_replace('\\', '/', self::sitesRoot()), '/');
        $home = rtrim(str_replace('\\', '/', SYS_HOME), '/');
        foreach (['', '/Downloads', '/Desktop', '/Documents'] as $bad) {
            if (strcasecmp($root, $home . $bad) === 0) {
                return 'Site Manager lists the folders next to it, so it should live inside your sites folder '
                     . '(for example ' . ($home . (IS_WINDOWS ? '/Herd' : '/Sites')) . '/' . basename(APP_DIR)
                     . '). Move this folder there and reopen the setup before finishing.';
            }
        }
        return '';
    }

    /** Final step: park the sites folder and start the database. */
    public static function startCommand(Platform $platform): string
    {
        $root = self::sitesRoot();
        if (IS_WINDOWS) {
            return self::powershell('Set-Location ' . self::psq($root) . "\n"
                . "Invoke-Tool herd park\n"
                . 'Write-Output ' . self::psq('Parked ' . $root));
        }
        $bin = $platform->valetBin();
        return 'cd ' . escapeshellarg($root) . ' && ' . $bin . ' park'
             . ' && if brew list --formula mysql >/dev/null 2>&1; then brew services start mysql; fi'
             . ' && echo "Parked ' . str_replace('"', '', $root) . '"';
    }

    /** Homebrew's installer is interactive (password, Xcode CLT), so it runs in Terminal. */
    public static function openHomebrewTerminal(Platform $platform): void
    {
        $script = self::jobDir() . '/install-homebrew.sh';
        file_put_contents($script, <<<'SH'
#!/bin/bash
clear
echo "Site Manager — installing Homebrew"
echo "Enter your Mac password when asked. The setup page continues on its own."
echo
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
if [ -x /opt/homebrew/bin/brew ] && ! grep -qs 'brew shellenv' "$HOME/.zprofile"; then
  echo 'eval "$(/opt/homebrew/bin/brew shellenv)"' >> "$HOME/.zprofile"
fi
echo
echo "Done. You can close this window and go back to Site Manager."
SH);
        chmod($script, 0700);
        $platform->runInTerminal('bash ' . escapeshellarg($script));
    }

    // ── Background jobs ───────────────────────────────────────────────────

    public static function jobDir(): string
    {
        if (!is_dir(self::JOB_DIR)) @mkdir(self::JOB_DIR, 0700, true);
        return self::JOB_DIR;
    }

    /** Start $cmd detached; returns the job id. */
    public static function startJob(string $step, string $cmd, string $sudoPass = ''): string
    {
        $dir  = self::jobDir();
        foreach (glob($dir . DIRECTORY_SEPARATOR . '*') ?: [] as $old) {
            if (is_file($old) && filemtime($old) < time() - 2 * 86400) @unlink($old);
        }
        $id   = preg_replace('/[^a-z0-9]/', '', $step) . '-' . date('His') . '-' . bin2hex(random_bytes(3));
        $log  = $dir . DIRECTORY_SEPARATOR . $id . '.log';
        $exit = $dir . DIRECTORY_SEPARATOR . $id . '.exit';
        file_put_contents($log, '$ ' . $cmd . "\n");

        if (IS_WINDOWS) {
            $bat = $dir . '\\' . $id . '.cmd';
            file_put_contents($bat, implode("\r\n", [
                '@echo off',
                'set "PATH=' . self::herdBinDir() . ';%LOCALAPPDATA%\\Microsoft\\WindowsApps;%PATH%"',
                'cd /d "' . APP_DIR . '"',
                '(' . $cmd . ') >> "' . $log . '" 2>&1',
                'echo %ERRORLEVEL%> "' . $exit . '"',
            ]) . "\r\n");
            pclose(popen('start "" /B cmd /c "' . $bat . '"', 'r'));
            return $id;
        }

        $sudoDir = $sudoPass !== '' ? WpExecutor::sudoWrapperDir() : null;
        $sh      = $dir . '/' . $id . '.sh';
        file_put_contents($sh, "#!/bin/bash\n"
            . "cd " . escapeshellarg(APP_DIR) . "\n"
            . "( " . $cmd . " ) >> " . escapeshellarg($log) . " 2>&1\n"
            . "code=\$?\n"
            . ($sudoDir ? 'rm -rf ' . escapeshellarg($sudoDir) . "\n" : '')
            . "echo \$code > " . escapeshellarg($exit) . "\n");
        chmod($sh, 0700);

        $env = WpExecutor::env($sudoDir, $sudoPass);
        $env['HOMEBREW_NO_COLOR']          = '1';
        $env['HOMEBREW_NO_ENV_HINTS']      = '1';
        $env['HOMEBREW_NO_INSTALL_CLEANUP'] = '1';
        $env['NONINTERACTIVE']             = '1';
        $env['NO_COLOR']                   = '1';

        // Not `nohup`: under php-fpm (no console) macOS nohup exits with
        // "can't detach from console" and the job never starts. There is no
        // terminal to hang up here; `trap '' HUP` covers the CLI bootstrap.
        $proc = proc_open(
            "/bin/bash -c 'trap \"\" HUP; exec /bin/bash \"\$0\"' " . escapeshellarg($sh) . ' < /dev/null > /dev/null 2>&1 &',
            [0 => ['file', '/dev/null', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']],
            $pipes, APP_DIR, $env
        );
        if (is_resource($proc)) proc_close($proc);
        return $id;
    }

    /** ['done' => bool, 'exit_code' => ?int, 'log' => string] */
    public static function jobStatus(string $id): ?array
    {
        if (!preg_match('/^[a-z0-9]+-\d{6}-[0-9a-f]{6}$/', $id)) return null;
        $base = self::jobDir() . DIRECTORY_SEPARATOR . $id;
        if (!is_file($base . '.log')) return null;

        $size = filesize($base . '.log') ?: 0;
        $fh   = fopen($base . '.log', 'rb');
        if ($size > 24000) fseek($fh, -24000, SEEK_END);
        $log  = (string)stream_get_contents($fh);
        fclose($fh);

        // No colour codes; keep only the last state of \r progress lines.
        $log = preg_replace('/\e\[[0-9;?]*[A-Za-z]/', '', $log);
        $log = preg_replace('/^.*\r(?!\n)/m', '', str_replace("\r\n", "\n", $log));

        $done = is_file($base . '.exit');
        return [
            'done'      => $done,
            'exit_code' => $done ? (int)trim((string)file_get_contents($base . '.exit')) : null,
            'log'       => $log,
        ];
    }
}
