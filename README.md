# Valet Site Manager

A cross-platform local WordPress development dashboard. Manage all your `.test` sites, tasks, and tooling from one place.

Runs on **macOS** (Laravel Valet or Herd) and **Windows** (Laravel Herd).

## Demo

![Demo](assets/preview/demo.gif)

## Screenshots

**All sites** — list view with WordPress version, database size, plugins, theme and last change; or cards.

<p align="center">
  <img src="assets/preview/dashboard-dark.png" width="49%" alt="All sites, list view (dark)">
  <img src="assets/preview/dashboard-grid-dark.png" width="49%" alt="All sites, card view (dark)">
</p>

**Site page** — quick actions, site facts, open in PhpStorm / VS Code; and a built-in code editor with code navigation.

<p align="center">
  <img src="assets/preview/site-overview-dark.png" width="49%" alt="Site overview (dark)">
  <img src="assets/preview/editor-dark.png" width="49%" alt="File editor (dark)">
</p>

**⌘K palette** and **task board** per site.

<p align="center">
  <img src="assets/preview/palette-dark.png" width="49%" alt="Command palette">
  <img src="assets/preview/tasks-dark.png" width="49%" alt="Task board (dark)">
</p>

**Light theme and settings**

<p align="center">
  <img src="assets/preview/dashboard-light.png" width="32%" alt="All sites (light)">
  <img src="assets/preview/site-overview-light.png" width="32%" alt="Site overview (light)">
  <img src="assets/preview/tasks-light.png" width="32%" alt="Task board (light)">
  <img src="assets/preview/settings-dark.png" width="32%" alt="Settings (dark)">
  <img src="assets/preview/settings-light.png" width="32%" alt="Settings (light)">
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

See **[setup.md](setup.md)** for full step-by-step instructions for both platforms.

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

**Desktop app (.dmg / .exe):** the same dashboard in its own window, run by the
PHP Valet / Herd already installed — no `site-manager.test` needed. Valet / Herd and MySQL are still
required for the sites themselves. The installers are built on GitHub: Actions → *Desktop installers* → Run workflow
(see [.github/workflows/desktop.yml](.github/workflows/desktop.yml)); pushing a `v*` tag adds them to a Release.

---

## Features

### The window

Site Manager is laid out like a desktop app:

- **Sidebar** (left) — *All sites*, *Starred*, *WordPress*, *Static*, *Live now*, *HTTPS* and *Debug log on* filter the sites list, each with a count. Below: *Tasks*, *Databases* (phpMyAdmin), *Archived*, *Export / Import*, then *Settings* and the light/dark switch. Hide it with the toolbar button or `⌘\`.
- **Toolbar** — the current section's title, **Search or jump to… `⌘K`** (the command palette), a filter box (`/`), list/cards switch and **New site**.
- **Status bar** (bottom) — the latest action on the left; whether nginx, PHP and MySQL are answering, and how many sites are live, on the right. Click it to open the full activity log.

Surfaces are calm and solid in both themes; glass is only used for menus, the palette and sheets. The coloured background art from earlier versions can be turned back on in **Settings → Appearance → Window**.

### Sites list

Sites are listed as dense rows (or cards — switch in the toolbar): name with PHP / HTTPS / debug / live badges and the URL, then WordPress version, database name and size, plugin count, active theme and when the site last changed (newest edit to its plugins, themes, uploads or wp-config, or to a post). The slower facts load as rows scroll into view and are cached for 5 minutes in `Storage/cache/card-meta/`.

- Hover a row for **Open** and **Admin**; **⋯** has every other action.
- Click a row — or select it with `↑`/`↓` and press `Enter` — to open its **site page**.
- `O` opens the selected site in the browser, `A` opens WP Admin, `S` stars it. Click *Name* or *Updated* in the header to sort.
- ☆ on a row stars the site; starred sites have their own sidebar filter and show first in `⌘K`.

### Site page

Everything about one site on one page: name, badges, **Open**, **Admin**, your installed IDEs and **Finder** at the top, then tabs (`1`–`8` switch between them, `Esc` or ‹ goes back):

| Tab | What's in it |
|---|---|
| **Overview** | Quick actions, address, folder (copy), HTTPS, last change, WordPress version, active theme, plugins, database + size, debug log state, and a note that saves as you type |
| **Files** | The built-in file explorer and editor (below) |
| **Terminal** | The built-in terminal, already in the site's folder (Bash or WP-CLI) |
| **Database** *(WordPress)* | Name and size, open in phpMyAdmin, clean database, export — and **snapshots**: take, restore or delete full database copies |
| **Logs** *(WordPress)* | Debug log switch and the last 300 lines of `debug.log`, errors highlighted; refresh, open the file, clear |
| **Live URL** | Share the site on a public link (below) |
| **Tasks** | The site's tasks: tick them off, add new ones, or open the full board |
| **Settings** | PHP version, HTTPS, wp-config flags, edit wp-config.php, clone, export, archive / unarchive, delete |

Pages have their own address (`#site/<name>/<tab>`), so the browser's back button and bookmarks work.

