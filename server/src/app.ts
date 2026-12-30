import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { parseMirahezeXml } from './parsers/mirahezeParser.js';
import { parseDiscordJsonExport, syncDiscordChannels } from './services/discordSync.js';
import { DossierStore } from './services/store.js';
import type { ClearanceLevel, SourceType } from './types.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

const MIME_MAP: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function parseClearance(raw: unknown, fallback: ClearanceLevel = 2): ClearanceLevel {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 1 && raw <= 5 ? (raw as ClearanceLevel) : fallback;
  }
  if (typeof raw === 'string' && /^[1-5]$/.test(raw)) {
    return Number(raw) as ClearanceLevel;
  }
  return fallback;
}

function safeDecodeParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function send416(res: Response, fileSize: number): void {
  res.writeHead(416, {
    'Content-Range': `bytes */${fileSize}`,
    'Accept-Ranges': 'bytes',
  });
  res.end();
}

export function createApp(store: DossierStore, dataDir: string) {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/system/status', (_req, res) => {
    res.json(store.getStatus());
  });

  app.get('/api/entries', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const source = (
      typeof req.query.source === 'string' && req.query.source.trim() !== ''
        ? req.query.source.trim().toUpperCase()
        : 'ALL'
    ) as SourceType | 'ALL';
    const category = typeof req.query.category === 'string' ? req.query.category : 'ALL';
    const clearance = parseClearance(req.query.clearance, 2);

    const entries = store.listEntries({ q, source, category, clearance });
    res.json({ entries });
  });

  app.get('/api/entries/:id', (req, res) => {
    const clearance = parseClearance(req.query.clearance, 2);
    const entry = store.getEntry(safeDecodeParam(req.params.id), clearance);
    if (!entry) {
      res.status(404).json({ error: 'DOSSIER_NOT_FOUND' });
      return;
    }
    res.json({ entry });
  });

  app.post('/api/ingest/miraheze', upload.single('file'), async (req, res) => {
    try {
      const xmlText = req.file
        ? req.file.buffer.toString('utf-8')
        : typeof req.body?.xml === 'string'
          ? req.body.xml
          : '';
      if (!xmlText.trim()) {
        res.status(400).json({ error: 'NO_XML_PROVIDED' });
        return;
      }
      const parsed = parseMirahezeXml(xmlText);
      const count = await store.upsertEntries(parsed);
      res.json({ imported: count, status: store.getStatus() });
    } catch (err) {
      res.status(500).json({ error: 'MIRAHEZE_PARSE_FAILED', detail: String(err) });
    }
  });

  app.post('/api/ingest/discord', upload.single('file'), async (req, res) => {
    try {
      if (req.file) {
        let json: unknown;
        try {
          json = JSON.parse(req.file.buffer.toString('utf-8')) as unknown;
        } catch {
          res.status(400).json({ error: 'INVALID_DISCORD_EXPORT' });
          return;
        }
        if (
          json !== null &&
          typeof json === 'object' &&
          !Array.isArray(json) &&
          'messages' in json &&
          (json as { messages?: unknown }).messages !== undefined &&
          !Array.isArray((json as { messages?: unknown }).messages)
        ) {
          res.status(400).json({ error: 'INVALID_DISCORD_EXPORT' });
          return;
        }
        const parsed = parseDiscordJsonExport(json);
        const count = await store.upsertEntries(parsed);
        res.json({ mode: 'json-import', imported: count, status: store.getStatus() });
        return;
      }

      const hasBodyObject =
        req.body !== null && typeof req.body === 'object' && !Array.isArray(req.body);
      if (
        hasBodyObject &&
        'messages' in req.body &&
        req.body.messages !== undefined &&
        !Array.isArray(req.body.messages)
      ) {
        res.status(400).json({ error: 'INVALID_DISCORD_EXPORT' });
        return;
      }

      if (Array.isArray(req.body) || (hasBodyObject && Array.isArray(req.body.messages))) {
        const parsed = parseDiscordJsonExport(req.body);
        const count = await store.upsertEntries(parsed);
        res.json({ mode: 'json-import', imported: count, status: store.getStatus() });
        return;
      }

      const token = process.env.DISCORD_BOT_TOKEN;
      const channelIds = (process.env.DISCORD_CHANNEL_IDS ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const guildId = process.env.DISCORD_GUILD_ID?.trim() || undefined;

      if (!token || channelIds.length === 0) {
        res.status(400).json({
          error: 'DISCORD_NOT_CONFIGURED',
          message: 'Set DISCORD_BOT_TOKEN and DISCORD_CHANNEL_IDS in .env or upload a Discord JSON export.',
        });
        return;
      }

      const synced = await syncDiscordChannels(token, channelIds, path.join(dataDir, 'media'), {
        guildId,
      });
      const count = await store.upsertEntries(synced);
      res.json({ mode: 'live-sync', imported: count, status: store.getStatus() });
    } catch {
      res.status(500).json({ error: 'DISCORD_INGEST_FAILED' });
    }
  });

  app.get('/api/media/:filename', (req, res) => {
    const safeName = path.basename(req.params.filename);
    if (!safeName || safeName === '.' || safeName === '..') {
      res.status(404).json({ error: 'MEDIA_NOT_FOUND' });
      return;
    }

    const mediaDir = path.join(dataDir, 'media');
    const filePath = path.join(mediaDir, safeName);
    let realFilePath: string;
    let stat: fs.Stats;
    try {
      const lstat = fs.lstatSync(filePath);
      if (lstat.isSymbolicLink() || !lstat.isFile()) {
        res.status(404).json({ error: 'MEDIA_NOT_FOUND' });
        return;
      }
      const realMediaDir = fs.realpathSync(mediaDir);
      realFilePath = fs.realpathSync(filePath);
      if (!realFilePath.startsWith(realMediaDir + path.sep)) {
        res.status(404).json({ error: 'MEDIA_NOT_FOUND' });
        return;
      }
      stat = fs.statSync(realFilePath);
    } catch {
      res.status(404).json({ error: 'MEDIA_NOT_FOUND' });
      return;
    }
    if (!stat.isFile()) {
      res.status(404).json({ error: 'MEDIA_NOT_FOUND' });
      return;
    }

    const fileSize = stat.size;
    const ext = path.extname(safeName).toLowerCase();
    const contentType = MIME_MAP[ext] ?? 'application/octet-stream';
    const rawRange = req.headers.range;

    if (!rawRange) {
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Accept-Ranges': 'bytes',
        'Content-Type': contentType,
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(realFilePath).on('error', () => res.destroy()).pipe(res);
      return;
    }

    if (fileSize === 0) {
      send416(res, fileSize);
      return;
    }

    const match = /^bytes=(\d*)-(\d*)$/i.exec(rawRange.trim());
    if (!match) {
      send416(res, fileSize);
      return;
    }

    const [, startStr, endStr] = match;
    if (startStr === '' && endStr === '') {
      send416(res, fileSize);
      return;
    }

    let start: number;
    let end: number;

    if (startStr !== '' && endStr !== '') {
      start = Number(startStr);
      end = Number(endStr);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= fileSize) {
        send416(res, fileSize);
        return;
      }
      end = Math.min(end, fileSize - 1);
    } else if (startStr !== '') {
      start = Number(startStr);
      if (!Number.isSafeInteger(start) || start >= fileSize) {
        send416(res, fileSize);
        return;
      }
      end = fileSize - 1;
    } else {
      const suffix = Number(endStr);
      if (!Number.isSafeInteger(suffix) || suffix <= 0) {
        send416(res, fileSize);
        return;
      }
      start = Math.max(0, fileSize - suffix);
      end = fileSize - 1;
    }

    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': contentType,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(realFilePath, { start, end }).on('error', () => res.destroy()).pipe(res);
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof URIError) {
      res.status(400).json({ error: 'INVALID_URI' });
      return;
    }
    const status =
      typeof err === 'object' &&
      err !== null &&
      'status' in err &&
      typeof (err as { status: unknown }).status === 'number'
        ? (err as { status: number }).status
        : typeof err === 'object' &&
            err !== null &&
            'statusCode' in err &&
            typeof (err as { statusCode: unknown }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
    if (status === 400 || err instanceof SyntaxError) {
      res.status(400).json({ error: 'INVALID_REQUEST' });
      return;
    }
    res.status(500).json({ error: 'INTERNAL_ERROR' });
  });

  return app;
}
