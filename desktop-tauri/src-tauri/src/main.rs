//! Site Manager — desktop shell (Tauri).
//!
//! Uses the web view the system already has (WebKit on macOS, WebView2 on Windows) instead of
//! shipping Chromium, so the installer is a few MB.
//!
//! Starts PHP's built-in server on 127.0.0.1 with the dashboard
//! (includes/router.php keeps Storage/ and includes/ private) and shows it in
//! a window. Data lives in the user's app-data folder:
//!   macOS    ~/Library/Application Support/Site Manager/Storage
//!   Windows  %APPDATA%\Site Manager\Storage
//!
//! No PHP is bundled: Valet (Homebrew PHP) or Herd is required anyway — see
//! find_php(). VSM_PHP overrides it, VSM_USER_DATA the data folder,
//! VSM_NO_IMPORT=1 skips the first-run import.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "macos")]
mod mac_dialogs;

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use rfd::{MessageButtons, MessageDialog, MessageDialogResult, MessageLevel};
use serde_json::{json, Value};
use tauri::menu::{Menu, MenuItemBuilder, SubmenuBuilder};
use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

const PREFERRED_PORT: u16 = 17841; // stable port → localStorage (editor settings, tabs) survives restarts
const TITLE: &str = "Site Manager";

/// Schemes handed to the system: web + mail, and the editors' "open file" links.
const OUTSIDE_SCHEMES: &[&str] = &[
    "http", "https", "mailto",
    "phpstorm", "jetbrains", "idea", "webstorm", "pycharm",
    "vscode", "vscode-insiders", "vscodium", "cursor", "windsurf", "zed",
    "subl", "txmt", "nova", "atom",
];

struct Proc {
    pid: u32,
    done: Arc<(Mutex<bool>, Condvar)>,
}

struct Shell {
    app_dir: PathBuf,
    storage_dir: PathBuf,
    state_file: PathBuf,
    port: AtomicU16,
    php: Mutex<Option<Proc>>,
    log: Mutex<VecDeque<String>>,
    quitting: AtomicBool,
    restarting: AtomicBool,
    last_crash: Mutex<Option<Instant>>, // PHP stopped by itself: restart once per 30 s
    zoom: Mutex<f64>,
    windows: Mutex<u32>,
}

type S = Arc<Shell>;

impl Shell {
    fn base(&self) -> String {
        format!("http://127.0.0.1:{}", self.port.load(Ordering::SeqCst))
    }
    fn read_state(&self) -> Value {
        std::fs::read_to_string(&self.state_file).ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .filter(Value::is_object)
            .unwrap_or_else(|| json!({}))
    }
    fn write_state(&self, patch: Value) {
        let mut st = self.read_state();
        if let (Some(o), Some(p)) = (st.as_object_mut(), patch.as_object()) {
            for (k, v) in p { o.insert(k.clone(), v.clone()); }
        }
        let _ = std::fs::write(&self.state_file, serde_json::to_string_pretty(&st).unwrap_or_default());
    }
    fn keep_log(&self, line: String) {
        let mut l = self.log.lock().unwrap();
        l.push_back(line);
        while l.len() > 200 { l.pop_front(); }
    }
    fn log_tail(&self, n: usize) -> String {
        let l = self.log.lock().unwrap();
        l.iter().skip(l.len().saturating_sub(n)).cloned().collect::<Vec<_>>().join("\n")
    }
}

// ── paths ────────────────────────────────────────────────────────────────

/// Windows: drop the `\\?\` prefix Tauri / canonicalize() put on paths. PHP can't open
/// a script given as `\\?\C:\…` ("Failed opening required …router.php").
fn plain_path(p: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let s = p.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") { return PathBuf::from(format!(r"\\{rest}")); }
        if let Some(rest) = s.strip_prefix(r"\\?\") { return PathBuf::from(rest); }
    }
    p
}

