import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createApp } from './app.js';
import { DossierStore } from './services/store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');
dotenv.config({ path: path.join(rootDir, '.env') });

const PORT = Number(process.env.PORT ?? 3001);
const DATA_DIR = path.join(rootDir, 'data');

async function main() {
  const store = new DossierStore(DATA_DIR);
  await store.init();
  const app = createApp(store, DATA_DIR);
  app.listen(PORT, () => {
    console.log(`[OUROBOROS_SERVER] Listening on http://localhost:${PORT}`);
  });
}

main().catch((err) => {
  console.error('[OUROBOROS_SERVER] Fatal startup error:', err);
  process.exit(1);
});
