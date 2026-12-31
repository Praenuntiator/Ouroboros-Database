import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  getClearanceName,
  OUROBOROS_CATEGORIES,
  parseClearanceInput,
  type CategoryFilter,
  type ClearanceLevel,
  type DossierEntry,
  type MediaAttachment,
  type SystemStatus,
} from '../types/clearance';
import { slugifyHeading, splitTargetAndAnchor } from '../utils/dossierText';
import { parseAudioSource, parseOpticalSource } from '../utils/audioEmbed';
import {
  fetchEntries as fetchEntriesApi,
  fetchEntry as fetchEntryApi,
  fetchSystemStatus as fetchSystemStatusApi,
  triggerArchiveRelay,
} from '../services/archiveClient';

export interface TerminalLine {
  id: string;
  kind: 'cmd' | 'out' | 'warn';
  text: string;
}

export interface HistoryItem {
  id: string;
  title: string;
  category: string;
}

export interface BreadcrumbItem {
  id: string;
  label: string;
  current?: boolean;
}

export interface OpenEntryOptions {
  pushHistory?: boolean;
  section?: string;
  syncCategory?: boolean;
  updateHash?: boolean;
}

interface MediaHudContextValue {
  entries: DossierEntry[];
  allEntries: DossierEntry[];
  activeEntry: DossierEntry | null;
  status: SystemStatus | null;
  clearance: ClearanceLevel;
  setClearance: (level: ClearanceLevel) => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  categoryFilter: CategoryFilter;
  setCategoryFilter: (cat: CategoryFilter) => void;
  selectCategoryChip: (cat: CategoryFilter) => void;
  timelineFilter: string | null;
  selectTimelineChip: (timelineGroup: string | null) => void;
  subHubFilter: string | null;
  selectSubHubChip: (subHubId: string | null, timelineGroup?: string | null) => void;
  openEntry: (idOrTitle: string, options?: OpenEntryOptions) => Promise<boolean>;
  resolveEntry: (rawTarget: string) => DossierEntry | null;
  refreshEntries: () => Promise<void>;
  // Navigation history & hash/section routing
  canGoBack: boolean;
  canGoForward: boolean;
  goBack: () => void;
  goForward: () => void;
  breadcrumbs: BreadcrumbItem[];
  pendingSection: string | null;
  clearPendingSection: () => void;
  requestSectionScroll: (sectionId: string) => void;
  // Collapsible multi-pane HUD state
  railCollapsed: boolean;
  setRailCollapsed: (v: boolean) => void;
  toggleRail: () => void;
  videoCollapsed: boolean;
  setVideoCollapsed: (v: boolean) => void;
  toggleVideo: () => void;
  shellCollapsed: boolean;
  setShellCollapsed: (v: boolean) => void;
  toggleShell: () => void;
  // Simultaneous media states
  activeVideo: MediaAttachment | null;
  mountVideo: (media: MediaAttachment | null) => void;
  audioQueue: MediaAttachment[];
  activeAudioIndex: number;
  activeAudio: MediaAttachment | null;
  queueAudio: (media: MediaAttachment, playNow?: boolean) => void;
  setActiveAudioIndex: (idx: number) => void;
  stopAudio: () => void;
  clearAudioQueue: () => void;
  // Terminal CLI
  terminalLines: TerminalLine[];
  runCommand: (raw: string) => Promise<void>;
  // UI prefs
  scanlines: boolean;
  setScanlines: (v: boolean) => void;
  sfxEnabled: boolean;
  setSfxEnabled: (v: boolean) => void;
  playUiTone: (freq?: number, durationMs?: number) => void;
  ingestOpen: boolean;
  setIngestOpen: (v: boolean) => void;
}

const HUB_SET = new Set<string>(OUROBOROS_CATEGORIES);

