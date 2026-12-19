#!/usr/bin/env node
/**
 * After a build: copy the installers from desktop/dist/ to <project>/installer/,
 * one folder per platform:
 *
 *   installer/mac/Site-Manager-1.0.0-mac-arm64.dmg
 *   installer/windows/Site-Manager-1.0.0-win-x64.exe
 *
 * Older versions of the same file name are replaced; other files are kept.
 * Run by the dist:* scripts, or on its own: `npm run collect`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(desktop, 'dist');
const out = path.resolve(desktop, '..', 'installer');

const files = fs.existsSync(dist) ? fs.readdirSync(dist) : [];
const picks = files
  .map(f => ({ f, dir: f.endsWith('.dmg') ? 'mac' : f.endsWith('.exe') && !f.includes('__uninstaller') ? 'windows' : null }))
  .filter(x => x.dir);

if (!picks.length) { console.error('No .dmg / .exe in desktop/dist — build first (npm run dist:mac / dist:win).'); process.exit(1); }

for (const { f, dir } of picks) {
  const to = path.join(out, dir);
  fs.mkdirSync(to, { recursive: true });
  fs.copyFileSync(path.join(dist, f), path.join(to, f));
  const mb = (fs.statSync(path.join(to, f)).size / 1048576).toFixed(0);
  console.log(`✓ installer/${dir}/${f} (${mb} MB)`);
}
