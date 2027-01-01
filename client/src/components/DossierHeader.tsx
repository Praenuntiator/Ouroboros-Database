import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Film,
  Headphones,
  Lock,
  Shield,
} from 'lucide-react';
import type { BreadcrumbItem } from '../context/MediaHudContext';
import { getClearanceName, type DossierEntry, type MediaAttachment } from '../types/clearance';

interface DossierHeaderProps {
  entry: DossierEntry;
  allEntries?: DossierEntry[];
  canGoBack: boolean;
  canGoForward: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  breadcrumbs: BreadcrumbItem[];
  onOpenEntry: (idOrTitle: string) => void;
  onMountVideo: (media: MediaAttachment) => void;
  onQueueAudio: (media: MediaAttachment, playNow?: boolean) => void;
}

interface MetaPair {
  label: string;
  value: string;
  symbolLink?: boolean;
  entryLinkId?: string;
}

function formatOriginNode(originOrg?: string, authorNode?: string): string {
  const cleanOrg = (originOrg ?? '').trim();
  const cleanNode = (authorNode ?? '').trim();
  const org = cleanOrg && !/^(none|unknown)$/i.test(cleanOrg) ? cleanOrg : '';
  const node = cleanNode && !/^(none|unknown)$/i.test(cleanNode) ? cleanNode : '';

  if (!org) return node || 'Ouroboros Database';
  if (!node) return org;

  const ol = org.toLowerCase();
  const nl = node.toLowerCase();
  if (ol === nl) return org;
  if (nl === 'ouroboros database') return org;
  if (ol.includes(nl)) return org;
  if (nl.includes(ol)) return node;

  const shareRoot = (a: string, b: string): boolean => {
    const wordsA = new Set(a.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && !['the', 'and', 'archive', 'node', 'registry', 'bureau', 'branch'].includes(w)));
    const wordsB = b.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && !['the', 'and', 'archive', 'node', 'registry', 'bureau', 'branch'].includes(w));
    return wordsB.some((w) => wordsA.has(w));
  };

  if (shareRoot(ol, nl)) {
    return org.length >= node.length ? org : node;
  }

  return `${org} · ${node}`;
}