function parseDossierFromHash(rawHash: string): { idOrTitle: string; section?: string } | null {
  const cleaned = rawHash.replace(/^#/, '').trim();
  if (!cleaned) return null;

  let rest = cleaned;
  if (rest.startsWith('/')) {
    rest = rest.slice(1);
  }
  if (rest.toLowerCase().startsWith('dossier/')) {
    rest = rest.slice('dossier/'.length);
  }
  if (!rest) return null;

  const secIdx = rest.indexOf('#');
  const rawId = secIdx > 0 ? rest.slice(0, secIdx) : rest;
  const rawSec = secIdx > 0 ? rest.slice(secIdx + 1) : undefined;

  try {
    const idOrTitle = decodeURIComponent(rawId).trim();
    const section = rawSec ? decodeURIComponent(rawSec).trim() : undefined;
    return idOrTitle ? { idOrTitle, section: section || undefined } : null;
  } catch {
    return rawId.trim() ? { idOrTitle: rawId.trim(), section: rawSec?.trim() || undefined } : null;
  }
}

function writeDossierHash(entryId: string): void {
  if (typeof window === 'undefined') return;
  const nextHash = `#dossier/${encodeURIComponent(entryId)}`;
  if (window.location.hash !== nextHash) {
    try {
      window.history.replaceState(null, '', nextHash);
    } catch {
      window.location.hash = nextHash;
    }
  }
}

function isOfflineDossier(entry: { id: string; title: string }): boolean {
  return entry.id === 'Ouroboros Database' || entry.title === 'OFFLINE';
}

const MediaHudContext = createContext<MediaHudContextValue | null>(null);

export function MediaHudProvider({ children }: { children: React.ReactNode }) {
  const [entries, setEntries] = useState<DossierEntry[]>([]);
  const [allEntries, setAllEntries] = useState<DossierEntry[]>([]);
  const [activeEntry, setActiveEntry] = useState<DossierEntry | null>(null);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [clearance, setClearanceState] = useState<ClearanceLevel>(2);
  const [searchQuery, setSearchQueryState] = useState('');
  const [categoryFilter, setCategoryFilterState] = useState<CategoryFilter>('ALL');
  const [timelineFilter, setTimelineFilterState] = useState<string | null>(null);
  const [subHubFilter, setSubHubFilterState] = useState<string | null>(null);

  // Tracks whether the user explicitly pinned a category chip in the ArchiveIndexRail
  const categoryPinnedRef = useRef(false);
  const categoryFilterRef = useRef<CategoryFilter>('ALL');
  categoryFilterRef.current = categoryFilter;

  const activeEntryRef = useRef<DossierEntry | null>(null);
  activeEntryRef.current = activeEntry;

  const clearanceRef = useRef<ClearanceLevel>(clearance);
  clearanceRef.current = clearance;

  // Navigation history stack
  const [navState, setNavState] = useState<{ items: HistoryItem[]; index: number }>({
    items: [],
    index: -1,
  });
  const navStateRef = useRef(navState);
  navStateRef.current = navState;

  const [pendingSection, setPendingSection] = useState<string | null>(null);

  // Collapsible multi-pane HUD state (compact optical viewport <= 1160px; compact rail <= 768px mobile)
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 768 : false
  );
  const [videoCollapsed, setVideoCollapsed] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 1160 : false
  );
  const [shellCollapsed, setShellCollapsed] = useState(false);

  // Media HUD state
  const [activeVideo, setActiveVideo] = useState<MediaAttachment | null>(null);
  const [audioQueue, setAudioQueue] = useState<MediaAttachment[]>([]);
  const [activeAudioIndex, setActiveAudioIndex] = useState<number>(-1);

  const [scanlines, setScanlines] = useState(true);
  const [sfxEnabled, setSfxEnabled] = useState(false);
  const [ingestOpen, setIngestOpen] = useState(false);

  const [terminalLines, setTerminalLines] = useState<TerminalLine[]>([
    { id: 'boot-1', kind: 'out', text: 'OUROBOROS DATABASE — ARCHIVE TERMINAL INITIALIZED' },
    {
      id: 'boot-2',
      kind: 'out',
      text: 'TYPE "help" FOR COMMANDS. OPTICAL, AUDIO & DOSSIER CHANNELS OPERATE INDEPENDENTLY.',
    },
  ]);

  // Abort & race guards for search queries
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchSeqRef = useRef(0);
  const entryAbortRef = useRef<AbortController | null>(null);
  const entrySeqRef = useRef(0);
  const prevSearchRef = useRef('');
  const syncedAudioVideoIdRef = useRef<string | null>(null);

  const appendLine = useCallback((kind: TerminalLine['kind'], text: string) => {
    setTerminalLines((prev) => [
      ...prev.slice(-120),
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind, text },
    ]);
  }, []);

  const playUiTone = useCallback(
    (freq = 640, durationMs = 28) => {
      if (!sfxEnabled) return;
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.value = 0.03;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        setTimeout(() => {
          osc.stop();
          void ctx.close();
        }, durationMs);
      } catch {
        // Ignore autoplay restrictions
      }
    },
    [sfxEnabled]
  );

  // Build normalized alias & dossier lookup maps from server-provided status.aliases + allEntries
  const normalizedServerAliases = useMemo(() => {
    const map = new Map<string, string>();
    const raw = status?.aliases ?? {};
    for (const [k, v] of Object.entries(raw)) {
      map.set(k.replace(/_/g, ' ').trim().toLowerCase(), v.replace(/_/g, ' ').trim().toLowerCase());
    }
    return map;
  }, [status?.aliases]);

  const entryLookup = useMemo(() => {
    const map = new Map<string, DossierEntry>();
    for (const e of allEntries) {
      map.set(e.id.toLowerCase(), e);
      map.set(e.title.replace(/_/g, ' ').trim().toLowerCase(), e);
      for (const alias of e.aliases ?? []) {
        const key = alias.replace(/_/g, ' ').trim().toLowerCase();
        if (key && !map.has(key)) {
          map.set(key, e);
        }
      }
    }
    return map;
  }, [allEntries]);

  const resolveEntry = useCallback(
    (rawTarget: string): DossierEntry | null => {
      const { target } = splitTargetAndAnchor(rawTarget);
      if (!target) return null;
      const normalized = target.replace(/_/g, ' ').trim().toLowerCase();
      const mapped = normalizedServerAliases.get(normalized) ?? normalized;
      return entryLookup.get(mapped) ?? entryLookup.get(normalized) ?? null;
    },
    [entryLookup, normalizedServerAliases]
  );

  // Fetch filtered archive rail list (abortable & sequence-guarded)
  const fetchFilteredEntries = useCallback(
    async (qVal: string, catVal: CategoryFilter, clrVal: ClearanceLevel) => {
      if (searchAbortRef.current) {
        searchAbortRef.current.abort();
      }
      const controller = new AbortController();
      searchAbortRef.current = controller;
      const seq = ++searchSeqRef.current;

      try {
        const list = await fetchEntriesApi(
          { clearance: clrVal, category: catVal, q: qVal },
          controller.signal
        );
        if (!list || seq !== searchSeqRef.current) return;
        setEntries(list);
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
      }
    },
    []
  );

  // Fetch full archive index + status (used on mount, clearance change, and after ingestion)
  const refreshAllAndStatus = useCallback(async (clrVal: ClearanceLevel) => {
    try {
      const [allList, st] = await Promise.all([
        fetchEntriesApi({ clearance: clrVal }),
        fetchSystemStatusApi(),
      ]);
      if (allList) {
        setAllEntries(allList);
      }
      if (st) {
        setStatus(st);
      }
    } catch {
      // Transient network errors handled silently
    }
  }, []);

  const refreshEntries = useCallback(async () => {
    await Promise.all([
      fetchFilteredEntries(searchQuery, categoryFilter, clearance),
      refreshAllAndStatus(clearance),
    ]);
  }, [fetchFilteredEntries, refreshAllAndStatus, searchQuery, categoryFilter, clearance]);

  // Keep allEntries & status fresh on clearance changes
  useEffect(() => {
    void refreshAllAndStatus(clearance);
  }, [clearance, refreshAllAndStatus]);

  // Debounced search + immediate fetch for category/clearance changes
  useEffect(() => {
    const isTypingQueryChange = prevSearchRef.current !== searchQuery;
    prevSearchRef.current = searchQuery;

    if (isTypingQueryChange) {
      const timer = window.setTimeout(() => {
        void fetchFilteredEntries(searchQuery, categoryFilter, clearance);
      }, 170);
      return () => window.clearTimeout(timer);
    }

    void fetchFilteredEntries(searchQuery, categoryFilter, clearance);
    return undefined;
  }, [searchQuery, categoryFilter, clearance, fetchFilteredEntries]);

  // Abort pending requests on unmount
  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
      entryAbortRef.current?.abort();
    };
  }, []);

  const setSearchQuery = useCallback((q: string) => {
    setSearchQueryState(q);
    // If the user starts searching globally without having explicitly pinned a category chip,
    // reset any hub-synced category filter so cross-archive search works seamlessly.
    if (q.trim().length > 0 && !categoryPinnedRef.current && categoryFilterRef.current !== 'ALL') {
      setCategoryFilterState('ALL');
    }
  }, []);

  const setCategoryFilter = useCallback((cat: CategoryFilter) => {
    categoryPinnedRef.current = cat !== 'ALL';
    setCategoryFilterState(cat);
    setTimelineFilterState(null);
    setSubHubFilterState(null);
  }, []);

  const selectCategoryChip = useCallback((cat: CategoryFilter) => {
    categoryPinnedRef.current = cat !== 'ALL';
    setCategoryFilterState(cat);
    setTimelineFilterState(null);
    setSubHubFilterState(null);
  }, []);

  const selectTimelineChip = useCallback((timelineGroup: string | null) => {
    setTimelineFilterState(timelineGroup);
    setSubHubFilterState(null);
  }, []);

  const selectSubHubChip = useCallback((subHubId: string | null, timelineGroup?: string | null) => {
    setSubHubFilterState(subHubId);
    if (timelineGroup !== undefined) {
      setTimelineFilterState(timelineGroup);
    }
  }, []);

  const openEntry = useCallback(
    async (idOrTitle: string, options?: OpenEntryOptions): Promise<boolean> => {
      const { target, anchor } = splitTargetAndAnchor(idOrTitle);
      const effectiveSection = options?.section ?? anchor;

      if (!target) {
        if (effectiveSection) {
          setPendingSection(slugifyHeading(effectiveSection));
          return true;
        }
        return false;
      }

      if (entryAbortRef.current) {
        entryAbortRef.current.abort();
      }
      const controller = new AbortController();
      entryAbortRef.current = controller;
      const seq = ++entrySeqRef.current;

      try {
        const entry = await fetchEntryApi(target, clearanceRef.current, controller.signal);
        if (seq !== entrySeqRef.current) return false;
        if (!entry) {
          appendLine('warn', `FILE NOT ARCHIVED: "${target}".`);
          return false;
        }

        setActiveEntry(entry);
        if (typeof window !== 'undefined' && window.innerWidth <= 768) {
          setRailCollapsed(true);
        }

        // Sync history stack
        if (options?.pushHistory !== false) {
          setNavState((prev) => {
            const current = prev.items[prev.index];
            if (current && current.id === entry.id) {
              const updated = [...prev.items];
              updated[prev.index] = { id: entry.id, title: entry.title, category: entry.category };
              return { items: updated, index: prev.index };
            }
            const sliced = prev.items.slice(0, prev.index + 1);
            const nextItems = [
              ...sliced,
              { id: entry.id, title: entry.title, category: entry.category },
            ].slice(-60);
            return { items: nextItems, index: nextItems.length - 1 };
          });
        }

        // Sync category / timeline / sub-hub rail when opening a hub, sub-hub, or returning to OFFLINE
        if (options?.syncCategory !== false) {
          if (isOfflineDossier(entry)) {
            categoryPinnedRef.current = false;
            setCategoryFilterState('ALL');
            setTimelineFilterState(null);
            setSubHubFilterState(null);
          } else if (HUB_SET.has(entry.title)) {
            categoryPinnedRef.current = false;
            setCategoryFilterState(entry.title as CategoryFilter);
            setTimelineFilterState(null);
            setSubHubFilterState(null);
          } else if (
            entry.isHub &&
            entry.parentHubId &&
            entry.parentHubId !== 'Ouroboros Database' &&
            HUB_SET.has(entry.category)
          ) {
            categoryPinnedRef.current = false;
            setCategoryFilterState(entry.category as CategoryFilter);
            setTimelineFilterState(entry.timelineGroup ?? null);
            setSubHubFilterState(entry.id);
          }
        }

        // Bidirectional URL hash routing
        if (options?.updateHash !== false) {
          writeDossierHash(entry.id);
        }

        // Trigger section scroll if requested via [[Target#Section]]
        if (effectiveSection) {
          setPendingSection(slugifyHeading(effectiveSection));
        } else {
          setPendingSection(null);
        }

        playUiTone(780, 25);
        return true;
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return false;
        appendLine('warn', `ARCHIVE RETRIEVAL ERROR FOR "${target}".`);
        return false;
      }
    },
    [appendLine, playUiTone]
  );

  // Initial load: honor URL hash (#dossier/<id> or #<id>) or default to OFFLINE
  const initializedRef = useRef(false);
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    const fromHash = typeof window !== 'undefined' ? parseDossierFromHash(window.location.hash) : null;
    if (fromHash) {
      void openEntry(fromHash.idOrTitle, {
        section: fromHash.section,
        pushHistory: true,
        updateHash: true,
      }).then((ok) => {
        if (!ok && !activeEntryRef.current) {
          void openEntry('OFFLINE', { pushHistory: true, updateHash: true });
        }
      });
    } else {
      void openEntry('OFFLINE', { pushHistory: true, updateHash: true });
    }

    return () => {
      if (!activeEntryRef.current) {
        initializedRef.current = false;
      }
    };
  }, [openEntry]);

  // Listen for external hash changes (e.g., user edits URL hash or browser history)
  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseDossierFromHash(window.location.hash);
      if (!parsed) return;
      if (activeEntryRef.current?.id === parsed.idOrTitle && !parsed.section) return;
      void openEntry(parsed.idOrTitle, {
        section: parsed.section,
        pushHistory: true,
        updateHash: false,
      });
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [openEntry]);

  // Re-fetch currently active dossier whenever clearance changes
  const prevClearanceRef = useRef<ClearanceLevel>(clearance);
  useEffect(() => {
    if (prevClearanceRef.current === clearance) return;
    prevClearanceRef.current = clearance;
    if (activeEntryRef.current) {
      void openEntry(activeEntryRef.current.id, {
        pushHistory: false,
        syncCategory: false,
        updateHash: false,
      });
    }
  }, [clearance, openEntry]);

  const setClearance = useCallback(
    (level: ClearanceLevel) => {
      clearanceRef.current = level;
      setClearanceState(level);
      appendLine('out', `CLEARANCE UPDATED → ${getClearanceName(level).toUpperCase()}`);
      playUiTone(880, 35);
    },
    [appendLine, playUiTone]
  );

  const canGoBack = navState.index > 0;
  const canGoForward = navState.index >= 0 && navState.index < navState.items.length - 1;

  const goBack = useCallback(() => {
    const { items, index } = navStateRef.current;
    if (index <= 0) return;
    const nextIdx = index - 1;
    const target = items[nextIdx];
    setNavState({ items, index: nextIdx });
    void openEntry(target.id, { pushHistory: false, updateHash: true });
  }, [openEntry]);

  const goForward = useCallback(() => {
    const { items, index } = navStateRef.current;
    if (index < 0 || index >= items.length - 1) return;
    const nextIdx = index + 1;
    const target = items[nextIdx];
    setNavState({ items, index: nextIdx });
    void openEntry(target.id, { pushHistory: false, updateHash: true });
  }, [openEntry]);

  const breadcrumbs = useMemo<BreadcrumbItem[]>(() => {
    if (!activeEntry || isOfflineDossier(activeEntry)) {
      return [{ id: 'Ouroboros Database', label: 'OFFLINE', current: true }];
    }
    const byId = new Map(allEntries.map((e) => [e.id, e]));
    const ancestors: BreadcrumbItem[] = [];
    if (activeEntry.parentHubId) {
      let currId: string | undefined = activeEntry.parentHubId;
      const seen = new Set<string>([activeEntry.id]);
      while (currId && currId !== 'Ouroboros Database' && !seen.has(currId)) {
        seen.add(currId);
        const parent = byId.get(currId);
        if (!parent) break;
        ancestors.unshift({ id: parent.id, label: parent.title });
        currId = parent.parentHubId;
      }
    } else if (
      HUB_SET.has(activeEntry.category) &&
      activeEntry.title.toLowerCase() !== activeEntry.category.toLowerCase()
    ) {
      ancestors.push({ id: activeEntry.category, label: activeEntry.category });
    }
    return [
      { id: 'Ouroboros Database', label: 'OFFLINE' },
      ...ancestors,
      { id: activeEntry.id, label: activeEntry.title, current: true },
    ];
  }, [activeEntry, allEntries]);

  const clearPendingSection = useCallback(() => setPendingSection(null), []);
  const requestSectionScroll = useCallback((sectionId: string) => {
    setPendingSection(sectionId);
  }, []);

  const toggleRail = useCallback(() => setRailCollapsed((v) => !v), []);
  const toggleVideo = useCallback(() => setVideoCollapsed((v) => !v), []);
  const toggleShell = useCallback(() => setShellCollapsed((v) => !v), []);

  const mountVideo = useCallback(
    (media: MediaAttachment | null) => {
      if (media) {
        if (syncedAudioVideoIdRef.current && media.id !== syncedAudioVideoIdRef.current) {
          syncedAudioVideoIdRef.current = null;
        }
        setActiveVideo(media);
        // Automatically expand optical viewport when a video carrier is mounted
        setVideoCollapsed(false);
        appendLine('out', `OPTICAL FEED MOUNTED → ${media.title}`);
        playUiTone(720, 30);
      } else {
        setActiveVideo(null);
        if (syncedAudioVideoIdRef.current) {
          syncedAudioVideoIdRef.current = null;
          setActiveAudioIndex(-1);
        }
      }
    },
    [appendLine, playUiTone]
  );

  const queueAudio = useCallback(
    (media: MediaAttachment, playNow = true) => {
      const parsedKind = parseOpticalSource(media.url)?.kind;
      const isEmbed = parsedKind === 'youtube' || parsedKind === 'soundcloud';
      setAudioQueue((prev) => {
        const existingIdx = prev.findIndex((m) => m.id === media.id);
        if (existingIdx >= 0) {
          if (playNow) setActiveAudioIndex(existingIdx);
          return prev;
        }
        const next = [...prev, media];
        if (playNow) setActiveAudioIndex(next.length - 1);
        return next;
      });
      if (playNow && isEmbed) {
        syncedAudioVideoIdRef.current = media.id;
        setActiveVideo({
          ...media,
          type: 'video',
          mimeType: parsedKind === 'soundcloud' ? 'audio/x-soundcloud' : 'video/x-youtube',
        });
        setVideoCollapsed(false);
        appendLine(
          'out',
          `${parsedKind === 'soundcloud' ? 'SOUNDCLOUD' : 'YOUTUBE'} FEED MOUNTED IN OPTICAL SIDEBAR → ${media.title}`
        );
      } else {
        appendLine('out', `AUDIO FEED QUEUED → ${media.title}`);
      }
      playUiTone(540, 30);
    },
    [appendLine, playUiTone]
  );

  const stopAudio = useCallback(() => {
    setActiveAudioIndex(-1);
    if (syncedAudioVideoIdRef.current) {
      const syncedId = syncedAudioVideoIdRef.current;
      syncedAudioVideoIdRef.current = null;
      setActiveVideo((curr) => (curr?.id === syncedId ? null : curr));
    }
    appendLine('out', 'AUDIO DECK HALTED.');
  }, [appendLine]);

  const clearAudioQueue = useCallback(() => {
    setActiveAudioIndex(-1);
    setAudioQueue([]);
    if (syncedAudioVideoIdRef.current) {
      const syncedId = syncedAudioVideoIdRef.current;
      syncedAudioVideoIdRef.current = null;
      setActiveVideo((curr) => (curr?.id === syncedId ? null : curr));
    }
    appendLine('out', 'AUDIO QUEUE CLEARED.');
  }, [appendLine]);

  const runCommand = useCallback(
    async (raw: string) => {
      const trimmed = raw.trim();
      if (!trimmed) return;
      appendLine('cmd', `> ${trimmed}`);

      const [cmd, ...rest] = trimmed.split(/\s+/);
      const arg = rest.join(' ').trim();
      const lower = cmd.toLowerCase();

      if (lower === 'help') {
        appendLine(
          'out',
          [
            'COMMANDS:',
            '  help                 List terminal commands',
            '  ls [category]        List indexed dossiers (optional category)',
            '  hubs                 Display hub and sub-hub hierarchy',
            '  search <query>       Filter archive dossiers',
            '  open <id|title>      Open dossier in main reader',
            '  cat <id|title>       Print dossier summary to terminal',
            '  offline              Return to OFFLINE root hub',
            '  status               Display archive system status',
            '  play video <id|url>  Mount video, YouTube, or SoundCloud in optical feed',
            '  play audio <id>      Queue audio feed by dossier/media ID',
            '  play url <url>       Queue YouTube, SoundCloud, or HTTPS audio stream',
            '  stop video|audio     Halt active media channel',
            '  auth <tier>          Set clearance (Visitor–Administrator)',
            '  sync relay           Trigger live archive relay sync',
            '  clear                Clear terminal output',
          ].join('\n')
        );
        return;
      }

      if (lower === 'hubs') {
        const subHubSet = new Set(status?.subHubIds ?? []);
        const isSubHub = (e: DossierEntry) =>
          subHubSet.has(e.id) || Boolean(e.isHub && e.parentHubId && e.parentHubId !== 'Ouroboros Database');
        const countDescendantFiles = (hubId: string): number => {
          const childrenByParent = new Map<string, DossierEntry[]>();
          for (const e of allEntries) {
            if (!e.parentHubId || e.id === e.parentHubId) continue;
            let list = childrenByParent.get(e.parentHubId);
            if (!list) {
              list = [];
              childrenByParent.set(e.parentHubId, list);
            }
            list.push(e);
          }
          const visited = new Set<string>([hubId]);
          const queue = [...(childrenByParent.get(hubId) ?? [])];
          let count = 0;
          while (queue.length > 0) {
            const curr = queue.shift()!;
            if (visited.has(curr.id)) continue;
            visited.add(curr.id);
            if (!isSubHub(curr)) count += 1;
            const next = childrenByParent.get(curr.id);
            if (next) queue.push(...next);
          }
          return count;
        };
        const lines: string[] = ['HUB HIERARCHY:'];
        const topHubs = allEntries.filter(
          (e) => e.isHub && e.parentHubId === 'Ouroboros Database'
        );
        const renderTree = (hubId: string, depth: number, seen: Set<string>) => {
          const kids = allEntries.filter(
            (e) => e.isHub && e.parentHubId === hubId && e.id !== hubId && !seen.has(e.id)
          );
          for (const k of kids) {
            seen.add(k.id);
            const descCount = countDescendantFiles(k.id);
            const suffix = descCount > 0 ? ` · ${descCount} files` : '';
            lines.push(`${'  '.repeat(depth)}└─ [${k.id}] ${k.title} (SUB-HUB${suffix})`);
            renderTree(k.id, depth + 1, seen);
          }
        };
        for (const h of topHubs) {
          const catCount = allEntries.filter(
            (e) =>
              e.category === h.category &&
              e.id !== 'Ouroboros Database' &&
              e.title.toLowerCase() !== h.title.toLowerCase() &&
              !isSubHub(e)
          ).length;
          lines.push(`  [${h.id}] ${h.title} (${catCount} files)`);
          renderTree(h.id, 2, new Set([h.id]));
        }
        appendLine('out', lines.join('\n'));
        return;
      }

      if (lower === 'clear') {
        setTerminalLines([]);
        return;
      }

      if (lower === 'offline') {
        await openEntry('OFFLINE');
        return;
      }

      if (lower === 'status') {
        const total = status?.totalEntries ?? allEntries.length;
        const relayState = status?.discordConfigured ? 'ONLINE' : 'STANDBY';
        appendLine(
          'out',
          `ARCHIVE STATUS: ${total} FILES INDEXED · CLEARANCE: ${getClearanceName(clearanceRef.current).toUpperCase()} · RELAY: ${relayState}`
        );
        return;
      }

      if (lower === 'ls') {
        const targetCat = arg || (categoryFilterRef.current === 'ALL' ? '' : categoryFilterRef.current);
        const subHubSet = new Set(status?.subHubIds ?? []);
        const list = allEntries.filter((e) => {
          if (subHubSet.has(e.id) || (e.isHub && e.parentHubId && e.parentHubId !== 'Ouroboros Database')) {
            return false;
          }
          if (!targetCat) return true;
          if (isOfflineDossier(e)) return false;
          return e.category.toLowerCase() === targetCat.toLowerCase();
        });
        if (list.length === 0) {
          appendLine('out', targetCat ? `NO FILES IN CATEGORY "${targetCat}".` : 'ARCHIVE EMPTY.');
          return;
        }
        const preview = list
          .slice(0, 12)
          .map((e) => {
            const sym = e.locked
              ? '⊘'
              : e.classification && e.classification.length > 1
                ? `${e.classification} ${e.status || '0S'}`
                : e.status || '0S';
            return `  [${e.id}] ${sym} ${e.title} (${e.category} · ${getClearanceName(e.clearance)})`;
          })
          .join('\n');
        const extra = list.length > 12 ? `\n  ... AND ${list.length - 12} MORE FILES.` : '';
        appendLine('out', `LISTING ${list.length} ${list.length === 1 ? 'FILE' : 'FILES'}:\n${preview}${extra}`);
        return;
      }

      if (lower === 'search') {
        setSearchQuery(arg);
        const list = await fetchEntriesApi({ clearance: clearanceRef.current, q: arg });
        if (list) {
          if (list.length === 0) {
            appendLine('out', `NO ENTRIES MATCHING "${arg}".`);
          } else {
            const formatted = list
              .slice(0, 8)
              .map((e) => {
                const sym = e.locked
                  ? '⊘'
                  : e.classification && e.classification.length > 1
                    ? `${e.classification} ${e.status || '0S'}`
                    : e.status || '0S';
                return `  [${e.id}] ${sym} ${e.title} (${e.category} · ${getClearanceName(e.clearance)})`;
              })
              .join('\n');
            appendLine('out', `FOUND ${list.length} ${list.length === 1 ? 'ENTRY' : 'ENTRIES'}:\n${formatted}`);
          }
        }
        return;
      }

      if (lower === 'open') {
        if (!arg) {
          appendLine('warn', 'USAGE: open <id|title>');
          return;
        }
        await openEntry(arg);
        return;
      }

      if (lower === 'cat') {
        if (!arg) {
          appendLine('warn', 'USAGE: cat <id|title>');
          return;
        }
        const e = await fetchEntryApi(arg, clearanceRef.current);
        if (!e) {
          appendLine('warn', `FILE NOT ARCHIVED: "${arg}".`);
          return;
        }
        if (e.locked) {
          appendLine(
            'warn',
            `ACCESS DENIED [${e.id}] ${e.title} — REQUIRES ${getClearanceName(e.clearance).toUpperCase()} CLEARANCE.`
          );
          return;
        }
        appendLine('out', `[${e.id}] ${e.title} (${e.category})\n${e.summary}`);
        return;
      }

      if (lower === 'auth') {
        const parsed = parseClearanceInput(arg);
        if (!parsed) {
          appendLine(
            'warn',
            'INVALID CLEARANCE. USE: Administrator, Inner Ouroboros, Outer Ouroboros, Member, or Visitor.'
          );
          return;
        }
        setClearance(parsed);
        return;
      }

      if (lower === 'stop') {
        if (arg.toLowerCase() === 'video') {
          setActiveVideo(null);
          appendLine('out', 'OPTICAL VIEWPORT CLEARED.');
        } else if (arg.toLowerCase() === 'audio') {
          stopAudio();
        } else {
          appendLine('warn', 'USAGE: stop video | stop audio');
        }
        return;
      }

      if (lower === 'play') {
        const [kind, ...idParts] = rest;
        const target = idParts.join(' ').trim();
        const kindLow = (kind ?? '').toLowerCase();
        if (!kindLow || !target || (kindLow !== 'video' && kindLow !== 'audio' && kindLow !== 'url')) {
          appendLine('warn', 'USAGE: play video <dossier-id|url> | play audio <dossier-id> | play url <https://...>');
          return;
        }

        if (kindLow === 'video' && /^https?:\/\//i.test(target)) {
          const parsed = parseOpticalSource(target, { autoplay: true });
          if (!parsed) {
            appendLine('warn', 'INVALID MEDIA URL. USE A YOUTUBE, SOUNDCLOUD, OR HTTPS LINK.');
            return;
          }
          mountVideo({
            id: `OPTICAL-${Date.now()}`,
            type: 'video',
            title:
              parsed.kind === 'youtube'
                ? parsed.isPlaylist
                  ? `YouTube Playlist (${parsed.videoId})`
                  : `YouTube Visual (${parsed.videoId})`
                : parsed.kind === 'soundcloud'
                  ? parsed.isPlaylist
                    ? 'SoundCloud Playlist'
                    : 'SoundCloud Track'
                  : 'External Optical Feed',
            url: parsed.kind === 'direct' ? parsed.src : parsed.externalUrl,
            mimeType:
              parsed.kind === 'youtube'
                ? 'video/x-youtube'
                : parsed.kind === 'soundcloud'
                  ? 'audio/x-soundcloud'
                  : 'video/mp4',
          });
          return;
        }

        if (kindLow === 'url') {
          const parsed = parseAudioSource(target);
          if (!parsed) {
            appendLine('warn', 'INVALID URL. USE A YOUTUBE, SOUNDCLOUD, OR HTTPS AUDIO LINK.');
            return;
          }
          queueAudio(
            {
              id: `STREAM-${Date.now()}`,
              type: 'audio',
              title:
                parsed.kind === 'youtube'
                  ? `YouTube Stream (${parsed.videoId})`
                  : parsed.kind === 'soundcloud'
                    ? 'SoundCloud Track'
                    : 'External Audio Stream',
              url: parsed.kind === 'direct' ? parsed.src : parsed.externalUrl,
              mimeType:
                parsed.kind === 'youtube'
                  ? 'audio/x-youtube'
                  : parsed.kind === 'soundcloud'
                    ? 'audio/x-soundcloud'
                    : 'audio/mpeg',
            },
            true
          );
          return;
        }

        const targetLow = target.toLowerCase();
        const candidates = activeEntryRef.current
          ? [activeEntryRef.current, ...allEntries]
          : allEntries;

        const isOpticalEmbed = (url: string) => {
          const k = parseOpticalSource(url, { autoplay: true })?.kind;
          return k === 'youtube' || k === 'soundcloud';
        };

        let media: MediaAttachment | undefined;
        const matchEntry = candidates.find(
          (e) => e.id.toLowerCase() === targetLow || e.title.toLowerCase() === targetLow
        );
        if (matchEntry) {
          media = matchEntry.media.find((m) => m.type === kindLow);
          if (!media && kindLow === 'video') {
            media = matchEntry.media.find((m) => isOpticalEmbed(m.url));
          }
        }
        if (!media) {
          for (const e of candidates) {
            const foundMedia = e.media.find(
              (m) =>
                (m.type === kindLow || (kindLow === 'video' && isOpticalEmbed(m.url))) &&
                (m.id.toLowerCase() === targetLow || m.title.toLowerCase() === targetLow)
            );
            if (foundMedia) {
              media = foundMedia;
              break;
            }
          }
        }

        if (!media) {
          appendLine('warn', `NO ${kindLow.toUpperCase()} STREAM FOUND FOR "${target}".`);
          return;
        }
        if (kindLow === 'video') {
          const opticalKind = parseOpticalSource(media.url)?.kind;
          mountVideo({
            ...media,
            type: 'video',
            mimeType:
              opticalKind === 'youtube'
                ? 'video/x-youtube'
                : opticalKind === 'soundcloud'
                  ? 'audio/x-soundcloud'
                  : media.mimeType,
          });
        } else {
          queueAudio(media, true);
        }
        return;
      }

      if (lower === 'sync' && (arg.toLowerCase() === 'relay' || arg.toLowerCase() === 'discord')) {
        try {
          const data = await triggerArchiveRelay();
          if (data.ok) {
            appendLine('out', `ARCHIVE RELAY SYNC COMPLETE: ${data.imported ?? 0} ${(data.imported ?? 0) === 1 ? 'TRANSMISSION' : 'TRANSMISSIONS'}.`);
            await refreshEntries();
          } else if (data.error === 'STATIC_NODE_READONLY') {
            appendLine('warn', 'CLOUD SNAPSHOT NODE — LIVE RELAY REQUIRES AN ACTIVE SERVER NODE.');
          } else if (data.error === 'DISCORD_NOT_CONFIGURED') {
            appendLine('warn', 'ARCHIVE RELAY NOT CONFIGURED. UPLOAD A RELAY LOG EXPORT VIA INGEST.');
          } else {
            appendLine('warn', 'ARCHIVE RELAY SYNC FAILED.');
          }
        } catch {
          appendLine('warn', 'ARCHIVE RELAY SYNC UNREACHABLE.');
        }
        return;
      }

      appendLine('warn', `UNKNOWN COMMAND: "${cmd}". TYPE "help".`);
    },
    [
      allEntries,
      appendLine,
      mountVideo,
      openEntry,
      queueAudio,
      refreshEntries,
      setClearance,
      setSearchQuery,
      status,
      stopAudio,
    ]
  );

  const activeAudio = activeAudioIndex >= 0 ? audioQueue[activeAudioIndex] ?? null : null;

  // Keep Optical Feed sidebar synchronized whenever the active queue track changes
  useEffect(() => {
    if (!activeAudio) {
      if (syncedAudioVideoIdRef.current) {
        const syncedId = syncedAudioVideoIdRef.current;
        syncedAudioVideoIdRef.current = null;
        setActiveVideo((curr) => (curr?.id === syncedId ? null : curr));
      }
      return;
    }

    const opticalKind = parseOpticalSource(activeAudio.url)?.kind;
    if (opticalKind === 'youtube' || opticalKind === 'soundcloud') {
      syncedAudioVideoIdRef.current = activeAudio.id;
      setActiveVideo({
        ...activeAudio,
        type: 'video',
        mimeType: opticalKind === 'soundcloud' ? 'audio/x-soundcloud' : 'video/x-youtube',
      });
      setVideoCollapsed(false);
      return;
    }

    if (syncedAudioVideoIdRef.current) {
      const syncedId = syncedAudioVideoIdRef.current;
      syncedAudioVideoIdRef.current = null;
      setActiveVideo((curr) => (curr?.id === syncedId ? null : curr));
    }
  }, [activeAudio]);

  return (
    <MediaHudContext.Provider
      value={{
        entries,
        allEntries,
        activeEntry,
        status,
        clearance,
        setClearance,
        searchQuery,
        setSearchQuery,
        categoryFilter,
        setCategoryFilter,
        selectCategoryChip,
        timelineFilter,
        selectTimelineChip,
        subHubFilter,
        selectSubHubChip,
        openEntry,
        resolveEntry,
        refreshEntries,
        canGoBack,
        canGoForward,
        goBack,
        goForward,
        breadcrumbs,
        pendingSection,
        clearPendingSection,
        requestSectionScroll,
        railCollapsed,
        setRailCollapsed,
        toggleRail,
        videoCollapsed,
        setVideoCollapsed,
        toggleVideo,
        shellCollapsed,
        setShellCollapsed,
        toggleShell,
        activeVideo,
        mountVideo,
        audioQueue,
        activeAudioIndex,
        activeAudio,
        queueAudio,
        setActiveAudioIndex,
        stopAudio,
        clearAudioQueue,
        terminalLines,
        runCommand,
        scanlines,
        setScanlines,
        sfxEnabled,
        setSfxEnabled,
        playUiTone,
        ingestOpen,
        setIngestOpen,
      }}
    >
      {children}
    </MediaHudContext.Provider>
  );
}

export function useMediaHud(): MediaHudContextValue {
  const ctx = useContext(MediaHudContext);
  if (!ctx) throw new Error('useMediaHud must be used inside MediaHudProvider');
  return ctx;
}
