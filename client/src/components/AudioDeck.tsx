import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Headphones,
  ListMusic,
  Pause,
  Play,
  Plus,
  Repeat,
  SkipBack,
  SkipForward,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useMediaHud } from '../context/MediaHudContext';
import { formatTimeSec } from '../utils/dossierText';
import { getAudioBadgeLabel, parseAudioSource } from '../utils/audioEmbed';

export function AudioDeck() {
  const {
    activeAudio,
    audioQueue,
    activeAudioIndex,
    setActiveAudioIndex,
    queueAudio,
    stopAudio,
    clearAudioQueue,
  } = useMediaHud();

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);

  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.75);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [queueOpen, setQueueOpen] = useState(false);
  const [embedExpanded, setEmbedExpanded] = useState(true);
  const [streamInput, setStreamInput] = useState('');
  const [streamTitleInput, setStreamTitleInput] = useState('');
  const [streamError, setStreamError] = useState<string | null>(null);

  const parsedSource = useMemo(
    () => (activeAudio ? parseAudioSource(activeAudio.url) : null),
    [activeAudio]
  );
  const isEmbed = parsedSource?.kind === 'youtube' || parsedSource?.kind === 'soundcloud';
  const embedDockHeight =
    parsedSource?.kind === 'youtube'
      ? 208
      : parsedSource?.kind === 'soundcloud' && parsedSource.isPlaylist
        ? 260
        : 152;

  const sendYouTubeCmd = (func: string, args: unknown[] = []) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(JSON.stringify({ event: 'command', func, args }), 'https://www.youtube-nocookie.com');
  };

  const sendSoundCloudCmd = (method: string, value?: unknown) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const payload: Record<string, unknown> = { method };
    if (value !== undefined) payload.value = value;
    win.postMessage(JSON.stringify(payload), 'https://w.soundcloud.com');
  };

  // Switch between direct <audio> and iframe embeds cleanly
  useEffect(() => {
    const el = audioRef.current;
    setCurrentTime(0);
    setDuration(0);

    if (!activeAudio || !parsedSource) {
      el?.pause();
      setPlaying(false);
      return;
    }

    if (parsedSource.kind === 'direct') {
      if (!el) return;
      el.volume = volume;
      el.muted = muted;
      el.play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    } else {
      // Pause native audio element when switching to YouTube/SoundCloud embed
      el?.pause();
      setEmbedExpanded(true);
      setPlaying(true);
    }
  }, [activeAudio, parsedSource]);

  // Sync volume & mute to active driver
  useEffect(() => {
    if (parsedSource?.kind === 'direct' && audioRef.current) {
      audioRef.current.volume = volume;
      audioRef.current.muted = muted;
    } else if (parsedSource?.kind === 'youtube') {
      sendYouTubeCmd(muted ? 'mute' : 'unMute');
      sendYouTubeCmd('setVolume', [Math.round((muted ? 0 : volume) * 100)]);
    } else if (parsedSource?.kind === 'soundcloud') {
      sendSoundCloudCmd('setVolume', Math.round((muted ? 0 : volume) * 100));
    }
  }, [volume, muted, parsedSource]);

  // Listen for official postMessage state updates from YouTube / SoundCloud embeds
  useEffect(() => {
    if (!isEmbed || !parsedSource) return;

    const onMessage = (event: MessageEvent) => {
      let data: unknown = event.data;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (!data || typeof data !== 'object') return;
      const msg = data as Record<string, unknown>;

      if (parsedSource.kind === 'youtube' && event.origin === 'https://www.youtube-nocookie.com') {
        if (msg.event === 'onReady') {
          sendYouTubeCmd(muted ? 'mute' : 'unMute');
          sendYouTubeCmd('setVolume', [Math.round((muted ? 0 : volume) * 100)]);
          return;
        }
        if (msg.event === 'infoDelivery' && msg.info && typeof msg.info === 'object') {
          const info = msg.info as Record<string, unknown>;
          if (typeof info.currentTime === 'number' && Number.isFinite(info.currentTime)) {
            setCurrentTime(info.currentTime);
          }
          if (typeof info.duration === 'number' && Number.isFinite(info.duration) && info.duration > 0) {
            setDuration(info.duration);
          }
          if (typeof info.playerState === 'number') {
            if (info.playerState === 1) setPlaying(true);
            else if (info.playerState === 2) setPlaying(false);
            else if (info.playerState === 0) {
              if (loop) {
                sendYouTubeCmd('seekTo', [0, true]);
                sendYouTubeCmd('playVideo');
              } else if (activeAudioIndex >= 0 && activeAudioIndex < audioQueue.length - 1) {
                setActiveAudioIndex(activeAudioIndex + 1);
              } else {
                setPlaying(false);
              }
            }
          }
        }
      }

      if (parsedSource.kind === 'soundcloud' && event.origin === 'https://w.soundcloud.com') {
        if (msg.method === 'ready') {
          sendSoundCloudCmd('addEventListener', 'play');
          sendSoundCloudCmd('addEventListener', 'pause');
          sendSoundCloudCmd('addEventListener', 'finish');
          sendSoundCloudCmd('addEventListener', 'playProgress');
          sendSoundCloudCmd('setVolume', Math.round((muted ? 0 : volume) * 100));
          sendSoundCloudCmd('getDuration');
          return;
        }
        if (msg.method === 'play') setPlaying(true);
        else if (msg.method === 'pause') setPlaying(false);
        else if (msg.method === 'finish') {
          if (loop) {
            sendSoundCloudCmd('seekTo', 0);
            sendSoundCloudCmd('play');
          } else if (activeAudioIndex >= 0 && activeAudioIndex < audioQueue.length - 1) {
            setActiveAudioIndex(activeAudioIndex + 1);
          } else {
            setPlaying(false);
          }
        } else if (msg.method === 'getDuration' && typeof msg.value === 'number' && msg.value > 0) {
          setDuration(msg.value / 1000);
        } else if (msg.method === 'playProgress' && msg.value && typeof msg.value === 'object') {
          const val = msg.value as Record<string, unknown>;
          if (typeof val.currentPosition === 'number') {
            setCurrentTime(val.currentPosition / 1000);
          }
        }
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [isEmbed, parsedSource, loop, muted, volume, activeAudioIndex, audioQueue.length, setActiveAudioIndex]);

  // Monochrome canvas spectrum visualizer (live FFT for direct files; subtle pulse for cross-origin embeds)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return;

    let raf = 0;
    const data = new Uint8Array(28);

    const draw = () => {
      ctx2d.fillStyle = '#070708';
      ctx2d.fillRect(0, 0, canvas.width, canvas.height);

      if (!isEmbed && analyserRef.current && playing && !muted) {
        analyserRef.current.getByteFrequencyData(data);
      } else {
        for (let i = 0; i < data.length; i++) {
          data[i] =
            playing && !muted
              ? Math.floor(
                  58 +
                    38 * Math.sin(Date.now() / 160 + i * 0.65) +
                    18 * Math.cos(Date.now() / 95 + i * 1.1)
                )
              : 4;
        }
      }

      const barW = canvas.width / data.length;
      for (let i = 0; i < data.length; i++) {
        const h = Math.max(2, (data[i] / 255) * (canvas.height - 4));
        ctx2d.fillStyle = playing && !muted ? '#d4d4d8' : '#4e4e56';
        ctx2d.fillRect(i * barW + 1, canvas.height - h, Math.max(2, barW - 2), h);
      }
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [playing, muted, isEmbed]);

  const ensureAnalyser = () => {
    const el = audioRef.current;
    if (!el || analyserRef.current || isEmbed) return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const actx = new AudioCtx();
      const src = actx.createMediaElementSource(el);
      const analyser = actx.createAnalyser();
      analyser.fftSize = 64;
      src.connect(analyser);
      analyser.connect(actx.destination);
      ctxRef.current = actx;
      analyserRef.current = analyser;
    } catch {
      // Fallback animation remains active
    }
  };

  const togglePlay = () => {
    if (!activeAudio || !parsedSource) return;

    if (parsedSource.kind === 'youtube') {
      if (playing) {
        sendYouTubeCmd('pauseVideo');
        setPlaying(false);
      } else {
        sendYouTubeCmd('playVideo');
        setPlaying(true);
      }
      return;
    }

    if (parsedSource.kind === 'soundcloud') {
      if (playing) {
        sendSoundCloudCmd('pause');
        setPlaying(false);
      } else {
        sendSoundCloudCmd('play');
        setPlaying(true);
      }
      return;
    }

    const el = audioRef.current;
    if (!el) return;
    ensureAnalyser();
    if (ctxRef.current?.state === 'suspended') {
      void ctxRef.current.resume();
    }
    if (el.paused) {
      void el.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  const handleSeek = (val: number) => {
    if (!Number.isFinite(val) || !parsedSource) return;
    if (parsedSource.kind === 'youtube') {
      sendYouTubeCmd('seekTo', [val, true]);
    } else if (parsedSource.kind === 'soundcloud') {
      sendSoundCloudCmd('seekTo', Math.round(val * 1000));
    } else if (audioRef.current) {
      audioRef.current.currentTime = val;
    }
    setCurrentTime(val);
  };

  const handleAddStreamUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = streamInput.trim();
    const parsed = parseAudioSource(raw);
    if (!parsed) {
      setStreamError('Enter a valid YouTube, SoundCloud, or HTTPS audio URL.');
      return;
    }
    setStreamError(null);
    const labelPrefix =
      parsed.kind === 'youtube' ? 'YouTube Stream' : parsed.kind === 'soundcloud' ? 'SoundCloud Track' : 'Audio Stream';
    const customTitle = streamTitleInput.trim() || `${labelPrefix} (${new Date().toISOString().slice(11, 16)}Z)`;
    queueAudio(
      {
        id: `STREAM-${Date.now()}`,
        type: 'audio',
        title: customTitle,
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
    setStreamInput('');
    setStreamTitleInput('');
  };

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 1;
  const safeCurrent = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;

  return (
    <footer
      style={{
        height: '52px',
        background: 'var(--bg-panel)',
        borderTop: '1px solid var(--border-subtle)',
        display: 'flex',
        alignItems: 'center',
        padding: '0 14px',
        gap: '10px',
        flexShrink: 0,
        minWidth: 0,
        overflow: 'hidden',
      }}
    >
      <audio
        ref={audioRef}
        src={parsedSource?.kind === 'direct' ? parsedSource.src : ''}
        loop={loop}
        muted={muted}
        onTimeUpdate={() => setCurrentTime(audioRef.current?.currentTime ?? 0)}
        onLoadedMetadata={() => {
          const dur = audioRef.current?.duration ?? 0;
          setDuration(Number.isFinite(dur) ? dur : 0);
        }}
        onPlay={() => {
          ensureAnalyser();
          setPlaying(true);
        }}
        onPause={() => setPlaying(false)}
      />

      {/* Official YouTube / SoundCloud Embed Carrier (grayscale, collapsible) */}
      {isEmbed && parsedSource && activeAudio && (
        <div
          className="audio-embed-dock"
          role="region"
          aria-label="External audio carrier"
          style={{
            height: embedExpanded ? `${embedDockHeight}px` : '30px',
          }}
        >
          <div className="audio-embed-header">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
              <span className="term-badge">{parsedSource.kind === 'youtube' ? 'YOUTUBE' : 'SOUNDCLOUD'}</span>
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  color: 'var(--text-primary)',
                }}
              >
                {activeAudio.title}
              </span>
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
              <a
                href={parsedSource.externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="hud-icon-btn"
                title="Open source link in new tab"
                aria-label="Open source link"
                style={{ padding: '2px 4px', textDecoration: 'none' }}
              >
                <ExternalLink size={11} />
              </a>
              <button
                type="button"
                className="hud-icon-btn"
                onClick={() => setEmbedExpanded((v) => !v)}
                aria-label={embedExpanded ? 'Minimize embedded player' : 'Expand embedded player'}
                title={embedExpanded ? 'Minimize player' : 'Expand player'}
                style={{ padding: '2px 4px' }}
              >
                {embedExpanded ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
              </button>
              <button
                type="button"
                className="hud-icon-btn"
                onClick={stopAudio}
                aria-label="Close embedded player"
                title="Close player"
                style={{ padding: '2px 4px' }}
              >
                <X size={11} />
              </button>
            </span>
          </div>
          <div
            style={{
              flex: 1,
              background: '#070708',
              overflow: 'hidden',
              display: embedExpanded ? 'block' : 'none',
            }}
          >
            <iframe
              key={`${activeAudio.id}-${parsedSource.embedUrl}`}
              ref={iframeRef}
              src={parsedSource.embedUrl}
              title={activeAudio.title}
              allow="autoplay; encrypted-media; picture-in-picture"
              sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
              style={{
                width: '100%',
                height: '100%',
                border: 'none',
                filter: 'grayscale(100%) contrast(1.05)',
                background: '#070708',
              }}
              onLoad={() => {
                if (parsedSource.kind === 'youtube') {
                  iframeRef.current?.contentWindow?.postMessage(
                    JSON.stringify({ event: 'listening', id: activeAudio.id }),
                    'https://www.youtube-nocookie.com'
                  );
                } else {
                  sendSoundCloudCmd('addEventListener', 'ready');
                }
              }}
            />
          </div>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: '140px', maxWidth: '210px', flexShrink: 1 }}>
        <Headphones size={13} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
        <div style={{ overflow: 'hidden', minWidth: 0 }}>
          <div
            style={{
              fontSize: '11px',
              color: activeAudio ? 'var(--text-primary)' : 'var(--text-secondary)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {activeAudio ? activeAudio.title : 'AUDIO DECK — IDLE'}
          </div>
          <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
            {activeAudio
              ? `${formatTimeSec(safeCurrent)} / ${duration > 0 ? formatTimeSec(duration) : isEmbed ? 'STREAM' : '00:00'}`
              : 'QUEUE EMPTY'}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
        <button
          type="button"
          disabled={activeAudioIndex <= 0}
          onClick={() => setActiveAudioIndex(activeAudioIndex - 1)}
          className="hud-icon-btn"
          aria-label="Previous audio track"
          title="Previous track"
        >
          <SkipBack size={12} />
        </button>
        <button
          type="button"
          disabled={!activeAudio}
          onClick={togglePlay}
          className="hud-icon-btn"
          aria-label={playing ? 'Pause audio' : 'Play audio'}
          title={playing ? 'Pause audio' : 'Play audio'}
        >
          {playing ? <Pause size={12} /> : <Play size={12} />}
        </button>
        <button
          type="button"
          disabled={activeAudioIndex < 0 || activeAudioIndex >= audioQueue.length - 1}
          onClick={() => setActiveAudioIndex(activeAudioIndex + 1)}
          className="hud-icon-btn"
          aria-label="Next audio track"
          title="Next track"
        >
          <SkipForward size={12} />
        </button>
        <button
          type="button"
          onClick={() => setLoop(!loop)}
          className={`hud-icon-btn${loop ? ' hud-btn--active' : ''}`}
          aria-label="Toggle audio loop"
          title="Loop audio"
        >
          <Repeat size={12} />
        </button>
        <button
          type="button"
          disabled={!activeAudio}
          onClick={stopAudio}
          className="hud-icon-btn"
          aria-label="Stop audio"
          title="Stop"
        >
          <Square size={11} />
        </button>
      </div>

      <input
        type="range"
        aria-label="Seek audio"
        min={0}
        max={safeDuration}
        step={0.1}
        value={Math.min(safeCurrent, safeDuration)}
        disabled={!activeAudio || duration <= 0}
        onChange={(e) => handleSeek(Number(e.target.value))}
        style={{ flex: 1, minWidth: '80px', accentColor: '#c2c2ca', cursor: activeAudio && duration > 0 ? 'pointer' : 'default' }}
      />

      <canvas
        ref={canvasRef}
        width={108}
        height={28}
        style={{
          border: '1px solid var(--border-subtle)',
          background: 'var(--bg-root)',
          flexShrink: 0,
        }}
      />

      <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
        <button
          type="button"
          onClick={() => setMuted((m) => !m)}
          className={`hud-icon-btn${muted ? ' hud-btn--active' : ''}`}
          aria-label="Toggle mute"
          title={muted ? 'Unmute audio' : 'Mute audio'}
          aria-pressed={muted}
        >
          {muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
        </button>
        <input
          type="range"
          aria-label="Audio volume"
          min={0}
          max={1}
          step={0.05}
          value={muted ? 0 : volume}
          onChange={(e) => {
            const val = Number(e.target.value);
            setVolume(val);
            if (val > 0 && muted) setMuted(false);
          }}
          style={{ width: '58px', accentColor: '#c2c2ca', cursor: 'pointer' }}
        />
      </div>

      <button
        type="button"
        onClick={() => setQueueOpen((v) => !v)}
        className={`hud-btn${queueOpen ? ' hud-btn--active' : ''}`}
        aria-label="Toggle audio queue"
        title="Toggle audio queue"
        aria-expanded={queueOpen}
        style={{ flexShrink: 0, padding: '4px 7px', fontSize: '10px' }}
      >
        <ListMusic size={12} />
        <span>Q:{audioQueue.length}</span>
      </button>

      {queueOpen && (
        <div
          className="audio-queue-drawer"
          role="region"
          aria-label="Audio queue drawer"
          style={isEmbed && embedExpanded ? { bottom: `${embedDockHeight + 66}px` } : undefined}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '7px 10px',
              background: 'var(--bg-elevated)',
              borderBottom: '1px solid var(--border-subtle)',
              fontSize: '10px',
              letterSpacing: '0.09em',
              color: 'var(--text-secondary)',
            }}
          >
            <span>AUDIO QUEUE ({audioQueue.length})</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              {audioQueue.length > 0 && (
                <button
                  type="button"
                  className="hud-icon-btn"
                  onClick={clearAudioQueue}
                  aria-label="Clear audio queue"
                  title="Clear queue"
                  style={{ padding: '2px 4px' }}
                >
                  <Trash2 size={11} />
                </button>
              )}
              <button
                type="button"
                className="hud-icon-btn"
                onClick={() => setQueueOpen(false)}
                aria-label="Close audio queue"
                title="Close queue"
                style={{ padding: '2px 4px' }}
              >
                <X size={11} />
              </button>
            </span>
          </div>

          <form
            onSubmit={handleAddStreamUrl}
            style={{
              padding: '8px',
              borderBottom: '1px solid var(--border-subtle)',
              background: 'var(--bg-root)',
              display: 'flex',
              flexDirection: 'column',
              gap: '5px',
            }}
          >
            <input
              type="text"
              value={streamTitleInput}
              onChange={(e) => setStreamTitleInput(e.target.value)}
              placeholder="Track label (optional)"
              aria-label="Stream track label"
              className="stream-url-input"
            />
            <div style={{ display: 'flex', gap: '4px' }}>
              <input
                type="text"
                value={streamInput}
                onChange={(e) => {
                  setStreamInput(e.target.value);
                  if (streamError) setStreamError(null);
                }}
                placeholder="YouTube, SoundCloud, or HTTPS audio URL"
                aria-label="External audio stream URL"
                className="stream-url-input"
                style={{ flex: 1, minWidth: 0 }}
              />
              <button type="submit" className="hud-btn" style={{ padding: '4px 8px', flexShrink: 0 }}>
                <Plus size={11} />
                <span>ADD</span>
              </button>
            </div>
            {streamError && (
              <div style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>{streamError}</div>
            )}
          </form>

          <div style={{ overflowY: 'auto', padding: '6px', flex: 1 }}>
            {audioQueue.length === 0 ? (
              <div style={{ padding: '12px 8px', fontSize: '11px', color: 'var(--text-muted)' }}>
                NO AUDIO FEEDS QUEUED.
              </div>
            ) : (
              audioQueue.map((track, idx) => {
                const isActive = idx === activeAudioIndex;
                return (
                  <button
                    key={track.id}
                    type="button"
                    onClick={() => setActiveAudioIndex(idx)}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      padding: '6px 8px',
                      marginBottom: '2px',
                      background: isActive ? 'var(--bg-hover)' : 'transparent',
                      border: isActive
                        ? '1px solid var(--border-strong)'
                        : '1px solid transparent',
                      color: isActive ? 'var(--accent)' : 'var(--text-primary)',
                      fontSize: '11px',
                      cursor: 'pointer',
                    }}
                  >
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {String(idx + 1).padStart(2, '0')}. {track.title}
                    </span>
                    <span style={{ display: 'inline-flex', gap: '4px', flexShrink: 0 }}>
                      <span className="term-badge">{getAudioBadgeLabel(track.url)}</span>
                      {isActive && <span className="term-badge">ACTIVE</span>}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </footer>
  );
}
