import {
  CLEARANCE_NAMES,
  type ClearanceLevel,
  type DossierBacklink,
  type DossierEntry,
  type SourceType,
  type SystemStatus,
} from '../types/clearance';
import { extractSectionsFallback, splitTargetAndAnchor } from '../utils/dossierText';

export const IS_STATIC_MODE = import.meta.env.VITE_STATIC_MODE === 'true';

const BASE_URL = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');

/**
 * Resolves `/api/media/<file>` URLs to relative static asset URLs (`./media/<file>`)
 * when running in static cloud mode (e.g. GitHub Pages).
 */
export function resolveMediaUrl(url: string): string {
  if (!url) return url;
  if (!IS_STATIC_MODE) return url;
  if (url.startsWith('/api/media/')) {
    return `${BASE_URL}media/${url.slice('/api/media/'.length)}`;
  }
  return url;
}

interface StaticArchivePayload {
  entries: DossierEntry[];
  aliases?: Record<string, string>;
  lastSyncAt?: string | null;
}

const DEFAULT_TITLE_ALIASES: Record<string, string> = {
  '#005 testlog 1': '005 TESTLOG 1',
  '#5 testlog 1': '005 TESTLOG 1',
  'matter examination (': 'Matter Examination (#005)',
  'matter examination (#005)': 'Matter Examination (#005)',
  'matter examination (#5)': 'Matter Examination (#005)',
  'matter examination': 'Matter Examination (#005)',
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

const INNER_OPEN_MARKER = '||INNER_OUROBOROS:';
const WIKILINK_RE = /\[\[([^\]]+)\]\]/g;
const EMBED_PREFIX_RE = /^(?:file|image|media):/i;
const FENCE_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/;

function isOfflineEntry(entry: DossierEntry): boolean {
  return entry.id === 'Ouroboros Database' || entry.title.trim().toUpperCase() === 'OFFLINE';
}

function normalizeLookupKey(raw: string, aliases: Record<string, string>): string {
  const { target } = splitTargetAndAnchor(raw);
  const cleaned = target.replace(/_/g, ' ').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(aliases, cleaned)
    ? aliases[cleaned].replace(/_/g, ' ').trim().toLowerCase()
    : cleaned;
}

function stripInnerOuroboros(markdown: string): string {
  const lines = (markdown || '').replace(/\r\n/g, '\n').split('\n');
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;
  let inInner = false;
  const out: string[] = [];

  for (const line of lines) {
    const fm = FENCE_RE.exec(line);
    if (fm) {
      const marker = fm[1];
      const ch = marker[0] as '`' | '~';
      const rest = fm[2];
      if (fenceChar === null) {
        if (!(ch === '`' && rest.includes('`'))) {
          fenceChar = ch;
          fenceLen = marker.length;
          out.push(line);
          continue;
        }
      } else if (ch === fenceChar && marker.length >= fenceLen && rest.trim() === '') {
        fenceChar = null;
        fenceLen = 0;
        out.push(line);
        continue;
      }
    }
    if (fenceChar !== null) {
      out.push(line);
      continue;
    }

    let visible = '';
    let pos = 0;
    while (pos < line.length) {
      if (!inInner) {
        const openIdx = line.indexOf(INNER_OPEN_MARKER, pos);
        if (openIdx === -1) {
          visible += line.slice(pos);
          break;
        }
        visible += line.slice(pos, openIdx);
        inInner = true;
        const closeIdx = line.indexOf('||', openIdx + INNER_OPEN_MARKER.length);
        if (closeIdx === -1) break;
        inInner = false;
        pos = closeIdx + 2;
      } else {
        const closeIdx = line.indexOf('||', pos);
        if (closeIdx === -1) break;
        inInner = false;
        pos = closeIdx + 2;
      }
    }
    out.push(visible);
  }
  return out.join('\n');
}

function redactLockedEntry(entry: DossierEntry): DossierEntry {
  return {
    id: entry.id,
    title: entry.title,
    source: entry.source,
    clearance: entry.clearance,
    category: entry.category,
    timestamp: '[REDACTED]',
    authorNode: '[REDACTED]',
    summary: `[CLEARANCE RESTRICTED — ${CLEARANCE_NAMES[entry.clearance].toUpperCase()} REQUIRED]`,
    bodyMarkdown: '',
    tags: [],
    media: [],
    locked: true,
  };
}

