import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  parseDiscordJsonExport,
  syncDiscordChannels,
  type FetchResponseLike,
} from './discordSync.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'obdt-dsc-'));
  tempDirs.push(dir);
  return dir;
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): FetchResponseLike {
  const lowerHeaders = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => lowerHeaders.get(name.toLowerCase()) ?? null },
    json: async () => body,
    arrayBuffer: async () => new Uint8Array().buffer,
  };
}

function binaryResponse(bytes: Uint8Array, status = 200): FetchResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => ({}),
    arrayBuffer: async () => new Uint8Array(bytes).buffer,
  };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('discordSync', () => {
  it('sanitizes JSON exports, strips meta tags, avoids ID collisions, and gates webhook authorNodes', () => {
    const entries = parseDiscordJsonExport({
      channel: { name: 'discord-rp-ooc-submission-comms' },
      messages: [
        null,
        { id: '', content: 'skip empty id' },
        {
          id: '100000000000999001',
          content: 'Signal from <@123456789> with role <@&987654321>.',
          author: { username: 'private_handle_alpha' },
          attachments: [
            { id: '1', filename: 'evil.svg', url: 'https://cdn.example/evil.svg', content_type: 'image/svg+xml' },
            { id: '2', filename: 'bad.png', url: 'javascript:alert(1)', content_type: 'image/png' },
            { id: '3', filename: 'ok.png', url: 'https://cdn.example/ok.png', content_type: 'image/png' },
          ],
        },
        {
          id: '200000000000999001',
          content: 'Same last 6 digits, different Snowflake.',
          author: { username: 'FRACTURA TERMINAL' },
          webhook_id: '555666',
        },
        {
          id: '100000000000999001',
          content: 'Duplicate message id should be dropped.',
          author: { username: 'dup' },
        },
      ],
    });

    expect(entries).toHaveLength(2);
    expect(entries.map((e) => e.id)).toEqual(['DSC-100000000000999001', 'DSC-200000000000999001']);
    expect(entries[0].authorNode).toBe('Ouroboros Database');
    expect(entries[0].bodyMarkdown).toBe('Signal from [REDACTED] with role [REDACTED].');
    expect(entries[0].tags).toEqual(['communications']);
    expect(entries[0].timestamp).toBe('[REDACTED]');
    expect(entries[0].category).toBe('Communications');
    expect(entries[0].media).toHaveLength(1);
    expect(entries[0].media[0].title).toBe('ok.png');
    // Default opt-in for webhook authorNode is false
    expect(entries[1].authorNode).toBe('Ouroboros Database');

    const withWebhook = parseDiscordJsonExport(
      [
        {
          id: '300001',
          content: 'Authorized relay.',
          webhook_id: '99',
          author: { username: 'FRACTURA TERMINAL' },
        },
        {
          id: '300002',
          content: 'Unauthorized webhook name.',
          webhook_id: '100',
          author: { username: 'unknown_user' },
        },
      ],
      { allowWebhookAuthorNodes: true }
    );
    expect(withWebhook[0].authorNode).toBe('FRACTURA TERMINAL');
    expect(withWebhook[1].authorNode).toBe('Ouroboros Database');
  });

  it('paginates with before-cursor using BigInt oldest Snowflake and enforces loop guards', async () => {
    const mediaDir = await makeTempDir();
    const seenBefore: Array<string | null> = [];

    const makeBatch = (startId: bigint, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: (startId - BigInt(i)).toString(),
        content: `Msg ${startId - BigInt(i)}`,
        author: { username: 'hidden_user' },
      }));

    const fetchFn = async (url: string): Promise<FetchResponseLike> => {
      if (url.endsWith('/channels/100')) return jsonResponse({ id: '100', type: 0 });
      if (url.includes('/messages')) {
        const parsed = new URL(url);
        const before = parsed.searchParams.get('before');
        seenBefore.push(before);
        if (!before) return jsonResponse(makeBatch(1000n, 100));
        if (before === '901') return jsonResponse(makeBatch(900n, 100).reverse()); // unsorted order
        if (before === '801') return jsonResponse(makeBatch(800n, 17));
      }
      return jsonResponse({}, 404);
    };

    const entries = await syncDiscordChannels('secret-token', ['100'], mediaDir, {
      fetchFn,
      sleepFn: async () => {},
      includeActiveThreads: false,
      includeArchivedPublic: false,
      includeArchivedPrivate: false,
    });

    expect(seenBefore).toEqual([null, '901', '801']);
    expect(entries).toHaveLength(217);

    // Repeating identical cursor terminates cleanly; maxPagesPerChannel caps pagination
    let loopCalls = 0;
    const repeatEntries = await syncDiscordChannels('secret-token', ['200'], mediaDir, {
      fetchFn: async (url) => {
        if (url.endsWith('/channels/200')) return jsonResponse({ id: '200', type: 0 });
        loopCalls += 1;
        return jsonResponse(
          Array.from({ length: 100 }, (_, i) => ({
            id: String(500 + i),
            content: 'repeat',
          }))
        );
      },
      sleepFn: async () => {},
      includeActiveThreads: false,
      includeArchivedPublic: false,
      includeArchivedPrivate: false,
      maxPagesPerChannel: 5,
    });
    expect(loopCalls).toBe(2); // Stops as soon as oldestId === before
    expect(repeatEntries).toHaveLength(100);

    let capCalls = 0;
    await syncDiscordChannels('secret-token', ['300'], mediaDir, {
      fetchFn: async (url) => {
        if (url.endsWith('/channels/300')) return jsonResponse({ id: '300', type: 0 });
        capCalls += 1;
        return jsonResponse(makeBatch(BigInt(capCalls * 10000 - 1), 100));
      },
      sleepFn: async () => {},
      includeActiveThreads: false,
      includeArchivedPublic: false,
      includeArchivedPrivate: false,
      maxPagesPerChannel: 2,
    });
    expect(capCalls).toBe(2);
  });

  it('handles 429 retry_after / Retry-After backoff, 5xx retries, non-retryable 404, and never leaks token', async () => {
    const mediaDir = await makeTempDir();
    const sleeps: number[] = [];
    let attempt = 0;

    const entries = await syncDiscordChannels('super-secret-bot-token', ['400'], mediaDir, {
      fetchFn: async (url) => {
        if (url.endsWith('/channels/400')) return jsonResponse({ id: '400', type: 0 });
        attempt += 1;
        if (attempt === 1) return jsonResponse({ retry_after: 1.5 }, 429);
        if (attempt === 2) return jsonResponse(null, 429, { 'Retry-After': '2' });
        if (attempt === 3) return jsonResponse({}, 502);
        return jsonResponse([{ id: '4001', content: 'Recovered transmission.' }]);
      },
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      includeActiveThreads: false,
      includeArchivedPublic: false,
      includeArchivedPrivate: false,
      baseBackoffMs: 100,
    });

    expect(entries).toHaveLength(1);
    expect(sleeps).toEqual([1500, 2000, 400]);

    // Exhausted 429 throws sanitized error without token
    await expect(
      syncDiscordChannels('TOP_SECRET_TOKEN_XYZ', ['401'], mediaDir, {
        fetchFn: async (url) => {
          if (url.endsWith('/channels/401')) return jsonResponse({ id: '401', type: 0 });
          return jsonResponse({ retry_after: 0.1 }, 429);
        },
        sleepFn: async () => {},
        includeActiveThreads: false,
        includeArchivedPublic: false,
        includeArchivedPrivate: false,
        maxRetries: 2,
      })
    ).rejects.toThrow(/HTTP 429/);

    try {
      await syncDiscordChannels('TOP_SECRET_TOKEN_XYZ', ['401'], mediaDir, {
        fetchFn: async () => jsonResponse({ retry_after: 0.1 }, 429),
        sleepFn: async () => {},
        maxRetries: 1,
      });
    } catch (err) {
      expect(String(err)).not.toContain('TOP_SECRET_TOKEN_XYZ');
      expect(String(err)).not.toContain('Authorization');
    }

    // Non-retryable 404 is not retried
    let notFoundCalls = 0;
    const empty = await syncDiscordChannels('tok', ['404'], mediaDir, {
      fetchFn: async (url) => {
        if (url.includes('/messages')) {
          notFoundCalls += 1;
          return jsonResponse({}, 404);
        }
        return jsonResponse({ id: '404', type: 0 });
      },
      sleepFn: async () => {},
      includeActiveThreads: false,
      includeArchivedPublic: false,
      includeArchivedPrivate: false,
    });
    expect(empty).toEqual([]);
    expect(notFoundCalls).toBe(1);
  });

  it('enumerates active/archived threads once per guild, handles forum channels, and tolerates 403/404', async () => {
    const mediaDir = await makeTempDir();
    let activeThreadFetches = 0;
    let forumParentMessageFetches = 0;

    const entries = await syncDiscordChannels('tok', ['text-1', 'forum-1'], mediaDir, {
      guildId: 'guild-99',
      fetchFn: async (url) => {
        if (url.endsWith('/channels/text-1')) return jsonResponse({ id: 'text-1', type: 0, guild_id: 'guild-99' });
        if (url.endsWith('/channels/forum-1')) return jsonResponse({ id: 'forum-1', type: 15, guild_id: 'guild-99' });
        if (url.endsWith('/guilds/guild-99/threads/active')) {
          activeThreadFetches += 1;
          return jsonResponse({
            threads: [
              { id: 'thr-act-text', parent_id: 'text-1' },
              { id: 'thr-act-forum', parent_id: 'forum-1' },
              { id: 'thr-other', parent_id: 'unrequested-channel' },
            ],
          });
        }
        if (url.includes('/channels/text-1/threads/archived/public')) {
          if (!url.includes('before=')) {
            return jsonResponse({
              threads: [{ id: 'thr-pub-1', thread_metadata: { archive_timestamp: '2026-01-01T00:00:00Z' } }],
              has_more: true,
            });
          }
          return jsonResponse({
            threads: [{ id: 'thr-pub-2', thread_metadata: { archive_timestamp: '2025-12-01T00:00:00Z' } }],
            has_more: false,
          });
        }
        if (url.includes('/channels/text-1/threads/archived/private')) return jsonResponse({}, 403);
        if (url.includes('/channels/forum-1/threads/archived/public')) {
          return jsonResponse({ threads: [{ id: 'thr-forum-arch' }], has_more: false });
        }
        if (url.includes('/channels/forum-1/threads/archived/private')) return jsonResponse({}, 400);
        if (url.includes('/channels/forum-1/messages')) {
          forumParentMessageFetches += 1;
          return jsonResponse([]);
        }
        if (url.includes('/channels/text-1/messages')) {
          return jsonResponse([{ id: '1001', content: 'Parent message', author: { username: 'user_x' } }]);
        }
        if (url.includes('/channels/thr-act-text/messages')) {
          return jsonResponse([{ id: '1002', content: 'Active text thread msg', author: { username: 'user_y' } }]);
        }
        if (url.includes('/channels/thr-pub-1/messages')) {
          return jsonResponse([{ id: '1003', content: 'Archived pub 1', author: { username: 'user_z' } }]);
        }
        if (url.includes('/channels/thr-pub-2/messages')) {
          return jsonResponse([{ id: '1004', content: 'Archived pub 2', author: { username: 'user_w' } }]);
        }
        if (url.includes('/channels/thr-act-forum/messages')) {
          return jsonResponse([{ id: '1005', content: 'Active forum post', author: { username: 'user_a' } }]);
        }
        if (url.includes('/channels/thr-forum-arch/messages')) {
          return jsonResponse([{ id: '1006', content: 'Archived forum post', author: { username: 'user_b' } }]);
        }
        return jsonResponse({}, 404);
      },
      sleepFn: async () => {},
    });

    expect(activeThreadFetches).toBe(1);
    expect(forumParentMessageFetches).toBe(0);
    expect(entries.map((e) => e.id).sort()).toEqual([
      'DSC-1001',
      'DSC-1002',
      'DSC-1003',
      'DSC-1004',
      'DSC-1005',
      'DSC-1006',
    ]);
    for (const entry of entries) {
      expect(entry.authorNode).toBe('Ouroboros Database');
      expect(entry.title).not.toMatch(/user_[abwxyz]/i);
      expect(entry.tags).not.toContain('discord');
      expect(entry.tags).not.toContain('live-sync');
      expect(entry.category).toBe('Communications');
      expect(entry.timestamp).toBe('[REDACTED]');
    }
  });

  it('prevents media path traversal, rejects unsafe extensions, and tolerates failed downloads', async () => {
    const baseDir = await makeTempDir();
    const mediaDir = path.join(baseDir, 'nested-media'); // intentionally does not exist yet
    const pngBytes = new Uint8Array([137, 80, 78, 71]);

    const entries = await syncDiscordChannels('tok', ['chan-m'], mediaDir, {
      fetchFn: async (url) => {
        if (url.endsWith('/channels/chan-m')) return jsonResponse({ id: 'chan-m', type: 0 });
        if (url.includes('/messages')) {
          return jsonResponse([
            {
              id: '../../evil',
              content: 'Attachment test',
              author: { username: 'sender' },
              attachments: [
                { id: 'a1', filename: '../photo.png', url: 'https://cdn.example/photo.png', content_type: 'image/png' },
                { id: 'a2', filename: 'exploit.html', url: 'https://cdn.example/exploit.html', content_type: 'text/html' },
                { id: 'a3', filename: 'missing.png', url: 'https://cdn.example/missing.png', content_type: 'image/png' },
                { id: 'a4', filename: 'icon.svg', url: 'https://cdn.example/icon.svg', content_type: 'image/svg+xml' },
                { id: 'a5', filename: 'script.sh', url: 'https://cdn.example/script.sh', content_type: 'text/plain' },
              ],
            },
          ]);
        }
        if (url === 'https://cdn.example/photo.png') return binaryResponse(pngBytes);
        if (url === 'https://cdn.example/missing.png') return jsonResponse({}, 404);
        return jsonResponse({}, 404);
      },
      sleepFn: async () => {},
      includeActiveThreads: false,
      includeArchivedPublic: false,
      includeArchivedPrivate: false,
    });

    expect(entries).toHaveLength(1);
    expect(entries[0].media).toHaveLength(1);
    expect(entries[0].media[0].url).toMatch(/^\/api\/media\/evil-photo\.png$/);
    const savedFiles = await fs.readdir(mediaDir);
    expect(savedFiles).toEqual(['evil-photo.png']);
    const saved = await fs.readFile(path.join(mediaDir, 'evil-photo.png'));
    expect(Array.from(saved)).toEqual([137, 80, 78, 71]);
  });

  it('sanitizes channel titles, tightens tags/URLs/MIME checks, deduplicates filenames, scrubs extra mentions, and handles pagination/403/archive_timestamp/Retry-After edge cases', async () => {
    const entries = parseDiscordJsonExport({
      channel: { name: 'discord-ooc-rp-submission-miraheze' },
      messages: [
        {
          id: '5001',
          content: 'Broadcast in <#444> for @everyone and @here.',
          attachments: [
            { id: 'u1', filename: 'trav.png', url: '/api/media/%2e%2e/secret.png', content_type: 'image/png' },
            { id: 'u2', filename: 'plain.png', url: 'http://cdn.example/plain.png', content_type: 'image/png' },
            { id: 'u3', filename: 'spoof3.png', url: 'https://cdn.example/spoof3.png', content_type: 'application/javascript' },
            { id: 'u4', filename: '.hidden.png', url: '/api/media/hidden.png', content_type: 'image/png' },
          ],
        },
      ],
    });
    expect(entries).toHaveLength(1);
    expect(entries[0].title).toBe('TRANSMISSION — CHANNEL #1');
    expect(entries[0].title).not.toMatch(/discord|miraheze|ooc|submission|\brp\b/i);
    expect(entries[0].tags).toEqual(['communications']);
    expect(entries[0].bodyMarkdown).toBe('Broadcast in [REDACTED] for [REDACTED] and [REDACTED].');
    expect(entries[0].media).toHaveLength(1);
    expect(entries[0].media[0].title).toBe('hidden.png');

    // Morphological meta-tag variants rejected while corporate/purpose/sharp are preserved
    const badTagEntry = parseDiscordJsonExport({
      channel: { name: 'submissions-rp1-discordia' },
      messages: [{ id: '5002', content: 'x' }],
    })[0];
    expect(badTagEntry.tags).toEqual(['communications']);
    expect(badTagEntry.title).toBe('TRANSMISSION — CHANNEL #1');

    const goodTagEntry = parseDiscordJsonExport({
      channel: { name: 'corporate-purpose-sharp' },
      messages: [{ id: '5003', content: 'x' }],
    })[0];
    expect(goodTagEntry.tags).toEqual(['communications', 'corporate-purpose-sharp']);
    expect(goodTagEntry.title).toBe('TRANSMISSION — CORPORATE-PURPOSE-SHARP #1');

    // Duplicate filenames in one message must not overwrite on disk
    const dupDir = await makeTempDir();
    const dupEntries = await syncDiscordChannels('tok', ['dup-ch'], dupDir, {
      fetchFn: async (url) => {
        if (url.endsWith('/channels/dup-ch')) return jsonResponse({ id: 'dup-ch', type: 0 });
        if (url.includes('/messages')) {
          return jsonResponse([
            {
              id: '6001',
              content: 'Two files same name',
              attachments: [
                { id: 'f1', filename: 'image.png', url: 'https://cdn.example/1.png', content_type: 'image/png' },
                { id: 'f2', filename: 'image.png', url: 'https://cdn.example/2.png', content_type: 'image/png' },
              ],
            },
          ]);
        }
        if (url.endsWith('/1.png')) return binaryResponse(new Uint8Array([1, 2]));
        if (url.endsWith('/2.png')) return binaryResponse(new Uint8Array([3, 4]));
        return jsonResponse({}, 404);
      },
      sleepFn: async () => {},
      includeActiveThreads: false,
      includeArchivedPublic: false,
      includeArchivedPrivate: false,
    });
    expect(dupEntries[0].media).toHaveLength(2);
    const dupFiles = (await fs.readdir(dupDir)).sort();
    expect(dupFiles).toEqual(['6001-image.png', '6001-image_f2.png']);
    expect(Array.from(await fs.readFile(path.join(dupDir, '6001-image.png')))).toEqual([1, 2]);
    expect(Array.from(await fs.readFile(path.join(dupDir, '6001-image_f2.png')))).toEqual([3, 4]);

    // 100-item raw batch containing 2 nulls must continue paginating
    const pageDir = await makeTempDir();
    const seenBefore: Array<string | null> = [];
    const pagedEntries = await syncDiscordChannels('tok', ['null-pg'], pageDir, {
      fetchFn: async (url) => {
        if (url.endsWith('/channels/null-pg')) return jsonResponse({ id: 'null-pg', type: 0 });
        if (url.includes('/messages')) {
          const before = new URL(url).searchParams.get('before');
          seenBefore.push(before);
          if (!before) {
            const batch: unknown[] = Array.from({ length: 98 }, (_, i) => ({
              id: String(2000 - i),
              content: `m${i}`,
            }));
            batch.push(null, { id: '', content: 'invalid' });
            return jsonResponse(batch);
          }
          return jsonResponse([{ id: '1900', content: 'page2' }]);
        }
        return jsonResponse({}, 404);
      },
      sleepFn: async () => {},
      includeActiveThreads: false,
      includeArchivedPublic: false,
      includeArchivedPrivate: false,
    });
    expect(seenBefore).toEqual([null, '1903']);
    expect(pagedEntries).toHaveLength(99);

    // 403/404 on channel metadata skips follow-up thread & message requests
    let followUpCalls = 0;
    const skipped = await syncDiscordChannels('tok', ['no-access-403', 'missing-404'], pageDir, {
      guildId: 'g1',
      fetchFn: async (url) => {
        if (url.endsWith('/channels/no-access-403')) return jsonResponse({}, 403);
        if (url.endsWith('/channels/missing-404')) return jsonResponse({}, 404);
        followUpCalls += 1;
        return jsonResponse([]);
      },
      sleepFn: async () => {},
    });
    expect(skipped).toEqual([]);
    expect(followUpCalls).toBe(0);

    // fetchArchivedThreads picks minimum (oldest) archive_timestamp regardless of order
    const archBefore: Array<string | null> = [];
    await syncDiscordChannels('tok', ['arch-ch'], pageDir, {
      fetchFn: async (url) => {
        if (url.endsWith('/channels/arch-ch')) return jsonResponse({ id: 'arch-ch', type: 0 });
        if (url.includes('/threads/archived/public')) {
          const before = new URL(url).searchParams.get('before');
          archBefore.push(before);
          if (!before) {
            return jsonResponse({
              threads: [
                { id: 't1', thread_metadata: { archive_timestamp: '2026-06-01T00:00:00Z' } },
                { id: 't2', thread_metadata: { archive_timestamp: '2025-01-15T00:00:00Z' } },
                { id: 't3', thread_metadata: { archive_timestamp: '2026-02-01T00:00:00Z' } },
              ],
              has_more: true,
            });
          }
          return jsonResponse({ threads: [], has_more: false });
        }
        return jsonResponse([]);
      },
      sleepFn: async () => {},
      includeActiveThreads: false,
      includeArchivedPrivate: false,
    });
    expect(archBefore).toEqual([null, '2025-01-15T00:00:00Z']);

    // Whitespace-only Retry-After defaults to 1000ms (not 0ms)
    const sleeps: number[] = [];
    let tries = 0;
    await syncDiscordChannels('tok', ['ws-retry'], pageDir, {
      fetchFn: async (url) => {
        if (url.endsWith('/channels/ws-retry')) return jsonResponse({ id: 'ws-retry', type: 0 });
        tries += 1;
        if (tries === 1) return jsonResponse(null, 429, { 'Retry-After': '   ' });
        return jsonResponse([]);
      },
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      includeActiveThreads: false,
      includeArchivedPublic: false,
      includeArchivedPrivate: false,
    });
    expect(sleeps).toEqual([1000]);
  });
});
