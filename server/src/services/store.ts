import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  CLEARANCE_NAMES,
  type ClearanceLevel,
  type DossierBacklink,
  type DossierEntry,
  type DossierSection,
  type SourceType,
  type SystemStatus,
} from '../types.js';
import { parseMirahezeXml } from '../parsers/mirahezeParser.js';
import { buildSymbolKeyEntry, enrichWikiEntryNotation } from './notation.js';

export const PARSER_VERSION = 'obdt-v8';

function isSubHubEntry(entry: DossierEntry): boolean {
  return Boolean(
    entry.isHub && entry.parentHubId && entry.parentHubId !== 'Ouroboros Database'
  );
}

export const DEFAULT_TITLE_ALIASES: Record<string, string> = {
  '#005 testlog 1': '005 TESTLOG 1',
  '#5 testlog 1': '005 TESTLOG 1',
  'matter examination (': 'Matter Examination (#005)',
  'matter examination (#005)': 'Matter Examination (#005)',
  'matter examination (#5)': 'Matter Examination (#005)',
  'matter examination': 'Matter Examination (#005)',
};

interface SourceFingerprint {
  exists: boolean;
  size: number;
  mtimeMs: number;
  sha256: string | null;
}

interface StoreCacheMeta {
  parserVersion: string;
  xml: SourceFingerprint;
  discord: SourceFingerprint;
}

interface PersistedStore {
  entries?: DossierEntry[];
  lastSyncAt?: string | null;
  cacheMeta?: StoreCacheMeta;
}