class StaticArchiveStore {
  private entries: DossierEntry[] = [];
  private aliases: Record<string, string> = { ...DEFAULT_TITLE_ALIASES };
  private lastSyncAt: string | null = null;
  private publicBacklinks = new Map<string, Set<string>>();
  private innerBacklinks = new Map<string, Set<string>>();
  private lookupByKey = new Map<string, DossierEntry>();

  load(payload: StaticArchivePayload): void {
    this.entries = Array.isArray(payload.entries) ? payload.entries : [];
    this.aliases = { ...DEFAULT_TITLE_ALIASES, ...(payload.aliases ?? {}) };
    this.lastSyncAt = payload.lastSyncAt ?? null;
    this.rebuildIndexes();
  }

  upsert(newEntries: DossierEntry[]): number {
    const map = new Map(this.entries.map((e) => [e.id, e]));
    for (const e of newEntries) {
      map.set(e.id, e);
    }
    this.entries = Array.from(map.values());
    this.lastSyncAt = new Date().toISOString();
    this.rebuildIndexes();
    return newEntries.length;
  }

  private rebuildIndexes(): void {
    this.lookupByKey.clear();
    this.publicBacklinks.clear();
    this.innerBacklinks.clear();

    for (const entry of this.entries) {
      this.lookupByKey.set(entry.id.toLowerCase(), entry);
      this.lookupByKey.set(entry.title.replace(/_/g, ' ').trim().toLowerCase(), entry);
      for (const alias of entry.aliases ?? []) {
        const k = alias.replace(/_/g, ' ').trim().toLowerCase();
        if (k && !this.lookupByKey.has(k)) {
          this.lookupByKey.set(k, entry);
        }
      }
    }

    const addEdge = (map: Map<string, Set<string>>, sourceId: string, rawTarget: string) => {
      const key = normalizeLookupKey(rawTarget, this.aliases);
      const target = this.lookupByKey.get(key);
      if (!target || target.id === sourceId) return;
      let set = map.get(target.id);
      if (!set) {
        set = new Set();
        map.set(target.id, set);
      }
      set.add(sourceId);
    };

    const extractTargets = (text: string): string[] => {
      const out: string[] = [];
      WIKILINK_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = WIKILINK_RE.exec(text)) !== null) {
        const inner = m[1].trim();
        if (!inner) continue;
        const pipeIdx = inner.indexOf('|');
        const rawTarget = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
        if (!rawTarget || EMBED_PREFIX_RE.test(rawTarget)) continue;
        out.push(rawTarget);
      }
      return out;
    };

    for (const source of this.entries) {
      const publicBody = stripInnerOuroboros(source.bodyMarkdown);
      for (const target of extractTargets(publicBody)) {
        addEdge(this.publicBacklinks, source.id, target);
      }
      if (source.bodyMarkdown.includes(INNER_OPEN_MARKER)) {
        for (const target of extractTargets(source.bodyMarkdown)) {
          const key = normalizeLookupKey(target, this.aliases);
          const resolved = this.lookupByKey.get(key);
          if (resolved && !this.publicBacklinks.get(resolved.id)?.has(source.id)) {
            addEdge(this.innerBacklinks, source.id, target);
          }
        }
      }
      for (const relId of source.relatedIds ?? []) {
        if (relId) addEdge(this.publicBacklinks, source.id, relId);
      }
      for (const inc of source.incidents ?? []) {
        if (inc?.refId) addEdge(this.publicBacklinks, source.id, inc.refId);
      }
    }
  }

  getStatus(): SystemStatus {
    const bySource: Record<SourceType, number> = { MIRAHEZE: 0, DISCORD: 0, LOCAL: 0 };
    for (const e of this.entries) {
      if (Object.prototype.hasOwnProperty.call(bySource, e.source)) {
        bySource[e.source] += 1;
      }
    }
    return {
      totalEntries: this.entries.length,
      bySource,
      discordConfigured: false,
      lastSyncAt: this.lastSyncAt,
      aliases: { ...this.aliases },
      subHubIds: this.entries
        .filter((e) => e.isHub && e.parentHubId && e.parentHubId !== 'Ouroboros Database')
        .map((e) => e.id),
    };
  }

  private matchesQuery(entry: DossierEntry, q: string, userClearance: ClearanceLevel): boolean {
    if (
      entry.title.toLowerCase().includes(q) ||
      entry.id.toLowerCase().includes(q) ||
      entry.category.toLowerCase().includes(q)
    ) {
      return true;
    }
    if (entry.clearance > userClearance) return false;
    const body = userClearance < 4 ? stripInnerOuroboros(entry.bodyMarkdown) : entry.bodyMarkdown;
    return (
      entry.summary.toLowerCase().includes(q) ||
      body.toLowerCase().includes(q) ||
      entry.authorNode.toLowerCase().includes(q) ||
      entry.tags.some((t) => t.toLowerCase().includes(q)) ||
      (entry.aliases ?? []).some((a) => a.toLowerCase().includes(q)) ||
      (entry.status ?? '').toLowerCase().includes(q) ||
      (entry.affiliations ?? []).some((a) => a.toLowerCase().includes(q)) ||
      (entry.knownLocations ?? []).some((l) => l.toLowerCase().includes(q)) ||
      (entry.timeline ?? '').toLowerCase().includes(q) ||
      (entry.originOrganization ?? '').toLowerCase().includes(q) ||
      (entry.classification ?? '').toLowerCase().includes(q) ||
      Object.values(entry.metadata ?? {}).some((v) => String(v).toLowerCase().includes(q)) ||
      (entry.incidents ?? []).some(
        (inc) =>
          inc.title.toLowerCase().includes(q) ||
          inc.summary.toLowerCase().includes(q) ||
          (inc.refId ?? '').toLowerCase().includes(q)
      )
    );
  }

  listEntries(params: { q?: string; category?: string; clearance: ClearanceLevel }): DossierEntry[] {
    const q = (params.q ?? '').trim().toLowerCase();
    const cat = (params.category ?? '').trim();
    const clr = params.clearance;

    return this.entries
      .filter((entry) => {
        if (cat && cat.toUpperCase() !== 'ALL') {
          if (isOfflineEntry(entry)) return false;
          if (entry.category.toLowerCase() !== cat.toLowerCase()) return false;
        }
        if (!q) return true;
        if (entry.isHub && entry.parentHubId && entry.parentHubId !== 'Ouroboros Database') {
          return false;
        }
        return this.matchesQuery(entry, q, clr);
      })
      .map((entry) => (entry.clearance > clr ? redactLockedEntry(entry) : { ...entry, locked: false }));
  }

  getEntry(idOrTitle: string, userClearance: ClearanceLevel): DossierEntry | null {
    const key = normalizeLookupKey(idOrTitle, this.aliases);
    const found = this.entries.find((e) => {
      if (e.id.toLowerCase() === key) return true;
      if (e.title.replace(/_/g, ' ').trim().toLowerCase() === key) return true;
      if (
        e.clearance <= userClearance &&
        (e.aliases ?? []).some((a) => a.replace(/_/g, ' ').trim().toLowerCase() === key)
      ) {
        return true;
      }
      return false;
    });
    if (!found) return null;
    if (found.clearance > userClearance) return redactLockedEntry(found);

    const sections = extractSectionsFallback(found.bodyMarkdown, userClearance);
    const candidateIds = new Set<string>(this.publicBacklinks.get(found.id) ?? []);
    if (userClearance >= 4) {
      for (const srcId of this.innerBacklinks.get(found.id) ?? []) {
        candidateIds.add(srcId);
      }
    }

    const referencedBy: DossierBacklink[] = [];
    let restrictedBacklinkCount = 0;
    const byId = new Map(this.entries.map((e) => [e.id, e]));
    for (const srcId of candidateIds) {
      const src = byId.get(srcId);
      if (!src) continue;
      if (src.clearance > userClearance) {
        restrictedBacklinkCount += 1;
      } else {
        referencedBy.push({
          id: src.id,
          title: src.title,
          category: src.category,
          clearance: src.clearance,
        });
      }
    }
    referencedBy.sort((a, b) => a.title.localeCompare(b.title));

    return {
      ...found,
      locked: false,
      sections,
      referencedBy,
      restrictedBacklinkCount,
    };
  }
}