fn home() -> PathBuf {
    let v = if cfg!(windows) { std::env::var_os("USERPROFILE") } else { std::env::var_os("HOME") };
    v.map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/"))
}

fn exe_name(n: &str) -> String {
    if cfg!(windows) { format!("{n}.exe") } else { n.to_string() }
}

/// PATH an app opened from the Dock lacks (it gets launchd's minimal one).
fn full_path() -> String {
    let sep = if cfg!(windows) { ';' } else { ':' };
    let mut parts: Vec<String> = std::env::var("PATH").unwrap_or_default().split(sep).map(String::from).collect();
    if !cfg!(windows) {
        let h = home().display().to_string();
        for p in ["/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin", &format!("{h}/.composer/vendor/bin"),
                  "/usr/bin", "/bin", "/usr/sbin", "/sbin"] {
            parts.push(p.to_string());
        }
    }
    let mut seen = std::collections::HashSet::new();
    parts.retain(|p| !p.is_empty() && seen.insert(p.clone()));
    parts.join(&sep.to_string())
}

/// The PHP already on this computer, in order: $VSM_PHP, Homebrew (Valet),
/// Herd, then any `php` on PATH. Returns (found, tried).
fn find_php() -> (Option<PathBuf>, Vec<String>) {
    let mut cands: Vec<PathBuf> = Vec::new();
    if let Some(p) = std::env::var_os("VSM_PHP") { cands.push(p.into()); }
    let h = home();
    if cfg!(windows) {
        let herd = h.join(".config").join("herd").join("bin");
        // Herd for Windows: bin\php84\php.exe, bin\php83\php.exe … newest first
        let mut vers: Vec<String> = std::fs::read_dir(&herd).into_iter().flatten().flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|n| n.len() > 3 && n.starts_with("php") && n[3..].chars().all(|c| c.is_ascii_digit()))
            .collect();
        vers.sort_by_key(|n| std::cmp::Reverse(n[3..].parse::<u32>().unwrap_or(0)));
        cands.extend(vers.iter().map(|v| herd.join(v).join("php.exe")));
        cands.push(herd.join("php.exe"));
        cands.push(PathBuf::from(r"C:\ProgramData\herd\bin\php.exe"));
    } else {
        cands.push("/opt/homebrew/bin/php".into());
        cands.push("/usr/local/bin/php".into());
        cands.push(h.join("Library/Application Support/Herd/bin/php"));
    }
    let sep = if cfg!(windows) { ';' } else { ':' };
    for d in full_path().split(sep) { cands.push(Path::new(d).join(exe_name("php"))); }

    let mut tried = Vec::new();
    for c in cands {
        let s = c.display().to_string();
        if !tried.contains(&s) { tried.push(s); }
        if c.is_file() { return (Some(c), tried); }
    }
    (None, tried)
}

// ── PHP server ───────────────────────────────────────────────────────────

fn port_free(p: u16) -> bool {
    TcpListener::bind(("127.0.0.1", p)).is_ok()
}

fn pick_port(sh: &Shell) -> u16 {
    let saved = sh.read_state().get("port").and_then(Value::as_u64).unwrap_or(0) as u16;
    for p in [saved, PREFERRED_PORT] {
        if p != 0 && port_free(p) { return p; }
    }
    TcpListener::bind(("127.0.0.1", 0)).and_then(|l| l.local_addr()).map(|a| a.port()).unwrap_or(PREFERRED_PORT)
}

