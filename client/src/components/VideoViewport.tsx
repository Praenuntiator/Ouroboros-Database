import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  Film,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  Repeat,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useMediaHud } from '../context/MediaHudContext';
import { formatTimeSec } from '../utils/dossierText';
import { parseOpticalSource } from '../utils/audioEmbed';

export function VideoViewport() {
  const { activeVideo, mountVideo, videoCollapsed, toggleVideo } = useMediaHud();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [loop, setLoop] = useState(true);
  const [rate, setRate] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [streamInput, setStreamInput] = useState('');
  const [streamError, setStreamError] = useState<string | null>(null);

  const parsedSource = useMemo(
    () => (activeVideo ? parseOpticalSource(activeVideo.url, { autoplay: true }) : null),
    [activeVideo]
  );
  const isYouTube = parsedSource?.kind === 'youtube';
  const isSoundCloud = parsedSource?.kind === 'soundcloud';
  const isEmbed = isYouTube || isSoundCloud;

  const sendYouTubeCmd = (func: string, args: unknown[] = []) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(
      JSON.stringify({ event: 'command', func, args }),
      'https://www.youtube-nocookie.com'
    );
  };

  const sendSoundCloudCmd = (method: string, value?: unknown) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const payload: Record<string, unknown> = { method };
    if (value !== undefined) payload.value = value;
    win.postMessage(JSON.stringify(payload), 'https://w.soundcloud.com');
  };

  useEffect(() => {
    const el = videoRef.current;
    setCurrentTime(0);
    setDuration(0);

    if (!activeVideo || !parsedSource) {
      el?.pause();
      setPlaying(false);
      return;
    }

    if (parsedSource.kind === 'direct') {
      if (!el) return;
      el.playbackRate = rate;
      el.muted = muted;
      el.play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    } else {
      el?.pause();
      setPlaying(true);
    }
  }, [activeVideo, parsedSource]);

  // Sync mute & playback rate to active carrier
  useEffect(() => {
    if (parsedSource?.kind === 'direct' && videoRef.current) {
      videoRef.current.muted = muted;
      videoRef.current.playbackRate = rate;
    } else if (parsedSource?.kind === 'youtube') {
      sendYouTubeCmd(muted ? 'mute' : 'unMute');
      sendYouTubeCmd('setPlaybackRate', [rate]);
    } else if (parsedSource?.kind === 'soundcloud') {
      sendSoundCloudCmd('setVolume', muted ? 0 : 75);
    }
  }, [muted, rate, parsedSource]);

  // Listen for official YouTube & SoundCloud postMessage events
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
          sendYouTubeCmd('setPlaybackRate', [rate]);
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
          sendSoundCloudCmd('setVolume', muted ? 0 : 75);
          sendSoundCloudCmd('getDuration');
          return;
        }
        if (msg.method === 'play') setPlaying(true);
        else if (msg.method === 'pause') setPlaying(false);
        else if (msg.method === 'finish') {
          if (loop) {
            sendSoundCloudCmd('seekTo', 0);
            sendSoundCloudCmd('play');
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
  }, [isEmbed, parsedSource, loop, muted, rate]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePlay = () => {
    if (!activeVideo || !parsedSource) return;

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

    const el = videoRef.current;
    if (!el) return;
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
    } else if (videoRef.current) {
      videoRef.current.currentTime = val;
    }
    setCurrentTime(val);
  };

  const toggleFullscreen = () => {
    const target = isEmbed ? containerRef.current : (videoRef.current ?? containerRef.current);
    if (!target) return;
    try {
      if (document.fullscreenElement) {
        void document.exitFullscreen();
      } else if (typeof target.requestFullscreen === 'function') {
        void target.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen restrictions in headless / sandboxed contexts
    }
  };

  const handleMountStreamUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = streamInput.trim();
    const parsed = parseOpticalSource(raw, { autoplay: true });
    if (!parsed) {
      setStreamError('Enter a valid YouTube, SoundCloud, or HTTPS media URL.');
      return;
    }
    setStreamError(null);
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
    setStreamInput('');
  };

  if (videoCollapsed) {
    return (
      <aside className="video-viewport video-viewport--collapsed" aria-label="Optical viewport">
        <button
          type="button"
          className="hud-icon-btn"
          onClick={toggleVideo}
          aria-label="Expand optical viewport"
          title="Expand optical viewport"
        >
          <PanelRightOpen size={13} />
        </button>
        <span className="pane-vertical-label">
          {activeVideo ? 'OPTICAL · LIVE' : 'OPTICAL FEED'}
        </span>
      </aside>
    );
  }

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 1;
  const safeCurrent = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;
  const badgeText =
    parsedSource?.kind === 'youtube'
      ? parsedSource.isPlaylist
        ? 'YT-PL'
        : 'YT'
      : parsedSource?.kind === 'soundcloud'
        ? parsedSource.isPlaylist
          ? 'SC-PL'
          : 'SC'
        : null;

  return (
    <aside className="video-viewport" aria-label="Optical viewport">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '7px 10px',
          borderBottom: '1px solid var(--border-subtle)',
          fontSize: '10px',
          color: 'var(--text-secondary)',
          letterSpacing: '0.09em',
          gap: '6px',
          flexShrink: 0,
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <Film size={12} />
          <span>OPTICAL FEED</span>
          {badgeText && (
            <span className="term-badge" style={{ fontSize: '9px' }}>
              {badgeText}
            </span>
          )}
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <span style={{ fontSize: '10px', color: activeVideo ? 'var(--accent)' : 'var(--text-muted)' }}>
            {activeVideo ? 'SIGNAL LOCKED' : 'STANDBY'}
          </span>
          <button
            type="button"
            className="hud-icon-btn"
            onClick={toggleVideo}
            aria-label="Collapse optical viewport"
            title="Collapse optical viewport"
            style={{ padding: '2px 5px' }}
          >
            <PanelRightClose size={12} />
          </button>
        </span>
      </div>

      <div
        ref={containerRef}
        style={{
          padding: '10px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
        }}
      >
        <div
          style={{
            position: 'relative',
            width: '100%',
            ...(parsedSource?.kind === 'soundcloud'
              ? { height: parsedSource.isPlaylist ? '280px' : '166px' }
              : { aspectRatio: '16 / 9' }),
            background: '#040405',
            border: '1px solid var(--border-strong)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            flexShrink: 0,
          }}
        >
          {activeVideo && isEmbed && parsedSource ? (
            <iframe
              key={`${activeVideo.id}-${parsedSource.embedUrl}`}
              ref={iframeRef}
              src={parsedSource.embedUrl}
              title={activeVideo.title}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
              style={{
                width: '100%',
                height: '100%',
                border: 'none',
                background: '#040405',
                filter: 'grayscale(100%) contrast(1.08)',
              }}
              onLoad={() => {
                if (parsedSource.kind === 'youtube') {
                  iframeRef.current?.contentWindow?.postMessage(
                    JSON.stringify({ event: 'listening', id: activeAudioIdFallback(activeVideo.id) }),
                    'https://www.youtube-nocookie.com'
                  );
                } else {
                  sendSoundCloudCmd('addEventListener', 'ready');
                }
              }}
            />
          ) : activeVideo && parsedSource?.kind === 'direct' ? (
            <video
              ref={videoRef}
              src={parsedSource.src}
              muted={muted}
              loop={loop}
              playsInline
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onTimeUpdate={() => setCurrentTime(videoRef.current?.currentTime ?? 0)}
              onLoadedMetadata={() => {
                const dur = videoRef.current?.duration ?? 0;
                setDuration(Number.isFinite(dur) ? dur : 0);
              }}
              onDurationChange={() => {
                const dur = videoRef.current?.duration ?? 0;
                setDuration(Number.isFinite(dur) ? dur : 0);
              }}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                filter: 'grayscale(100%) contrast(1.08)',
              }}
            />
          ) : (
            <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: '11px', padding: '12px' }}>
              NO OPTICAL CARRIER MOUNTED
              <div style={{ fontSize: '10px', marginTop: '4px', color: 'var(--text-secondary)' }}>
                Mount from a dossier, paste a YouTube/SoundCloud URL, or run &quot;play video &lt;id|url&gt;&quot;
              </div>
            </div>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '6px',
            fontSize: '11px',
          }}
        >
          <span
            style={{
              color: activeVideo ? 'var(--text-primary)' : 'var(--text-muted)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              minWidth: 0,
            }}
          >
            {activeVideo ? activeVideo.title : 'CARRIER IDLE'}
          </span>
          <span style={{ fontSize: '10px', color: 'var(--text-muted)', flexShrink: 0 }}>
            {activeVideo
              ? `${formatTimeSec(safeCurrent)} / ${duration > 0 ? formatTimeSec(duration) : isEmbed ? 'STREAM' : '00:00'}`
              : '00:00 / 00:00'}
          </span>
        </div>

        <input
          type="range"
          aria-label="Seek video"
          min={0}
          max={safeDuration}
          step={0.1}
          value={Math.min(safeCurrent, safeDuration)}
          disabled={!activeVideo || duration <= 0}
          onChange={(e) => handleSeek(Number(e.target.value))}
          style={{
            width: '100%',
            accentColor: '#c2c2ca',
            cursor: activeVideo && duration > 0 ? 'pointer' : 'default',
          }}
        />

        <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={!activeVideo}
            onClick={togglePlay}
            className="hud-icon-btn"
            aria-label={playing ? 'Pause video' : 'Play video'}
            title={playing ? 'Pause video' : 'Play video'}
          >
            {playing ? <Pause size={12} /> : <Play size={12} />}
          </button>
          <button
            type="button"
            disabled={!activeVideo}
            onClick={() => setMuted(!muted)}
            className="hud-icon-btn"
            aria-label={muted ? 'Unmute video' : 'Mute video'}
            title={muted ? 'Unmute video' : 'Mute video'}
          >
            {muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
          </button>
          <button
            type="button"
            onClick={() => setLoop(!loop)}
            className={`hud-icon-btn${loop ? ' hud-btn--active' : ''}`}
            aria-label="Toggle video loop"
            title="Toggle loop"
          >
            <Repeat size={12} />
          </button>
          <button
            type="button"
            disabled={!activeVideo || isSoundCloud}
            onClick={() => setRate(rate === 1 ? 1.5 : rate === 1.5 ? 2 : rate === 2 ? 0.5 : 1)}
            className="hud-icon-btn"
            aria-label="Playback speed"
            title="Playback speed"
            style={{ fontSize: '10px', padding: '3px 6px' }}
          >
            {rate}x
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="hud-icon-btn"
            aria-label="Toggle fullscreen"
            title="Toggle fullscreen"
          >
            {isFullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
          {isEmbed && parsedSource && (
            <a
              href={parsedSource.externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="hud-icon-btn"
              title="Open source link in new tab"
              aria-label="Open media source link"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={12} />
            </a>
          )}
          <button
            type="button"
            disabled={!activeVideo}
            onClick={() => mountVideo(null)}
            className="hud-icon-btn"
            style={{ marginLeft: 'auto' }}
            aria-label="Eject optical feed"
            title="Eject optical feed"
          >
            <X size={12} />
          </button>
        </div>

        <form
          onSubmit={handleMountStreamUrl}
          style={{
            marginTop: '4px',
            paddingTop: '8px',
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: '5px',
          }}
        >
          <div style={{ display: 'flex', gap: '4px' }}>
            <input
              type="text"
              value={streamInput}
              onChange={(e) => {
                setStreamInput(e.target.value);
                if (streamError) setStreamError(null);
              }}
              placeholder="YouTube, SoundCloud, or HTTPS URL"
              aria-label="Optical feed stream URL"
              className="stream-url-input"
              style={{ flex: 1, minWidth: 0 }}
            />
            <button type="submit" className="hud-btn" style={{ padding: '4px 8px', flexShrink: 0 }}>
              <span>MOUNT</span>
            </button>
          </div>
          {streamError && (
            <div style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>{streamError}</div>
          )}
        </form>
      </div>
    </aside>
  );
}

function activeAudioIdFallback(id: string): string {
  return id;
}
