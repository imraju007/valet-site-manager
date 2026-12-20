/**
 * Site Manager — desktop shell (Electron).
 *
 * Starts PHP's built-in server on 127.0.0.1 with the dashboard
 * (includes/router.php keeps Storage/ and includes/ private) and shows it in
 * a window. Data lives in the user's app-data folder, not inside the app:
 *   macOS    ~/Library/Application Support/Site Manager/Storage
 *   Windows  %APPDATA%\Site Manager\Storage
 *
 * No PHP is bundled: Valet (Homebrew PHP) or Herd is required anyway, so the
 * app uses that PHP — see findPhp(). VSM_PHP overrides it.
 * Dev: `npm start` uses ../ as the app.
 */
'use strict';

const { app, BrowserWindow, Menu, shell, dialog, nativeTheme } = require('electron');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const http = require('http');
const path = require('path');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const PREFERRED_PORT = 17841;          // stable port → localStorage (editor settings, tabs) survives restarts

let php = null;                        // PHP server process
let phpLog = [];                       // last lines of PHP's output, for error reports
let win = null;
let baseUrl = '';
let port = 0;
let quitting = false;
let restarting = false;
let lastCrash = 0;                     // when PHP last stopped by itself (auto-restart once per 30 s)

// ── paths ────────────────────────────────────────────────────────────────

const appDir = app.isPackaged ? path.join(process.resourcesPath, 'app') : path.resolve(__dirname, '..');
// VSM_USER_DATA: another data folder (testing, or a second profile)
if (process.env.VSM_USER_DATA) app.setPath('userData', path.resolve(process.env.VSM_USER_DATA));
const dataDir = app.getPath('userData');
const storageDir = path.join(dataDir, 'Storage');
const stateFile = path.join(dataDir, 'desktop.json');

/**
 * The PHP already on this computer, in order: $VSM_PHP, Homebrew (Valet),
 * Herd, then any `php` on PATH. Returns { bin, tried }.
 */
function findPhp() {
  const home = app.getPath('home');
  const tried = [];
  const ok = p => { if (!p) return false; tried.push(p); try { return fs.statSync(p).isFile(); } catch { return false; } };
  const newest = (dir, re, sub) => {          // Herd for Windows: bin\php84\php.exe, bin\php83\php.exe …
    try {
      return fs.readdirSync(dir).filter(n => re.test(n)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        .map(n => path.join(dir, n, sub));
    } catch { return []; }
  };
  const cands = [process.env.VSM_PHP];
  if (IS_WIN) {
    const herd = path.join(home, '.config', 'herd', 'bin');
    cands.push(...newest(herd, /^php\d+$/, 'php.exe'), path.join(herd, 'php.exe'), 'C:\\ProgramData\\herd\\bin\\php.exe');
  } else {
    cands.push('/opt/homebrew/bin/php', '/usr/local/bin/php',
               path.join(home, 'Library', 'Application Support', 'Herd', 'bin', 'php'));
  }
  for (const dir of fullPath().split(path.delimiter)) cands.push(path.join(dir, IS_WIN ? 'php.exe' : 'php'));
  for (const c of cands) if (ok(c)) return { bin: c, tried };
  return { bin: null, tried: [...new Set(tried)] };
}

function readState() {
  try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; }
}
function writeState(patch) {
  try { fs.writeFileSync(stateFile, JSON.stringify({ ...readState(), ...patch }, null, 2)); } catch {}
}

// ── PHP server ───────────────────────────────────────────────────────────