let staticStorePromise: Promise<StaticArchiveStore> | null = null;

async function getStaticStore(): Promise<StaticArchiveStore> {
  if (!staticStorePromise) {
    staticStorePromise = (async () => {
      const res = await fetch(`${BASE_URL}archive-data.json`);
      if (!res.ok) {
        throw new Error(`Failed to load static archive bundle (${res.status})`);
      }
      const payload = (await res.json()) as StaticArchivePayload;
      const store = new StaticArchiveStore();
      store.load(payload);
      return store;
    })();
  }
  return staticStorePromise;
}

export async function fetchSystemStatus(): Promise<SystemStatus | null> {
  if (IS_STATIC_MODE) {
    const store = await getStaticStore();
    return store.getStatus();
  }
  const res = await fetch('/api/system/status');
  if (!res.ok) return null;
  return (await res.json()) as SystemStatus;
}

export async function fetchEntries(
  params: { q?: string; category?: string; clearance: ClearanceLevel },
  signal?: AbortSignal
): Promise<DossierEntry[] | null> {
  if (IS_STATIC_MODE) {
    const store = await getStaticStore();
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return store.listEntries(params);
  }
  const qs = new URLSearchParams();
  qs.set('clearance', String(params.clearance));
  if (params.q && params.q.trim()) qs.set('q', params.q.trim());
  if (params.category && params.category !== 'ALL') qs.set('category', params.category);
  const res = await fetch(`/api/entries?${qs.toString()}`, { signal });
  if (!res.ok) return null;
  const data = (await res.json()) as { entries: DossierEntry[] };
  return data.entries;
}

