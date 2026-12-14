# Valet Site Manager — Setup & Usage Guide

A local WordPress development dashboard served through Laravel Valet (macOS) or Laravel Herd (Windows). Manage all your sites, tasks, and tooling from one place at **http://site-manager.test**.

---

## Prerequisites

- **macOS** 12 Monterey or later, or **Windows** 10/11
- Admin access (Valet needs your Mac password once; Herd needs admin rights to install)
- An internet connection (the installers download Homebrew, PHP, Valet/Herd, etc.)

---

## Part 0 — Quick Setup with the Wizard (recommended)

The setup wizard checks what is already installed, installs only what is missing, and opens the dashboard. Every step is safe to run again — installed pieces are left alone.

### Step 1 — Put Site Manager inside your sites folder

Site Manager lists the folders **next to it**, so it must live inside the folder that holds your sites:

```
~/Sites/                  ← your sites folder (any name works, e.g. ~/wordpress-dev)
├── site-manager/         ← this app
├── my-project/
└── client-site/
```

Don't run it from `Downloads`, `Desktop` or `Documents` — the wizard will warn you if you do.

### Step 2 — Start the wizard

You don't need Apache, Nginx or PHP yet. The script installs PHP if it is missing, starts PHP's built-in web server on `127.0.0.1:8090`, and opens the wizard in your browser.

