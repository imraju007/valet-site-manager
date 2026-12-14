# Valet Site Manager

A cross-platform local WordPress development dashboard. Manage all your `.test` sites, tasks, and tooling from one place.

Runs on **macOS** (Laravel Valet or Herd) and **Windows** (Laravel Herd).

## Demo

![Demo](assets/preview/demo.gif)

## Screenshots

<p align="center">
  <img src="assets/preview/dashboard-dark.png" width="32%">
  <img src="assets/preview/dashboard-dark-list.png" width="32%">
  <img src="assets/preview/dashboard-light.png" width="32%">
  <img src="assets/preview/tasks-dark.png" width="32%">
  <img src="assets/preview/tasks-light.png" width="32%">
  <img src="assets/preview/settings-dark.png" width="32%">
  <img src="assets/preview/settings-light.png" width="32%">
  <img src="assets/preview/archive-dark.png" width="32%">
  <img src="assets/preview/archive-light.png" width="32%">
</p>

---

## Platform Support

| | macOS | Windows |
|---|---|---|
| Local server | Laravel Valet **or** Laravel Herd | Laravel Herd |
| PHP | Homebrew or Herd built-in | Herd built-in |
| MySQL | Homebrew | Standalone installer |
| WP-CLI | Homebrew | Via Composer |
| Terminal | Terminal.app / iTerm2 | Windows Terminal / PowerShell |
| Folder picker | Native (osascript) | Native (PowerShell WinForms) |

---

## Installation

**Easiest:** put this folder inside your sites folder (e.g. `~/Sites/site-manager`) and run the setup wizard:

- macOS: `bash setup.sh`
- Windows: `powershell -ExecutionPolicy Bypass -File setup.ps1`

The script makes sure PHP exists, then opens a 4-step wizard (system → applications → install → start) that installs whatever is missing — Valet/Herd, MySQL/MariaDB, WP-CLI, phpMyAdmin, Cloudflare Tunnel (for Live URLs) — and opens the dashboard. Already have Valet or Herd? Just visit the site; the wizard opens on the first visit. Re-run it any time from **Settings → Setup Wizard**.

See **[install.md](install.md)** for full step-by-step instructions for both platforms.

**Quick start (macOS):**
```bash
brew install php composer mysql wp-cli
composer global require laravel/valet && valet install
brew services start mysql
mkdir ~/wordpress-dev && cd ~/wordpress-dev && valet park
git clone <repo-url> site-manager
```
Visit **http://site-manager.test**