function portFree(port) {
  return new Promise(resolve => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}
function anyPort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
async function pickPort() {
  const saved = readState().port;
  for (const p of [saved, PREFERRED_PORT].filter(Boolean)) if (await portFree(p)) return p;
  return anyPort();
}

/** PATH an app opened from the Dock lacks (it gets launchd's minimal one). */
function fullPath() {
  const parts = (process.env.PATH || '').split(path.delimiter);
  if (!IS_WIN) {
    const home = app.getPath('home');
    parts.push('/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', `${home}/.composer/vendor/bin`,
               '/usr/bin', '/bin', '/usr/sbin', '/sbin');
  }
  return [...new Set(parts.filter(Boolean))].join(path.delimiter);
}

function startPhp(port) {
  fs.mkdirSync(path.join(storageDir, 'sessions'), { recursive: true });
  const { bin, tried } = findPhp();
  if (!bin) {
    return fatal('PHP was not found.',
      'Site Manager uses the PHP that Valet (Homebrew) or Laravel Herd installs.\n'
      + (IS_WIN ? 'Install Laravel Herd, then open Site Manager again.' : 'Install it with:  brew install php   (or install Laravel Herd)')
      + '\n\nLooked in:\n' + tried.slice(0, 8).join('\n'));
  }
  const args = [
    '-d', 'display_errors=stderr',
    '-d', 'log_errors=0',
    '-d', 'memory_limit=1G',
    '-d', 'max_execution_time=0',
    '-d', 'hard_timeout=0',       // never kill the server when a stray time-limit timer fires
    '-d', 'upload_max_filesize=2G',
    '-d', 'post_max_size=2G',
    '-d', `session.save_path=${path.join(storageDir, 'sessions')}`,
    '-d', 'variables_order=EGPCS',
    '-S', `127.0.0.1:${port}`,
    '-t', appDir,
    path.join(appDir, 'includes', 'router.php'),
  ];
  const env = {
    ...process.env,
    PATH: fullPath(),
    VSM_DESKTOP: '1',
    VSM_STORAGE_DIR: storageDir,
    VSM_SITES_ROOT: readState().sitesRoot || '',      // '' → app.php uses the Valet / Herd parked folder
    HOME: process.env.HOME || app.getPath('home'),
  };
  if (!env.SHELL && !IS_WIN) env.SHELL = fs.existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/bash';
  // Several requests at once (terminal polling + indexing + the page).
  // Not supported by PHP on Windows — there the server is single-threaded.
  if (!IS_WIN) env.PHP_CLI_SERVER_WORKERS = '6';

  // Own process group (macOS): Stop can end the server and all its workers.
  php = spawn(bin, args, { cwd: appDir, env, windowsHide: true, detached: !IS_WIN });
  const keep = buf => {
    phpLog.push(...String(buf).split(/\r?\n/).filter(Boolean));
    if (phpLog.length > 200) phpLog = phpLog.slice(-200);
  };
  php.stdout.on('data', keep);
  php.stderr.on('data', keep);
  php.on('error', err => { keep(String(err)); fatal(`Could not start PHP (${bin}).`, err.message); });
  const proc = php;
  proc.on('exit', code => {
    if (php !== proc) return;            // stopped on purpose (stopPhp already cleared it)
    php = null;
    if (quitting || restarting) return;
    // End any workers left behind (they still hold the port).
    if (!IS_WIN) try { process.kill(-proc.pid, 'SIGKILL'); } catch {}
    // A one-off crash: restart quietly. A second one within 30 s: give up and show it.
    const now = Date.now();
    if (now - lastCrash > 30000) { lastCrash = now; keep(`PHP stopped (exit code ${code}); restarting`); restartPhp(); return; }
    fatal('The built-in PHP server stopped.', `Exit code ${code}\n\n${phpLog.slice(-25).join('\n')}`);
  });
}

function waitForServer(url, ms = 15000) {
  const until = Date.now() + ms;
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const req = http.get(url + '/login.php', res => { res.resume(); resolve(); });
      req.on('error', () => {
        if (Date.now() > until) reject(new Error('PHP did not answer in time.\n\n' + phpLog.slice(-25).join('\n')));
        else setTimeout(tryOnce, 150);
      });
      req.setTimeout(2000, () => req.destroy());
    };
    tryOnce();
  });
}

function stopPhp() {
  if (!php) return Promise.resolve();
  const proc = php;
  php = null;
  const gone = new Promise(r => { proc.once('exit', r); setTimeout(r, 3000); });
  try {
    if (IS_WIN) execFileSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else process.kill(-proc.pid, 'SIGTERM');   // the whole group: server + PHP_CLI_SERVER_WORKERS
  } catch {}
  return gone;
}

/** Restart PHP (new environment, e.g. another sites folder) and reload the page. */
async function restartPhp() {
  restarting = true;
  try {
    await stopPhp();
    startPhp(port);
    await waitForServer(baseUrl);
  } catch (err) {
    restarting = false;
    return fatal('Site Manager could not restart PHP.', err.message);
  }
  restarting = false;
  if (win) win.webContents.reload();
}

async function chooseSitesFolder() {
  const cur = readState().sitesRoot || '';
  const r = await dialog.showOpenDialog(win, {
    title: 'Choose the folder that holds your sites',
    message: 'Site Manager lists the sub-folders of this folder as sites (your Valet / Herd parked folder).',
    defaultPath: cur || app.getPath('home'),
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: 'Use This Folder',
  });
  if (r.canceled || !r.filePaths[0]) return;
  writeState({ sitesRoot: r.filePaths[0] });
  await restartPhp();
}

function fatal(title, detail) {
  if (quitting) return;
  quitting = true;
  dialog.showErrorBox('Site Manager', `${title}\n\n${detail || ''}`.trim());
  stopPhp();
  app.exit(1);
}

// ── window ───────────────────────────────────────────────────────────────

function isOwnUrl(url) {
  try { return new URL(url).origin === baseUrl; } catch { return false; }
}

// Schemes handed to the system: web + mail, and the editors' "open file" links.
const OUTSIDE_SCHEMES = new Set([
  'http:', 'https:', 'mailto:',
  'phpstorm:', 'jetbrains:', 'idea:', 'webstorm:', 'pycharm:',
  'vscode:', 'vscode-insiders:', 'vscodium:', 'cursor:', 'windsurf:', 'zed:',
  'subl:', 'txmt:', 'nova:', 'atom:',
]);