### Command palette

`⌘K` (`Ctrl K`) opens a search over every site and action. Type a site name to jump to it, or a site plus an action — `bricks admin`, `divimerc logs`, `kirki live` — to run it straight away. With nothing typed it shows recent and starred sites and the general actions (New site, Export / Import, go to Tasks / Databases / Settings, switch theme, toggle sidebar, list or cards, run the setup wizard).

Toggle which row/card buttons appear in **Settings → Appearance → Action Buttons**.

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

The **Logs** tab of a WordPress site page (also *Debug Log* in a row's ⋯ menu):

- Switch `WP_DEBUG` / `WP_DEBUG_LOG` on or off (a *Debug log on* badge shows on the row and the page; the sidebar filter lists every site with it on)
- View the last 300 lines of `wp-content/debug.log`, errors and warnings highlighted
- Clear the log with one click

### Database Cleaner

**Clean database** on the **Database** tab (or *Clean DB* in the ⋯ menu) flushes the object cache, deletes all transients and removes post revisions — all via WP-CLI.

### File Explorer

Edit a site's files without a code editor: the **Files** tab of a site page (also the card's **Files** button, the **IDE** menu → *Built-in*, or `⌘K` → *site* Files; *Edit wp-config.php* opens that file directly).

It is laid out like an IDE: a **navigation bar** on top (`site › folders › file › Class › method()` — the class and function the cursor is in; click a folder for a dropdown of what's inside it — folders open in place, ←/→ and type-to-filter work — click the file for its folder, click a class or function for the file's outline; double-click shows it in the tree), a **tool strip** on the left (Files `⌘B`, Search in files, Go to file; Commands, Terminal, Full screen), the **file tree** (drag its edge to resize; dates and sizes can be turned on in ⚙ settings; package/build folders like `node_modules`, `vendor`, `dist`, `uploads` are tinted; files changed in the last hour are highlighted), **tabs** with a ⋮ menu, the editor (indent guides, a margin line at column 120, a ✓ / problems counter top-right) and an information-only **status bar** (line:column, line endings, encoding, indentation, language, size; Save appears when there are unsaved changes).

