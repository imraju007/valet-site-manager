// Copies the PHP app (../..) into stage/app for the bundle — the same files
// the Electron build ships: entry scripts + assets, components, dist, includes.
// Skips assets/preview (README screenshots) and .DS_Store.
import { cpSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const out = resolve(here, '../stage/app');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of ['index.php', 'api.php', 'app.php', 'login.php', 'auto-login.php']) {
  if (existsSync(join(root, f))) cpSync(join(root, f), join(out, f));
}
const skip = src => basename(src) === '.DS_Store' || src.startsWith(join(root, 'assets', 'preview'));
for (const d of ['assets', 'components', 'dist', 'includes']) {
  cpSync(join(root, d), join(out, d), { recursive: true, filter: src => !skip(src) });
}
console.log('staged', out);
