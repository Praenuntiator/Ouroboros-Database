import fs from 'node:fs/promises';
import path from 'node:path';
import type { DossierEntry, MediaAttachment } from '../types.js';

const DISCORD_API_BASE = 'https://discord.com/api/v10';

const CHANNEL_TYPE_GUILD_CATEGORY = 4;
const CHANNEL_TYPE_ANNOUNCEMENT_THREAD = 10;
const CHANNEL_TYPE_PUBLIC_THREAD = 11;
const CHANNEL_TYPE_PRIVATE_THREAD = 12;
const CHANNEL_TYPE_GUILD_FORUM = 15;
const CHANNEL_TYPE_GUILD_MEDIA = 16;

const THREAD_CHANNEL_TYPES = new Set([
  CHANNEL_TYPE_ANNOUNCEMENT_THREAD,
  CHANNEL_TYPE_PUBLIC_THREAD,
  CHANNEL_TYPE_PRIVATE_THREAD,
]);

const CONTAINER_ONLY_CHANNEL_TYPES = new Set([
  CHANNEL_TYPE_GUILD_CATEGORY,
  CHANNEL_TYPE_GUILD_FORUM,
  CHANNEL_TYPE_GUILD_MEDIA,
]);

const DEFAULT_AUTHOR_NODE = 'Ouroboros Database';

export const DEFAULT_ALLOWED_WEBHOOK_NODES = [
  'Ouroboros Database',
  'FRACTURA TERMINAL',
  'RSI ARCHIVE',
  'TMDC PERSONNEL ARCHIVE',
  'ARBANELL REGISTRY',
  'SÜGAV REGISTRY',
  'SANCGAILUM S.M BRANCH',
  'ATMOS WORKSHOP',
  'DATABASE COALITION',
  'PINZHAO ARCHIVE',
] as const;

const DISALLOWED_MIME_PATTERNS = [
  /^text\/html\b/i,
  /^application\/xhtml/i,
  /^image\/svg/i,
  /javascript/i,
  /ecmascript/i,
  /^application\/x-sh\b/i,
  /^application\/x-shellscript\b/i,
  /^application\/x-httpd-php\b/i,
  /^application\/x-msdownload\b/i,
  /^application\/x-executable\b/i,
  /^text\/xml\b/i,
  /^application\/xml\b/i,
];

function isForbiddenMetaToken(token: string): boolean {
  if (/^rp\d*$/i.test(token)) return true;
  return /(?:discord|miraheze|submission|ooc)/i.test(token);
}

const SAFE_MEDIA_EXTENSIONS = new Set([
  '.mp4',
  '.webm',
  '.mov',
  '.mkv',
  '.mp3',
  '.wav',
  '.ogg',
  '.flac',
  '.m4a',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
]);

const DISALLOWED_MEDIA_EXTENSIONS = new Set([
  '.svg',
  '.html',
  '.htm',
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.xml',
  '.sh',
  '.exe',
  '.bat',
  '.php',
]);

const MIME_TO_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-matroska': '.mkv',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/flac': '.flac',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

interface DiscordAttachment {
  id?: string;
  filename?: string;
  fileName?: string;
  url: string;
  content_type?: string;
}

interface DiscordMessage {
  id: string;
  channel_id?: string;
  webhook_id?: string;
  content?: string;
  timestamp?: string;
  author?: {
    username?: string;
    name?: string;
  };
  attachments?: DiscordAttachment[];
}

interface DiscordChannel {
  id: string;
  type?: number;
  guild_id?: string;
  parent_id?: string | null;
  name?: string;
  thread_metadata?: {
    archived?: boolean;
    archive_timestamp?: string;
  };
}

interface DiscordThreadListResponse {
  threads?: DiscordChannel[];
  has_more?: boolean;
}

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  headers?: { get(name: string): string | null };
  json(): Promise<unknown>;
  text?(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string> }
) => Promise<FetchResponseLike>;

export type SleepLike = (ms: number) => Promise<void>;

export interface ParseDiscordOptions {
  allowWebhookAuthorNodes?: boolean;
  allowedWebhookNodes?: readonly string[];
}

