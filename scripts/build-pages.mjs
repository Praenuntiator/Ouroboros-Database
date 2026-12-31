import fs from 'node:fs/promises';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const dataDir = path.join(rootDir, 'data');
const outDir = path.join(rootDir, 'client', 'dist-pages');

async function copyDir(src, dst) {
  await fs.mkdir(dst, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    await fs.copyFile(path.join(src, entry.name), path.join(dst, entry.name));
  }
}

async function main() {
  console.log('[build-pages] 1/4 Building server parser/store...');
  execSync('npm --prefix server run build', { cwd: rootDir, stdio: 'inherit' });

  console.log('[build-pages] 2/4 Seeding fresh authoritative archive snapshot...');
  const storeModPath = path.join(rootDir, 'server', 'dist', 'services', 'store.js');
  const { DossierStore } = await import(pathToFileURL(storeModPath).href);

  // Force clean re-seed in a temporary snapshot or via fresh store init
  const entriesPath = path.join(dataDir, 'entries.json');
  await fs.rm(entriesPath, { force: true });
  const store = new DossierStore(dataDir);
  await store.init();

  const status = store.getStatus();
  const fullEntries = store.listEntries({ clearance: 5 });

  console.log(`[build-pages] 3/4 Building static client bundle (${fullEntries.length} dossiers)...`);
  execSync('npm --prefix client run build', {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_STATIC_MODE: 'true',
      VITE_BASE_PATH: './',
      VITE_OUT_DIR: 'dist-pages',
    },
  });

  console.log('[build-pages] 4/4 Packaging archive-data.json, media assets, and .nojekyll...');
  const payload = {
    entries: fullEntries,
    aliases: status.aliases ?? {},
    lastSyncAt: status.lastSyncAt ?? null,
  };
  await fs.writeFile(
    path.join(outDir, 'archive-data.json'),
    JSON.stringify(payload),
    'utf-8'
  );
  await copyDir(path.join(dataDir, 'media'), path.join(outDir, 'media'));
  await fs.writeFile(path.join(outDir, '.nojekyll'), '', 'utf-8');
  await fs.writeFile(path.join(outDir, 'robots.txt'), 'User-agent: *\nDisallow: /\n', 'utf-8');

  const archiveSize = (await fs.stat(path.join(outDir, 'archive-data.json'))).size;
  const mediaFiles = await fs.readdir(path.join(outDir, 'media'));
  console.log(
    `[build-pages] DONE -> client/dist-pages/ (${fullEntries.length} dossiers, ${(archiveSize / 1024).toFixed(1)} KB archive-data.json, ${mediaFiles.length} media assets)`
  );
}

main().catch((err) => {
  console.error('[build-pages] FAILED:', err);
  process.exit(1);
});
