import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

// Safety net: strip live Discord credentials before importing or initializing app/store.
delete process.env.DISCORD_BOT_TOKEN;
delete process.env.DISCORD_CHANNEL_IDS;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..');

const serverAppPath = path.join(repoRoot, 'server', 'dist', 'app.js');
const serverStorePath = path.join(repoRoot, 'server', 'dist', 'services', 'store.js');
const expressPkgPath = path.join(repoRoot, 'server', 'node_modules', 'express', 'index.js');
const clientDistDir = path.join(repoRoot, 'client', 'dist');
const clientIndexPath = path.join(clientDistDir, 'index.html');
const liveDataDir = path.join(repoRoot, 'data');

for (const required of [serverAppPath, serverStorePath, expressPkgPath, clientIndexPath]) {
  if (!fs.existsSync(required)) {
    console.error(`[harness_server] Missing required build/dependency artifact: ${required}`);
    process.exit(1);
  }
}

function parseArgs(argv) {
  const opts = {
    mode: 'cold',
    extraEntries: null,
    extraMedia: null,
    dataDir: null,
    keepTemp: false,
  };
  for (const arg of argv) {
    if (arg.startsWith('--mode=')) {
      opts.mode = arg.slice('--mode='.length).trim();
    } else if (arg.startsWith('--extra-entries=')) {
      opts.extraEntries = arg.slice('--extra-entries='.length).trim();
    } else if (arg.startsWith('--extra-media=')) {
      opts.extraMedia = arg.slice('--extra-media='.length).trim();
    } else if (arg.startsWith('--data-dir=')) {
      opts.dataDir = arg.slice('--data-dir='.length).trim();
    } else if (arg === '--keep-temp') {
      opts.keepTemp = true;
    } else {
      console.error(`[harness_server] Unknown argument: ${arg}`);
      process.exit(1);
    }
  }
  if (opts.mode !== 'cold' && opts.mode !== 'seeded') {
    console.error(`[harness_server] Invalid --mode=${opts.mode} (expected cold or seeded)`);
    process.exit(1);
  }
  return opts;
}

function isSafeTempDir(candidate) {
  const resolvedTmp = fs.realpathSync(os.tmpdir());
  const resolvedLive = fs.existsSync(liveDataDir)
    ? fs.realpathSync(liveDataDir)
    : path.resolve(liveDataDir);
  const absCandidate = path.resolve(candidate);
  // Walk up to deepest existing ancestor to resolve symlinks safely
  let probe = absCandidate;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  const realBase = fs.existsSync(probe) ? fs.realpathSync(probe) : probe;
  const relTail = path.relative(probe, absCandidate);
  const effectivePath = relTail ? path.join(realBase, relTail) : realBase;
  if (effectivePath === resolvedLive || effectivePath.startsWith(resolvedLive + path.sep)) {
    return false;
  }
  return effectivePath.startsWith(resolvedTmp + path.sep);
}

function copyDirFiles(srcDir, dstDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.isFile()) {
      fs.copyFileSync(path.join(srcDir, entry.name), path.join(dstDir, entry.name));
    }
  }
}

function mergeJsonEntries(basePath, extraPath, outPath) {
  const baseRaw = fs.existsSync(basePath) ? JSON.parse(fs.readFileSync(basePath, 'utf-8')) : [];
  const extraRaw = JSON.parse(fs.readFileSync(extraPath, 'utf-8'));
  const baseList = Array.isArray(baseRaw) ? baseRaw : [];
  const extraList = Array.isArray(extraRaw) ? extraRaw : [];
  const byId = new Map();
  for (const item of baseList) {
    if (item && typeof item === 'object' && item.id) {
      byId.set(item.id, item);
    }
  }
  for (const item of extraList) {
    if (item && typeof item === 'object' && item.id) {
      byId.set(item.id, item);
    }
  }
  fs.writeFileSync(outPath, JSON.stringify(Array.from(byId.values()), null, 2), 'utf-8');
}

const opts = parseArgs(process.argv.slice(2));

let tmpData = null;
let ownsTemp = false;
let cleanedUp = false;
let activeServer = null;