**macOS** — open Terminal (Cmd+Space → "Terminal"):
```bash
cd ~/Sites/site-manager
bash setup.sh
```
If PHP is missing it installs Homebrew (asks for your Mac password — nothing shows while you type, that's normal) and then PHP.

**Windows** — open PowerShell:
```powershell
cd $HOME\Herd\site-manager
powershell -ExecutionPolicy Bypass -File setup.ps1
```
If PHP is missing it installs Laravel Herd (which bundles PHP and Composer) with `winget`.

Keep the terminal window open until the wizard opens your dashboard, then press **Ctrl+C**.

> **Already have Valet or Herd?** Skip the script — just visit **http://site-manager.test**. The wizard opens on your first visit.
>
> **Port 8090 busy?** Run `PORT=8091 bash setup.sh` (macOS) or `$env:PORT=8091; powershell -ExecutionPolicy Bypass -File setup.ps1` (Windows).

### Step 3 — Follow the four wizard steps

**1 · System** — Your operating system is detected and pre-selected. Click **Continue**.

**2 · Applications** — Choose what to install. Each item shows **Installed** or **Not installed**.

| | macOS | Windows |
|---|---|---|
| Local server (required) | Laravel Valet | Laravel Herd (Valet for Windows) |
| Database | MySQL | MariaDB |
| WordPress CLI | WP-CLI | WP-CLI |
| Database GUI | phpMyAdmin (`phpmyadmin.test`) | phpMyAdmin (`phpmyadmin.test`) |
| Live URLs | Cloudflare Tunnel (`cloudflared`) | Cloudflare Tunnel (`cloudflared`) |
| Added automatically | Homebrew, PHP, Composer | — (bundled with Herd) |

Ticking phpMyAdmin also ticks the database it needs; unticking the database unticks phpMyAdmin.

**3 · Install** — Only the missing pieces are installed, one at a time, with live output.

- **macOS:** enter your Mac password once — `valet install` needs it to configure Nginx and the `.test` DNS resolver. It is used for that install only and never stored.
- **Homebrew** (macOS, if missing) opens in a Terminal window because its installer needs you there. Enter your password in that window; the wizard notices when Homebrew is ready and carries on.
- If a step fails, read the output, then click **Retry** or **Skip** on that row.
- Keep the tab open while it runs — a reload is fine, the wizard re-checks and continues from what is installed.

**4 · Start** — Shows the sites folder that will be parked. Click **Start & open dashboard** to:

1. park the sites folder (`valet park` / `herd park`) so every folder inside gets its own `.test` address,
2. start MySQL (macOS),
3. set the phpMyAdmin link (if installed),
4. open **http://site-manager.test**.

Done — you can stop the terminal script with **Ctrl+C**.

### Running the wizard again

Open **Settings → Setup Wizard → Open setup wizard**, or visit **http://site-manager.test/?setup**. Use it to add phpMyAdmin or Cloudflare Tunnel (for **Live** URLs) later, or to check what is installed. It never removes anything, and your sites, databases, tasks and settings are not touched.

Don't want the wizard? Click **Skip setup — I'll configure it myself** at the bottom-left (click twice to confirm) and follow the manual steps below.

---

## Manual Install (alternative to the wizard, macOS)

Everything below is what the wizard automates. Use it if you prefer to install by hand.

## Part 1 — Install the Stack

### Step 1 — Xcode Command Line Tools

```bash
xcode-select --install
```

A dialog will appear — click **Install**. This takes a few minutes. Required for Git and build tools.

### Step 2 — Homebrew

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

When it finishes, follow the **"Next steps"** printed at the end to add Homebrew to your PATH. For Apple Silicon Macs this usually means adding this to `~/.zprofile`:

```bash
echo 'eval "$(/opt/homebrew/bin/brew shellenv)"' >> ~/.zprofile
eval "$(/opt/homebrew/bin/brew shellenv)"
```

Verify:
```bash
brew --version
```

### Step 3 — PHP

```bash
brew install php
```

Verify:
```bash
php -v   # should print PHP 8.x.x
```

### Step 4 — Composer

```bash
brew install composer
```

Add Composer's global bin to your PATH. Open `~/.zshrc` (or `~/.zprofile`) and add:

```bash
export PATH="$HOME/.composer/vendor/bin:$PATH"
```

Reload:
```bash
source ~/.zshrc
```

Verify:
```bash
composer --version
```

### Step 5 — Laravel Valet

```bash
composer global require laravel/valet
valet install
```

Valet installs Nginx, sets up a local DNS resolver for `.test` domains, and starts running as a background service.

Verify:
```bash
valet --version
ping -c1 anything.test   # should resolve to 127.0.0.1
```

### Step 6 — MySQL

```bash
brew install mysql
brew services start mysql
```

Secure the installation (set a root password if you want one):
```bash
mysql_secure_installation
```

> **Tip:** Valet Site Manager defaults to `root` with no password (`host: 127.0.0.1`). If you set a password, enter it in **Settings → Database Configuration** after setup.

Verify MySQL is running:
```bash
brew services list | grep mysql
```

### Step 7 — WP-CLI

```bash
brew install wp-cli
```

Verify:
```bash
wp --version
```

If `wp` is not found by Valet's PHP process later, symlink it:
```bash
sudo ln -sf $(which wp) /usr/local/bin/wp
```

---

## Part 2 — Set Up Your Dev Environment

### Step 8 — Create a sites directory and park it with Valet

```bash
mkdir ~/wordpress-dev
cd ~/wordpress-dev
valet park
```

`valet park` tells Valet to automatically serve every subdirectory here as `<folder-name>.test`. Any new folder you create instantly gets a `.test` domain — no extra config needed.

### Step 9 — Place Valet Site Manager

Clone or copy the `site-manager` folder into your sites directory:

```bash
# If cloning from a repo:
git clone <repo-url> ~/wordpress-dev/site-manager

# Or if you already have it, just move it:
mv /path/to/site-manager ~/wordpress-dev/site-manager
```

Because `~/wordpress-dev` is already parked, `site-manager.test` resolves automatically. You only need to explicitly link it if the folder is **not** inside a parked directory:

```bash
cd ~/wordpress-dev/site-manager
valet link site-manager
```

Verify the link exists:
```bash
valet links
```

### Step 10 — Open the dashboard

Visit **http://site-manager.test** in your browser.

You should see the dashboard listing all sites under `~/wordpress-dev`.

---

## Part 3 — Configuration

### Settings → WP Admin Config

Set the default admin credentials used when creating new WordPress sites and for one-click auto-login.

| Field    | Default | Notes                                          |
|----------|---------|------------------------------------------------|
| Username | admin   |                                                |
| Password | admin   |                                                |
| Email    | _(auto)_ | Use `{sitename}` as a placeholder, e.g. `admin@{sitename}.test` |

### Settings → Database Configuration

Set the MySQL connection details used when creating new sites.

| Field    | Default   |
|----------|-----------|
| Host     | 127.0.0.1 |
| User     | root      |
| Password | _(empty)_ |

### Settings → New Site Defaults

Pre-fill the plugins and themes to install on every new WordPress site. One per line, using the WordPress.org slug or a URL to a zip file.

### Settings → Appearance

Switch between built-in color presets (Cyber, Emerald, Purple, Amber, Rose) or create your own custom preset using the color picker.

---

## Part 4 — Using the Dashboard

### Site Cards

Every site under your parked directory appears as a card. Each card shows:

- Site name and `.test` URL
- Quick-launch buttons:

| Button   | Action                                              |
|----------|-----------------------------------------------------|
| **Open** | Opens the site URL in your default browser          |
| **Admin** | One-click login to `wp-admin` (WordPress sites)    |
| **Terminal** | Opens a Terminal window `cd`'d into the site root |
| **WP-CLI** | Opens Terminal running `wp shell` in the site     |
| **Finder** | Opens the site folder in Finder                   |
| **VS Code / Cursor / PHPStorm** | Opens the site in your IDE     |

You can choose which buttons to show in **Settings → Appearance → Action Buttons**.

### Create a New Site

Click **New Site** in the top navigation.

**WordPress site:**
1. Enter a site name (lowercase, hyphens allowed — becomes the `.test` domain)
2. Select **WordPress** as the type
3. Optionally override plugins, themes, or folder structure for this site
4. Click **Create**

The dashboard will run the full WordPress install — core download, database creation, config, install, plugins, themes, and Valet link — and stream each step live in the activity log.

**Static site:**
1. Enter a site name
2. Select **Static** as the type
3. Optionally provide a JSON folder structure to scaffold
4. Click **Create**

### One-Click Admin Login

Each WordPress site card has an **Admin** button that automatically logs you into `wp-admin` without typing credentials. It reads the username/password from **Settings → WP Admin Config**.

### Debug Log

Click the **Bug** icon on any WordPress site card to:
- Toggle `WP_DEBUG` / `WP_DEBUG_LOG` on or off
- View the last 300 lines of `wp-content/debug.log` in a live panel
- Clear the log with one click

### Database Cleaner

Click the **DB** icon on any site card to:
- Flush the object cache (`wp cache flush`)
- Delete all transients (`wp transient delete --all`)
- Delete all post revisions

### Tasks

Click **Tasks** in the top navigation to open the task board for any site. Each site has its own task list. Tasks support:

- Title, description, priority (low / medium / high), due date
- Status: **Todo → In Progress → Done**
- Subtasks with individual status tracking
- A ring progress indicator on each card

### Activity Log

The activity log opens automatically whenever an action runs (create site, debug toggle, DB clean, etc.). It shows a terminal-style output of every command executed, with exit status, the exact command run, and its output — just like a real terminal.

---

## Part 5 — Folder Structure

```
wordpress-dev/
├── site-manager
├── my-project/            ← WordPress site → my-project.test
├── client-site/           ← Another site → client-site.test
└── static-site/           ← Static site → static-site.test
```

`Storage/db.json` is created automatically on first use and stores all tasks and settings. It is safe to edit manually — the app will migrate any old format automatically.

---

## Troubleshooting

**Wizard: an install step failed**
Read the output under the queue — it is the installer's own message. Fix the cause (network, disk space, a wrong password) and click **Retry**, or **Skip** that step and install it by hand using the manual steps above.

**Wizard: "Finished, but not detected"**
The installer exited cleanly but the app cannot find the tool on its PATH. Open a new terminal and check (`brew --version`, `valet --version`, `wp --version`), then click **Retry**.

**Wizard: the page stops updating during the Valet install**
`valet install` restarts PHP and Nginx; the wizard keeps polling for up to ~2 minutes. If it gives up, reload the page — it re-checks and continues.

**`bash setup.sh` says the address is already in use**
Another program is on port 8090. Run `PORT=8091 bash setup.sh`.

**Site not loading at `.test`**
```bash
valet start          # ensure Valet is running
valet links          # confirm site-manager is linked
ping -c1 site-manager.test   # should return 127.0.0.1
```

**`wp: command not found` during site creation**
```bash
sudo ln -sf $(which wp) /usr/local/bin/wp
```

**MySQL connection refused when creating a site**
```bash
brew services start mysql
```
Then confirm your credentials in **Settings → Database Configuration**.

**Auto-login fails**
Confirm the username and password in **Settings → WP Admin Config** match the actual WP admin account for that site.

**PHP version mismatch**
```bash
php -v          # CLI version
valet php -v    # Valet's PHP version
```
Both should match. Switch with `valet use php@8.2` if needed.

**Permission denied errors**
```bash
sudo chown -R $(whoami) ~/wordpress-dev
```
