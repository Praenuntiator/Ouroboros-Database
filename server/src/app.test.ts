import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { parseMirahezeXml } from './parsers/mirahezeParser.js';
import { DossierStore, PARSER_VERSION, parseSections, slugifyHeading } from './services/store.js';
import type { DossierEntry } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');
const liveDataDir = path.join(rootDir, 'data');

const tempDirs: string[] = [];

async function createTempDataDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ouroboros-test-'));
  tempDirs.push(dir);
  await fs.mkdir(path.join(dir, 'imports'), { recursive: true });
  await fs.mkdir(path.join(dir, 'media'), { recursive: true });
  await fs.copyFile(
    path.join(liveDataDir, 'imports', 'miraheze-export.xml'),
    path.join(dir, 'imports', 'miraheze-export.xml')
  );
  try {
    await fs.copyFile(
      path.join(liveDataDir, 'discord-entries.json'),
      path.join(dir, 'discord-entries.json')
    );
  } catch {
    // Optional if absent
  }
  await fs.cp(path.join(liveDataDir, 'media'), path.join(dir, 'media'), { recursive: true });
  return dir;
}

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('Ouroboros Database Backend', () => {
  it('parses Miraheze XML excluding Test Article and Uncategorized', async () => {
    const xml = await fs.readFile(path.join(liveDataDir, 'imports', 'miraheze-export.xml'), 'utf-8');
    const entries = parseMirahezeXml(xml);
    expect(entries.length).toBe(23);
    const offline = entries.find((e) => e.title === 'OFFLINE');
    expect(offline?.id).toBe('Ouroboros Database');
    expect(offline?.bodyMarkdown).toContain('[[Incidents]]');
    expect(offline?.bodyMarkdown).toContain('[[Communications]]');
    expect(entries.some((e) => e.title === 'Test Article')).toBe(false);
    expect(entries.some((e) => e.title === 'Recording: Gap')).toBe(true);
    expect(entries.some((e) => e.title === '005 TESTLOG 1')).toBe(true);
  });

  it('enforces clearance gating and supports byte-range media streaming', async () => {
    const dataDir = await createTempDataDir();
    const store = new DossierStore(dataDir);
    await store.init();
    const app = createApp(store, dataDir);

    const visitorRes = await request(app).get('/api/entries?clearance=1');
    expect(visitorRes.status).toBe(200);
    const gapLocked = visitorRes.body.entries.find((e: { title: string }) => e.title === 'Recording: Gap');
    expect(gapLocked?.locked).toBe(true);
    expect(gapLocked?.bodyMarkdown).toBe('');

    const adminRes = await request(app).get('/api/entries?clearance=5');
    expect(adminRes.status).toBe(200);
    const gapUnlocked = adminRes.body.entries.find((e: { title: string }) => e.title === 'Recording: Gap');
    expect(gapUnlocked?.locked).toBe(false);
    expect(gapUnlocked?.bodyMarkdown.length).toBeGreaterThan(20);

    const offlineRes = await request(app).get('/api/entries/OFFLINE?clearance=1');
    expect(offlineRes.status).toBe(200);
    expect(offlineRes.body.entry.id).toBe('Ouroboros Database');
    expect(offlineRes.body.entry.timestamp).toBe('[REDACTED]');

    const mediaRes = await request(app)
      .get('/api/media/Database.png')
      .set('Range', 'bytes=0-1023');
    expect(mediaRes.status).toBe(206);
    expect(mediaRes.headers['content-type']).toBe('image/png');
  });

  it('ingests a Discord JSON export via POST /api/ingest/discord', async () => {
    const dataDir = await createTempDataDir();
    const store = new DossierStore(dataDir);
    await store.init();
    const app = createApp(store, dataDir);

    const res = await request(app)
      .post('/api/ingest/discord')
      .send({
        channel: { name: 'test-comms' },
        messages: [
          {
            id: '999000111',
            content: 'Test transmission from Discord.',
            timestamp: '2026-12-29T09:00:00Z',
            author: { username: 'tester' },
          },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.imported).toBe(1);

    // Reload store with unchanged sources -> API-ingested entry persists
    const reloaded = new DossierStore(dataDir);
    await reloaded.init();
    const persisted = reloaded.getEntry('DSC-999000111', 2);
    expect(persisted).not.toBeNull();
    expect(persisted?.authorNode).toBe('Ouroboros Database');
  });

  it('strictly redacts locked entries on list/get and prevents search & alias probing leaks', async () => {
    const dataDir = await createTempDataDir();
    const store = new DossierStore(dataDir);
    await store.init();

    const secretEntry: DossierEntry = {
      id: 'OBDT-TEST-SECRET',
      title: 'Restricted Subject',
      source: 'LOCAL',
      clearance: 4,
      category: 'Entities',
      timestamp: '[REDACTED]',
      authorNode: 'BLACK_SITE_ALPHA',
      summary: 'Classified summary token_zeta_99',
      bodyMarkdown: 'Classified body token_omega_77 [[OFFLINE]]',
      tags: ['secret_tag_88'],
      media: [
        {
          id: 'm1',
          type: 'audio',
          title: 'Secret Audio',
          url: '/api/media/secret.wav',
          mimeType: 'audio/wav',
        },
      ],
      wikiFiles: ['Secret.png'],
      classification: 'OMEGA-RED',
      aliases: ['CipherGhostAlias'],
      status: 'CONTAINED',
      affiliations: ['Shadow Division'],
      knownLocations: ['Sublevel 9'],
      timeline: 'Timeline Prime',
      originOrganization: 'Redacted Org',
      relatedIds: ['OBDT-HUB-INCIDENTS'],
      redactedCount: 3,
      incidents: [{ title: 'Breach Nine', refId: 'OBDT-HUB-COMMS', summary: 'secret_incident_44' }],
      metadata: { handler: 'secret_handler_55' },
    };
    const inlineSecretEntry: DossierEntry = {
      id: 'OBDT-TEST-INLINE',
      title: 'Public File With Inner Block',
      source: 'LOCAL',
      clearance: 2,
      category: 'Communications',
      timestamp: '[REDACTED]',
      authorNode: 'Ouroboros Database',
      summary: 'Public summary text.',
      bodyMarkdown:
        '## Public Section\nVisible.\n\n||INNER_OUROBOROS:\n## Classified Inner Heading\ninner_token_xyz123 [[OFFLINE]]\n||',
      tags: ['communications'],
      media: [],
    };
    await store.upsertEntries([secretEntry, inlineSecretEntry]);
    const app = createApp(store, dataDir);

    // Locked entry in listEntries & getEntry must omit all extended/sensitive fields
    const listRes = await request(app).get('/api/entries?clearance=2');
    const lockedFromList = listRes.body.entries.find((e: DossierEntry) => e.id === 'OBDT-TEST-SECRET');
    const getRes = await request(app).get('/api/entries/OBDT-TEST-SECRET?clearance=2');
    expect(getRes.status).toBe(200);

    for (const locked of [lockedFromList, getRes.body.entry]) {
      expect(locked.locked).toBe(true);
      expect(locked.authorNode).toBe('[REDACTED]');
      expect(locked.timestamp).toBe('[REDACTED]');
      expect(locked.summary).toBe('[CLEARANCE RESTRICTED — INNER OUROBOROS REQUIRED]');
      expect(locked.bodyMarkdown).toBe('');
      expect(locked.tags).toEqual([]);
      expect(locked.media).toEqual([]);
      for (const forbiddenKey of [
        'wikiFiles',
        'classification',
        'aliases',
        'status',
        'affiliations',
        'knownLocations',
        'timeline',
        'originOrganization',
        'relatedIds',
        'redactedCount',
        'incidents',
        'metadata',
        'sections',
        'referencedBy',
        'restrictedBacklinkCount',
      ]) {
        expect(locked[forbiddenKey]).toBeUndefined();
      }
    }

    // Blind search oracle prevention on locked entry metadata & body
    for (const term of [
      'token_zeta_99',
      'token_omega_77',
      'secret_tag_88',
      'BLACK_SITE_ALPHA',
      'CipherGhostAlias',
      'Shadow Division',
      'secret_incident_44',
      'secret_handler_55',
    ]) {
      const searchRes = await request(app).get(`/api/entries?clearance=2&q=${encodeURIComponent(term)}`);
      expect(searchRes.body.entries.some((e: DossierEntry) => e.id === 'OBDT-TEST-SECRET')).toBe(false);
    }

    // Secret title/id remains findable by metadata
    const titleSearch = await request(app).get('/api/entries?clearance=2&q=Restricted%20Subject');
    expect(titleSearch.body.entries.some((e: DossierEntry) => e.id === 'OBDT-TEST-SECRET')).toBe(true);

    // Search inside ||INNER_OUROBOROS:...|| must NOT match below L4, MUST match at L4
    const innerLow = await request(app).get('/api/entries?clearance=2&q=inner_token_xyz123');
    expect(innerLow.body.entries.some((e: DossierEntry) => e.id === 'OBDT-TEST-INLINE')).toBe(false);
    const innerHigh = await request(app).get('/api/entries?clearance=4&q=inner_token_xyz123');
    expect(innerHigh.body.entries.some((e: DossierEntry) => e.id === 'OBDT-TEST-INLINE')).toBe(true);

    // Secret alias probing blocked below entry clearance
    const aliasBlocked = await request(app).get('/api/entries/CipherGhostAlias?clearance=2');
    expect(aliasBlocked.status).toBe(404);
    const aliasAllowed = await request(app).get('/api/entries/CipherGhostAlias?clearance=4');
    expect(aliasAllowed.status).toBe(200);
    expect(aliasAllowed.body.entry.id).toBe('OBDT-TEST-SECRET');
  });

  it('hardens parseClearance, safe URI decoding, OFFLINE exclusion, and status aliases', async () => {
    const dataDir = await createTempDataDir();
    const store = new DossierStore(dataDir);
    await store.init();
    const app = createApp(store, dataDir);

    // Floats and out-of-range clearance fall back to level 2 (Member), never elevate
    for (const bad of ['3.9', '99', '0', 'NaN', 'Infinity', 'true']) {
      const res = await request(app).get(`/api/entries/1959-10-11?clearance=${encodeURIComponent(bad)}`);
      expect(res.status).toBe(200);
      expect(res.body.entry.locked).toBe(true);
    }

    // Default clearance when omitted is 2 (not 5)
    const defaultList = store.listEntries({});
    const gapDefault = defaultList.find((e) => e.title === 'Recording: Gap');
    expect(gapDefault?.locked).toBe(true);

    // Double-encoded malformed percent sequence does not cause URIError 500
    const badUriRes = await request(app).get('/api/entries/%25E0%25A4%25A?clearance=2');
    expect(badUriRes.status).toBe(404);

    // OFFLINE excluded from category=Incidents, still in ALL and direct GET
    const incidentsRes = await request(app).get('/api/entries?category=Incidents&clearance=5');
    expect(incidentsRes.status).toBe(200);
    expect(
      incidentsRes.body.entries.some((e: DossierEntry) => e.id === 'Ouroboros Database' || e.title === 'OFFLINE')
    ).toBe(false);

    const allRes = await request(app).get('/api/entries?clearance=1');
    expect(allRes.body.entries.some((e: DossierEntry) => e.id === 'Ouroboros Database')).toBe(true);

    const offlineGet = await request(app).get('/api/entries/OFFLINE?clearance=1');
    expect(offlineGet.status).toBe(200);
    expect(offlineGet.body.entry.id).toBe('Ouroboros Database');

    // Public aliases exposed via /api/system/status
    const statusRes = await request(app).get('/api/system/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.aliases).toMatchObject({
      '#005 testlog 1': '005 TESTLOG 1',
      '#5 testlog 1': '005 TESTLOG 1',
      'matter examination (': 'Matter Examination (#005)',
      'matter examination (#005)': 'Matter Examination (#005)',
      'matter examination (#5)': 'Matter Examination (#005)',
      'matter examination': 'Matter Examination (#005)',
    });
  });

  it('validates media Range requests, HEAD, directories, and traversal safely', async () => {
    const dataDir = await createTempDataDir();
    await fs.writeFile(path.join(dataDir, 'media', 'empty.bin'), Buffer.alloc(0));
    await fs.mkdir(path.join(dataDir, 'media', 'nested-dir'), { recursive: true });
    const store = new DossierStore(dataDir);
    await store.init();
    const app = createApp(store, dataDir);

    const fullRes = await request(app).get('/api/media/Database.png');
    expect(fullRes.status).toBe(200);
    expect(fullRes.headers['accept-ranges']).toBe('bytes');
    expect(fullRes.headers['content-length']).toBe('4256');

    const headRes = await request(app).head('/api/media/Database.png').set('Range', 'bytes=0-9');
    expect(headRes.status).toBe(206);
    expect(headRes.headers['content-range']).toBe('bytes 0-9/4256');
    expect(headRes.headers['content-length']).toBe('10');

    const openEnd = await request(app).get('/api/media/Database.png').set('Range', 'bytes=4000-');
    expect(openEnd.status).toBe(206);
    expect(openEnd.headers['content-range']).toBe('bytes 4000-4255/4256');
    expect(openEnd.headers['content-length']).toBe('256');

    const suffix = await request(app).get('/api/media/Database.png').set('Range', 'bytes=-500');
    expect(suffix.status).toBe(206);
    expect(suffix.headers['content-range']).toBe('bytes 3756-4255/4256');
    expect(suffix.headers['content-length']).toBe('500');

    const clamped = await request(app).get('/api/media/Database.png').set('Range', 'bytes=0-9999999');
    expect(clamped.status).toBe(206);
    expect(clamped.headers['content-range']).toBe('bytes 0-4255/4256');
    expect(clamped.headers['content-length']).toBe('4256');

    for (const invalidRange of [
      'bytes=-0',
      'bytes=abc-def',
      'bytes=10abc-20',
      'bytes=500-100',
      'bytes=999999-',
      'bytes=-',
      'bytes=0-1,2-3',
      'items=0-5',
    ]) {
      const res = await request(app).get('/api/media/Database.png').set('Range', invalidRange);
      expect(res.status, `Range "${invalidRange}"`).toBe(416);
      expect(res.headers['content-range']).toBe('bytes */4256');
      expect(res.headers['accept-ranges']).toBe('bytes');
    }

    const emptyRange = await request(app).get('/api/media/empty.bin').set('Range', 'bytes=0-0');
    expect(emptyRange.status).toBe(416);
    expect(emptyRange.headers['content-range']).toBe('bytes */0');

    for (const badPath of ['%2e', '%2e%2e', 'nested-dir', '..%2F..%2Fetc%2Fpasswd']) {
      const res = await request(app).get(`/api/media/${badPath}`);
      expect(res.status, `Path "${badPath}"`).toBe(404);
    }
  });

  it('re-seeds cache when XML, discord-entries.json, or parserVersion changes', async () => {
    const dataDir = await createTempDataDir();
    const store1 = new DossierStore(dataDir);
    await store1.init();

    // Tamper parserVersion in entries.json -> next init must re-seed
    const cachePath = path.join(dataDir, 'entries.json');
    const cache = JSON.parse(await fs.readFile(cachePath, 'utf-8'));
    expect(cache.cacheMeta.parserVersion).toBe(PARSER_VERSION);
    cache.entries.push({
      id: 'STALE-ENTRY',
      title: 'Stale Entry',
      source: 'LOCAL',
      clearance: 1,
      category: 'Incidents',
      timestamp: '[REDACTED]',
      authorNode: 'Ouroboros Database',
      summary: 'stale',
      bodyMarkdown: 'stale',
      tags: [],
      media: [],
    });
    cache.cacheMeta.parserVersion = 'old-version';
    await fs.writeFile(cachePath, JSON.stringify(cache), 'utf-8');

    const store2 = new DossierStore(dataDir);
    await store2.init();
    expect(store2.getEntry('STALE-ENTRY', 5)).toBeNull();

    // Modify discord-entries.json -> next init must pick up new entry
    const discordPath = path.join(dataDir, 'discord-entries.json');
    const discordData = JSON.parse(await fs.readFile(discordPath, 'utf-8')) as DossierEntry[];
    discordData.push({
      id: 'OBDT-RESEED-TEST',
      title: 'Reseeded Discord Entry',
      source: 'DISCORD',
      clearance: 1,
      category: 'Communications',
      timestamp: '[REDACTED]',
      authorNode: 'Ouroboros Database',
      summary: 'reseed test',
      bodyMarkdown: 'reseed body',
      tags: ['communications'],
      media: [],
    });
    await fs.writeFile(discordPath, JSON.stringify(discordData), 'utf-8');

    const store3 = new DossierStore(dataDir);
    await store3.init();
    expect(store3.getEntry('OBDT-RESEED-TEST', 1)).not.toBeNull();
  });

  it('parses Unicode/deduplicated sections and computes clearance-separated backlinks', async () => {
    expect(slugifyHeading('ΩA')).toBe('ωa');
    expect(slugifyHeading('**Ｐｏｗｅｒ ｏｆ Ｅｖｏｌｕｔｉｏｎ**')).toBe('power-of-evolution');

    const md = [
      '## [[Target|Alpha]]',
      '```md',
      '## Fake Heading In Code',
      '[[FakeLink]]',
      '```',
      '~~~',
      '### Another Code Heading',
      '~~~',
      '## Duplicate',
      '## Duplicate',
      '## Duplicate-2',
      '## Duplicate',
      '||INNER_OUROBOROS:',
      '## Inner Secret Heading',
      '||',
      '## ΩA',
    ].join('\n');

    const l2Sections = parseSections(md, 2);
    expect(l2Sections.map((s) => s.id)).toEqual([
      'alpha',
      'duplicate',
      'duplicate-2',
      'duplicate-2-2',
      'duplicate-3',
      'ωa',
    ]);
    const l4Sections = parseSections(md, 4);
    expect(l4Sections.some((s) => s.id === 'inner-secret-heading')).toBe(true);

    const dataDir = await createTempDataDir();
    const store = new DossierStore(dataDir);
    await store.init();

    await store.upsertEntries([
      {
        id: 'OBDT-BL-TARGET',
        title: 'Backlink Target',
        source: 'LOCAL',
        clearance: 1,
        category: 'Entities',
        timestamp: '[REDACTED]',
        authorNode: 'Ouroboros Database',
        summary: 'target',
        bodyMarkdown: 'Self link [[Backlink Target]] should be ignored.',
        tags: [],
        media: [],
        aliases: ['Target Alias'],
      },
      {
        id: 'OBDT-BL-PUBLIC',
        title: 'Public Referrer',
        source: 'LOCAL',
        clearance: 2,
        category: 'Incidents',
        timestamp: '[REDACTED]',
        authorNode: 'Ouroboros Database',
        summary: 'public ref',
        bodyMarkdown:
          '[[Backlink_Target#Anchor]] [[Target Alias|Label]] [[File:Backlink Target.png]]\n```\n[[Backlink Target]]\n```\n||INNER_OUROBOROS: [[Backlink Target]] ||',
        tags: [],
        media: [],
        relatedIds: ['OBDT-BL-TARGET'],
      },
      {
        id: 'OBDT-BL-LOCKED',
        title: 'Locked Referrer',
        source: 'LOCAL',
        clearance: 5,
        category: 'Communications',
        timestamp: '[REDACTED]',
        authorNode: 'Ouroboros Database',
        summary: 'locked ref',
        bodyMarkdown: 'See [[Backlink Target]].',
        tags: [],
        media: [],
      },
      {
        id: 'OBDT-BL-INNER-ONLY',
        title: 'Inner Only Referrer',
        source: 'LOCAL',
        clearance: 2,
        category: 'Locations',
        timestamp: '[REDACTED]',
        authorNode: 'Ouroboros Database',
        summary: 'inner only',
        bodyMarkdown: '||INNER_OUROBOROS: [[Backlink Target]] ||',
        tags: [],
        media: [],
      },
    ]);

    const atL2 = store.getEntry('OBDT-BL-TARGET', 2);
    expect(atL2?.referencedBy).toEqual([
      { id: 'OBDT-BL-PUBLIC', title: 'Public Referrer', category: 'Incidents', clearance: 2 },
    ]);
    expect(atL2?.restrictedBacklinkCount).toBe(1);

    const atL4 = store.getEntry('OBDT-BL-TARGET', 4);
    expect(atL4?.referencedBy?.map((b) => b.id)).toEqual(['OBDT-BL-PUBLIC', 'OBDT-BL-INNER-ONLY']);
    expect(atL4?.restrictedBacklinkCount).toBe(1);

    const atL5 = store.getEntry('OBDT-BL-TARGET', 5);
    expect(atL5?.referencedBy?.map((b) => b.id)).toEqual([
      'OBDT-BL-LOCKED',
      'OBDT-BL-PUBLIC',
      'OBDT-BL-INNER-ONLY',
    ]);
    expect(atL5?.restrictedBacklinkCount).toBe(0);

    // Mutating miraheze-export.xml triggers cache re-seed on next init
    const xmlFilePath = path.join(dataDir, 'imports', 'miraheze-export.xml');
    const originalXml = await fs.readFile(xmlFilePath, 'utf-8');
    const mutatedXml = originalXml.replace(
      '</mediawiki>',
      `  <page><title>XML Mutated Entry</title><ns>0</ns><id>901</id><revision><text xml:space="preserve">Updated XML content.</text></revision></page>\n</mediawiki>`
    );
    await fs.writeFile(xmlFilePath, mutatedXml, 'utf-8');
    const storeXmlReload = new DossierStore(dataDir);
    await storeXmlReload.init();
    expect(storeXmlReload.getEntry('XML Mutated Entry', 1)?.id).toBe('OBDT-WIKI-901');
  });

  it('guards prototype keys, malformed URIs, symlink media escapes, strict clearance, malformed ingest, empty source, and case-insensitive Range', async () => {
    const dataDir = await createTempDataDir();
    const store = new DossierStore(dataDir);
    await store.init();
    await store.upsertEntries([
      {
        id: 'OBDT-PROTO-REF',
        title: 'Prototype Link Test',
        source: 'LOCAL',
        clearance: 2,
        category: 'Communications',
        timestamp: '[REDACTED]',
        authorNode: 'Ouroboros Database',
        summary: 'proto test',
        bodyMarkdown: '[[constructor]] [[__proto__]] [[toString]] [[valueOf]]',
        tags: ['t1'],
        media: [{ id: 'pm1', type: 'image', title: 'orig', url: '/api/media/Database.png', mimeType: 'image/png' }],
        aliases: ['proto-alias'],
        metadata: { note: 'original' },
        incidents: [{ title: 'orig-inc', summary: 'orig-sum', refId: 'constructor' }],
      },
    ]);

    // Symlink escape inside temp media dir must return 404
    await fs.symlink(
      path.join(dataDir, 'discord-entries.json'),
      path.join(dataDir, 'media', 'symlink_escape.png')
    );

    const app = createApp(store, dataDir);

    // Prototype lookup must return 404 JSON, never 500
    for (const protoKey of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      const res = await request(app).get(`/api/entries/${encodeURIComponent(protoKey)}?clearance=1`);
      expect(res.status, `protoKey=${protoKey}`).toBe(404);
      expect(res.body).toEqual({ error: 'DOSSIER_NOT_FOUND' });
    }

    // Single-encoded malformed URI returns clean JSON 400 with zero stack trace
    const malformedUri = await request(app).get('/api/entries/%E0%A4%A?clearance=2');
    expect(malformedUri.status).toBe(400);
    expect(malformedUri.body).toEqual({ error: 'INVALID_URI' });
    expect(malformedUri.text).not.toContain('URIError');
    expect(malformedUri.text).not.toContain('decode_param');

    // Malformed JSON body returns clean JSON 400 with zero stack trace
    const malformedJson = await request(app)
      .post('/api/ingest/discord')
      .set('Content-Type', 'application/json')
      .send('{bad json');
    expect(malformedJson.status).toBe(400);
    expect(malformedJson.body).toEqual({ error: 'INVALID_REQUEST' });

    // Symlink escape returns 404
    const symlinkRes = await request(app).get('/api/media/symlink_escape.png');
    expect(symlinkRes.status).toBe(404);

    // Strict untrimmed parseClearance falls back to L2 on whitespace, newlines, tabs, and +5
    for (const rawQuery of ['clearance=%205%20', 'clearance=5%0a', 'clearance=5%0d%0a', 'clearance=%095%09', 'clearance=+5']) {
      const res = await request(app).get(`/api/entries/005%20TESTLOG%201?${rawQuery}`);
      expect(res.status, rawQuery).toBe(200);
      expect(res.body.entry.locked, rawQuery).toBe(true);
    }

    // POST /api/ingest/discord rejects non-array messages field with 400
    const badMessages = await request(app)
      .post('/api/ingest/discord')
      .send({ channel: { name: 'ops' }, messages: 'not-an-array' });
    expect(badMessages.status).toBe(400);
    expect(badMessages.body).toEqual({ error: 'INVALID_DISCORD_EXPORT' });

    // Empty ?source= falls back to ALL
    const allRes = await request(app).get('/api/entries?clearance=2');
    const emptySourceRes = await request(app).get('/api/entries?clearance=2&source=');
    expect(emptySourceRes.status).toBe(200);
    expect(emptySourceRes.body.entries.length).toBe(allRes.body.entries.length);

    // Case-insensitive BYTES= range unit
    const upperRange = await request(app).get('/api/media/Database.png').set('Range', 'BYTES=0-10');
    expect(upperRange.status).toBe(206);
    expect(upperRange.headers['content-range']).toBe('bytes 0-10/4256');
    expect(upperRange.headers['content-length']).toBe('11');

    // Deep-clone mutation isolation on both getEntry and listEntries
    const got = store.getEntry('OBDT-PROTO-REF', 3)!;
    got.tags.push('mutated');
    got.aliases!.push('mutated-alias');
    got.metadata!.note = 'mutated';
    got.media[0].title = 'mutated';
    got.incidents![0].title = 'mutated';
    const listed = store.listEntries({ clearance: 3 }).find((e) => e.id === 'OBDT-PROTO-REF')!;
    listed.tags.push('list-mutated');

    const fresh = store.getEntry('OBDT-PROTO-REF', 3)!;
    expect(fresh.tags).toEqual(['t1']);
    expect(fresh.aliases).toEqual(['proto-alias']);
    expect(fresh.metadata?.note).toBe('original');
    expect(fresh.media[0].title).toBe('orig');
    expect(fresh.incidents?.[0].title).toBe('orig-inc');
  });

  it('handles CommonMark fences, #-prefixed anchors, and unclosed/code-fenced INNER_OUROBOROS markers', async () => {
    const fencedMd = [
      '## Before Fence',
      '```markdown',
      '## Inside Backtick Fake',
      '~~~',
      '## Still Inside Backtick Fake',
      '```',
      '## After Backtick Real',
      '````md',
      '```',
      '## Should Stay In 4-Backtick Fence',
      '```',
      '````',
      '## After 4-Backtick Fence',
    ].join('\n');
    expect(parseSections(fencedMd, 5).map((s) => s.title)).toEqual([
      'Before Fence',
      'After Backtick Real',
      'After 4-Backtick Fence',
    ]);

    const codeInnerMd = [
      '```',
      '||INNER_OUROBOROS:',
      '```',
      '## Public After Code',
      'public_after_code_6677',
      '||',
    ].join('\n');
    expect(parseSections(codeInnerMd, 2).map((s) => s.title)).toEqual(['Public After Code']);

    const dataDir = await createTempDataDir();
    const store = new DossierStore(dataDir);
    await store.init();
    await store.upsertEntries([
      {
        id: 'OBDT-MIXED-FENCE',
        title: 'Mixed Fence Referrer',
        source: 'LOCAL',
        clearance: 2,
        category: 'Incidents',
        timestamp: '[REDACTED]',
        authorNode: 'Ouroboros Database',
        summary: 'mixed',
        bodyMarkdown: '```\n~~~\n[[005 TESTLOG 1]]\n```',
        tags: [],
        media: [],
      },
      {
        id: 'OBDT-HASH-REF',
        title: 'Hash Anchor Referrer',
        source: 'LOCAL',
        clearance: 2,
        category: 'Incidents',
        timestamp: '[REDACTED]',
        authorNode: 'Ouroboros Database',
        summary: 'hash ref',
        bodyMarkdown: 'See [[#005 TESTLOG 1#Overview]].',
        tags: [],
        media: [],
      },
      {
        id: 'OBDT-UNCLOSED-INNER',
        title: 'Unclosed Inner Entry',
        source: 'LOCAL',
        clearance: 2,
        category: 'Communications',
        timestamp: '[REDACTED]',
        authorNode: 'Ouroboros Database',
        summary: 'unclosed',
        bodyMarkdown: '## Public Head\n||INNER_OUROBOROS:\nunclosed_inner_leak_4455\n## Hidden Head\n[[005 TESTLOG 1]]',
        tags: [],
        media: [],
      },
      {
        id: 'OBDT-CODE-INNER',
        title: 'Code Block Inner Literal',
        source: 'LOCAL',
        clearance: 2,
        category: 'Communications',
        timestamp: '[REDACTED]',
        authorNode: 'Ouroboros Database',
        summary: 'code inner',
        bodyMarkdown: codeInnerMd,
        tags: [],
        media: [],
      },
    ]);

    const app = createApp(store, dataDir);

    // #-prefixed title with #Section anchor resolves properly in API and backlinks
    const hashRes = await request(app).get('/api/entries/%23005%20TESTLOG%201%23Section?clearance=3');
    expect(hashRes.status).toBe(200);
    expect(hashRes.body.entry.title).toBe('005 TESTLOG 1');
    const backlinkIds = hashRes.body.entry.referencedBy.map((b: { id: string }) => b.id);
    expect(backlinkIds).toContain('OBDT-HASH-REF');
    expect(backlinkIds).not.toContain('OBDT-MIXED-FENCE');
    expect(backlinkIds).not.toContain('OBDT-UNCLOSED-INNER');

    const testlogL4 = store.getEntry('005 TESTLOG 1', 4);
    expect(testlogL4?.referencedBy?.map((b) => b.id)).toContain('OBDT-UNCLOSED-INNER');

    // Unclosed INNER_OUROBOROS must not leak to L3 search or sections, visible at L4
    const unclosedL3 = store.listEntries({ q: 'unclosed_inner_leak_4455', clearance: 3 });
    expect(unclosedL3.some((e) => e.id === 'OBDT-UNCLOSED-INNER')).toBe(false);
    const unclosedL4 = store.listEntries({ q: 'unclosed_inner_leak_4455', clearance: 4 });
    expect(unclosedL4.some((e) => e.id === 'OBDT-UNCLOSED-INNER')).toBe(true);
    expect(store.getEntry('OBDT-UNCLOSED-INNER', 3)?.sections?.map((s) => s.title)).toEqual(['Public Head']);

    // Literal ||INNER_OUROBOROS: inside code block must not swallow subsequent public prose/headings at L3
    const codeInnerL3 = store.listEntries({ q: 'public_after_code_6677', clearance: 3 });
    expect(codeInnerL3.some((e) => e.id === 'OBDT-CODE-INNER')).toBe(true);
  });
});
