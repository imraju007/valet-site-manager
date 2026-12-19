#!/usr/bin/env node
/**
 * build/icon.svg → build/icon.png (1024×1024) for electron-builder, which
 * makes the .icns (macOS) and .ico (Windows) from it. macOS only (Quick Look
 * renders the SVG); the PNG is kept in the repo, so this is needed only after
 * changing icon.svg.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const build = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'build');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsm-icon-'));
try {
  execFileSync('qlmanage', ['-t', '-s', '1024', '-o', tmp, path.join(build, 'icon.svg')], { stdio: 'ignore' });
  fs.copyFileSync(path.join(tmp, 'icon.svg.png'), path.join(build, 'icon.png'));
  console.log('✓ build/icon.png');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