fn start_php(app: &AppHandle, sh: &S) -> Result<(), String> {
    let sessions = sh.storage_dir.join("sessions");
    let _ = std::fs::create_dir_all(&sessions);
    let (bin, tried) = find_php();
    let Some(bin) = bin else {
        return Err(format!(
            "PHP was not found.\n\nSite Manager uses the PHP that Valet (Homebrew) or Laravel Herd installs.\n{}\n\nLooked in:\n{}",
            if cfg!(windows) { "Install Laravel Herd, then open Site Manager again." }
            else { "Install it with:  brew install php   (or install Laravel Herd)" },
            tried.iter().take(8).cloned().collect::<Vec<_>>().join("\n")));
    };
    let port = sh.port.load(Ordering::SeqCst);
    let mut cmd = Command::new(&bin);
    cmd.args(["-d", "display_errors=stderr", "-d", "log_errors=0", "-d", "memory_limit=1G",
              "-d", "max_execution_time=0", "-d", "hard_timeout=0", "-d", "upload_max_filesize=2G", "-d", "post_max_size=2G"])
        .arg("-d").arg(format!("session.save_path={}", sessions.display()))
        .args(["-d", "variables_order=EGPCS"])
        .arg("-S").arg(format!("127.0.0.1:{port}"))
        .arg("-t").arg(&sh.app_dir)
        .arg(sh.app_dir.join("includes").join("router.php"))
        .current_dir(&sh.app_dir)
        .env("PATH", full_path())
        .env("VSM_DESKTOP", "1")
        .env("VSM_STORAGE_DIR", &sh.storage_dir)
        .env("VSM_SITES_ROOT", sh.read_state().get("sitesRoot").and_then(Value::as_str).unwrap_or("")) // '' → Valet / Herd parked folder
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if std::env::var_os("HOME").is_none() { cmd.env("HOME", home()); }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        if std::env::var_os("SHELL").is_none() {
            cmd.env("SHELL", if Path::new("/bin/zsh").exists() { "/bin/zsh" } else { "/bin/bash" });
        }
        // Several requests at once (terminal polling + indexing + the page).
        // Not supported by PHP on Windows — there the server is single-threaded.
        cmd.env("PHP_CLI_SERVER_WORKERS", "6");
        // Own process group: stopping ends the server and all its workers.
        cmd.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }

    let mut child = cmd.spawn().map_err(|e| format!("Could not start PHP ({}).\n\n{e}", bin.display()))?;
    let pid = child.id();
    let done = Arc::new((Mutex::new(false), Condvar::new()));
    *sh.php.lock().unwrap() = Some(Proc { pid, done: done.clone() });

    fn pipe<R: Read + Send + 'static>(r: R, sh: S) {
        std::thread::spawn(move || for line in BufReader::new(r).lines().map_while(Result::ok) {
            if !line.is_empty() { sh.keep_log(line); }
        });
    }
    if let Some(o) = child.stdout.take() { pipe(o, sh.clone()); }
    if let Some(e) = child.stderr.take() { pipe(e, sh.clone()); }

    let (sh2, app2) = (sh.clone(), app.clone());
    std::thread::spawn(move || {
        let status = child.wait();
        let current = {
            let mut cur = sh2.php.lock().unwrap();
            let is = cur.as_ref().is_some_and(|p| p.pid == pid);
            if is { *cur = None; }
            is
        };
        { let (m, c) = &*done; *m.lock().unwrap() = true; c.notify_all(); }
        if current && !sh2.quitting.load(Ordering::SeqCst) && !sh2.restarting.load(Ordering::SeqCst) {
            // End any workers left behind (they still hold the port).
            #[cfg(unix)]
            unsafe { libc::kill(-(pid as i32), libc::SIGKILL); }
            let code = status.map(|s| s.to_string()).unwrap_or_else(|e| e.to_string());
            // A one-off crash: restart quietly. A second one within 30 s: give up and show it.
            let again = {
                let mut last = sh2.last_crash.lock().unwrap();
                let again = last.is_some_and(|t| t.elapsed() < Duration::from_secs(30));
                *last = Some(Instant::now());
                again
            };
            if again {
                fatal(&app2, &sh2, "The built-in PHP server stopped.", &format!("{code}\n\n{}", sh2.log_tail(25)));
            } else {
                sh2.keep_log(format!("PHP stopped ({code}); restarting"));
                restart_php(app2, sh2);
            }
        }
    });
    Ok(())
}

