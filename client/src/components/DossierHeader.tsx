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
}

function safeStringValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  if (typeof val === 'boolean') return val ? 'YES' : 'NO';
  return '';
}

export function DossierHeader({
  entry,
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
      const originVal =
        entry.originOrganization &&
        entry.originOrganization.toLowerCase() !== entry.authorNode.toLowerCase()
          ? `${entry.originOrganization} · ${entry.authorNode}`
          : entry.originOrganization || entry.authorNode || 'Ouroboros Database';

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

      if (entry.timeline && entry.timeline.trim()) {
        metaRows.push({ label: 'TIMELINE', value: entry.timeline.trim() });
      }
      if (entry.affiliations && entry.affiliations.length > 0) {
        metaRows.push({ label: 'AFFILIATIONS', value: entry.affiliations.join(' · ') });
      }
      if (entry.knownLocations && entry.knownLocations.length > 0) {
        metaRows.push({ label: 'KNOWN LOCATIONS', value: entry.knownLocations.join(' · ') });
      }
      if (entry.aliases && entry.aliases.length > 0) {
        metaRows.push({ label: 'ALIASES', value: entry.aliases.join(' · ') });
      }
      if (entry.metadata && typeof entry.metadata === 'object') {
        const seenLabels = new Set(metaRows.map((row) => row.label.trim().toUpperCase()));
        for (const [k, rawVal] of Object.entries(entry.metadata)) {
          const label = k.replace(/_/g, ' ').trim().toUpperCase();
          const val = safeStringValue(rawVal);
          if (label && val && !seenLabels.has(label)) {
            seenLabels.add(label);
            metaRows.push({ label, value: val });
          }
        }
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
        <h1 className="dossier-h1">{entry.title}</h1>
        <div className="dossier-subtitle-row">
          <span>{displayId}</span>
          <span>·</span>
          <span>{entry.category}</span>
          <span>·</span>
          <span>NODE: {entry.authorNode || 'Ouroboros Database'}</span>
          <span>·</span>
          <span>UPDATED: {timestamp}</span>
        </div>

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
                    <span>AUDIO ARCHIVE ({audioTracks.length})</span>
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