function openOutside(url) {
  let scheme = '';
  try { scheme = new URL(url).protocol.toLowerCase(); } catch { return; }
  const allowed = OUTSIDE_SCHEMES.has(scheme);
  console.log(`[open-outside] ${allowed ? 'open' : 'blocked'} ${scheme}`);
  if (!allowed) return;
  shell.openExternal(url).catch(err => {
    const name = scheme.replace(':', '');
    dialog.showMessageBox(win, { type: 'warning', message: `Could not open ${name}`,
      detail: `${err.message}\n\nIs ${name === 'phpstorm' ? 'PhpStorm' : name === 'vscode' ? 'VS Code' : name} installed?` });
  });
}

function createWindow() {
  const st = readState();
  const b = st.bounds || {};
  win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width || 1440, height: b.height || 900,
    minWidth: 980, minHeight: 620,
    title: 'Site Manager',
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0d12' : '#f5f6f8',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  if (st.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());

  // Links that leave the dashboard (sites, wp-admin, php.net docs, live URLs)
  // open in the normal browser, editor links (Open in PhpStorm / VS Code /
  // Cursor …) in that editor; our own pages stay in the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isOwnUrl(url)) return { action: 'allow' };
    openOutside(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (isOwnUrl(url)) return;
    e.preventDefault();
    openOutside(url);
  });
  // Downloads (exports, snapshots) go to the Downloads folder with a Save dialog.
  win.webContents.session.on('will-download', (_e, item) => {
    item.setSaveDialogOptions({ defaultPath: path.join(app.getPath('downloads'), item.getFilename()) });
  });

  const saveBounds = () => {
    if (!win || win.isDestroyed()) return;
    writeState({ maximized: win.isMaximized(), ...(win.isMaximized() || win.isFullScreen() ? {} : { bounds: win.getBounds() }) });
  };
  win.on('close', saveBounds);
  win.on('closed', () => { win = null; });

  win.loadURL(baseUrl + '/');
}

function buildMenu() {
  const template = [
    ...(IS_MAC ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Choose Sites Folder…', click: chooseSitesFolder },
        { label: 'Use Valet / Herd Parked Folder', click: () => { writeState({ sitesRoot: '' }); restartPhp(); } },
        { type: 'separator' },
        { label: 'Open Data Folder', click: () => shell.openPath(storageDir) },
        { label: 'Open in Browser', click: () => shell.openExternal(baseUrl + '/') },
        { type: 'separator' },
        IS_MAC ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },            // ⌘C / ⌘V / ⌘A / undo in the page
    {
      label: 'View',
      submenu: [
        { role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [{ label: 'Show PHP Log', click: () => dialog.showMessageBox({ type: 'info', message: 'PHP server output', detail: phpLog.slice(-40).join('\n') || '(empty)' }) }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ── first run: offer to bring over the data of a Valet install ───────────

async function maybeImportData() {
  if (fs.existsSync(path.join(storageDir, 'db.json')) || process.env.VSM_NO_IMPORT === '1') return;
  const old = path.join(app.getPath('home'), 'wordpress-dev', 'site-manager', 'Storage');
  const cands = [process.env.VSM_IMPORT_FROM, old].filter(Boolean);
  const from = cands.find(d => fs.existsSync(path.join(d, 'db.json')) && path.resolve(d) !== path.resolve(storageDir));
  if (!from) return;
  const { response } = await dialog.showMessageBox({
    type: 'question',
    buttons: ['Copy my data', 'Start fresh'],
    defaultId: 0, cancelId: 1,
    message: 'Use your existing Site Manager data?',
    detail: `Found settings, tasks and snapshots in:\n${from}\n\nThey will be copied (the original stays as it is).`,
  });
  if (response !== 0) return;
  fs.mkdirSync(storageDir, { recursive: true });
  // cache/ (code index, card meta) and term/ (old terminal logs) are rebuilt — skip them.
  for (const name of fs.readdirSync(from)) {
    if (['cache', 'term', 'sessions', 'db.json.lock'].includes(name)) continue;
    fs.cpSync(path.join(from, name), path.join(storageDir, name), { recursive: true, errorOnExist: false });
  }
}

// ── lifecycle ────────────────────────────────────────────────────────────

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(async () => {
    try {
      fs.mkdirSync(storageDir, { recursive: true });
      await maybeImportData();
      port = await pickPort();
      writeState({ port });
      baseUrl = `http://127.0.0.1:${port}`;
      startPhp(port);
      await waitForServer(baseUrl);
    } catch (err) {
      return fatal('Site Manager could not start.', err.message);
    }
    buildMenu();
    createWindow();
  });

  app.on('activate', () => { if (!win && baseUrl) createWindow(); });
  app.on('window-all-closed', () => { if (!IS_MAC) app.quit(); });
  app.on('before-quit', () => { quitting = true; stopPhp(); });
  // Last resort if Electron exits without before-quit (crash, kill): end the group synchronously.
  process.on('exit', () => { if (php && !IS_WIN) try { process.kill(-php.pid, 'SIGKILL'); } catch {} });
}