fn wait_for_server(sh: &Shell, ms: u64) -> Result<(), String> {
    let addr = ("127.0.0.1", sh.port.load(Ordering::SeqCst));
    let until = Instant::now() + Duration::from_millis(ms);
    loop {
        if TcpStream::connect(addr).is_ok() { return Ok(()); }
        if sh.php.lock().unwrap().is_none() || Instant::now() > until {
            return Err(format!("PHP did not answer in time.\n\n{}", sh.log_tail(25)));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// Stops PHP and its workers; waits up to 3 s for it to exit.
fn stop_php(sh: &Shell) {
    let Some(p) = sh.php.lock().unwrap().take() else { return };
    #[cfg(unix)]
    unsafe { libc::kill(-(p.pid as i32), libc::SIGTERM); } // the whole group: server + PHP_CLI_SERVER_WORKERS
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("taskkill").args(["/pid", &p.pid.to_string(), "/T", "/F"])
            .creation_flags(0x0800_0000).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
    let (m, c) = &*p.done;
    let g = m.lock().unwrap();
    let (g, res) = c.wait_timeout_while(g, Duration::from_secs(3), |d| !*d).unwrap();
    drop(g);
    #[cfg(unix)]
    if res.timed_out() { unsafe { libc::kill(-(p.pid as i32), libc::SIGKILL); } }
    #[cfg(not(unix))]
    let _ = res;
}

/// Restart PHP (new environment, e.g. another sites folder) and reload the page.
fn restart_php(app: AppHandle, sh: S) {
    std::thread::spawn(move || {
        sh.restarting.store(true, Ordering::SeqCst);
        stop_php(&sh);
        let r = start_php(&app, &sh).and_then(|_| wait_for_server(&sh, 15_000));
        sh.restarting.store(false, Ordering::SeqCst);
        match r {
            Err(e) => fatal(&app, &sh, "Site Manager could not restart PHP.", &e),
            Ok(()) => for w in app.webview_windows().values() { let _ = w.reload(); },
        }
    });
}

/// A check for PHP is running (the first-run page asks every few seconds).
static CHECKING: AtomicBool = AtomicBool::new(false);

/// Buttons of the first-run page (loading/setup.html), sent as vsm://<action>.
fn setup_action(app: &AppHandle, sh: &S, action: &str) {
    match action {
        "download" => {
            let url = if cfg!(windows) { "https://herd.laravel.com/windows" } else { "https://herd.laravel.com" };
            if let Ok(u) = Url::parse(url) { open_outside(app, &u); }
        }
        "quit" => app.exit(0),
        "check" => {
            if sh.php.lock().unwrap().is_some() || CHECKING.swap(true, Ordering::SeqCst) { return; }
            let (app, sh) = (app.clone(), sh.clone());
            std::thread::spawn(move || {
                let page = |js: String| if let Some(w) = app.get_webview_window("main") { let _ = w.eval(js.as_str()); };
                let (bin, tried) = find_php();
                if bin.is_none() {
                    page(format!("window.vsmStill && vsmStill({})", serde_json::to_string(&tried).unwrap_or_else(|_| "[]".into())));
                } else {
                    page("window.vsmStarting && vsmStarting()".into());
                    match start_php(&app, &sh).and_then(|_| wait_for_server(&sh, 15_000)) {
                        Ok(()) => if let (Some(w), Ok(u)) = (app.get_webview_window("main"), Url::parse(&format!("{}/", sh.base()))) {
                            let _ = w.navigate(u);
                        },
                        Err(e) => {
                            stop_php(&sh);
                            let msg = format!("PHP was found but did not start: {}", e.lines().next().unwrap_or(""));
                            page(format!("window.vsmError && vsmError({})", serde_json::to_string(&msg).unwrap_or_else(|_| "''".into())));
                        }
                    }
                }
                CHECKING.store(false, Ordering::SeqCst);
            });
        }
        _ => {}
    }
}

/// Error box, stop PHP, exit. Safe from any thread.
fn fatal(app: &AppHandle, sh: &S, title: &str, detail: &str) {
    if sh.quitting.swap(true, Ordering::SeqCst) { return; }
    stop_php(sh);
    let msg = format!("{title}\n\n{detail}").trim().to_string();
    let app2 = app.clone();
    let _ = app.run_on_main_thread(move || {
        MessageDialog::new().set_level(MessageLevel::Error).set_title(TITLE).set_description(&msg)
            .set_buttons(MessageButtons::Ok).show();
        app2.exit(1);
    });
}

// ── window ───────────────────────────────────────────────────────────────

fn is_own(sh: &Shell, url: &Url) -> bool {
    match url.scheme() {
        "about" | "blob" | "data" | "tauri" => true,
        "http" | "https" if url.host_str() == Some("tauri.localhost") => true, // the start page on Windows
        _ => url.origin().ascii_serialization() == sh.base(),
    }
}

fn open_outside(app: &AppHandle, url: &Url) {
    let scheme = url.scheme().to_ascii_lowercase();
    let allowed = OUTSIDE_SCHEMES.contains(&scheme.as_str());
    eprintln!("[open-outside] {} {scheme}:", if allowed { "open" } else { "blocked" });
    if !allowed { return; }
    let (u, app) = (url.to_string(), app.clone());
    std::thread::spawn(move || {
        if let Err(e) = tauri_plugin_opener::open_url(&u, None::<&str>) {
            let name = match scheme.as_str() { "phpstorm" => "PhpStorm", "vscode" => "VS Code", s => s }.to_string();
            let _ = app.run_on_main_thread(move || {
                MessageDialog::new().set_level(MessageLevel::Warning).set_title(TITLE)
                    .set_description(format!("Could not open {name}\n\n{e}\n\nIs {name} installed?")).show();
            });
        }
    });
}

fn create_window(app: &AppHandle, sh: &S, url: WebviewUrl, main: bool) -> tauri::Result<WebviewWindow> {
    let label = if main { "main".to_string() } else {
        let mut n = sh.windows.lock().unwrap(); *n += 1; format!("w{n}")
    };
    let st = sh.read_state();
    let b = st.get("bounds").cloned().unwrap_or(Value::Null);
    let num = |k: &str| b.get(k).and_then(Value::as_f64);
    let mut wb = WebviewWindowBuilder::new(app, &label, url)
        .title(TITLE)
        .inner_size(num("width").unwrap_or(1440.0), num("height").unwrap_or(900.0))
        .min_inner_size(980.0, 620.0)
        .disable_drag_drop_handler(); // let the page receive dropped files (uploads)
    if main {
        if let (Some(x), Some(y)) = (num("x"), num("y")) { wb = wb.position(x, y); }
        if st.get("maximized").and_then(Value::as_bool) == Some(true) { wb = wb.maximized(true); }
    }

    let (s1, a1) = (sh.clone(), app.clone());
    let (s2, a2) = (sh.clone(), app.clone());
    let wb = wb
        // Links that leave the dashboard (sites, wp-admin, php.net docs, live URLs)
        // open in the normal browser, editor links (Open in PhpStorm / VS Code /
        // Cursor …) in that editor; our own pages stay in the app.
        // One-click WP Admin (auto-login.php) always goes to the browser: in an app
        // window its redirect to the one-shot login file was fetched there first,
        // so the browser then got "page not found".
        .on_navigation(move |u| {
            // vsm://check | download | quit: buttons of the first-run page (loading/setup.html)
            if u.scheme() == "vsm" { setup_action(&a1, &s1, u.host_str().unwrap_or("")); return false; }
            if is_own(&s1, u) && u.path() != "/auto-login.php" { return true; }
            open_outside(&a1, u);
            false
        })
        .on_new_window(move |u, _features| {
            // New-tab links to phpMyAdmin go to the browser too, not another app window.
            if is_own(&s2, &u) && u.scheme() == "http" && u.path() != "/auto-login.php" && !u.path().starts_with("/phpmyadmin") {
                let (a, s) = (a2.clone(), s2.clone());
                let _ = a2.run_on_main_thread(move || { let _ = create_window(&a, &s, WebviewUrl::External(u), false); });
            } else {
                open_outside(&a2, &u);
            }
            NewWindowResponse::Deny
        })
        // Downloads (exports, snapshots) with a Save dialog, starting in Downloads.
        .on_download(|_wv, ev| match ev {
            DownloadEvent::Requested { destination, .. } => {
                let name = destination.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                let dir = destination.parent().map(Path::to_path_buf).unwrap_or_else(home);
                match rfd::FileDialog::new().set_directory(dir).set_file_name(name).save_file() {
                    Some(p) => { *destination = p; true }
                    None => false,
                }
            }
            _ => true,
        })
        .on_document_title_changed(|w, t| { let _ = w.set_title(if t.is_empty() { TITLE } else { &t }); });

    let win = wb.build()?;
    #[cfg(target_os = "macos")]
    mac_dialogs::install(&win);
    let z = *sh.zoom.lock().unwrap();
    if z != 1.0 { let _ = win.set_zoom(z); }
    Ok(win)
}

fn save_bounds(sh: &Shell, w: &tauri::Window) {
    let max = w.is_maximized().unwrap_or(false);
    let full = w.is_fullscreen().unwrap_or(false);
    if max || full { return sh.write_state(json!({ "maximized": max })); }
    let sf = w.scale_factor().unwrap_or(1.0);
    if let (Ok(p), Ok(s)) = (w.outer_position(), w.inner_size()) {
        let (p, s) = (p.to_logical::<f64>(sf), s.to_logical::<f64>(sf));
        sh.write_state(json!({ "maximized": false, "bounds": { "x": p.x, "y": p.y, "width": s.width, "height": s.height } }));
    }
}

fn focused(app: &AppHandle) -> Option<WebviewWindow> {
    let all = app.webview_windows();
    all.values().find(|w| w.is_focused().unwrap_or(false)).cloned()
        .or_else(|| all.get("main").cloned())
        .or_else(|| all.values().next().cloned())
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let item = |id: &str, text: &str, acc: Option<&str>| {
        let b = MenuItemBuilder::with_id(id, text);
        match acc { Some(a) => b.accelerator(a), None => b }.build(app)
    };
    let file = SubmenuBuilder::new(app, "File")
        .item(&item("choose", "Choose Sites Folder…", None)?)
        .item(&item("parked", "Use Valet / Herd Parked Folder", None)?)
        .separator()
        .item(&item("data", "Open Data Folder", None)?)
        .item(&item("browser", "Open in Browser", None)?)
        .separator();
    let file = if cfg!(target_os = "macos") { file.close_window() } else { file.quit() }.build()?;
    let edit = SubmenuBuilder::new(app, "Edit") // ⌘C / ⌘V / ⌘A / undo in the page
        .undo().redo().separator().cut().copy().paste().select_all().build()?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&item("reload", "Reload", Some("CmdOrCtrl+R"))?)
        .item(&item("devtools", "Toggle Developer Tools", Some(if cfg!(target_os = "macos") { "Alt+Cmd+I" } else { "Ctrl+Shift+I" }))?)
        .separator()
        .item(&item("zoom0", "Actual Size", Some("CmdOrCtrl+0"))?)
        .item(&item("zoomin", "Zoom In", Some("CmdOrCtrl+="))?)
        .item(&item("zoomout", "Zoom Out", Some("CmdOrCtrl+-"))?)
        .separator()
        .fullscreen()
        .build()?;
    let window = SubmenuBuilder::new(app, "Window").minimize().maximize().separator().close_window().build()?;
    let help = SubmenuBuilder::new(app, "Help").item(&item("phplog", "Show PHP Log", None)?).build()?;

    let menu = Menu::new(app)?;
    #[cfg(target_os = "macos")]
    menu.append(&SubmenuBuilder::new(app, TITLE)
        .about(None).separator().services().separator()
        .hide().hide_others().show_all().separator().quit().build()?)?;
    for m in [&file, &edit, &view, &window, &help] { menu.append(m)?; }
    Ok(menu)
}

fn on_menu(app: &AppHandle, id: &str) {
    let sh: S = app.state::<S>().inner().clone();
    match id {
        "choose" => {
            let cur = sh.read_state().get("sitesRoot").and_then(Value::as_str).unwrap_or("").to_string();
            let start = if cur.is_empty() { home() } else { PathBuf::from(cur) };
            if let Some(dir) = rfd::FileDialog::new().set_title("Choose the folder that holds your sites").set_directory(start).pick_folder() {
                sh.write_state(json!({ "sitesRoot": dir.display().to_string() }));
                restart_php(app.clone(), sh);
            }
        }
        "parked" => { sh.write_state(json!({ "sitesRoot": "" })); restart_php(app.clone(), sh); }
        "data" => { let _ = tauri_plugin_opener::open_path(&sh.storage_dir, None::<&str>); }
        "browser" => { let _ = tauri_plugin_opener::open_url(format!("{}/", sh.base()), None::<&str>); }
        "reload" => if let Some(w) = focused(app) { let _ = w.reload(); },
        "devtools" => if let Some(w) = focused(app) {
            if w.is_devtools_open() { w.close_devtools() } else { w.open_devtools() }
        },
        "zoom0" | "zoomin" | "zoomout" => {
            let mut z = sh.zoom.lock().unwrap();
            *z = match id { "zoomin" => (*z + 0.1).min(3.0), "zoomout" => (*z - 0.1).max(0.5), _ => 1.0 };
            for w in app.webview_windows().values() { let _ = w.set_zoom(*z); }
        }
        "phplog" => {
            let t = sh.log_tail(40);
            MessageDialog::new().set_title("PHP server output")
                .set_description(if t.is_empty() { "(empty)".into() } else { t }).show();
        }
        _ => {}
    }
}

// ── first run: offer to bring over the data of a Valet install ───────────

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let (src, dst) = (e.path(), to.join(e.file_name()));
        if e.file_type()?.is_dir() { copy_dir(&src, &dst)?; } else { std::fs::copy(&src, &dst)?; }
    }
    Ok(())
}