export interface DiscordSyncOptions extends ParseDiscordOptions {
  guildId?: string;
  fetchFn?: FetchLike;
  sleepFn?: SleepLike;
  maxPagesPerChannel?: number;
  maxThreadPages?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  maxRetryDelayMs?: number;
  includeActiveThreads?: boolean;
  includeArchivedPublic?: boolean;
  includeArchivedPrivate?: boolean;
  downloadMedia?: boolean;
}

interface RetryConfig {
  fetchFn: FetchLike;
  sleepFn: SleepLike;
  maxRetries: number;
  baseBackoffMs: number;
  maxRetryDelayMs: number;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeId(raw: string): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'msg';
}

function sanitizeAuthorNode(msg: DiscordMessage, options?: ParseDiscordOptions): string {
  if (options?.allowWebhookAuthorNodes === true && msg.webhook_id) {
    const candidate = (msg.author?.username ?? msg.author?.name ?? '').trim();
    const allowlist = options.allowedWebhookNodes ?? DEFAULT_ALLOWED_WEBHOOK_NODES;
    if (candidate && allowlist.includes(candidate)) {
      return candidate;
    }
  }
  return DEFAULT_AUTHOR_NODE;
}

function sanitizeChannelTitle(rawChannelName: string): string {
  const withoutLiveSync = rawChannelName.replace(/\blive[-_\s]*sync\b/gi, ' ');
  const parts = withoutLiveSync
    .split(/[^a-zA-Z0-9]+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !isForbiddenMetaToken(p));
  if (parts.length === 0) return 'CHANNEL';
  const joined = sanitizeId(parts.join('-')).toUpperCase();
  return joined && joined !== 'MSG' ? joined : 'CHANNEL';
}

function sanitizeTags(candidates: string[]): string[] {
  const tags = new Set<string>(['communications']);
  for (const raw of candidates) {
    const slug = raw
      .toLowerCase()
      .trim()
      .replace(/[\s/]+/g, '-')
      .replace(/[^a-z0-9_-]/g, '')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!slug || slug === 'live-sync' || slug.includes('live-sync')) continue;
    const tokens = slug.split(/[-_]+/).filter(Boolean);
    if (tokens.some(isForbiddenMetaToken)) continue;
    tags.add(slug);
  }
  return Array.from(tags);
}

function scrubMentions(text: string): string {
  return text
    .replace(/<@!?\d+>/g, '[REDACTED]')
    .replace(/<@&\d+>/g, '[REDACTED]')
    .replace(/<#\d+>/g, '[REDACTED]')
    .replace(/@(?:everyone|here)\b/gi, '[REDACTED]');
}

function isDisallowedMime(contentType?: string): boolean {
  const mime = (contentType ?? '').split(';')[0].trim().toLowerCase();
  if (!mime) return false;
  return DISALLOWED_MIME_PATTERNS.some((pattern) => pattern.test(mime));
}

function sanitizeMediaTitle(rawFilename: string, fallback = 'media'): string {
  const base = path.basename((rawFilename || '').replace(/\\/g, '/'));
  const stripped = base.replace(/^\.+/, '').trim();
  return stripped || fallback;
}

function classifyMime(filename: string, contentType?: string): MediaAttachment['type'] | null {
  const lower = path.basename(filename.replace(/\\/g, '/')).toLowerCase();
  const ext = path.extname(lower);
  const mime = (contentType ?? '').split(';')[0].trim().toLowerCase();

  if (DISALLOWED_MEDIA_EXTENSIONS.has(ext) || isDisallowedMime(mime)) {
    return null;
  }
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/.test(lower)) return 'video';
  if (mime.startsWith('audio/') || /\.(mp3|wav|ogg|flac|m4a)$/.test(lower)) return 'audio';
  if (mime.startsWith('image/') || /\.(png|jpg|jpeg|webp|gif)$/.test(lower)) return 'image';
  return null;
}

