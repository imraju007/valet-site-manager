// After `tauri build`: copy the installers to <repo>/installer/{mac,windows}
// as Site-Manager-<version>-<os>-<arch>.<ext> (same names as the Electron build).
import { readdirSync, copyFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const target = resolve(here, '../src-tauri/target');
const dest = resolve(here, '../../installer');
const arch = a => ({ aarch64: 'arm64', x86_64: 'x64', x64: 'x64', universal: 'universal' }[a] || a);

const found = [];
const walk = d => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? walk(p) : found.push(p); } };
for (const t of existsSync(target) ? readdirSync(target) : []) {
  for (const kind of ['dmg', 'nsis']) {
    const dir = join(target, t, 'release', 'bundle', kind);
    if (existsSync(dir)) walk(dir);
  }
}
for (const f of found) {
  let m;
  if ((m = f.match(/_([\d.]+)_(aarch64|x64|x86_64|universal)\.dmg$/))) {
    mkdirSync(join(dest, 'mac'), { recursive: true });
    const to = join(dest, 'mac', `Site-Manager-${m[1]}-mac-${arch(m[2])}.dmg`);
    copyFileSync(f, to); console.log('→', to);
  } else if ((m = f.match(/_([\d.]+)_(x64|arm64)-setup\.exe$/))) {
    mkdirSync(join(dest, 'windows'), { recursive: true });
    const to = join(dest, 'windows', `Site-Manager-${m[1]}-win-${arch(m[2])}.exe`);
    copyFileSync(f, to); console.log('→', to);
  }
}
if (!found.length) console.log('No installers found under', target);