fn maybe_import_data(sh: &Shell) {
    if sh.storage_dir.join("db.json").exists() || std::env::var("VSM_NO_IMPORT").as_deref() == Ok("1") { return; }
    let mut cands: Vec<PathBuf> = std::env::var_os("VSM_IMPORT_FROM").map(PathBuf::from).into_iter().collect();
    cands.push(home().join("wordpress-dev").join("site-manager").join("Storage"));
    let Some(from) = cands.into_iter().find(|d| d.join("db.json").exists() && *d != sh.storage_dir) else { return };
    let r = MessageDialog::new()
        .set_level(MessageLevel::Info).set_title("Use your existing Site Manager data?")
        .set_description(format!("Found settings, tasks and snapshots in:\n{}\n\nThey will be copied (the original stays as it is).", from.display()))
        .set_buttons(MessageButtons::OkCancelCustom("Copy my data".into(), "Start fresh".into()))
        .show();
    let yes = matches!(r, MessageDialogResult::Ok) || matches!(&r, MessageDialogResult::Custom(s) if s == "Copy my data");
    if !yes { return; }
    let _ = std::fs::create_dir_all(&sh.storage_dir);
    // cache/ (code index, card meta) and term/ (old terminal logs) are rebuilt — skip them.
    for e in std::fs::read_dir(&from).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if ["cache", "term", "sessions", "db.json.lock"].contains(&name.as_str()) { continue; }
        let dst = sh.storage_dir.join(&name);
        let _ = if e.path().is_dir() { copy_dir(&e.path(), &dst) } else { std::fs::copy(e.path(), &dst).map(|_| ()) };
    }
}