**Quick start (Windows):**
1. Install [Laravel Herd](https://herd.laravel.com) — it bundles PHP, Nginx, and `.test` DNS
2. Install [Composer](https://getcomposer.org/Composer-Setup.exe) and run `composer global require wp-cli/wp-cli-bundle`
3. Install [MySQL Community](https://dev.mysql.com/downloads/installer/)
4. Clone into `%USERPROFILE%\Herd\`: `git clone <repo-url> site-manager`

Visit **http://site-manager.test**

---

## Features

### Site Cards

Every site in your parked directory appears as a card showing its name, URL, type badge, SSL status, and debug indicator.

Under the path, a strip of labelled cells shows the WordPress version, database name and size, plugin count, the active theme (with how many themes are installed), and when the site last changed (newest edit to its plugins, themes, uploads or wp-config, or to a post in the database). Database size, theme and last change load once the card scrolls into view and are cached for 5 minutes in `Storage/cache/card-meta/`.

| Button | Action |
|--------|--------|
| **Open** | Opens the site in your browser |
| **Admin** | One-click login to `wp-admin` |
| **Terminal** | Opens the built-in terminal for the site (see below) |
| **WP-CLI** | (⋯ menu) Opens the built-in terminal in WP-CLI mode |
| **Files** | Opens the built-in file explorer and editor (see below) |
| **Live** | Shares the site on a public `https://…trycloudflare.com` link (see below) |
| **Explorer / Finder** | Opens the site folder in your file browser |
| **IDE** | Opens the site in VS Code, Cursor, or PhpStorm — or, under *Built-in*, the File Explorer / wp-config.php editor |

Toggle which buttons appear in **Settings → Appearance → Action Buttons**.

### Create a New Site

Click **New Site** and fill in the form. For a WordPress site the dashboard will:

1. Create the folder and Valet/Herd link
2. Download WordPress core
3. Create the MySQL database
4. Write `wp-config.php`
5. Run the WordPress installer
6. Install any default plugins and themes from **Settings → New Site Defaults**

Each step streams live in the activity log panel.

### Debug Log

Click the **Bug** icon on any WordPress site card to:

- Toggle `WP_DEBUG` / `WP_DEBUG_LOG` on or off (badge appears in the card header when enabled)
- View the last 300 lines of `wp-content/debug.log`
- Clear the log with one click

### Database Cleaner

Click the **DB** icon to flush the object cache, delete all transients, and remove post revisions — all via WP-CLI.

### File Explorer

Edit a site's files without a code editor. Open it with a card's **Files** button, or hover the **IDE** button → *Built-in* → **File Explorer** (WordPress sites also get **Edit wp-config.php** there). Switch sites from the drop-down at the top.

- **Edit** — click a file to open it in a tab. Syntax colouring for PHP, HTML, CSS/SCSS, JS/JSON, SQL, Markdown, YAML and shell; the file's own indentation (tabs or spaces) and line endings are kept. Unsaved tabs show a dot.
- **Save** — `⌘S` / `Ctrl+S` or the Save button. PHP is syntax-checked first: a file with a parse error is not saved unless you choose *Save anyway*, so a typo can't take the site down. If the file changed on disk since you opened it (another editor, Git, a plugin update) you choose to overwrite it or load the new version.
- **Find** — `⌘F` find, `⌥⌘F` / `Shift+Ctrl+F` replace, `⌘L` go to line, `⌘/` comment out. `⌘P` / `Ctrl+P` finds any file or folder by name (`themes/style` matches paths).
- **Fold code** — arrows in the gutter mark both ends of every block (functions, classes, `if`s, arrays, comments, HTML tags): ▾ where it opens, ▴ where it closes. Click either one to collapse the block, ▸ or the `⋯` to expand it; hovering an arrow highlights both ends. *Collapse all* / *Expand all* are in the status bar (`⌘K ⌘0` / `⌘K ⌘J`), and `⌥⌘[` / `⌥⌘]` fold or unfold the block at the cursor.
- **Create, rename, move** — new file / new folder buttons above the tree, `F2` or right-click → Rename, drag items onto a folder to move them, or Cut / Copy / Paste and Duplicate from the right-click menu.
- **Upload** — drag files or whole folders from your computer onto a folder in the tree, or use the upload button. You're asked before existing files are replaced. The size limit is PHP's `upload_max_filesize` / `post_max_size`.
- **Delete** — moves the item to `Storage/trash/<site>/` (not the system trash). *Undo* appears right after; items stay there for 7 days.
- **Also** — download a file, or a folder as `.zip`; change permissions (644, 755 …); copy a path; images, video, audio and PDFs show a preview. Binary, non-UTF-8 and files over 5 MB open read-only with a download button.
- Open tabs and expanded folders are remembered per site. With the terminal open, the explorer sits beside it.

Paths can't leave the site's folder. A folder that is a symlink (e.g. a plugin linked to a repo) can be browsed and its files edited; deleting or moving it acts on the link, never on the repo. The editor (CodeMirror 5) loads from cdnjs with pinned integrity hashes; offline, a plain text editor is used instead.

### Live URL

The card's **Live** button puts a site on the internet through a free [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) — for showing a client, testing on a phone, or receiving webhooks. It needs `cloudflared`, which the setup wizard installs (the *Cloudflare Tunnel* item, ticked by default; or `brew install cloudflared` / `winget install --id Cloudflare.cloudflared`). No Cloudflare account.

- **Go live** gives a random `https://<words>.trycloudflare.com` address in 5–15 seconds; copy or open it from the same window. A live site's button turns green with a pulsing dot.
- **Password** (WordPress) — tick *Ask visitors for a password* and visitors must enter it (any user name, e.g. `preview`) before seeing anything.
- **WordPress links** — while shared, a must-use plugin (`wp-content/mu-plugins/vsm-live-url.php`) rewrites links to `<site>.test` to the public address, for tunnel visitors only. Your local site, its database and settings are not changed. The plugin is removed when you stop sharing.
- **Stop sharing** ends it. The link also stops when the Mac sleeps or restarts; you get a new random address next time.
- Secured (HTTPS) sites are reached on port 443 locally, so Valet's http→https redirect doesn't get in the way.
- Anyone with the link can reach the site. Files nginx serves directly (uploads, a `debug.log` when debug logging is on) are not covered by the password. One-click **Admin** login is refused through the tunnel — log in with the WordPress user name and password.
- Quick tunnels are meant for testing: no uptime guarantee and a limit of about 200 requests in flight. For a fixed address on your own domain you need a named Cloudflare tunnel (not built in yet).
- Windows support is written but untested.

### Terminal

The card's **Terminal** button opens a terminal panel beside the dashboard, already in that site's folder. The dashboard narrows to make room (site cards drop to 2 columns on screens up to 1920px wide); on phones the panel covers the page.

- Switch between **Bash** and **WP-CLI** at the top; each mode has one-click quick commands.
- ↑ / ↓ step through the commands you've run since opening the panel.
- Output stays dark in both themes.

### Activity Log

A bar along the bottom of the window shows the latest action (create, clone, export, clean database…) and whether it is running, done or failed. Click it to open the full log: each action has a status dot, with every command and its output listed underneath. Steps that need `sudo` ask for the password right in the log. **Clear** empties it. The log keeps the last 100 actions in your browser (`localStorage`), not on the server.

### Tasks

A per-site task board with title, description, priority, due date, status (Todo / In Progress / Done), subtasks, and a ring progress indicator.

### Archive

Archive sites you're not actively working on. Archived sites are hidden from the main dashboard and can be restored at any time.

### Export / Import

Move or duplicate a site as one file. **Export / Import** in the Sites toolbar (or **Export** in a card's ⋯ menu):

- **Export** — pick one or more sites. Each becomes `Storage/exports/<site>-<date>.vsm.tar.gz` holding the site folder (wp-config.php included), the full database, its HTTPS and isolated-PHP setting, and its notes, tasks and DB snapshots. `node_modules`, `.git` and page caches are left out by default. Download it or open the folder from the same window.
- **Import** — choose an export (from disk or the saved list), then either *add it as a new site* (any name and folder) or *replace an existing site*. The importer creates the database, imports it, rewrites the address (plain and JSON-escaped `http:\/\/` forms) and the folder path when they change, links the site, and restores HTTPS, PHP, notes, tasks and snapshots. The database user and password come from **Settings → DB Config**, so an export from another machine works here.
- Replacing first saves the current database as a snapshot (`before-import-…`). If any step fails, every step is undone: a new site is removed, a replaced site gets its original folder and database back.
- Both run in the background with a live log; closing the window does not stop them.
- Not supported yet: WordPress multisite. Folders that are symlinks (e.g. a plugin linked to a repo) are saved as links, not their contents — the export log lists them.
- An export contains the database (users, orders, password hashes) and wp-config.php — keep it private.

---

## Configuration

### Settings → WP Admin Config

Default credentials for new WordPress installs and one-click admin login.

| Field | Default | Notes |
|-------|---------|-------|
| Username | `admin` | |
| Password | `admin` | |
| Email | _(auto)_ | Use `{sitename}` as a placeholder |

### Settings → DB Config

MySQL connection used when creating new sites.

| Field | Default | Notes |
|-------|---------|-------|
| Host | `127.0.0.1` | Always use `127.0.0.1`, not `localhost` |
| User | `root` | |
| Password | _(empty)_ | Set if you configured one during MySQL install |

### Settings → New Site Defaults

Plugins and themes to install on every new WordPress site. One per line — WordPress.org slugs or zip URLs.

### Settings → Appearance

Switch between built-in color presets (Cyber, Emerald, Purple, Amber, Rose) or build a custom preset with the color picker.

---

## Folder Structure

```
~/wordpress-dev/          ← parked directory (macOS)
%USERPROFILE%\Herd\       ← parked directory (Windows)
├── site-manager/         ← this app → site-manager.test
├── my-project/           ← WordPress site → my-project.test
├── client-site/          ← another site → client-site.test
└── static-site/          ← static site → static-site.test
```

`Storage/db.json` is created on first use and stores all tasks and settings.

---

## Troubleshooting

For platform-specific troubleshooting see [install.md](install.md).

**Site not loading at `.test`**
```bash
# macOS
valet start && valet links

# Windows — check Herd tray icon is running, then:
herd links
```

**`wp: command not found` during site creation**
```bash
# macOS
sudo ln -sf $(which wp) /usr/local/bin/wp

# Windows
composer global require wp-cli/wp-cli-bundle
```

**MySQL connection refused**
```bash
# macOS
brew services start mysql

# Windows (PowerShell as Admin)
Start-Service MySQL80
```

**Auto-login fails**

Confirm the credentials in **Settings → WP Admin Config** match the actual WordPress admin account for that site.

**PHP version mismatch**
```bash
# macOS
php -v && valet php -v    # switch: valet use php@8.2

# Windows
php -v && herd php -v     # switch in Herd tray app
```