- **Edit** — click a file to open it in a tab. Syntax colouring for PHP, HTML, CSS/SCSS, JS/JSON, SQL, Markdown, YAML and shell; the file's own indentation (tabs or spaces) and line endings are kept. Unsaved tabs show a dot.
- **Editor settings** — ⚙ at the bottom of the tool strip (or `⌘,`): font, size, line height, ligatures, cursor; line numbers, indent guides, fold arrows, sticky lines (the class / function you're in stays pinned at the top while scrolling), show whitespace, right margin, wrap; auto-close brackets and tags, suggestions; live PHP/JSON checks; on save — remove trailing spaces, remove blank lines at the end, end with a newline; tab limit; hidden files and tree highlights. Searchable, applied live, saved in the browser.
- **Problems** — PHP files are checked (`php -l`) a moment after you stop typing and JSON files as you type: the line turns red, the scrollbar gets a red mark and the counter at the top right shows how many; click it to jump there.
- **Save** — `⌘S` / `Ctrl+S` or the Save button. PHP is syntax-checked first: a file with a parse error is not saved unless you choose *Save anyway*, so a typo can't take the site down. If the file changed on disk since you opened it (another editor, Git, a plugin update) you choose to overwrite it or load the new version.
- **Find** — `⌘F` find, `⌥⌘F` / `Ctrl+H` replace, `⌘L` / `Ctrl+G` go to line, `⌘/` comment out. `⌘P` / `Ctrl+P` finds any file or folder by name (`themes/style` matches paths). **Search in files** (`⇧⌘F`) searches the text of every file in the site — match case, whole word, regex, and *Only in* to limit it to paths like `wp-content/themes` or `.php`; click a result to open the file at that line.
- **Code navigation** — each site's classes, functions, methods, constants, WordPress hooks (`do_action` / `apply_filters`, `wp.hooks`), CSS variables, class selectors, SCSS/Less variables, mixins and keyframes are indexed in the background (PHP, JS/TS, Vue, CSS/SCSS/Less, Python, Ruby, Go, Rust, Java/Kotlin/C#/Dart, Swift, shell; `node_modules`, uploads and caches are skipped). Hover a name for its signature and docs (docblock / JSDoc / docstring: description, parameters, returns, since). `⌘`-click (`Ctrl`-click) — or `F12` — goes to where it is defined; with several definitions a list shows each with its file, folder and line. Works on hook names in `add_action( 'init', … )`, callbacks in strings, `class="…"`, `classList.add()`, `querySelector('.x')` and `var(--x)`. PHP's own functions link to php.net. `⌥⌘O` finds any symbol by name; `⌃-` / `⌃⇧-` go back / forward. The index lives in `Storage/cache/symbols/` (needs `pdo_sqlite`), updates only changed files, and re-reads a file when you save it; turn hover docs off in ⚙ Editor.
- **Edit like VS Code** — several cursors (`⌘D` next occurrence, `⇧⌘L` all, `⌥⌘↑/↓`, `⌥`-click), move / copy / delete lines (`⌥↑/↓`, `⇧⌥↑/↓`, `⇧⌘K`), autocomplete (HTML, CSS, JS, SQL, PHP and words in the file; `⌃Space`), matching words highlighted, sort lines, change case, block comments, zoom (`⌘=` / `⌘-`). **F1** (or `⇧⌘P`, or *Commands* in the status bar) lists every command with its shortcut. Click the language, *Ln/Col* or *Spaces* in the status bar to change them; right-click a tab for Close others / Close saved / Revert …
- **Terminal** (`` ⌃` `` or the terminal button) — a panel under the editor for `npm install`, `npm run dev`, `composer update`, `php -v` … Output appears as it's printed and long-running commands (dev servers, watchers) keep going until you press **Stop** / `⌃C`. Each terminal remembers its folder (`cd`); add more with `+`. Right-click a folder or file → **Open in terminal** to start in that folder. Your shell's `PATH` is used and nvm is loaded, so a project's `.nvmrc` picks its Node version. Programs can't read keyboard input — pass answers as flags (`npm init -y`). Running commands survive a page reload and are picked up again. (macOS; on Windows each command runs to completion first.)
- **Full screen** (the ⤢ button asks which kind) — only the editor and terminal. **Whole screen** (`⌃⌘F` / `Shift+Alt+Enter`) hides the browser's tabs and address bar too; `Esc` leaves. **Browser window** (`⌘K W` / `Ctrl+K W`) fills the browser window and keeps its tabs and address bar. `⌘B` shows or hides the file tree; the button leaves either kind.
- **Fold code** — arrows in the gutter mark both ends of every block (functions, classes, `if`s, arrays, comments, HTML tags): ▾ where it opens, ▴ where it closes. Click either one to collapse the block, ▸ or the `⋯` to expand it; hovering an arrow highlights both ends. *Collapse all* / *Expand all* are in the status bar (`⌘K ⌘0` / `⌘K ⌘J`), and `⌥⌘[` / `⌥⌘]` fold or unfold the block at the cursor.
- **Create, rename, move** — new file / new folder buttons above the tree, `F2` or right-click → Rename, drag items onto a folder to move them, or Cut / Copy / Paste and Duplicate from the right-click menu.
- **Upload** — drag files or whole folders from your computer onto a folder in the tree, or use the upload button. You're asked before existing files are replaced. The size limit is PHP's `upload_max_filesize` / `post_max_size`.
- **Delete** — moves the item to `Storage/trash/<site>/` (not the system trash). *Undo* appears right after; items stay there for 7 days.
- **Also** — download a file, or a folder as `.zip`; change permissions (644, 755 …); copy a path; images, video, audio and PDFs show a preview. Binary, non-UTF-8 and files over 5 MB open read-only with a download button.
- Open tabs and expanded folders are remembered per site, and stay open while you switch between the page's tabs.

Paths can't leave the site's folder. A folder that is a symlink (e.g. a plugin linked to a repo) can be browsed and its files edited; deleting or moving it acts on the link, never on the repo. The editor (CodeMirror 5) loads from cdnjs with pinned integrity hashes; offline, a plain text editor is used instead.

### Live URL

The site page's **Live URL** tab (or a card's **Live** button) puts a site on the internet through a free [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) — for showing a client, testing on a phone, or receiving webhooks. It needs `cloudflared`, which the setup wizard installs (the *Cloudflare Tunnel* item, ticked by default; or `brew install cloudflared` / `winget install --id Cloudflare.cloudflared`). No Cloudflare account.

- **Go live** gives a random `https://<words>.trycloudflare.com` address in 5–15 seconds; copy or open it from the same tab. Live sites get a pulsing *Live* badge, appear under *Live now* in the sidebar and are counted in the status bar.
- **Password** (WordPress) — tick *Ask visitors for a password* and visitors must enter it (any user name, e.g. `preview`) before seeing anything.
- **WordPress links** — while shared, a must-use plugin (`wp-content/mu-plugins/vsm-live-url.php`) rewrites links to `<site>.test` to the public address, for tunnel visitors only. Your local site, its database and settings are not changed. The plugin is removed when you stop sharing.
- **Stop sharing** ends it. The link also stops when the Mac sleeps or restarts; you get a new random address next time.
- Secured (HTTPS) sites are reached on port 443 locally, so Valet's http→https redirect doesn't get in the way.
- Anyone with the link can reach the site. Files nginx serves directly (uploads, a `debug.log` when debug logging is on) are not covered by the password. One-click **Admin** login is refused through the tunnel — log in with the WordPress user name and password.
- Quick tunnels are meant for testing: no uptime guarantee and a limit of about 200 requests in flight. For a fixed address on your own domain you need a named Cloudflare tunnel (not built in yet).
- Windows support is written but untested.

### Terminal

The **Terminal** tab of a site page (or a card's **Terminal** button, or `⌘K`) is a terminal already in that site's folder.

- Switch between **Bash** and **WP-CLI** at the top; each mode has one-click quick commands.
- ↑ / ↓ step through the commands you've run since opening the panel.
- Output stays dark in both themes.

### Activity Log

The status bar along the bottom of the window shows the latest action (create, clone, export, clean database…) and whether it is running, done or failed. Click it to open the full log: each action has a status dot, with every command and its output listed underneath. Steps that need `sudo` ask for the password right in the log. **Clear** empties it. The log keeps the last 100 actions in your browser (`localStorage`), not on the server.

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

For platform-specific troubleshooting see [setup.md](setup.md).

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
