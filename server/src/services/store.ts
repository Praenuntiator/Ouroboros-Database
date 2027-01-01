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

export const PARSER_VERSION = 'obdt-v20';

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
  'prime//omega hub': 'ALPHA//OMEGA',
  'prime//omega': 'ALPHA//OMEGA',
  'alpha//omega': 'ALPHA//OMEGA',
  'timeline alpha, daeya': 'Alpha:Daeya',
  'homo sapien subterraneus — fractura extended archive': 'Homo sapien subterraneus',
  'zailoe region & alvora': 'Zailoe Region',
  'arbanell region — grey zones': 'Arbanell',
  'xi junping': 'Xi',
  'incident report: mythos cartridge initialization & gate i awakening':
    'Incident Report: Mythos Initialization & Gate I Awakening',
  'ethel': 'Ethel Rozant Calistor',
  'asato': 'Asato Harrington',
  'krusen': 'Krusen Kassava',
  'lucien': 'Lucien Hiyosha',
  'elias': 'Elias Marrow',
  'subject t-07-01 (itchy)': 'Itchy & Scratchy',
  'mythos': 'Mythos Save 1 & 2 — Sub-Layers',
  'times fallen': 'Times Fallen: Heredia (2024)',
  'times fallen: heredia': 'Times Fallen: Heredia (2024)',
  'room five': 'TMDC Interview Room & Room Five',
  'tmdc interview room': 'TMDC Interview Room & Room Five',
  'qxituan': 'Qxituan Mountains',
  'zailoe': 'Zailoe Region',
  'heredia': 'Heredia Region — Timeline Alpha, Daeya',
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

    const makeSubHub = (opts: {
      id: string;
      title: string;
      category: string;
      parentHubId: string;
      timelineGroup: string;
      summary: string;
      heading: string;
      intro: string;
      childLinks: string[];
      tags: string[];
    }): DossierEntry => ({
      id: opts.id,
      title: opts.title,
      source: 'LOCAL',
      clearance: 1,
      category: opts.category,
      timestamp: '[REDACTED]',
      authorNode: 'Ouroboros Database',
      summary: opts.summary,
      classification: '⌘',
      status: '0S',
      isHub: true,
      parentHubId: opts.parentHubId,
      timelineGroup: opts.timelineGroup,
      originOrganization: 'Ouroboros Database',
      timeline: opts.timelineGroup,
      bodyMarkdown: [
        '## INDEX',
        '',
        ...opts.childLinks.flatMap((link) => [`[[${link}]]`, '']),
      ]
        .slice(0, -1)
        .join('\n'),
      tags: opts.tags,
      media: [],
    });

    const herediaEntityLinks = curatedDiscordEntries
      .filter((e) => e.category === 'Entities' && e.parentHubId === '⌘-⍃')
      .map((e) => e.title)
      .sort((a, b) => a.localeCompare(b));

    const hubEntries: DossierEntry[] = [
      {
        id: '⌘-☡',
        title: 'Incidents',
        source: 'LOCAL',
        clearance: 1,
        category: 'Incidents',
        timestamp: '[REDACTED]',
        authorNode: 'Ouroboros Database',
        summary: 'Index of archived incident reports, anomalous events, and restricted experimentation logs organized by timeline and location.',
        classification: '⌘',
        status: '0S',
        isHub: true,
        parentHubId: 'Ouroboros Database',
        originOrganization: 'Ouroboros Database',
        bodyMarkdown: [
          '## ALPHA//OMEGA · Alpha:Daeya',
          '',
          '[[Heredia & Continental Crisis Reports]]',
          '',
          '[[RSI & Fractura Archival Logs]]',
          '',
          '## Times Fallen (2024)',
          '',
          '[[Incident Report: Neraka Homunculi Outbreak]]',
          '',
          '## Jyorvn',
          '',
          '[[Incident Report: Jyorvn Cathedral Impact]]',
          '',
          '## Mythos',
          '',
          '[[Incident Report: Mythos Initialization & Gate I Awakening]]',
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
        summary: 'Index of intercepted transmissions, declassified transcriptions, and audio recordings organized by timeline and location.',
        classification: '⌘',
        status: '0S',
        isHub: true,
        parentHubId: 'Ouroboros Database',
        originOrganization: 'Ouroboros Database',
        bodyMarkdown: [
          'Includes [[Declassified Transcriptions]].',
          '',
          '## ALPHA//OMEGA · Alpha:Daeya',
          '',
          '[[Alpha:Daeya — Broadcasts & Field Intercepts]]',
          '',
          '## Extra-Cyclic & Inter-Cyclic',
          '',
          '[[Inter-Cyclic & Archival Transcripts]]',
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
        summary: 'Inventory index of archived items, armaments, relics, attire, and specialized equipment organized by timeline, faction, and origin.',
        classification: '⌘',
        status: '0S',
        isHub: true,
        parentHubId: 'Ouroboros Database',
        originOrganization: 'Ouroboros Database',
        bodyMarkdown: [
          '## ALPHA//OMEGA · Alpha:Daeya',
          '',
          '[[Alpha:Daeya — Field & Workshop Gear]]',
          '',
          '## Culzenia (Sanctogae)',
          '',
          "[[Sancgailum Corp. — 'THOSE WHO BLEEDS']]",
          '',
          '## Extraplanar',
          '',
          '[[HQ — Blood-Ingot V.E & F.P Armory]]',
          '',
          '[[The Silent Order — Boundless Silence Armoury]]',
          '',
          '[[Extraplanar Relics & Foreign Arsenals]]',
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
        summary: 'Locations sub-hub derived from ALPHA//OMEGA indexing all regional surveys, cities, territories, and facilities across Timeline Alpha, Daeya.',
        classification: '⌘',
        status: '0S',
        isHub: true,
        parentHubId: '⌘-Ϡ',
        timelineGroup: 'ALPHA//OMEGA',
        originOrganization: 'Ouroboros Database',
        timeline: 'Timeline Alpha, Daeya',
        bodyMarkdown: [
          '## Heredia',
          '',
          '[[Heredia Region — Timeline Alpha, Daeya]]',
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
          '## Zailoe',
          '',
          '[[Zailoe Region]]',
          '',
          '[[East-Zailoe — Alvora]]',
          '',
          '[[North-East Zailoe — Benis]]',
          '',
          '[[Zailoe Undesignated Territory]]',
          '',
          '## Arbanell',
          '',
          '[[Arbanell]]',
          '',
          '[[Grey Zone •Xeknet•]]',
          '',
          '[[Grey Zone °Eqatix°]]',
          '',
          "[[Sa'ioll District]]",
          '',
          '## Direstatr & Archipelago',
          '',
          '[[South-West Direstatr — Skiretta Territory]]',
          '',
          '[[North-East Direstatr]]',
          '',
          '[[Abandoned Archipelago]]',
          '',
          '[[Qxituan Mountains]]',
          '',
          '## Independent Zones',
          '',
          '[[Stecht Sekair — The Deluged City]]',
          '',
          '[[The City of Evolution]]',
        ].join('\n'),
        tags: ['hub', 'sub-hub', 'locations', 'alpha-daeya'],
        media: [],
      },
      // --- Factions sub-hubs ---
      makeSubHub({
        id: '⌘-⌱',
        title: 'Heredia & City of Evolution Factions',
        category: 'Factions',
        parentHubId: '⌘-⛉',
        timelineGroup: 'ALPHA//OMEGA · Alpha:Daeya',
        summary: 'Factions sub-hub indexing major defense contractors, scientific institutions, and bio-weapons enterprises operating across Heredia and the City of Evolution.',
        heading: 'HEREDIA & CITY OF EVOLUTION FACTIONS',
        intro: 'Major private military contractors, legacy scientific institutions, and transhumanist/bio-engineering foundations operating within the primary Heredia surface and subterranean **City of Evolution** theaters of **Timeline Alpha, Daeya** (derived from [[ALPHA//OMEGA]]).',
        childLinks: [
          'Titan Military and Defence Co.',
          'Fractura Foundation',
          'Ridginite Scientific Institution',
          'Artificial Mutation Plant (AMP)',
        ],
        tags: ['hub', 'sub-hub', 'factions', 'heredia', 'alpha-daeya'],
      }),
      makeSubHub({
        id: '⌘-⌯',
        title: 'Outer Daeya & Subterranean Factions',
        category: 'Factions',
        parentHubId: '⌘-⛉',
        timelineGroup: 'ALPHA//OMEGA · Alpha:Daeya',
        summary: 'Factions sub-hub indexing sovereign enclaves, subterranean monarchies, and regional guild networks across outer Timeline Alpha, Daeya.',
        heading: 'OUTER DAEYA & SUBTERRANEAN FACTIONS',
        intro: 'Sovereign island enclaves, subterranean *Homo Sapien Subterraneus* monarchies, and modernized magical-industrial guild networks operating beyond the immediate Heredia basin within **Timeline Alpha, Daeya** (derived from [[ALPHA//OMEGA]]).',
        childLinks: [
          'Eden Point',
          'Nation of Sügav',
          'Haroldi Hellion Guild & Zailoe Guild Network',
        ],
        tags: ['hub', 'sub-hub', 'factions', 'daeya', 'sugav', 'zailoe'],
      }),
      // --- Particulars sub-hubs ---
      makeSubHub({
        id: '⌘-⌽',
        title: 'Alpha:Daeya — Field & Workshop Gear',
        category: 'Particulars',
        parentHubId: '⌘-⎙',
        timelineGroup: 'ALPHA//OMEGA · Alpha:Daeya',
        summary: 'Particulars sub-hub indexing bespoke workshop equipment, signature operative weapons, and custom field firearms deployed within Timeline Alpha, Daeya.',
        heading: 'ALPHA:DAEYA — FIELD & WORKSHOP GEAR',
        intro: 'Tailor-made workshop footwear, signature operative weapons, and custom ballistic-polearm hybrids cataloged from active field deployments and modification logs within **Timeline Alpha, Daeya**.',
        childLinks: [
          'Atmos Workshop — Silentmer Shoes',
          'Ashen Draconic Sword',
          'Spear of Dawn',
          "Spiral's Gunship — Rugged Depths Modification Archive",
        ],
        tags: ['hub', 'sub-hub', 'particulars', 'alpha-daeya', 'workshop'],
      }),
      makeSubHub({
        id: '⌘-⌾',
        title: "Sancgailum Corp. — 'THOSE WHO BLEEDS'",
        category: 'Particulars',
        parentHubId: '⌘-⎙',
        timelineGroup: 'Culzenia (Sanctogae)',
        summary: "Particulars sub-hub indexing Sancgailum Corp.'s restricted bio-tech 'THOSE WHO BLEEDS' firearm series manufactured in Sanctogae, Culzenia.",
        heading: "SANCGAILUM CORP. — 'THOSE WHO BLEEDS' SERIES",
        intro: "Restricted bio-tech armament manifest produced exclusively by [[Sancgailum Corp. & Sanctogae Military|Sancgailum Corp.]] within the island-city **Sanctogae** (Tanhnrei archipelago, **Culzenia**). All models utilize thermal-regulated blood vials and Power Engravement circuitry.",
        childLinks: [
          'Sancgailum Corp. — S.M 380M12 (Igor:bloom)',
          'The Weapon That Bleeds — S.M 50M41 (Igor:direct)',
        ],
        tags: ['hub', 'sub-hub', 'particulars', 'culzenia', 'sanctogae', 'sancgailum'],
      }),
      makeSubHub({
        id: '⌘-⍉',
        title: 'HQ — Blood-Ingot V.E & F.P Armory',
        category: 'Particulars',
        parentHubId: '⌘-⎙',
        timelineGroup: 'Extraplanar',
        summary: 'Particulars sub-hub indexing extraplanar HQ Clean-Up & Recon Division V.E Blood-Ingot weaponry and F.P protective attire.',
        heading: 'HQ — BLOOD-INGOT V.E & F.P ARMORY',
        intro: 'Extraplanar **HQ Clean-Up & Recon Division** arsenal pairing the Demon Heart **Blood Ingot** *V.E ("Violence Encouraged")* heavy armaments with the filament-woven *F.P ("Full Protection")* covert defensive garment series and associated restricted cosmological containment entries.',
        childLinks: [
          'V.E-01 — Heart Rend',
          'V.E-02 — Heaven Piercer',
          'V.E-03 — S. Collector',
          'F.P — Loose Severance',
        ],
        tags: ['hub', 'sub-hub', 'particulars', 'extraplanar', 've', 'fp'],
      }),
      makeSubHub({
        id: '⌘-⍜',
        title: 'The Silent Order — Boundless Silence Armoury',
        category: 'Particulars',
        parentHubId: '⌘-⎙',
        timelineGroup: 'Extraplanar',
        summary: 'Particulars sub-hub indexing the sentient dimensional gauntlets Boundless Silence and the twelve Divine Instruments stored within them.',
        heading: 'THE SILENT ORDER — BOUNDLESS SILENCE ARMOURY',
        intro: 'Custodial weapon registry of [[The Silent Order]] cataloging the unique sentient dimensional-storage gauntlets **Boundless Silence** (wielded by First Founder [[Bill Cherio]]) alongside the complete twelve-armament **Divine Instruments** manifest held inside its pocket vault.',
        childLinks: [
          'Boundless Silence — Special Armoury & Deviant Nature',
          'Divine Instruments — Boundless Silence Stored Weapons',
        ],
        tags: ['hub', 'sub-hub', 'particulars', 'extraplanar', 'silent-order'],
      }),
      makeSubHub({
        id: '⌘-⍣',
        title: 'Extraplanar Relics & Foreign Arsenals',
        category: 'Particulars',
        parentHubId: '⌘-⎙',
        timelineGroup: 'Extraplanar',
        summary: 'Particulars sub-hub indexing cross-dimensional personal arsenals and metaphysical heirloom relics brought into Timeline Alpha from foreign realms.',
        heading: 'EXTRAPLANAR RELICS & FOREIGN ARSENALS',
        intro: 'Cross-dimensional weapons and metaphysical heirlooms originating outside **Timeline Alpha, Daeya** and carried across dimensional boundaries by displaced wielders.',
        childLinks: [
          'The Foundation of Resentment',
          'Last Spark of the Seeker',
          "World's Fragment",
        ],
        tags: ['hub', 'sub-hub', 'particulars', 'extraplanar', 'relics'],
      }),
      // --- Entities sub-hubs ---
      makeSubHub({
        id: '⌘-⍃',
        title: 'Heredia & City of Evolution Personnel',
        category: 'Entities',
        parentHubId: '⌘-Ϙ',
        timelineGroup: 'ALPHA//OMEGA · Alpha:Daeya',
        summary: 'Entities sub-hub indexing active operatives, survivors, displaced personnel, and anomalous subjects operating primarily in Heredia and the City of Evolution.',
        heading: 'HEREDIA & CITY OF EVOLUTION PERSONNEL',
        intro: 'Primary personnel and subject ledger for **Timeline Alpha, Daeya**, encompassing survivors, private military operatives, Eden Point detachments, Fractura executives, Silent Order field clinicians, HQ Clean-Up personnel, and anomalous figures active across **Heredia** and **The City of Evolution**.',
        childLinks: herediaEntityLinks,
        tags: ['hub', 'sub-hub', 'entities', 'heredia', 'alpha-daeya'],
      }),
      makeSubHub({
        id: '⌘-⍄',
        title: 'Nation of Sügav & Terran Records',
        category: 'Entities',
        parentHubId: '⌘-Ϙ',
        timelineGroup: 'ALPHA//OMEGA · Alpha:Daeya',
        summary: 'Entities sub-hub indexing Nation of Sügav leadership, Terran citizens, and Homo Sapien Subterraneus biological survey monographs.',
        heading: 'NATION OF SÜGAV & TERRAN RECORDS',
        intro: 'Consolidated personnel and biological registry for **Homo Sapien Subterraneus** (Terran) lineages, sovereign citizens and operatives of the [[Nation of Sügav]], and Fractura Systems subterranean taxonomy monographs.',
        childLinks: [
          'Mati Plauson',
          'Arthur Kelly',
          'Kani Kinnunen',
          'Apate',
          'Hunt Saar',
          'Remis',
          'Homo sapien subterraneus',
        ],
        tags: ['hub', 'sub-hub', 'entities', 'sugav', 'terran'],
      }),
      makeSubHub({
        id: '⌘-⍎',
        title: 'Zailoe, Arbanell & Direstatr Personnel',
        category: 'Entities',
        parentHubId: '⌘-Ϙ',
        timelineGroup: 'ALPHA//OMEGA · Alpha:Daeya',
        summary: 'Entities sub-hub indexing regional citizens, guild members, wardens, and maritime travelers across Zailoe, Arbanell, Direstatr, and the Abandoned Archipelago.',
        heading: 'ZAILOE, ARBANELL & DIRESTATR PERSONNEL',
        intro: 'Regional personnel ledger covering citizens, wardens, guild licensed operatives, noble households, and island ferrymen documented across **Zailoe**, sealed **Arbanell**, **Direstatr**, and the **Abandoned Archipelago** within **Timeline Alpha, Daeya**.',
        childLinks: [
          'Krate Altmen',
          'K.C',
          'Deykar Vesite',
          'P.O',
          'Frederick Dei',
          'Crest Gaschier',
          'Rendal Azure',
          'Melohi Gaschier',
          'Ryo Farlor',
          'Maria Mari-rayah',
          'Quinn Ambrose Renfield',
          'Pearl Melville',
          'Amorter',
          'Therid',
          'Minoru Akuji',
        ],
        tags: ['hub', 'sub-hub', 'entities', 'zailoe', 'arbanell', 'direstatr'],
      }),
      makeSubHub({
        id: '⌘-⍕',
        title: 'Culzenia & Culzveinia Personnel',
        category: 'Entities',
        parentHubId: '⌘-Ϙ',
        timelineGroup: 'Culzenia (Sanctogae)',
        summary: 'Entities sub-hub indexing Sanctogae Military Intelligence operatives and displaced former Vladsworth Academy personnel originating from Culzenia and Culzveinia.',
        heading: 'CULZENIA & CULZVEINIA PERSONNEL',
        intro: 'Displaced operatives and military intelligence assets originating from **Culzenia** (including the island-city **Sanctogae**) and **Culzveinia** (*Vladsworth Academy* / *Icarus Hills*) currently tracked across the archive.',
        childLinks: ['Agent Solace', 'Anatole', 'Heid'],
        tags: ['hub', 'sub-hub', 'entities', 'culzenia', 'culzveinia', 'sanctogae'],
      }),
      makeSubHub({
        id: '⌘-⋉',
        title: 'Dominion of Pinzhao Personnel',
        category: 'Entities',
        parentHubId: '⌘-Ϙ',
        timelineGroup: 'Dominion of Pinzhao (2044)',
        summary: 'Entities sub-hub indexing uniformed personnel recorded under the Dominion of Pinzhao (2044) military dossier corpus.',
        heading: 'DOMINION OF PINZHAO PERSONNEL (2044)',
        intro: 'Separate timeline personnel ledger indexing uniformed **Dominian** service members belonging to the [[DOMINION OF PINZHAO]] (`2044`) military intelligence corpus — distinct from their **Timeline Alpha, Daeya** counterparts.',
        childLinks: ["Reitea 'Auxiliator' Azure", 'Kira (Pinzhao)'],
        tags: ['hub', 'sub-hub', 'entities', 'pinzhao', '2044'],
      }),
      makeSubHub({
        id: '⌘-⋎',
        title: 'Times Fallen: Heredia Counterparts',
        category: 'Entities',
        parentHubId: '⌘-Ϙ',
        timelineGroup: 'Times Fallen (2024)',
        summary: 'Entities sub-hub indexing divergent 2024 counterparts documented within the Times Fallen: Heredia branch.',
        heading: 'TIMES FALLEN: HEREDIA COUNTERPARTS (2024)',
        intro: 'Divergent timeline counterparts recorded inside [[Times Fallen: Heredia (2024)]], separated cleanly from their primary **Timeline Alpha, Daeya** records.',
        childLinks: [
          'Reitea (Times Fallen)',
          'Kira (Times Fallen)',
          'Glacier (Times Fallen)',
        ],
        tags: ['hub', 'sub-hub', 'entities', 'times-fallen', '2024'],
      }),
      makeSubHub({
        id: '⌘-⋏',
        title: 'Mythos Save 1 Entities',
        category: 'Entities',
        parentHubId: '⌘-Ϙ',
        timelineGroup: 'Mythos',
        summary: 'Entities sub-hub indexing displaced Daeyan counterparts, native fauna, and bound familiars documented inside Mythos Save 1.',
        heading: 'MYTHOS SAVE 1 ENTITIES',
        intro: 'Displaced Daeyan counterparts (entered via floppy disk), native wildlife, and bound fable-type familiars documented within [[Mythos Save 1 — Layers I & II]]. Continuity isolation leaves Timeline Alpha unaffected; whether Mythos constitutes a divergent timeline or a simulated world remains undetermined.',
        childLinks: [
          'Kira (Mythos)',
          'Name (Mythos)',
          'Rowan White (Mythos)',
          'Reitea Azure (Mythos)',
          'Neon (Mythos)',
          'Flarbo',
          'Shuck',
        ],
        tags: ['hub', 'sub-hub', 'entities', 'mythos', 'save-1'],
      }),
      makeSubHub({
        id: '⌘-⋑',
        title: 'Mythos Save 2 Entities',
        category: 'Entities',
        parentHubId: '⌘-Ϙ',
        timelineGroup: 'Mythos',
        summary: 'Entities sub-hub indexing displaced Daeyan counterparts documented inside Mythos Save 2 (Gate I — AWAKE).',
        heading: 'MYTHOS SAVE 2 ENTITIES',
        intro: '',
        childLinks: [
          'Krate Altmen (Mythos)',
          'Catherine Whitlock (Mythos)',
          'Pearl Melville (Mythos)',
          'Chiro Noseu (Mythos)',
          'Droxis (Mythos)',
        ],
        tags: ['hub', 'sub-hub', 'entities', 'mythos', 'save-2'],
      }),
      makeSubHub({
        id: '⌘-⋈',
        title: 'Extra-Cyclic & Conceptual Entities',
        category: 'Entities',
        parentHubId: '⌘-Ϙ',
        timelineGroup: 'Extra-Cyclic & Inter-Cyclic',
        summary: 'Entities sub-hub indexing conceptual manifestations, domain-bound anomalies, and cross-temporal entities operating outside standard timelines.',
        heading: 'EXTRA-CYCLIC & CONCEPTUAL ENTITIES',
        intro: 'Conceptual entities, pocket-domain wardens, and cross-temporal anomalies operating beyond the bounds of any single standard timeline.',
        childLinks: ['Glaciō Apollyōn', 'EON', "nobody's home"],
        tags: ['hub', 'sub-hub', 'entities', 'extra-cyclic', 'conceptual'],
      }),
      // --- Incidents sub-hubs ---
      makeSubHub({
        id: '⌘-⌭',
        title: 'Heredia & Continental Crisis Reports',
        category: 'Incidents',
        parentHubId: '⌘-☡',
        timelineGroup: 'ALPHA//OMEGA · Alpha:Daeya',
        summary: 'Incidents sub-hub indexing surface wars, Rift emergences, continental tremors, facility breaches, and containment emergencies across Alpha:Daeya.',
        heading: 'HEREDIA & CONTINENTAL CRISIS REPORTS',
        intro: 'Primary crisis and containment incident reports documenting active hostilities, dimensional rifts, tectonic incursions, facility collapses, and forced-release events across **Timeline Alpha, Daeya**.',
        childLinks: [
          'Incident Report: Terran Surface Crisis & Heredia War',
          'Incident Report: The Zaildadire Tremors & Continental Incursion',
          'Incident Report: The Rift Emergence',
          'Incident Report: Heredia Facility Breaches & FBI HQ Collapse',
          'Incident Log: Forced Release (Rowan System)',
        ],
        tags: ['hub', 'sub-hub', 'incidents', 'heredia', 'alpha-daeya'],
      }),
      makeSubHub({
        id: '⌘-⍡',
        title: 'RSI & Fractura Archival Logs',
        category: 'Incidents',
        parentHubId: '⌘-☡',
        timelineGroup: 'ALPHA//OMEGA · Alpha:Daeya',
        summary: 'Incidents sub-hub indexing sealed Ridginite Scientific Institution laboratory examinations and legacy Fractura terminal logs.',
        heading: 'RSI & FRACTURA ARCHIVAL LOGS',
        intro: 'Historical laboratory examinations, anomalous subject test logs, and legacy sealed records recovered from [[Ridginite Scientific Institution]] and [[Fractura Foundation]] auxiliary archives.',
        childLinks: [
          '005 TESTLOG 1',
          'Matter Examination (#005)',
          '1959-10-11',
          'THE TITAN AND THE TYRANT',
        ],
        tags: ['hub', 'sub-hub', 'incidents', 'rsi', 'fractura'],
      }),
      // --- Communications sub-hubs ---
      makeSubHub({
        id: '⌘-⍏',
        title: 'Alpha:Daeya — Broadcasts & Field Intercepts',
        category: 'Communications',
        parentHubId: '⌘-⟿',
        timelineGroup: 'ALPHA//OMEGA · Alpha:Daeya',
        summary: 'Communications sub-hub indexing regional broadcasts, hijack ultimatums, field surveillance intercepts, and audio logs from Timeline Alpha, Daeya.',
        heading: 'ALPHA:DAEYA — BROADCASTS & FIELD INTERCEPTS',
        intro: 'Regional radio broadcasts, hijack ultimatums, tactical surveillance transcripts, and unauthorized recordings intercepted across **Heredia**, **Zailoe**, **Stecht Sekair**, and **The City of Evolution** within **Timeline Alpha, Daeya**.',
        childLinks: [
          'Fractura Global Hijack Broadcast — The Sierpinski Ultimatum',
          'Ark-Aero Communications Log',
          'Zailoe Emergency Radio Broadcast',
          'Unauthorized Audio Recording 001 (Stecht Sekair)',
          'TMDC Field File — The Rooftops',
        ],
        tags: ['hub', 'sub-hub', 'communications', 'alpha-daeya', 'intercepts'],
      }),
      makeSubHub({
        id: '⌘-⍭',
        title: 'Inter-Cyclic & Archival Transcripts',
        category: 'Communications',
        parentHubId: '⌘-⟿',
        timelineGroup: 'Extra-Cyclic & Inter-Cyclic',
        summary: 'Communications sub-hub indexing inter-cyclic gap recordings, declassified transcripts, and corrupted anomalies.',
        heading: 'INTER-CYCLIC & ARCHIVAL TRANSCRIPTS',
        intro: '',
        childLinks: [
          'Recording: Gap',
          'Declassified Transcriptions',
          'Corrupted Record — FILE NOT FOUND',
        ],
        tags: ['hub', 'sub-hub', 'communications', 'extra-cyclic', 'transcripts'],
      }),
      buildSymbolKeyEntry(),
    ];

    const demoteHeadings = (md: string): string => md.replace(/^##[ \t]+/gm, '### ');

    const zailoeWiki = wikiEntries.find((e) => e.id === 'OBDT-WIKI-LOC-ZAILOE');
    const arbanellWiki = wikiEntries.find((e) => e.id === 'OBDT-WIKI-LOC-ARBANELL');

    const normalizedWikiEntries = wikiEntries
      .filter(
        (entry) =>
          entry.id !== 'OBDT-WIKI-024' &&
          entry.title !== 'Studio Hub' &&
          entry.id !== 'OBDT-WIKI-033' &&
          entry.title !== 'Timeline Alpha, Daeya' &&
          entry.id !== 'OBDT-WIKI-LOC-ZAILOE' &&
          entry.id !== 'OBDT-WIKI-LOC-ARBANELL'
      )
      .map(enrichWikiEntryNotation)
      .map((entry) => {
        let body = entry.bodyMarkdown;
        if (body.includes('[[Studio Hub]]')) {
          body = body.replaceAll('[[Studio Hub]]', '[[The Studio]]');
        }
        if (body.includes('[[Prime//Omega Hub]]')) {
          body = body.replaceAll('[[Prime//Omega Hub]]', '[[ALPHA//OMEGA]]');
        }

        if (entry.id === '⸿-⚸') {
          const overviewBlock = [
            '## OVERVIEW',
            '',
            '| Parameter | Assessment |',
            '| --- | --- |',
            '| **Binomial** | *Homo Sapien Subterraneus* |',
            '| **Common Names** | Terrans, Undergrounders, Taenerians |',
            '| **Genetic Overlap** | 96.0%–99.9% with surface humans |',
            '| **Divergence** | 1–2 million years prior |',
            '| **Arcane Aptitude** | Lost in baseline lineages; retained in rare *Homo Sapien Novosapiens* hybrids |',
            '| **Major Systems** | [[Heredia Underground]], Arcadia Megacavern, Lydia-Arbanell Catacombs ([[Arbanell]]) |',
            '',
            '||INNER_OUROBOROS: Fractura biometric logs confirm Arkane Flores reviewed the Alias Flores (#000) Novosapiens dossier immediately prior to initiating the public seal-degradation disclosure and issuing the Sierpinski Triangle relocation ultimatum across Heredia.||',
            '',
            '## ATTACHED DOCUMENT',
            '',
            '*Fractura Systems terminal record (`ARKANEFLORES`, 2/4/2023).*',
            '',
            body,
          ].join('\n');
          return {
            ...entry,
            summary:
              'Biological and geopolitical overview of Homo Sapien Subterraneus (Terrans), with Fractura Systems terminal record.',
            bodyMarkdown: overviewBlock,
          };
        }

        return body !== entry.bodyMarkdown ? { ...entry, bodyMarkdown: body } : entry;
      });

    const normalizedDiscordEntries = curatedDiscordEntries.map((entry) => {
      if (entry.id === '⌖-⚐' && zailoeWiki) {
        return {
          ...entry,
          bodyMarkdown: [
            entry.bodyMarkdown.trimEnd(),
            '',
            '## ATTACHED DOCUMENT',
            '',
            '*Regional report.*',
            '',
            demoteHeadings(zailoeWiki.bodyMarkdown),
          ].join('\n'),
        };
      }
      if (entry.id === '⌖-◎' && arbanellWiki) {
        const arbanellBody = arbanellWiki.bodyMarkdown.replace(/^\s*By Writa Beroff\s*\n+/i, '');
        return {
          ...entry,
          bodyMarkdown: [
            entry.bodyMarkdown.trimEnd(),
            '',
            '## ATTACHED DOCUMENT',
            '',
            '*Regional article — Writa Beroff.*',
            '',
            demoteHeadings(arbanellBody),
          ].join('\n'),
        };
      }
      return entry;
    });

    this.entries = [
      ...normalizedWikiEntries,
      ...normalizedDiscordEntries,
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
