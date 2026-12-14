# Site Manager - first run on Windows.
#
#   powershell -ExecutionPolicy Bypass -File setup.ps1
#
# Starts the setup wizard. The wizard is a PHP page, so this script only makes
# sure PHP exists - installing Laravel Herd (which bundles PHP and Composer)
# when it is missing - then serves the app on 127.0.0.1 and opens the wizard.
# MariaDB, WP-CLI, phpMyAdmin and cloudflared are installed from the wizard.
$ErrorActionPreference = 'Stop'
$Dir  = Split-Path -Parent $MyInvocation.MyCommand.Path
$Port = if ($env:PORT) { $env:PORT } else { 8090 }
$HerdBin = Join-Path $env:USERPROFILE '.config\herd\bin'

function Find-Php {
    $cmd = Get-Command php -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    foreach ($p in @("$HerdBin\php.bat", "$HerdBin\php.exe")) { if (Test-Path $p) { return $p } }
    return $null
}

$php = Find-Php
if (-not $php) {
    Write-Host 'PHP is not installed yet - installing Laravel Herd (it bundles PHP).'
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        Write-Host 'winget is missing. Install "App Installer" from the Microsoft Store, or Herd from https://herd.laravel.com, then run this again.'
        exit 1
    }
    winget install --id BeyondCode.Herd -e --accept-package-agreements --accept-source-agreements
    $env:PATH = "$HerdBin;$env:PATH"
    $php = Find-Php
    if (-not $php) {
        Write-Host 'Herd is installed. Open Herd once so it finishes its own setup, then run this script again.'
        exit 1
    }
}

$url = "http://127.0.0.1:$Port/?setup"
Write-Host ''
Write-Host "Site Manager setup is running at $url"
Write-Host 'Keep this window open until the wizard opens your dashboard, then press Ctrl+C.'
Write-Host ''
Start-Process $url
& $php -S "127.0.0.1:$Port" -t $Dir (Join-Path $Dir 'includes\router.php')