const INNER_OPEN_MARKER = '||INNER_OUROBOROS:';
const WIKILINK_RE = /\[\[([^\]]+)\]\]/g;
const EMBED_PREFIX_RE = /^(?:file|image|media):/i;
const HEADING_RE = /^(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?$/;
const FENCE_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/;

interface FenceState {
  char: '`' | '~';
  len: number;
}

interface TextSegment {
  isInner: boolean;
  text: string;
}

interface PartitionedLine {
  isCode: boolean;
  segments: TextSegment[];
}

function stepFenceState(
  line: string,
  current: FenceState | null
): { next: FenceState | null; isFenceLine: boolean } {
  const match = FENCE_RE.exec(line);
  if (!match) return { next: current, isFenceLine: false };
  const marker = match[1];
  const char = marker[0] as '`' | '~';
  const rest = match[2];

  if (current === null) {
    // Per CommonMark, backtick info strings cannot contain backticks (prevents inline ```foo``` opening a fence)
    if (char === '`' && rest.includes('`')) {
      return { next: null, isFenceLine: false };
    }
    return { next: { char, len: marker.length }, isFenceLine: true };
  }

  // Closing fence must match opening char, be at least as long, and have only trailing whitespace
  if (char === current.char && marker.length >= current.len && rest.trim() === '') {
    return { next: null, isFenceLine: true };
  }
  return { next: current, isFenceLine: false };
}

/**
 * Splits markdown into lines annotated with CommonMark fenced-code state and
 * ||INNER_OUROBOROS:...|| segments. Code fences are tracked first so literal
 * markers inside code blocks never swallow subsequent public text, while
 * unclosed markers outside code blocks remain redacted through EOF.
 */
function partitionByCodeAndInner(markdown: string): PartitionedLine[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const result: PartitionedLine[] = [];
  let fence: FenceState | null = null;
  let inInner = false;

  for (const line of lines) {
    const { next, isFenceLine } = stepFenceState(line, fence);
    if (isFenceLine || fence !== null) {
      result.push({ isCode: true, segments: [{ isInner: inInner, text: line }] });
      fence = next;
      continue;
    }

    const segments: TextSegment[] = [];
    let pos = 0;
    while (pos < line.length) {
      if (!inInner) {
        const openIdx = line.indexOf(INNER_OPEN_MARKER, pos);
        if (openIdx === -1) {
          segments.push({ isInner: false, text: line.slice(pos) });
          break;
        }
        if (openIdx > pos) {
          segments.push({ isInner: false, text: line.slice(pos, openIdx) });
        }
        const afterOpen = openIdx + INNER_OPEN_MARKER.length;
        inInner = true;
        const closeIdx = line.indexOf('||', afterOpen);
        if (closeIdx === -1) {
          segments.push({ isInner: true, text: line.slice(openIdx) });
          break;
        }
        segments.push({ isInner: true, text: line.slice(openIdx, closeIdx + 2) });
        inInner = false;
        pos = closeIdx + 2;
      } else {
        const closeIdx = line.indexOf('||', pos);
        if (closeIdx === -1) {
          segments.push({ isInner: true, text: line.slice(pos) });
          break;
        }
        segments.push({ isInner: true, text: line.slice(pos, closeIdx + 2) });
        inInner = false;
        pos = closeIdx + 2;
      }
    }

    result.push({ isCode: false, segments });
  }

  return result;
}

function stripInnerOuroboros(markdown: string): string {
  return partitionByCodeAndInner(markdown)
    .map((line) =>
      line.segments
        .filter((seg) => !seg.isInner)
        .map((seg) => seg.text)
        .join(' ')
    )
    .join('\n');
}

function unwrapInlineFormatting(raw: string): string {
  return raw
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\*\*\*|\*\*|\*|~~|`/g, '')
    .trim();
}

export function slugifyHeading(raw: string): string {
  const cleaned = unwrapInlineFormatting(raw);
  const slug = cleaned
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'section';
}

export function parseSections(markdown: string, userClearance: ClearanceLevel): DossierSection[] {
  const partitioned = partitionByCodeAndInner(markdown);
  const sections: DossierSection[] = [];
  const used = new Set<string>();

  for (const line of partitioned) {
    if (line.isCode) continue;

    const visibleText = line.segments
      .filter((seg) => userClearance >= 4 || !seg.isInner)
      .map((seg) => seg.text)
      .join(' ')
      .trim();
    if (!visibleText) continue;

    const match = HEADING_RE.exec(visibleText);
    if (!match) continue;

    const level = match[1].length;
    const title = unwrapInlineFormatting(match[2]);
    if (!title) continue;

    const base = slugifyHeading(title);
    let slug = base;
    let suffix = 2;
    while (used.has(slug)) {
      slug = `${base}-${suffix}`;
      suffix += 1;
    }
    used.add(slug);
    sections.push({ id: slug, title, level });
  }

  return sections;
}

function stripSectionAnchor(raw: string): string {
  const trimmed = raw.trim();
  const searchStart = trimmed.startsWith('#') ? 1 : 0;
  const hashIdx = trimmed.indexOf('#', searchStart);
  // Keep a leading '#' (e.g. "#005 TESTLOG 1") while still stripping any subsequent "#Section" anchor
  return hashIdx > 0 ? trimmed.slice(0, hashIdx) : trimmed;
}

function normalizeLookupKey(raw: string): string {
  const cleaned = stripSectionAnchor(raw).replace(/_/g, ' ').trim().toLowerCase();
  const mapped = Object.hasOwn(DEFAULT_TITLE_ALIASES, cleaned)
    ? DEFAULT_TITLE_ALIASES[cleaned]
    : cleaned;
  return mapped.toLowerCase();
}

function redactLockedEntry(entry: DossierEntry): DossierEntry & { locked: true } {
  // Explicit allowlist: never spread entry so future/extended fields cannot leak
  return {
    id: entry.id,
    title: entry.title,
    source: entry.source,
    clearance: entry.clearance,
    category: entry.category,
    timestamp: '[REDACTED]',
    locked: true,
    authorNode: '[REDACTED]',
    summary: `[CLEARANCE RESTRICTED — ${CLEARANCE_NAMES[entry.clearance].toUpperCase()} REQUIRED]`,
    bodyMarkdown: '',
    tags: [],
    media: [],
  };
}

function isOfflineEntry(entry: DossierEntry): boolean {
  return entry.id === 'Ouroboros Database' || entry.title === 'OFFLINE';
}

function extractWikilinkTargets(text: string): string[] {
  const targets: string[] = [];
  WIKILINK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WIKILINK_RE.exec(text)) !== null) {
    const rawInner = match[1].trim();
    if (!rawInner || EMBED_PREFIX_RE.test(rawInner)) continue;
    const targetPart = rawInner.split('|')[0]?.trim();
    if (targetPart) targets.push(targetPart);
  }
  return targets;
}

async function computeFingerprint(filePath: string): Promise<SourceFingerprint> {
  try {
    const [stat, content] = await Promise.all([fs.stat(filePath), fs.readFile(filePath)]);
    if (!stat.isFile()) {
      return { exists: false, size: 0, mtimeMs: 0, sha256: null };
    }
    const sha256 = crypto.createHash('sha256').update(content).digest('hex');
    return {
      exists: true,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      sha256,
    };
  } catch {
    return { exists: false, size: 0, mtimeMs: 0, sha256: null };
  }
}

function fingerprintsMatch(a: SourceFingerprint | undefined, b: SourceFingerprint): boolean {
  if (!a) return false;
  return a.exists === b.exists && a.size === b.size && a.sha256 === b.sha256;
}

export class DossierStore {
  private entries: DossierEntry[] = [];
  private lastSyncAt: string | null = null;
  private cacheMeta: StoreCacheMeta | null = null;
  private readonly entriesFile: string;
  private readonly defaultXmlPath: string;
  private readonly discordEntriesPath: string;

  private entryById = new Map<string, DossierEntry>();
  private publicBacklinks = new Map<string, Set<string>>();
  private innerBacklinks = new Map<string, Set<string>>();

  constructor(private readonly dataDir: string) {
    this.entriesFile = path.join(dataDir, 'entries.json');
    this.defaultXmlPath = path.join(dataDir, 'imports', 'miraheze-export.xml');
    this.discordEntriesPath = path.join(dataDir, 'discord-entries.json');
  }

  async init(): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.mkdir(path.join(this.dataDir, 'media'), { recursive: true });
    await fs.mkdir(path.join(this.dataDir, 'imports'), { recursive: true });

    const [xmlFp, discordFp] = await Promise.all([
      computeFingerprint(this.defaultXmlPath),
      computeFingerprint(this.discordEntriesPath),
    ]);

    try {
      const raw = await fs.readFile(this.entriesFile, 'utf-8');
      const parsed = JSON.parse(raw) as PersistedStore;
      const cacheFresh =
        Array.isArray(parsed.entries) &&
        Boolean(parsed.cacheMeta) &&
        parsed.cacheMeta?.parserVersion === PARSER_VERSION &&
        fingerprintsMatch(parsed.cacheMeta?.xml, xmlFp) &&
        fingerprintsMatch(parsed.cacheMeta?.discord, discordFp);

      if (!cacheFresh) {
        await this.seedInitialData(xmlFp, discordFp);
        return;
      }

      this.entries = parsed.entries ?? [];
      this.lastSyncAt = parsed.lastSyncAt ?? null;
      this.cacheMeta = parsed.cacheMeta ?? null;
      this.rebuildIndexes();
    } catch {
      await this.seedInitialData(xmlFp, discordFp);
    }
  }

  private async seedInitialData(
    xmlFp: SourceFingerprint,
    discordFp: SourceFingerprint
  ): Promise<void> {
    let effectiveXmlFp = xmlFp;
    let wikiEntries: DossierEntry[] = [];
    if (xmlFp.exists) {
      try {
        const xml = await fs.readFile(this.defaultXmlPath, 'utf-8');
        wikiEntries = parseMirahezeXml(xml);
      } catch {
        wikiEntries = [];
        // Do not poison cacheMeta with the corrupt file's hash so recovery re-seeds cleanly
        effectiveXmlFp = { ...xmlFp, sha256: null };
      }
    }

    let effectiveDiscordFp = discordFp;
    let curatedDiscordEntries: DossierEntry[] = [];
    if (discordFp.exists) {
      try {
        const discordRaw = await fs.readFile(this.discordEntriesPath, 'utf-8');
        const parsed = JSON.parse(discordRaw) as unknown;
        if (Array.isArray(parsed)) {
          curatedDiscordEntries = parsed as DossierEntry[];
        } else {
          curatedDiscordEntries = [];
          effectiveDiscordFp = { ...discordFp, sha256: null };
        }
      } catch {
        curatedDiscordEntries = [];
        effectiveDiscordFp = { ...discordFp, sha256: null };
      }
    }

    const hubEntries: DossierEntry[] = [
      {
        id: '⌘-☡',
        title: 'Incidents',
        source: 'LOCAL',
        clearance: 1,
        category: 'Incidents',
        timestamp: '[REDACTED]',
        authorNode: 'Ouroboros Database',
        summary: 'Index of archived incident reports, anomalous events, and restricted experimentation logs.',
        classification: '⌘',
        status: '0S',
        isHub: true,
        parentHubId: 'Ouroboros Database',
        originOrganization: 'Ouroboros Database',
        bodyMarkdown: [
          '## INCIDENTS ARCHIVE',
          '',
          'Archived incident reports, anomalous event logs, and restricted laboratory examinations collected across all monitored timelines.',
          '',
          '### Primary Crisis & Containment Reports',
          '',
          '[[Incident Report: Terran Surface Crisis & Heredia War]]',
          '',
          '[[Incident Report: The Zaildadire Tremors & Continental Incursion]]',
          '',
          '[[Incident Report: The Rift Emergence]]',
          '',
          '[[Incident Report: Heredia Facility Breaches & FBI HQ Collapse]]',
          '',
          '[[Incident Report: Neraka Homunculi Outbreak]]',
          '',
          '[[Incident Report: Jyorvn Cathedral Impact]]',
          '',
          '[[Incident Report: Mythos Cartridge Initialization & Gate I Awakening]]',
          '',
          '[[Incident Log: Forced Release (Rowan System)]]',
          '',
          '### Restricted Archival & Laboratory Logs',
          '',
          '[[005 TESTLOG 1]]',
          '',
          '[[Matter Examination (#005)]]',
          '',
          '[[1959-10-11]]',
          '',
          '[[THE TITAN AND THE TYRANT]]',
          '',
          '### Reference',
          '',
          '[[Symbol Key]]',
          '',
          '*Access to individual incident dossiers depends on assigned clearance level.*',
        ].join('\n'),
        tags: ['hub', 'incidents'],
        media: [],
      },
      {
        id: '⌘-⟿',
        title: 'Communications',
        source: 'LOCAL',
        clearance: 1,
        category: 'Communications',
        timestamp: '[REDACTED]',
        authorNode: 'Ouroboros Database',
        summary: 'Index of intercepted transmissions, declassified transcriptions, and audio recordings.',
        classification: '⌘',
        status: '0S',
        isHub: true,
        parentHubId: 'Ouroboros Database',
        originOrganization: 'Ouroboros Database',
        bodyMarkdown: [
          '## COMMUNICATIONS ARCHIVE',
          '',
          'Intercepted relay transmissions, declassified transcriptions, and recovered recordings archived by the Ouroboros Database.',
          '',
          '### Declassified & Restricted Archival Transcripts',
          '',
          '[[Declassified Transcriptions]]',
          '',
          '[[Recording: Gap]]',
          '',
          '### Intercepted Field & Regional Transmissions',
          '',
          '[[Fractura Global Hijack Broadcast — The Sierpinski Ultimatum]]',
          '',
          '[[Ark-Aero Communications Log]]',
          '',
          '[[Zailoe Emergency Radio Broadcast]]',
          '',
          '[[Unauthorized Audio Recording 001 (Stecht Sekair)]]',
          '',
          '[[Corrupted Record — FILE NOT FOUND]]',
          '',
          '### Archived Audio & Soundtracks',
          '',
          '[[Ouroboros Database — Original Soundtrack Archive]]',
          '',
          '### Reference',
          '',
          '[[Symbol Key]]',
          '',
          '*Select a transmission above to inspect its recovered contents.*',
        ].join('\n'),
        tags: ['hub', 'communications'],
        media: [],
      },
      {
        id: '⌘-⎙',
        title: 'Particulars',
        source: 'LOCAL',
        clearance: 1,
        category: 'Particulars',
        timestamp: '[REDACTED]',
        authorNode: 'Ouroboros Database',
        summary: 'Inventory index of archived items, armaments, relics, attire, and specialized equipment.',
        classification: '⌘',
        status: '0S',
        isHub: true,
        parentHubId: 'Ouroboros Database',
        originOrganization: 'Ouroboros Database',
        bodyMarkdown: [
          '## PARTICULARS ARCHIVE',
          '',
          'Archived items, armaments, protective attire, anomalous relics, and specialized field equipment indexed across all monitored timelines.',
          '',
          '### Armaments & Firearms',
          '',
          '[[Ashen Draconic Sword & Spear of Dawn]]',
          '',
          '[[V.E Armament Dossier — Heaven Piercer / Heart Rend / S. Collector]]',
          '',
          '[[Sancgailum Corp. — S.M 380M12 (Igor:bloom)]]',
          '',
          '[[The Weapon That Bleeds — S.M 50M41 (Igor:direct)]]',
          '',
          "[[Beggeter's Regalia & Rugged Depths]]",
          '',
          "[[Spiral's Gunship — Rugged Depths Modification Archive]]",
          '',
          '[[The Foundation of Resentment]]',
          '',
          '### Relics, Attire & Specialized Equipment',
          '',
          '[[Boundless Silence — Special Armoury & Deviant Nature]]',
          '',
          '[[Divine Instruments — Boundless Silence Stored Weapons]]',
          '',
          "[[F.P — Loose Severance & World's Fragment]]",
          '',
          '[[Atmos Workshop — Silentmer Shoes]]',
          '',
          '[[Last Spark of the Seeker]]',
          '',
          '### Reference',
          '',
          '[[Symbol Key]]',
          '',
          '*Access to individual item records depends on assigned clearance level.*',
        ].join('\n'),
        tags: ['hub', 'particulars', 'items'],
        media: [],
      },
      {
        id: '⌘-⏀',
        title: 'Alpha:Daeya',
        source: 'LOCAL',
        clearance: 1,
        category: 'Locations',
        timestamp: '[REDACTED]',
        authorNode: 'Ouroboros Database',
        summary: 'Locations sub-hub indexing all regional surveys, cities, territories, and facilities across Timeline Alpha, Daeya.',
        classification: '⌘',
        status: '0S',
        isHub: true,
        parentHubId: '⌘-⛋',
        originOrganization: 'Ouroboros Database',
        timeline: 'Timeline Alpha, Daeya',
        bodyMarkdown: [
          '## ALPHA:DAEYA — LOCATIONS SUB-HUB',
          '',
          'Regional sub-hub under [[Locations]] indexing all documented territories, urban zones, facilities, and coastal sectors within **Timeline Alpha, Daeya**.',
          '',
          '### Heredia Sector',
          '',
          '[[Heredia Region — Timeline Alpha, Daeya]]',
          '',
          '[[Heredia Institutional Facilities & Underground Sectors]]',
          '',
          '[[Former Ridginite Scientific Institution Complex]]',
          '',
          '[[TMDC Tower]]',
          '',
          '[[Molinas Hills EPDF Base]]',
          '',
          '[[⌖-⍂|Government Facility #07]]',
          '',
          '[[Heredia FBI Headquarters]]',
          '',
          '[[Pali & Items Warehouse]]',
          '',
          '[[Heredia Underground]]',
          '',
          '### Zailoe Sector',
          '',
          '[[Zailoe Region & Alvora]]',
          '',
          '[[East-Zailoe — Alvora]]',
          '',
          '[[North-East Zailoe — Benis]]',
          '',
          '[[Zailoe Undesignated Territory]]',
          '',
          '### Arbanell Sector',
          '',
          '[[Arbanell Region — Grey Zones]]',
          '',
          '[[Grey Zone •Xeknet•]]',
          '',
          '[[Grey Zone °Eqatix°]]',
          '',
          "[[Sa'ioll District]]",
          '',
          '### Direstatr, Abandoned Archipelago & Qxituan',
          '',
          '[[Direstatr & Abandoned Archipelago]]',
          '',
          '[[South-West Direstatr — Skiretta Territory]]',
          '',
          '[[North-East Direstatr]]',
          '',
          '[[Abandoned Archipelago]]',
          '',
          '[[Qxituan Mountains]]',
          '',
          '### Independent Urban Zones',
          '',
          '[[Stecht Sekair — The Deluged City]]',
          '',
          '[[The City of Evolution]]',
        ].join('\n'),
        tags: ['hub', 'sub-hub', 'locations', 'alpha-daeya'],
        media: [],
      },
      {
        id: '⌘-⋉',
        title: 'Divergent & External Entities',
        source: 'LOCAL',
        clearance: 1,
        category: 'Entities',
        timestamp: '[REDACTED]',
        authorNode: 'Ouroboros Database',
        summary: 'Entities sub-hub indexing non-Timeline Alpha counterparts, Dominion of Pinzhao personnel, Times Fallen (2024) branch survivors, and Mythos Save 1 figures.',
        classification: '⌘',
        status: '0S',
        isHub: true,
        parentHubId: '⌘-Ϙ',
        originOrganization: 'Ouroboros Database',
        bodyMarkdown: [
          '## DIVERGENT & EXTERNAL ENTITIES — SUB-HUB',
          '',
          'Sub-hub under [[Entities]] separating personnel originating outside **Timeline Alpha, Daeya** from the primary Daeya entity ledger.',
          '',
          '### Dominion of Pinzhao (2044)',
          '',
          "[[Reitea 'Auxiliator' Azure]]",
          '',
          '[[Kira (Pinzhao)]]',
          '',
          '### Times Fallen: Heredia (2024)',
          '',
          '[[Reitea (Times Fallen)]]',
          '',
          '[[Kira (Times Fallen)]]',
          '',
          '[[Glacier (Times Fallen)]]',
          '',
          '### Mythos Save 1',
          '',
          '[[Flarbo]]',
          '',
          '[[Shuck]]',
        ].join('\n'),
        tags: ['hub', 'sub-hub', 'entities', 'divergent'],
        media: [],
      },
      buildSymbolKeyEntry(),
    ];

    const normalizedWikiEntries = wikiEntries
      .filter((entry) => entry.id !== 'OBDT-WIKI-024' && entry.title !== 'Studio Hub')
      .map(enrichWikiEntryNotation)
      .map((entry) =>
        entry.bodyMarkdown.includes('[[Studio Hub]]')
          ? { ...entry, bodyMarkdown: entry.bodyMarkdown.replaceAll('[[Studio Hub]]', '[[The Studio]]') }
          : entry
      );

    this.entries = [
      ...normalizedWikiEntries,
      ...curatedDiscordEntries,
      ...hubEntries,
    ];
    this.lastSyncAt = new Date().toISOString();
    this.cacheMeta = {
      parserVersion: PARSER_VERSION,
      xml: effectiveXmlFp,
      discord: effectiveDiscordFp,
    };
    this.rebuildIndexes();
    await this.persist();
  }

  private async persist(): Promise<void> {
    const tmpFile = `${this.entriesFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
    const payload = JSON.stringify(
      {
        entries: this.entries,
        lastSyncAt: this.lastSyncAt,
        cacheMeta: this.cacheMeta,
      },
      null,
      2
    );
    try {
      await fs.writeFile(tmpFile, payload, 'utf-8');
      await fs.rename(tmpFile, this.entriesFile);
    } catch (err) {
      await fs.rm(tmpFile, { force: true }).catch(() => {});
      throw err;
    }
  }

  private rebuildIndexes(): void {
    this.entryById = new Map();
    this.publicBacklinks = new Map();
    this.innerBacklinks = new Map();

    const lookupMap = new Map<string, string>();
    for (const entry of this.entries) {
      this.entryById.set(entry.id, entry);
      lookupMap.set(entry.id.toLowerCase(), entry.id);
      lookupMap.set(entry.title.replace(/_/g, ' ').trim().toLowerCase(), entry.id);
      for (const alias of entry.aliases ?? []) {
        const key = alias.replace(/_/g, ' ').trim().toLowerCase();
        if (key && !lookupMap.has(key)) {
          lookupMap.set(key, entry.id);
        }
      }
    }

    const addEdge = (map: Map<string, Set<string>>, sourceId: string, rawTarget: string) => {
      const normalized = normalizeLookupKey(rawTarget);
      const targetId = lookupMap.get(normalized);
      if (!targetId || targetId === sourceId) return;
      let set = map.get(targetId);
      if (!set) {
        set = new Set();
        map.set(targetId, set);
      }
      set.add(sourceId);
    };

    for (const source of this.entries) {
      const partitioned = partitionByCodeAndInner(source.bodyMarkdown ?? '');
      const innerChunks: string[] = [];
      const publicChunks: string[] = [];

      for (const line of partitioned) {
        if (line.isCode) continue;
        for (const seg of line.segments) {
          if (seg.isInner) {
            innerChunks.push(seg.text);
          } else {
            publicChunks.push(seg.text);
          }
        }
        innerChunks.push('\n');
        publicChunks.push('\n');
      }

      // Extract wikilinks inside ||INNER_OUROBOROS:...|| separately so < L4 never leaks them
      for (const target of extractWikilinkTargets(innerChunks.join(' '))) {
        addEdge(this.innerBacklinks, source.id, target);
      }

      for (const target of extractWikilinkTargets(publicChunks.join(' '))) {
        addEdge(this.publicBacklinks, source.id, target);
      }

      for (const relId of source.relatedIds ?? []) {
        if (relId) addEdge(this.publicBacklinks, source.id, relId);
      }

      for (const incident of source.incidents ?? []) {
        if (incident?.refId) addEdge(this.publicBacklinks, source.id, incident.refId);
      }
    }
  }

  async upsertEntries(newEntries: DossierEntry[]): Promise<number> {
    const map = new Map(this.entries.map((e) => [e.id, e]));
    for (const entry of newEntries) {
      map.set(entry.id, entry);
    }
    this.entries = Array.from(map.values());
    this.lastSyncAt = new Date().toISOString();
    // Keep seed-time cacheMeta intact so API-ingested entries persist across restarts
    this.rebuildIndexes();
    await this.persist();
    return newEntries.length;
  }

  private matchesQuery(entry: DossierEntry, q: string, userClearance: ClearanceLevel): boolean {
    if (
      entry.title.toLowerCase().includes(q) ||
      entry.id.toLowerCase().includes(q) ||
      entry.category.toLowerCase().includes(q)
    ) {
      return true;
    }

    // Never search restricted content/metadata of locked entries (prevents blind oracle leaks)
    if (entry.clearance > userClearance) {
      return false;
    }

    const searchableBody =
      userClearance < 4 ? stripInnerOuroboros(entry.bodyMarkdown) : entry.bodyMarkdown;

    if (
      entry.summary.toLowerCase().includes(q) ||
      searchableBody.toLowerCase().includes(q) ||
      entry.authorNode.toLowerCase().includes(q) ||
      entry.tags.some((t) => t.toLowerCase().includes(q)) ||
      (entry.aliases ?? []).some((a) => a.toLowerCase().includes(q)) ||
      (entry.status ?? '').toLowerCase().includes(q) ||
      (entry.affiliations ?? []).some((a) => a.toLowerCase().includes(q)) ||
      (entry.knownLocations ?? []).some((l) => l.toLowerCase().includes(q)) ||
      (entry.timeline ?? '').toLowerCase().includes(q) ||
      (entry.originOrganization ?? '').toLowerCase().includes(q) ||
      (entry.classification ?? '').toLowerCase().includes(q) ||
      (entry.wikiFiles ?? []).some((f) => f.toLowerCase().includes(q)) ||
      entry.media.some((m) => m.title.toLowerCase().includes(q)) ||
      Object.values(entry.metadata ?? {}).some((v) => String(v).toLowerCase().includes(q)) ||
      (entry.incidents ?? []).some(
        (inc) =>
          inc.title.toLowerCase().includes(q) ||
          inc.summary.toLowerCase().includes(q) ||
          (inc.refId ?? '').toLowerCase().includes(q)
      )
    ) {
      return true;
    }

    return false;
  }

  listEntries(params: {
    q?: string;
    source?: SourceType | 'ALL';
    category?: string;
    clearance?: ClearanceLevel;
  }): Array<DossierEntry & { locked: boolean }> {
    const q = (params.q ?? '').trim().toLowerCase();
    const source = params.source ?? 'ALL';
    const category = (params.category ?? '').trim();
    const userClearance = params.clearance ?? 2;

    return this.entries
      .filter((entry) => {
        if (source !== 'ALL' && entry.source !== source) return false;
        if (category && category.toUpperCase() !== 'ALL') {
          if (isOfflineEntry(entry)) return false;
          if (entry.category.toLowerCase() !== category.toLowerCase()) return false;
        }
        if (!q) return true;
        if (isSubHubEntry(entry)) return false;
        return this.matchesQuery(entry, q, userClearance);
      })
      .map((entry) => {
        if (entry.clearance > userClearance) {
          return redactLockedEntry(entry);
        }
        return { ...structuredClone(entry), locked: false };
      });
  }

  getEntry(idOrTitle: string, userClearance: ClearanceLevel): (DossierEntry & { locked: boolean }) | null {
    const aliased = normalizeLookupKey(idOrTitle);

    const found = this.entries.find((e) => {
      if (e.id.toLowerCase() === aliased) return true;
      if (e.title.replace(/_/g, ' ').trim().toLowerCase() === aliased) return true;
      // Match entry-specific aliases only when unlocked to prevent probing restricted aliases
      if (
        e.clearance <= userClearance &&
        (e.aliases ?? []).some((a) => a.replace(/_/g, ' ').trim().toLowerCase() === aliased)
      ) {
        return true;
      }
      return false;
    });
    if (!found) return null;

    if (found.clearance > userClearance) {
      return redactLockedEntry(found);
    }

    const sections = parseSections(found.bodyMarkdown, userClearance);
    const candidateSources = new Set<string>(this.publicBacklinks.get(found.id) ?? []);
    if (userClearance >= 4) {
      for (const srcId of this.innerBacklinks.get(found.id) ?? []) {
        candidateSources.add(srcId);
      }
    }

    const referencedBy: DossierBacklink[] = [];
    let restrictedBacklinkCount = 0;

    for (const srcId of candidateSources) {
      const src = this.entryById.get(srcId);
      if (!src) continue;
      if (src.clearance <= userClearance) {
        referencedBy.push({
          id: src.id,
          title: src.title,
          category: src.category,
          clearance: src.clearance,
        });
      } else {
        restrictedBacklinkCount += 1;
      }
    }

    referencedBy.sort(
      (a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title)
    );

    return {
      ...structuredClone(found),
      locked: false,
      sections,
      referencedBy,
      restrictedBacklinkCount,
    };
  }

  getStatus(): SystemStatus {
    const bySource: Record<SourceType, number> = {
      MIRAHEZE: 0,
      DISCORD: 0,
      LOCAL: 0,
    };
    for (const e of this.entries) {
      if (Object.hasOwn(bySource, e.source)) {
        bySource[e.source] += 1;
      }
    }
    return {
      totalEntries: this.entries.length,
      bySource,
      discordConfigured: Boolean(process.env.DISCORD_BOT_TOKEN && process.env.DISCORD_CHANNEL_IDS),
      lastSyncAt: this.lastSyncAt,
      aliases: { ...DEFAULT_TITLE_ALIASES },
      subHubIds: this.entries.filter(isSubHubEntry).map((e) => e.id),
    };
  }
}
