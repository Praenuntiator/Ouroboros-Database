import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, Film, Headphones, ListPlus, Play } from 'lucide-react';
import type { MediaAttachment } from '../types/clearance';
import { getAudioBadgeLabel, parseAudioSource } from '../utils/audioEmbed';

interface DossierAudioPanelProps {
  entryId: string;
  tracks: MediaAttachment[];
  activeAudio: MediaAttachment | null;
  onQueueAudio: (media: MediaAttachment, playNow?: boolean) => void;
  onStopAudio: () => void;
  onMountVideo: (media: MediaAttachment) => void;
}

export function DossierAudioPanel({
  entryId,
  tracks,
  activeAudio,
  onQueueAudio,
  onStopAudio,
  onMountVideo,
}: DossierAudioPanelProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Reset inline preview state when navigating to a different dossier
  useEffect(() => {
    setExpandedId(null);
  }, [entryId]);

  if (tracks.length === 0) return null;

  const handleQueueAll = () => {
    tracks.forEach((track, idx) => {
      onQueueAudio(track, idx === 0);
    });
    setExpandedId(null);
  };

  const handlePlayInDeck = (track: MediaAttachment) => {
    setExpandedId(null);
    onQueueAudio(track, true);
  };

  const handleMountOptical = (track: MediaAttachment) => {
    setExpandedId(null);
    if (activeAudio && (activeAudio.id === track.id || activeAudio.url === track.url)) {
      onStopAudio();
    }
    const kind = parseAudioSource(track.url)?.kind;
    onMountVideo({
      ...track,
      type: 'video',
      mimeType: kind === 'soundcloud' ? 'audio/x-soundcloud' : 'video/x-youtube',
    });
  };

  const handleToggleInline = (track: MediaAttachment) => {
    setExpandedId((prev) => {
      if (prev === track.id) return null;
      if (activeAudio) onStopAudio();
      return track.id;
    });
  };

  return (
    <section
      id="attached-audio"
      className="dossier-audio-section"
      aria-label="Attached audio archive"
    >
      <h2 className="term-section-box">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
          <Headphones size={12} />
          <span>ATTACHED AUDIO ARCHIVE</span>
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
          {tracks.length > 1 && (
            <button
              type="button"
              className="hud-btn"
              onClick={handleQueueAll}
              style={{ padding: '2px 7px', fontSize: '9px' }}
              title="Queue all tracks from this record into the audio deck"
            >
              <ListPlus size={10} />
              <span>QUEUE ALL</span>
            </button>
          )}
          <span className="term-badge">
            {tracks.length} {tracks.length === 1 ? 'TRACK' : 'TRACKS'}
          </span>
        </span>
      </h2>

      <div className="dossier-audio-list">
        {tracks.map((track, idx) => {
          const parsed = parseAudioSource(track.url, { autoplay: false });
          const badge = getAudioBadgeLabel(track.url);
          const isActiveInDeck = activeAudio?.id === track.id;
          const isExpanded = expandedId === track.id;
          const isEmbed = parsed?.kind === 'youtube' || parsed?.kind === 'soundcloud';
          const inlineHeight =
            parsed?.kind === 'youtube'
              ? 240
              : parsed?.kind === 'soundcloud' && parsed.isPlaylist
                ? 260
                : 132;

          return (
            <div
              key={track.id}
              className={`dossier-audio-item${isActiveInDeck ? ' dossier-audio-item--active' : ''}`}
            >
              <div className="dossier-audio-row">
                <div className="dossier-audio-meta">
                  <span className="dossier-audio-index">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <span className="term-badge">{badge}</span>
                  <span className="dossier-audio-title">{track.title}</span>
                  {isActiveInDeck && <span className="term-badge">ACTIVE</span>}
                </div>

                <div className="dossier-audio-actions">
                  <button
                    type="button"
                    className={`hud-btn${isActiveInDeck ? ' hud-btn--active' : ''}`}
                    onClick={() => handlePlayInDeck(track)}
                    title="Play in persistent bottom audio deck"
                  >
                    <Play size={10} />
                    <span>PLAY</span>
                  </button>
                  {isEmbed && (
                    <button
                      type="button"
                      className="hud-btn"
                      onClick={() => handleMountOptical(track)}
                      title={
                        parsed?.kind === 'soundcloud'
                          ? 'Mount SoundCloud embed into the Optical Feed'
                          : 'Mount YouTube visual embed into the Optical Feed'
                      }
                    >
                      <Film size={10} />
                      <span>OPTICAL</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="hud-btn"
                    onClick={() => onQueueAudio(track, false)}
                    title="Append track to audio queue"
                  >
                    <ListPlus size={10} />
                    <span>QUEUE</span>
                  </button>
                  {parsed && (
                    <button
                      type="button"
                      className={`hud-btn${isExpanded ? ' hud-btn--active' : ''}`}
                      onClick={() => handleToggleInline(track)}
                      aria-expanded={isExpanded}
                      title={isExpanded ? 'Hide inline player' : 'Open inline player inside this dossier'}
                    >
                      {isExpanded ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
                      <span>{isExpanded ? 'HIDE' : 'INLINE'}</span>
                    </button>
                  )}
                  {isEmbed && parsed && (
                    <a
                      href={parsed.externalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hud-icon-btn"
                      title="Open source link in new tab"
                      aria-label={`Open ${track.title} source link`}
                      style={{ padding: '4px 5px', textDecoration: 'none' }}
                    >
                      <ExternalLink size={11} />
                    </a>
                  )}
                </div>
              </div>

              {isExpanded && parsed && (
                <div className="dossier-audio-inline">
                  {parsed.kind === 'direct' ? (
                    <audio
                      controls
                      preload="metadata"
                      src={parsed.src}
                      className="dossier-inline-native-audio"
                      aria-label={track.title}
                    />
                  ) : (
                    <iframe
                      key={`inline-${track.id}-${parsed.embedUrl}`}
                      src={parsed.embedUrl}
                      title={`${track.title} (inline player)`}
                      allow="autoplay; encrypted-media; picture-in-picture"
                      sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
                      loading="lazy"
                      className="dossier-inline-iframe"
                      style={{
                        height: `${inlineHeight}px`,
                        maxWidth: parsed.kind === 'youtube' ? '520px' : '100%',
                      }}
                    />
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