export function DossierHeader({
  entry,
  allEntries = [],
  canGoBack,
  canGoForward,
  onGoBack,
  onGoForward,
  breadcrumbs,
  onOpenEntry,
  onMountVideo,
  onQueueAudio,
}: DossierHeaderProps) {
  const isOffline = entry.id === 'Ouroboros Database' || entry.title === 'OFFLINE';
  const isSubHub = Boolean(entry.isHub && entry.parentHubId && entry.parentHubId !== 'Ouroboros Database');
  const parentHub =
    entry.parentHubId && entry.parentHubId !== 'Ouroboros Database'
      ? allEntries.find((e) => e.id === entry.parentHubId) ?? null
      : null;
  const clearanceLabel = getClearanceName(entry.clearance).toUpperCase();
  const displayId = isOffline ? 'Ouroboros Database' : entry.id;
  const timestamp = entry.timestamp && entry.timestamp.trim() ? entry.timestamp : '[REDACTED]';

  const metaRows: MetaPair[] = [];
  if (!isOffline) {
    if (entry.locked) {
      metaRows.push(
        { label: 'RECORD ID', value: displayId },
        { label: 'CLASSIFICATION', value: '⊘', symbolLink: true },
        { label: 'CLEARANCE', value: clearanceLabel },
        { label: 'STATUS', value: '⊘', symbolLink: true },
        { label: 'CATEGORY', value: entry.category },
        { label: 'ORIGIN NODE', value: '[REDACTED]' },
        { label: 'UPDATED', value: timestamp }
      );
    } else {
      const originVal = formatOriginNode(entry.originOrganization, entry.authorNode);

      metaRows.push(
        { label: 'RECORD ID', value: displayId },
        {
          label: 'CLASSIFICATION',
          value: entry.classification || '◌',
          symbolLink: true,
        },
        { label: 'CLEARANCE', value: clearanceLabel },
        {
          label: 'STATUS',
          value: entry.status || '0S',
          symbolLink: true,
        },
        { label: 'CATEGORY', value: entry.category },
        { label: 'ORIGIN NODE', value: originVal },
        { label: 'UPDATED', value: timestamp }
      );

      if (parentHub) {
        metaRows.push({ label: 'PARENT HUB', value: parentHub.title, entryLinkId: parentHub.id });
      }
      if (entry.timeline && entry.timeline.trim()) {
        metaRows.push({ label: 'TIMELINE', value: entry.timeline.trim() });
      }
      if (entry.affiliations && entry.affiliations.length > 0) {
        metaRows.push({ label: 'AFFILIATIONS', value: entry.affiliations.join(' · ') });
      }
      if (
        entry.category !== 'Locations' &&
        entry.knownLocations &&
        entry.knownLocations.length > 0
      ) {
        metaRows.push({ label: 'KNOWN LOCATIONS', value: entry.knownLocations.join(' · ') });
      }
      if (
        (entry.category === 'Entities' || entry.category === 'Locations') &&
        entry.aliases &&
        entry.aliases.length > 0
      ) {
        metaRows.push({ label: 'ALIASES', value: entry.aliases.join(' · ') });
      }
    }
  }

  // Pair metadata rows into two-column desktop layout rows for compact government-DB density
  const pairedRows: Array<[MetaPair, MetaPair | null]> = [];
  for (let i = 0; i < metaRows.length; i += 2) {
    pairedRows.push([metaRows[i], metaRows[i + 1] ?? null]);
  }

  const playableMedia = !entry.locked
    ? entry.media.filter((m) => m.type === 'video' || m.type === 'audio')
    : [];

  return (
    <section className="dossier-header" aria-label="Dossier metadata header">
      <div className="dossier-class-banner">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <Shield size={11} />
          <span>
            {isOffline
              ? 'OUROBOROS DATABASE // ARCHIVE TERMINAL'
              : isSubHub
                ? `OUROBOROS DATABASE // ${entry.category.toUpperCase()} SUB-HUB`
                : entry.isHub
                  ? `OUROBOROS DATABASE // ${entry.category.toUpperCase()} HUB`
                  : `OUROBOROS DATABASE // ${entry.category.toUpperCase()} RECORD`}
          </span>
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--accent)' }}>
          {entry.locked && <Lock size={11} />}
          <span>{clearanceLabel}</span>
        </span>
      </div>

      <div className="dossier-nav-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="hud-btn"
            aria-label="Back"
            title="Previous dossier"
            disabled={!canGoBack}
            onClick={onGoBack}
          >
            <ChevronLeft size={12} />
            <span>BACK</span>
          </button>
          <button
            type="button"
            className="hud-btn"
            aria-label="Forward"
            title="Next dossier"
            disabled={!canGoForward}
            onClick={onGoForward}
          >
            <span>FWD</span>
            <ChevronRight size={12} />
          </button>
          {!isOffline && (
            <button
              type="button"
              className="hud-btn"
              onClick={() => onOpenEntry('OFFLINE')}
              title="Return to OFFLINE root index"
            >
              <ArrowLeft size={11} />
              <span>OFFLINE</span>
            </button>
          )}
        </div>

        <div className="dossier-breadcrumbs" aria-label="Archive breadcrumb trail">
          {breadcrumbs.map((crumb, idx) => (
            <span key={`${crumb.id}-${idx}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              {idx > 0 && <span aria-hidden="true">/</span>}
              {crumb.current ? (
                <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{crumb.label}</span>
              ) : (
                <button
                  type="button"
                  className="dossier-crumb-btn"
                  onClick={() => onOpenEntry(crumb.id)}
                >
                  {crumb.label}
                </button>
              )}
            </span>
          ))}
        </div>
      </div>

      <div className="dossier-title-block">
        <h1 className="dossier-h1 mono-glyph">{entry.title}</h1>
        {pairedRows.length === 0 && (
          <div className="dossier-subtitle-row">
            <span className="mono-glyph">{displayId}</span>
            <span>·</span>
            <span>{entry.category}</span>
            <span>·</span>
            <span>NODE: {entry.authorNode || 'Ouroboros Database'}</span>
            <span>·</span>
            <span>UPDATED: {timestamp}</span>
          </div>
        )}

        {playableMedia.length > 0 && (
          <div style={{ display: 'flex', gap: '8px', marginTop: '10px', flexWrap: 'wrap' }}>
            {playableMedia
              .filter((m) => m.type === 'video')
              .map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onMountVideo(m)}
                  className="hud-btn hud-btn--active"
                >
                  <Film size={12} />
                  <span>MOUNT VIDEO: {m.title}</span>
                </button>
              ))}
            {(() => {
              const audioTracks = playableMedia.filter((m) => m.type === 'audio');
              if (audioTracks.length === 1) {
                const track = audioTracks[0];
                return (
                  <button
                    key={track.id}
                    type="button"
                    onClick={() => onQueueAudio(track, true)}
                    className="hud-btn hud-btn--active"
                  >
                    <Headphones size={12} />
                    <span>PLAY AUDIO: {track.title}</span>
                  </button>
                );
              }
              if (audioTracks.length > 1) {
                return (
                  <button
                    type="button"
                    onClick={() => {
                      document
                        .getElementById('attached-audio')
                        ?.scrollIntoView({ behavior: 'auto', block: 'start' });
                    }}
                    className="hud-btn hud-btn--active"
                  >
                    <Headphones size={12} />
                    <span>AUDIO ({audioTracks.length})</span>
                  </button>
                );
              }
              return null;
            })()}
          </div>
        )}
      </div>

      {pairedRows.length > 0 && (
        <div className="dossier-meta-table-wrap">
          <table className="dossier-meta-table">
            <tbody>
              {pairedRows.map(([left, right], idx) => (
                <tr key={`${left.label}-${idx}`}>
                  <th scope="row">{left.label}</th>
                  <td colSpan={right ? 1 : 3}>
                    {left.symbolLink ? (
                      <button
                        type="button"
                        className="meta-symbol-btn"
                        title="Open Symbol Key"
                        aria-label={`${left.label} ${left.value} — open Symbol Key`}
                        onClick={() => onOpenEntry('Symbol Key')}
                      >
                        {left.value}
                      </button>
                    ) : left.entryLinkId ? (
                      <button
                        type="button"
                        className="term-inline-link mono-glyph"
                        onClick={() => onOpenEntry(left.entryLinkId!)}
                      >
                        {left.value}
                      </button>
                    ) : left.label === 'RECORD ID' ? (
                      <span className="mono-glyph">{left.value}</span>
                    ) : (
                      left.value
                    )}
                  </td>
                  {right && (
                    <>
                      <th scope="row">{right.label}</th>
                      <td>
                        {right.symbolLink ? (
                          <button
                            type="button"
                            className="meta-symbol-btn"
                            title="Open Symbol Key"
                            aria-label={`${right.label} ${right.value} — open Symbol Key`}
                            onClick={() => onOpenEntry('Symbol Key')}
                          >
                            {right.value}
                          </button>
                        ) : right.entryLinkId ? (
                          <button
                            type="button"
                            className="term-inline-link mono-glyph"
                            onClick={() => onOpenEntry(right.entryLinkId!)}
                          >
                            {right.value}
                          </button>
                        ) : (
                          right.value
                        )}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