function isSafeUrl(rawUrl: string, allowLocalMedia: boolean): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  const trimmed = rawUrl.trim();
  if (allowLocalMedia && trimmed.startsWith('/api/media/')) {
    const lower = trimmed.toLowerCase();
    if (
      trimmed.includes('..') ||
      trimmed.includes('\\') ||
      trimmed.includes('?') ||
      trimmed.includes('#') ||
      lower.includes('%2e') ||
      lower.includes('%2f') ||
      lower.includes('%5c')
    ) {
      return false;
    }
    const tail = trimmed.slice('/api/media/'.length);
    if (!tail) return false;
    try {
      const decoded = decodeURIComponent(tail);
      if (
        !decoded ||
        decoded === '.' ||
        decoded === '..' ||
        decoded.includes('..') ||
        decoded.includes('/') ||
        decoded.includes('\\') ||
        path.basename(decoded) !== decoded
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function buildSafeMediaFilename(
  msgId: string,
  rawFilename: string,
  contentType?: string,
  fallbackId?: string,
  disambiguator?: string
): string | null {
  if (isDisallowedMime(contentType)) {
    return null;
  }
  const safeMsgId = sanitizeId(msgId).slice(0, 64);
  const normalizedBase = path.basename((rawFilename || '').replace(/\\/g, '/'));
  const stripped = normalizedBase.replace(/^\.+/, '').trim();
  const safeRaw = (stripped || sanitizeId(fallbackId ?? 'file'))
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_');

  let ext = path.extname(safeRaw).toLowerCase();
  let stem = ext ? safeRaw.slice(0, -ext.length) : safeRaw;

  if (DISALLOWED_MEDIA_EXTENSIONS.has(ext)) {
    return null;
  }

  if (!SAFE_MEDIA_EXTENSIONS.has(ext)) {
    const mime = (contentType ?? '').split(';')[0].trim().toLowerCase();
    const derived = MIME_TO_EXT[mime];
    if (!derived || !SAFE_MEDIA_EXTENSIONS.has(derived)) {
      return null;
    }
    ext = derived;
    stem = safeRaw;
  }

  const cleanStem = stem.replace(/^\.+/, '').replace(/[^a-zA-Z0-9._-]/g, '_') || 'media';
  const suffix = disambiguator ? `_${sanitizeId(disambiguator).slice(0, 24)}` : '';
  const maxStemLen = Math.max(8, 120 - safeMsgId.length - 1 - suffix.length - ext.length);
  return `${safeMsgId}-${cleanStem.slice(0, maxStemLen)}${suffix}${ext}`;
}

function resolveOldestCursor(batch: DiscordMessage[]): string | null {
  const ids = batch
    .map((m) => (typeof m?.id === 'string' ? m.id.trim() : ''))
    .filter((id) => id.length > 0);
  if (ids.length === 0) return null;

  if (ids.every((id) => /^\d+$/.test(id))) {
    let minId = BigInt(ids[0]);
    for (let i = 1; i < ids.length; i++) {
      const candidate = BigInt(ids[i]);
      if (candidate < minId) {
        minId = candidate;
      }
    }
    return minId.toString();
  }

  return ids[ids.length - 1];
}

async function parseRetryAfterMs(res: FetchResponseLike, maxRetryDelayMs: number): Promise<number> {
  let retryAfterSec: number | null = null;

  try {
    const body = (await res.json()) as { retry_after?: unknown };
    if (typeof body?.retry_after === 'number' && Number.isFinite(body.retry_after) && body.retry_after >= 0) {
      retryAfterSec = body.retry_after;
    }
  } catch {
    // Fall back to Retry-After header when body is absent or non-JSON
  }

  if (retryAfterSec === null) {
    const headerVal = res.headers?.get?.('retry-after');
    if (headerVal && headerVal.trim().length > 0) {
      const parsed = Number(headerVal.trim());
      if (Number.isFinite(parsed) && parsed >= 0) {
        retryAfterSec = parsed;
      }
    }
  }

  const effectiveSec = retryAfterSec ?? 1;
  return Math.min(maxRetryDelayMs, Math.max(0, Math.round(effectiveSec * 1000)));
}

async function fetchWithRetry(
  url: string,
  headers: Record<string, string> | undefined,
  endpointLabel: string,
  config: RetryConfig
): Promise<FetchResponseLike> {
  let attempt = 0;

  while (true) {
    const res = await config.fetchFn(url, headers ? { headers } : undefined);

    if (res.status === 429) {
      if (attempt >= config.maxRetries) {
        throw new Error(`Discord request failed: HTTP 429 on ${endpointLabel}`);
      }
      const delayMs = await parseRetryAfterMs(res, config.maxRetryDelayMs);
      await config.sleepFn(delayMs);
      attempt += 1;
      continue;
    }

    if (res.status >= 500 && res.status <= 599) {
      if (attempt >= config.maxRetries) {
        throw new Error(`Discord request failed: HTTP ${res.status} on ${endpointLabel}`);
      }
      const delayMs = Math.min(config.maxRetryDelayMs, config.baseBackoffMs * 2 ** attempt);
      await config.sleepFn(delayMs);
      attempt += 1;
      continue;
    }

    return res;
  }
}

function isValidDiscordMessage(value: unknown): value is DiscordMessage {
  if (!value || typeof value !== 'object') return false;
  const msg = value as Partial<DiscordMessage>;
  return typeof msg.id === 'string' && msg.id.trim().length > 0;
}

export function parseDiscordJsonExport(rawJson: unknown, options?: ParseDiscordOptions): DossierEntry[] {
  const data = rawJson as {
    channel?: { name?: string };
    messages?: unknown[];
  };
  const channelName =
    typeof data?.channel?.name === 'string' && data.channel.name.trim().length > 0
      ? data.channel.name.trim()
      : 'COMMS_CHANNEL';
  const rawMessages = Array.isArray(data?.messages)
    ? data.messages
    : Array.isArray(rawJson)
      ? rawJson
      : [];

  const entriesById = new Map<string, DossierEntry>();
  let idx = 0;

  for (const item of rawMessages) {
    if (!isValidDiscordMessage(item)) continue;
    const rawContent = typeof item.content === 'string' ? item.content.trim() : '';
    const rawAttachments = Array.isArray(item.attachments) ? item.attachments : [];
    if (!rawContent && rawAttachments.length === 0) continue;

    idx += 1;
    const safeMsgId = sanitizeId(item.id);
    const id = `DSC-${safeMsgId.toUpperCase()}`;
    if (entriesById.has(id)) continue;

    const media: MediaAttachment[] = [];
    const usedMediaIds = new Set<string>();
    const usedMediaTitles = new Set<string>();
    for (let attIdx = 0; attIdx < rawAttachments.length; attIdx++) {
      const att = rawAttachments[attIdx];
      if (!att || typeof att !== 'object' || !isSafeUrl(att.url, true)) continue;
      const fname = att.filename ?? att.fileName ?? `attachment-${idx}`;
      const kind = classifyMime(fname, att.content_type);
      if (!kind) continue;

      let mediaId = att.id ?? `dsc-att-${safeMsgId}-${attIdx}`;
      if (usedMediaIds.has(mediaId)) {
        mediaId = `${mediaId}-${attIdx}`;
      }
      usedMediaIds.add(mediaId);

      let mediaTitle = sanitizeMediaTitle(fname, `attachment-${attIdx}`);
      if (usedMediaTitles.has(mediaTitle)) {
        const ext = path.extname(mediaTitle);
        const stem = ext ? mediaTitle.slice(0, -ext.length) : mediaTitle;
        mediaTitle = `${stem}_${sanitizeId(att.id ?? String(attIdx))}${ext}`;
      }
      usedMediaTitles.add(mediaTitle);

      media.push({
        id: mediaId,
        type: kind,
        title: mediaTitle,
        url: att.url,
        mimeType: att.content_type ?? `${kind}/*`,
      });
    }

    const content = rawContent ? scrubMentions(rawContent) : '[MEDIA TRANSMISSION ONLY]';
    const tags = sanitizeTags(['communications', channelName]);

    entriesById.set(id, {
      id,
      title: `TRANSMISSION — ${sanitizeChannelTitle(channelName)} #${idx}`,
      source: 'DISCORD',
      clearance: 1, // Baseline Visitor under the omniversal clearance rubric
      category: 'Communications',
      timestamp: '[REDACTED]',
      authorNode: sanitizeAuthorNode(item, options),
      summary: content.length > 160 ? `${content.slice(0, 157)}...` : content,
      bodyMarkdown: content,
      tags,
      media,
    });
  }

  return Array.from(entriesById.values());
}

async function fetchChannelMetadata(
  channelId: string,
  headers: Record<string, string>,
  retry: RetryConfig
): Promise<DiscordChannel | null> {
  const endpointLabel = `/channels/${channelId}`;
  const res = await fetchWithRetry(`${DISCORD_API_BASE}${endpointLabel}`, headers, endpointLabel, retry);
  if (res.status === 400 || res.status === 403 || res.status === 404) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`Discord request failed: HTTP ${res.status} on ${endpointLabel}`);
  }
  return (await res.json()) as DiscordChannel;
}

async function fetchActiveThreadsForGuild(
  guildId: string,
  cache: Map<string, DiscordChannel[]>,
  headers: Record<string, string>,
  retry: RetryConfig
): Promise<DiscordChannel[]> {
  const cached = cache.get(guildId);
  if (cached) return cached;

  const endpointLabel = `/guilds/${guildId}/threads/active`;
  const res = await fetchWithRetry(`${DISCORD_API_BASE}${endpointLabel}`, headers, endpointLabel, retry);
  if (res.status === 400 || res.status === 403 || res.status === 404) {
    cache.set(guildId, []);
    return [];
  }
  if (!res.ok) {
    throw new Error(`Discord request failed: HTTP ${res.status} on ${endpointLabel}`);
  }
  const data = (await res.json()) as DiscordThreadListResponse;
  const threads = Array.isArray(data?.threads) ? data.threads : [];
  cache.set(guildId, threads);
  return threads;
}

async function fetchArchivedThreads(
  channelId: string,
  visibility: 'public' | 'private',
  headers: Record<string, string>,
  retry: RetryConfig,
  maxThreadPages: number
): Promise<DiscordChannel[]> {
  const discovered: DiscordChannel[] = [];
  const seenIds = new Set<string>();
  let before: string | undefined;

  for (let page = 0; page < maxThreadPages; page++) {
    const query = new URLSearchParams({ limit: '100' });
    if (before) query.set('before', before);
    const endpointLabel = `/channels/${channelId}/threads/archived/${visibility}`;
    const res = await fetchWithRetry(
      `${DISCORD_API_BASE}${endpointLabel}?${query.toString()}`,
      headers,
      endpointLabel,
      retry
    );
    if (res.status === 400 || res.status === 403 || res.status === 404) {
      break;
    }
    if (!res.ok) {
      throw new Error(`Discord request failed: HTTP ${res.status} on ${endpointLabel}`);
    }

    const data = (await res.json()) as DiscordThreadListResponse;
    const threads = Array.isArray(data?.threads) ? data.threads : [];
    if (threads.length === 0) break;

    for (const thread of threads) {
      if (thread?.id && !seenIds.has(thread.id)) {
        seenIds.add(thread.id);
        discovered.push(thread);
      }
    }

    if (data?.has_more !== true) break;
    let nextBefore: string | undefined;
    let oldestMs = Infinity;
    for (const thread of threads) {
      const ts = thread?.thread_metadata?.archive_timestamp;
      if (typeof ts !== 'string' || !ts.trim()) continue;
      const ms = Date.parse(ts);
      if (Number.isFinite(ms) && ms < oldestMs) {
        oldestMs = ms;
        nextBefore = ts;
      }
    }
    nextBefore ??= threads[threads.length - 1]?.thread_metadata?.archive_timestamp;
    if (!nextBefore || nextBefore === before) break;
    before = nextBefore;
  }

  return discovered;
}

async function fetchAllChannelMessages(
  channelId: string,
  headers: Record<string, string>,
  retry: RetryConfig,
  maxPagesPerChannel: number
): Promise<DiscordMessage[]> {
  const collected: DiscordMessage[] = [];
  const seenIds = new Set<string>();
  let before: string | undefined;

  for (let page = 0; page < maxPagesPerChannel; page++) {
    const query = new URLSearchParams({ limit: '100' });
    if (before) query.set('before', before);
    const endpointLabel = `/channels/${channelId}/messages`;
    const res = await fetchWithRetry(
      `${DISCORD_API_BASE}${endpointLabel}?${query.toString()}`,
      headers,
      endpointLabel,
      retry
    );
    if (res.status === 400 || res.status === 403 || res.status === 404) {
      break;
    }
    if (!res.ok) {
      throw new Error(`Discord request failed: HTTP ${res.status} on ${endpointLabel}`);
    }

    const raw = await res.json();
    const rawBatch = Array.isArray(raw) ? raw : [];
    if (rawBatch.length === 0) break;

    const batch = rawBatch.filter(isValidDiscordMessage);
    for (const msg of batch) {
      if (!seenIds.has(msg.id)) {
        seenIds.add(msg.id);
        collected.push(msg);
      }
    }

    // Check raw batch length BEFORE filtering nulls so a 100-item page with nulls keeps paginating
    if (rawBatch.length < 100) break;
    const oldestId = resolveOldestCursor(batch);
    if (!oldestId || oldestId === before) break;
    before = oldestId;
  }

  return collected;
}

export async function syncDiscordChannels(
  token: string,
  channelIds: string[],
  mediaDir: string,
  options?: DiscordSyncOptions
): Promise<DossierEntry[]> {
  const retry: RetryConfig = {
    fetchFn: options?.fetchFn ?? (globalThis.fetch as unknown as FetchLike),
    sleepFn: options?.sleepFn ?? defaultSleep,
    maxRetries: options?.maxRetries ?? 5,
    baseBackoffMs: options?.baseBackoffMs ?? 500,
    maxRetryDelayMs: options?.maxRetryDelayMs ?? 60_000,
  };
  const maxPagesPerChannel = options?.maxPagesPerChannel ?? 500;
  const maxThreadPages = options?.maxThreadPages ?? 100;
  const includeActiveThreads = options?.includeActiveThreads ?? true;
  const includeArchivedPublic = options?.includeArchivedPublic ?? true;
  const includeArchivedPrivate = options?.includeArchivedPrivate ?? true;
  const downloadMedia = options?.downloadMedia ?? true;

  const authHeaders: Record<string, string> = {
    Authorization: `Bot ${token}`,
  };

  const requestedChannelIds = Array.from(
    new Set(channelIds.map((c) => c.trim()).filter(Boolean))
  );
  const requestedChannelSet = new Set(requestedChannelIds);
  const targetChannelIds = new Set<string>();
  const activeThreadsCache = new Map<string, DiscordChannel[]>();

  for (const channelId of requestedChannelIds) {
    const meta = await fetchChannelMetadata(channelId, authHeaders, retry);
    if (!meta) {
      continue;
    }
    const channelType = meta.type;
    const resolvedGuildId = options?.guildId?.trim() || meta.guild_id;

    if (channelType === CHANNEL_TYPE_GUILD_CATEGORY) {
      continue;
    }

    if (channelType !== undefined && THREAD_CHANNEL_TYPES.has(channelType)) {
      targetChannelIds.add(channelId);
      continue;
    }

    if (channelType === undefined || !CONTAINER_ONLY_CHANNEL_TYPES.has(channelType)) {
      targetChannelIds.add(channelId);
    }

    if (includeActiveThreads && resolvedGuildId) {
      const activeThreads = await fetchActiveThreadsForGuild(
        resolvedGuildId,
        activeThreadsCache,
        authHeaders,
        retry
      );
      for (const thread of activeThreads) {
        if (thread?.id && thread.parent_id && requestedChannelSet.has(thread.parent_id)) {
          targetChannelIds.add(thread.id);
        }
      }
    }

    if (includeArchivedPublic) {
      const pubThreads = await fetchArchivedThreads(
        channelId,
        'public',
        authHeaders,
        retry,
        maxThreadPages
      );
      for (const thread of pubThreads) {
        if (thread?.id) targetChannelIds.add(thread.id);
      }
    }

    if (includeArchivedPrivate) {
      const privThreads = await fetchArchivedThreads(
        channelId,
        'private',
        authHeaders,
        retry,
        maxThreadPages
      );
      for (const thread of privThreads) {
        if (thread?.id) targetChannelIds.add(thread.id);
      }
    }
  }

  const entriesById = new Map<string, DossierEntry>();
  const resolvedMediaDir = path.resolve(mediaDir);
  let mediaDirReady = false;

  for (const targetId of targetChannelIds) {
    const messages = await fetchAllChannelMessages(
      targetId,
      authHeaders,
      retry,
      maxPagesPerChannel
    );

    for (const msg of messages) {
      const rawContent = typeof msg.content === 'string' ? msg.content.trim() : '';
      const rawAttachments = Array.isArray(msg.attachments) ? msg.attachments : [];
      if (!rawContent && rawAttachments.length === 0) continue;

      const safeMsgId = sanitizeId(msg.id);
      const id = `DSC-${safeMsgId.toUpperCase()}`;
      if (entriesById.has(id)) continue;

      const media: MediaAttachment[] = [];
      const usedSafeNames = new Set<string>();
      if (downloadMedia) {
        for (let attIdx = 0; attIdx < rawAttachments.length; attIdx++) {
          const att = rawAttachments[attIdx];
          if (!att || typeof att !== 'object' || !isSafeUrl(att.url, false)) continue;
          const fname = att.filename ?? att.fileName ?? `dsc-${att.id ?? safeMsgId}`;
          const kind = classifyMime(fname, att.content_type);
          if (!kind) continue;

          let safeName = buildSafeMediaFilename(msg.id, fname, att.content_type, att.id);
          if (!safeName) continue;
          if (usedSafeNames.has(safeName)) {
            const disambiguator = att.id ? `${att.id}` : String(attIdx);
            safeName = buildSafeMediaFilename(msg.id, fname, att.content_type, att.id, disambiguator);
            if (!safeName || usedSafeNames.has(safeName)) {
              safeName = buildSafeMediaFilename(msg.id, fname, att.content_type, att.id, `${attIdx}`);
            }
            if (!safeName || usedSafeNames.has(safeName)) continue;
          }

          const resolvedTarget = path.resolve(resolvedMediaDir, safeName);
          if (!resolvedTarget.startsWith(resolvedMediaDir + path.sep)) continue;

          try {
            const res = await fetchWithRetry(att.url, undefined, 'media-download', retry);
            if (!res.ok) continue;
            const buf = Buffer.from(await res.arrayBuffer());
            if (!mediaDirReady) {
              await fs.mkdir(resolvedMediaDir, { recursive: true });
              mediaDirReady = true;
            }
            await fs.writeFile(resolvedTarget, buf);
            usedSafeNames.add(safeName);
            media.push({
              id: att.id ?? safeName,
              type: kind,
              title: sanitizeMediaTitle(fname, safeName),
              url: `/api/media/${encodeURIComponent(safeName)}`,
              mimeType: att.content_type ?? `${kind}/*`,
            });
          } catch {
            // Skip failed attachment downloads without aborting the entire sync
          }
        }
      }

      const sourceChannelId = sanitizeId(msg.channel_id ?? targetId);
      const body = rawContent ? scrubMentions(rawContent) : '[MEDIA TRANSMISSION ONLY]';
      entriesById.set(id, {
        id,
        title: `INTERCEPT — CH-${sourceChannelId.slice(-4).toUpperCase()} — ${safeMsgId.slice(-6).toUpperCase()}`,
        source: 'DISCORD',
        clearance: 1, // Baseline Visitor under the omniversal clearance rubric
        category: 'Communications',
        timestamp: '[REDACTED]',
        authorNode: sanitizeAuthorNode(msg, options),
        summary: body.length > 160 ? `${body.slice(0, 157)}...` : body,
        bodyMarkdown: body,
        tags: sanitizeTags(['communications', 'archived-transmission']),
        media,
      });
    }
  }

  return Array.from(entriesById.values());
}