// ── lifecycle ────────────────────────────────────────────────────────────

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = focused(app) { let _ = w.unminimize(); let _ = w.set_focus(); }
        }))
        .menu(build_menu)
        .on_menu_event(|app, ev| on_menu(app, ev.id().as_ref()))
        .on_window_event(|w, ev| {
            if w.label() == "main" {
                if let WindowEvent::CloseRequested { .. } = ev { save_bounds(&w.state::<S>(), w); }
            }
        })
        .setup(|app| {
            let handle = app.handle().clone();
            // The PHP app: bundled under Resources/app, or this repo when run with `tauri dev`.
            let bundled = app.path().resource_dir().map(|d| d.join("app")).ok().filter(|d| d.join("app.php").is_file());
            let app_dir = plain_path(bundled.unwrap_or_else(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").canonicalize().unwrap()));
            // Named after the product, not the bundle id.
            let data_dir = plain_path(std::env::var_os("VSM_USER_DATA").map(PathBuf::from)
                .unwrap_or_else(|| app.path().data_dir().unwrap_or_else(|_| home()).join(TITLE)));
            let storage_dir = data_dir.join("Storage");
            std::fs::create_dir_all(&storage_dir)?;
            let sh: S = Arc::new(Shell {
                app_dir, state_file: data_dir.join("desktop.json"), storage_dir,
                port: AtomicU16::new(0), php: Mutex::new(None), log: Mutex::new(VecDeque::new()),
                quitting: AtomicBool::new(false), restarting: AtomicBool::new(false), last_crash: Mutex::new(None),
                zoom: Mutex::new(1.0), windows: Mutex::new(0),
            });
            app.manage(sh.clone());

            maybe_import_data(&sh);
            let port = pick_port(&sh);
            sh.port.store(port, Ordering::SeqCst);
            sh.write_state(json!({ "port": port }));
            // No PHP yet (first run before Herd / Valet): a page with the steps that keeps
            // checking and opens the dashboard once PHP appears, instead of an error box.
            if find_php().0.is_none() {
                create_window(&handle, &sh, WebviewUrl::App("setup.html".into()), true)?;
                return Ok(());
            }
            if let Err(e) = start_php(&handle, &sh) {
                fatal(&handle, &sh, "Site Manager could not start.", &e);
                return Ok(());
            }
            // Show the window at once with a start page, then load the dashboard when PHP answers.
            let win = create_window(&handle, &sh, WebviewUrl::App("index.html".into()), true)?;
            std::thread::spawn(move || match wait_for_server(&sh, 15_000) {
                Ok(()) => { let _ = win.navigate(Url::parse(&format!("{}/", sh.base())).unwrap()); }
                Err(e) => fatal(&handle, &sh, "Site Manager could not start.", &e),
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Site Manager")
        .run(|app, ev| match ev {
            // macOS: closing the last window keeps the app in the Dock (like other Mac apps).
            #[cfg(target_os = "macos")]
            RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => {
                if app.webview_windows().is_empty() {
                    if let Some(sh) = app.try_state::<S>() {
                        let sh: S = sh.inner().clone();
                        if let Ok(u) = Url::parse(&format!("{}/", sh.base())) {
                            let _ = create_window(app, &sh, WebviewUrl::External(u), true);
                        }
                    }
                }
            }
            RunEvent::Exit => {
                if let Some(sh) = app.try_state::<S>() {
                    sh.quitting.store(true, Ordering::SeqCst);
                    stop_php(&sh);
                }
            }
            _ => {}
        });
}
