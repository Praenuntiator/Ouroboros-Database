import { Film, Headphones, Lock, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react';
import { useMediaHud } from '../context/MediaHudContext';
import {
  getClearanceName,
  OUROBOROS_CATEGORIES,
  type CategoryFilter,
} from '../types/clearance';

const CATEGORY_OPTIONS: CategoryFilter[] = ['ALL', ...OUROBOROS_CATEGORIES];

function cleanSnippet(raw: string): string {
  return raw
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\*\*\*|\*\*|\*|~~|`/g, '')
    .trim();
}

function searchMatchScore(title: string, id: string, qLower: string): number {
  const t = title.trim().toLowerCase();
  const i = id.trim().toLowerCase();
  if (t === qLower || i === qLower) return 0;
  if (t.startsWith(qLower) || i.startsWith(qLower)) return 1;
  if (t.includes(qLower) || i.includes(qLower)) return 2;
  return 3;
}

export function ArchiveIndexRail() {
  const {
    entries,
    allEntries,
    activeEntry,
    status,
    openEntry,
    searchQuery,
    setSearchQuery,
    categoryFilter,
    selectCategoryChip,
    subHubFilter,
    selectSubHubChip,
    railCollapsed,
    toggleRail,
  } = useMediaHud();

  const subHubIdSet = new Set<string>(status?.subHubIds ?? []);
  for (const e of allEntries) {
    if (e.isHub && e.parentHubId && e.parentHubId !== 'Ouroboros Database') {
      subHubIdSet.add(e.id);
    }
  }

  const activeCategoryHub =
    categoryFilter !== 'ALL'
      ? allEntries.find(
          (e) =>
            e.isHub &&
            e.category === categoryFilter &&
            e.title.toLowerCase() === categoryFilter.toLowerCase()
        ) ?? null
      : null;

  const subHubs = activeCategoryHub
    ? allEntries.filter(
        (e) =>
          subHubIdSet.has(e.id) &&
          e.parentHubId === activeCategoryHub.id &&
          e.id !== activeCategoryHub.id
      )
    : [];

  const matchesSubHub = (entryId: string, hubId: string): boolean => {
    const byId = new Map(allEntries.map((e) => [e.id, e]));
    let curr: string | undefined = entryId;
    const seen = new Set<string>();
    while (curr && !seen.has(curr)) {
      if (curr === hubId) return true;
      seen.add(curr);
      curr = byId.get(curr)?.parentHubId;
    }
    return false;
  };

  // Never display sub-hubs inside the index list or search results;
  // they are navigated exclusively via their parent hubs and SUB-HUB chips.
  const baseEntries = entries.filter((e) => {
    if (subHubIdSet.has(e.id)) return false;
    if (categoryFilter === 'Incidents' && (e.id === 'Ouroboros Database' || e.title === 'OFFLINE')) {
      return false;
    }
    return true;
  });

  const filteredEntries =
    subHubFilter && subHubs.some((s) => s.id === subHubFilter)
      ? baseEntries.filter((e) => matchesSubHub(e.id, subHubFilter))
      : baseEntries;

  const qLower = searchQuery.trim().toLowerCase();
  const visibleEntries = qLower
    ? [...filteredEntries].sort(
        (a, b) =>
          searchMatchScore(a.title, a.id, qLower) - searchMatchScore(b.title, b.id, qLower)
      )
    : filteredEntries;

  if (railCollapsed) {
    return (
      <aside className="archive-rail archive-rail--collapsed" aria-label="Archive index">
        <button
          type="button"
          className="hud-icon-btn"
          onClick={toggleRail}
          aria-label="Expand archive index"
          title="Expand archive index"
        >
          <PanelLeftOpen size={13} />
        </button>
        <span className="pane-vertical-label">ARCHIVE INDEX</span>
      </aside>
    );
  }

  return (
    <aside className="archive-rail" aria-label="Archive index">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '7px 10px',
          borderBottom: '1px solid var(--border-subtle)',
          fontSize: '10px',
          color: 'var(--text-secondary)',
          letterSpacing: '0.1em',
          flexShrink: 0,
        }}
      >
        <span>ARCHIVE INDEX ({visibleEntries.length})</span>
        <button
          type="button"
          className="hud-icon-btn"
          onClick={toggleRail}
          aria-label="Collapse archive index"
          title="Collapse archive index"
          style={{ padding: '2px 5px' }}
        >
          <PanelLeftClose size={12} />
        </button>
      </div>

      <div style={{ padding: '9px 10px', borderBottom: '1px solid var(--border-subtle)', flexShrink: 0 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            background: 'var(--bg-root)',
            border: '1px solid var(--border-strong)',
            padding: '5px 8px',
          }}
        >
          <Search size={12} color="var(--text-muted)" />
          <input
            type="text"
            aria-label="Search archive"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="SEARCH ARCHIVE..."
            style={{
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: 'var(--text-primary)',
              fontSize: '11px',
              width: '100%',
              minWidth: 0,
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search query"
              title="Clear search"
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--text-muted)',
                cursor: 'pointer',
                padding: 0,
                display: 'inline-flex',
              }}
            >
              <X size={11} />
            </button>
          )}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '8px' }}>
          {CATEGORY_OPTIONS.map((cat) => {
            const active = categoryFilter === cat;
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={active}
                data-active={active ? 'true' : 'false'}
                onClick={() => selectCategoryChip(cat)}
                style={{
                  background: active ? 'var(--text-primary)' : 'var(--bg-elevated)',
                  color: active ? 'var(--bg-root)' : 'var(--text-secondary)',
                  border: active
                    ? '1px solid var(--accent)'
                    : '1px solid var(--border-subtle)',
                  padding: '2px 6px',
                  fontSize: '10px',
                  fontWeight: active ? 700 : 500,
                  cursor: 'pointer',
                }}
              >
                {cat === 'ALL' ? 'All Files' : cat}
              </button>
            );
          })}
        </div>

        {subHubs.length > 0 && (
          <div
            aria-label={`${categoryFilter} sub-hubs`}
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '4px',
              marginTop: '6px',
              paddingLeft: '8px',
              borderLeft: '1px solid var(--border-strong)',
            }}
          >
            <span style={{ fontSize: '9px', color: 'var(--text-muted)', letterSpacing: '0.06em' }}>
              SUB-HUB:
            </span>
            <button
              type="button"
              aria-pressed={!subHubFilter}
              data-active={!subHubFilter ? 'true' : 'false'}
              onClick={() => selectSubHubChip(null)}
              style={{
                background: !subHubFilter ? 'var(--text-primary)' : 'var(--bg-root)',
                color: !subHubFilter ? 'var(--bg-root)' : 'var(--text-secondary)',
                border: !subHubFilter
                  ? '1px solid var(--accent)'
                  : '1px solid var(--border-subtle)',
                padding: '1px 5px',
                fontSize: '9px',
                fontWeight: !subHubFilter ? 700 : 500,
                cursor: 'pointer',
              }}
            >
              All {categoryFilter}
            </button>
            {subHubs.map((sh) => {
              const active = subHubFilter === sh.id;
              return (
                <button
                  key={sh.id}
                  type="button"
                  aria-pressed={active}
                  data-active={active ? 'true' : 'false'}
                  onClick={() => {
                    selectSubHubChip(sh.id);
                    void openEntry(sh.id);
                  }}
                  style={{
                    background: active ? 'var(--text-primary)' : 'var(--bg-root)',
                    color: active ? 'var(--bg-root)' : 'var(--text-secondary)',
                    border: active
                      ? '1px solid var(--accent)'
                      : '1px solid var(--border-subtle)',
                    padding: '1px 5px',
                    fontSize: '9px',
                    fontWeight: active ? 700 : 500,
                    cursor: 'pointer',
                  }}
                >
                  {sh.title}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '6px', minHeight: 0 }}>
        {visibleEntries.length === 0 ? (
          <div style={{ padding: '16px 10px', color: 'var(--text-muted)', fontSize: '11px' }}>
            NO MATCHING FILES.
          </div>
        ) : (
          visibleEntries.map((entry) => {
            const selected = activeEntry?.id === entry.id;
            const hasVideo = entry.media.some((m) => m.type === 'video');
            const hasAudio = entry.media.some((m) => m.type === 'audio');
            const clearanceName = getClearanceName(entry.clearance).toUpperCase();
            const snippet = entry.locked
              ? `[CLEARANCE RESTRICTED — ${clearanceName} REQUIRED]`
              : cleanSnippet(entry.summary || '');

            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => void openEntry(entry.id)}
                className={`rail-entry-btn${selected ? ' rail-entry-btn--selected' : ''}`}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '6px',
                  }}
                >
                  <span
                    style={{
                      color: entry.locked ? 'var(--text-secondary)' : 'var(--accent)',
                      fontSize: '12px',
                      fontWeight: selected ? 700 : 500,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <span className="mono-glyph">{entry.title}</span>
                  </span>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '3px',
                      flexShrink: 0,
                      fontSize: '8px',
                      color: 'var(--text-secondary)',
                      border: '1px solid var(--border-subtle)',
                      padding: '1px 4px',
                      letterSpacing: '0.03em',
                      whiteSpace: 'nowrap',
                    }}
                    title={`Clearance: ${getClearanceName(entry.clearance)}`}
                  >
                    {entry.locked && <Lock size={9} />}
                    <span>{clearanceName}</span>
                  </span>
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '6px',
                    marginTop: '3px',
                    fontSize: '10px',
                    color: 'var(--text-muted)',
                  }}
                >
                  <span
                    style={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <span className="mono-glyph">{entry.id}</span> ·{' '}
                    <span className="rail-symbol-code" title={entry.locked ? 'Access restricted' : 'Symbol Key notation'}>
                      {entry.locked
                        ? '⊘'
                        : entry.classification && entry.classification.length > 1
                          ? `${entry.classification} ${entry.status || '0S'}`
                          : entry.status || '0S'}
                    </span>
                  </span>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      flexShrink: 0,
                    }}
                  >
                    {hasVideo && <Film size={10} />}
                    {hasAudio && <Headphones size={10} />}
                    <span>{entry.category}</span>
                  </span>
                </div>

                {snippet && <div className="rail-entry-snippet">{snippet}</div>}
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