function cleanupTemp() {
  if (cleanedUp || !ownsTemp || !tmpData) return;
  cleanedUp = true;
  try {
    fs.rmSync(tmpData, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup during exit
  }
}

function shutdown(signal) {
  if (!activeServer) {
    cleanupTemp();
    process.exit(0);
  }
  activeServer.close(() => {
    cleanupTemp();
    process.exit(0);
  });
  setTimeout(() => {
    cleanupTemp();
    process.exit(signal ? 0 : 1);
  }, 2000).unref();
}

process.on('exit', cleanupTemp);
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

if (opts.dataDir) {
  if (!isSafeTempDir(opts.dataDir)) {
    console.error(`[harness_server] Refusing unsafe --data-dir outside os.tmpdir(): ${opts.dataDir}`);
    process.exit(1);
  }
  tmpData = path.resolve(opts.dataDir);
  fs.mkdirSync(tmpData, { recursive: true });
} else {
  if (opts.extraEntries) {
    const resolvedExtra = path.resolve(opts.extraEntries);
    if (!fs.existsSync(resolvedExtra)) {
      console.error(`[harness_server] Missing --extra-entries file: ${resolvedExtra}`);
      process.exit(1);
    }
    try {
      JSON.parse(fs.readFileSync(resolvedExtra, 'utf-8'));
    } catch {
      console.error(`[harness_server] Invalid JSON in --extra-entries: ${resolvedExtra}`);
      process.exit(1);
    }
  }
  if (opts.extraMedia) {
    const resolvedMedia = path.resolve(opts.extraMedia);
    if (!fs.existsSync(resolvedMedia) || !fs.statSync(resolvedMedia).isDirectory()) {
      console.error(`[harness_server] Missing --extra-media directory: ${resolvedMedia}`);
      process.exit(1);
    }
  }

  tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'ouroboros-e2e-'));
  ownsTemp = !opts.keepTemp;

  const importsDst = path.join(tmpData, 'imports');
  const mediaDst = path.join(tmpData, 'media');
  fs.mkdirSync(importsDst, { recursive: true });
  fs.mkdirSync(mediaDst, { recursive: true });

  const xmlSrc = path.join(liveDataDir, 'imports', 'miraheze-export.xml');
  if (fs.existsSync(xmlSrc)) {
    fs.copyFileSync(xmlSrc, path.join(importsDst, 'miraheze-export.xml'));
  }

  const discordSrc = path.join(liveDataDir, 'discord-entries.json');
  const discordDst = path.join(tmpData, 'discord-entries.json');
  if (opts.extraEntries) {
    mergeJsonEntries(discordSrc, path.resolve(opts.extraEntries), discordDst);
  } else if (fs.existsSync(discordSrc)) {
    fs.copyFileSync(discordSrc, discordDst);
  }

  copyDirFiles(path.join(liveDataDir, 'media'), mediaDst);
  if (opts.extraMedia) {
    copyDirFiles(path.resolve(opts.extraMedia), mediaDst);
  }

  if (opts.mode === 'seeded') {
    const entriesSrc = path.join(liveDataDir, 'entries.json');
    const entriesDst = path.join(tmpData, 'entries.json');
    if (fs.existsSync(entriesSrc)) {
      if (opts.extraEntries) {
        const raw = JSON.parse(fs.readFileSync(entriesSrc, 'utf-8'));
        const extra = JSON.parse(fs.readFileSync(path.resolve(opts.extraEntries), 'utf-8'));
        const list = Array.isArray(raw) ? raw : Array.isArray(raw.entries) ? raw.entries : [];
        const byId = new Map(list.map((e) => [e.id, e]));
        for (const item of Array.isArray(extra) ? extra : []) {
          if (item && item.id) byId.set(item.id, item);
        }
        const payload = Array.isArray(raw)
          ? Array.from(byId.values())
          : { ...raw, entries: Array.from(byId.values()) };
        fs.writeFileSync(entriesDst, JSON.stringify(payload, null, 2), 'utf-8');
      } else {
        fs.copyFileSync(entriesSrc, entriesDst);
      }
    }
  }
}

const require = createRequire(import.meta.url);
const express = require(expressPkgPath);
const { createApp } = await import(pathToFileURL(serverAppPath).href);
const { DossierStore } = await import(pathToFileURL(serverStorePath).href);

const store = new DossierStore(tmpData);
await store.init();

const host = express();
const apiApp = createApp(store, tmpData);
host.use(apiApp);
host.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API_NOT_FOUND' });
});
host.use(express.static(clientDistDir));
host.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  return res.sendFile(clientIndexPath);
});

activeServer = host.listen(0, '127.0.0.1', () => {
  const addr = activeServer.address();
  if (!addr || typeof addr === 'string') {
    console.error('[harness_server] Failed to bind ephemeral TCP port.');
    cleanupTemp();
    process.exit(1);
  }
  const ready = {
    url: `http://127.0.0.1:${addr.port}`,
    port: addr.port,
    dataDir: tmpData,
    mode: opts.mode,
  };
  process.stdout.write(JSON.stringify(ready) + '\n');
});
