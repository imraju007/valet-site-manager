# Site Manager — desktop app (.dmg / .exe)

The dashboard as a normal app: Electron opens a window, starts PHP's built-in
server on `127.0.0.1` with the PHP already on the computer, and shows the
same pages Valet serves. The PHP / JS code is shared — nothing is copied or
forked.

```
Site Manager.app / Site Manager.exe
├── Electron window ── http://127.0.0.1:17841 (another free port if taken)
└── Resources/app/    index.php, api.php, includes/, components/, dist/, assets/
        ▲
        └── served by the PHP of Valet (Homebrew) or Herd — no PHP inside the app
```

## What the computer needs

The app replaces how Site Manager itself is served, not what it manages:

- **macOS:** Homebrew PHP + Laravel Valet (or Herd) + MySQL, as today.
- **Windows:** Laravel Herd.

**PHP:** the app uses `$VSM_PHP` if set, else Homebrew's
(`/opt/homebrew/bin/php`, `/usr/local/bin/php`), else Herd's, else the first
`php` on PATH. If none is found it says so and quits.

## Where things are

| | macOS | Windows |
|---|---|---|
| Data (settings, tasks, snapshots, exports, code index) | `~/Library/Application Support/Site Manager/Storage` | `%APPDATA%\Site Manager\Storage` |
| Window size, port, sites folder | `…/Site Manager/desktop.json` | same folder |

On the first start the app offers to **copy** the data of the Valet install
(`~/wordpress-dev/site-manager/Storage`, or the folder in `VSM_IMPORT_FROM`);
the original stays untouched.

**Sites folder:** the first folder parked in Valet / Herd. Change it in
*File › Choose Sites Folder…*. Site Manager lists that folder's sub-folders
plus Valet's linked sites, as before.

**Links:** web links open in the default browser; "Open in PhpStorm / VS Code
/ Cursor …" links (`phpstorm://`, `vscode://`, `cursor://` …) open the
editor. Other link types are ignored (list: `OUTSIDE_SCHEMES` in `main.js`).

## Develop

```bash
cd desktop
npm install            # Electron + electron-builder, into desktop/node_modules only
npm start              # runs the app from ../ (edit PHP/JS, then View › Reload)
```

## Build

```bash
npm run dist:mac-arm64   # Apple-silicon .dmg      → installer/mac/Site-Manager-1.0.0-mac-arm64.dmg
npm run dist:mac         # Apple-silicon + Intel .dmgs
npm run dist:win         # Windows installer        → installer/windows/Site-Manager-1.0.0-win-x64.exe
npm run dist:all         # all of the above
```

electron-builder works in `desktop/dist/`; when a build finishes,
`scripts/collect.mjs` copies the installers to the project's `installer/`
folder (`mac/`, `windows/`). `npm run collect` does just that copy again.
The installers are git-ignored (each is over GitHub's 100 MB file limit) —
share them through GitHub Releases or a drive instead.

The Windows `.exe` builds most reliably on Windows (or a `windows-latest`
GitHub Actions runner); the `.dmg` needs a Mac.

## Size

About 104 MB (.dmg) / 108 MB (.exe). Almost all of it is Electron's built-in
Chromium (≈200 MB unpacked); Site Manager itself is under 2 MB. Already
trimmed: no bundled PHP, English-only Chromium translations, README
screenshots left out, maximum compression. Going much smaller needs a
different shell (Tauri uses the system WebView: ≈5–10 MB).

## Signing (for other people's computers)

Unsigned builds work on your own machine:
- **macOS:** right-click the app › Open the first time (or `xattr -cr "/Applications/Site Manager.app"`).
- **Windows:** SmartScreen › More info › Run anyway.

To ship to others without warnings:
- **macOS:** Apple Developer ID ($99/yr). Set `CSC_LINK` / `CSC_KEY_PASSWORD`
  (the .p12) and `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID`,
  then add `"notarize": true` under `build.mac` in `package.json`.
- **Windows:** a code-signing certificate (`CSC_LINK` / `CSC_KEY_PASSWORD`) or
  Azure Trusted Signing (`build.win.azureSignOptions`).

## Known limits

- **Windows build is untested** (built on a Mac). PHP's built-in server
  answers one request at a time there, so the terminal panel's polling can
  make other clicks wait a moment (macOS runs 6 workers). Background terminal
  jobs are macOS-only, as before.
- The editor (CodeMirror) and fonts still load from cdnjs / Google Fonts, so
  the editor needs internet the first time. Bundling them is a next step.
- The app icon is `build/icon.svg`; run `npm run icon` (macOS) after changing it.

## Testing switches

- `VSM_USER_DATA=/some/folder` — use another data folder (your real data stays untouched).
- `VSM_NO_IMPORT=1` — skip the "copy existing data" question.
- `VSM_PHP=/path/to/php` — use this PHP.