export async function fetchEntry(
  idOrTitle: string,
  clearance: ClearanceLevel,
  signal?: AbortSignal
): Promise<DossierEntry | null> {
  if (IS_STATIC_MODE) {
    const store = await getStaticStore();
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return store.getEntry(idOrTitle, clearance);
  }
  const res = await fetch(
    `/api/entries/${encodeURIComponent(idOrTitle)}?clearance=${clearance}`,
    { signal }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { entry: DossierEntry };
  return data.entry;
}

export async function ingestArchiveFile(
  kind: 'miraheze' | 'discord',
  file: File
): Promise<{ ok: boolean; imported?: number; error?: string }> {
  if (IS_STATIC_MODE) {
    if (kind === 'discord') {
      try {
        const raw = JSON.parse(await file.text()) as unknown;
        const arr = Array.isArray(raw)
          ? raw
          : raw && typeof raw === 'object' && Array.isArray((raw as { entries?: unknown }).entries)
            ? (raw as { entries: unknown[] }).entries
            : null;
        if (!arr) {
          return { ok: false, error: 'INVALID_DISCORD_EXPORT' };
        }
        const valid = arr.filter(
          (item): item is DossierEntry =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof (item as DossierEntry).id === 'string' &&
            typeof (item as DossierEntry).title === 'string'
        );
        const store = await getStaticStore();
        const imported = store.upsert(valid);
        return { ok: true, imported };
      } catch {
        return { ok: false, error: 'INVALID_DISCORD_EXPORT' };
      }
    }
    return { ok: false, error: 'STATIC_NODE_READONLY' };
  }

  const endpoint = kind === 'miraheze' ? '/api/ingest/miraheze' : '/api/ingest/discord';
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(endpoint, { method: 'POST', body: form });
  const data = (await res.json()) as { imported?: number; error?: string };
  return { ok: res.ok, imported: data.imported, error: data.error };
}

export async function triggerArchiveRelay(): Promise<{
  ok: boolean;
  imported?: number;
  error?: string;
}> {
  if (IS_STATIC_MODE) {
    return { ok: false, error: 'STATIC_NODE_READONLY' };
  }
  const res = await fetch('/api/ingest/discord', { method: 'POST' });
  const data = (await res.json()) as { imported?: number; error?: string };
  return { ok: res.ok, imported: data.imported, error: data.error };
}
