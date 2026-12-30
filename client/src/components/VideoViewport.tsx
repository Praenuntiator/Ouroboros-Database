import { useEffect, useRef, useState } from 'react';
import {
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
import { resolveMediaUrl } from '../services/archiveClient';

export function VideoViewport() {
  const { activeVideo, mountVideo, videoCollapsed, toggleVideo } = useMediaHud();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [loop, setLoop] = useState(true);
  const [rate, setRate] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !activeVideo) {
      setPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      return;
    }
    el.playbackRate = rate;
    el.play()
      .then(() => setPlaying(true))
      .catch(() => setPlaying(false));
  }, [activeVideo, rate]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el || !activeVideo) return;
    if (el.paused) {
      void el.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  const toggleFullscreen = () => {
    const target = videoRef.current ?? containerRef.current;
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
            aspectRatio: '16 / 9',
            background: '#040405',
            border: '1px solid var(--border-strong)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            flexShrink: 0,
          }}
        >
          {activeVideo ? (
            <video
              ref={videoRef}
              src={resolveMediaUrl(activeVideo.url)}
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
                Mount from a dossier or run &quot;play video &lt;id&gt;&quot;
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
            {formatTimeSec(safeCurrent)} / {formatTimeSec(duration)}
          </span>
        </div>

        <input
          type="range"
          aria-label="Seek video"
          min={0}
          max={safeDuration}
          step={0.1}
          value={Math.min(safeCurrent, safeDuration)}
          disabled={!activeVideo}
          onChange={(e) => {
            const val = Number(e.target.value);
            if (videoRef.current && Number.isFinite(val)) {
              videoRef.current.currentTime = val;
            }
            setCurrentTime(val);
          }}
          style={{ width: '100%', accentColor: '#c2c2ca', cursor: activeVideo ? 'pointer' : 'default' }}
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
            title="Toggle Loop"
          >
            <Repeat size={12} />
          </button>
          <button
            type="button"
            disabled={!activeVideo}
            onClick={() => setRate(rate === 1 ? 1.5 : rate === 1.5 ? 2 : rate === 2 ? 0.5 : 1)}
            className="hud-icon-btn"
            aria-label="Playback speed"
            title="Playback Speed"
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
          <button
            type="button"
            disabled={!activeVideo}
            onClick={() => mountVideo(null)}
            className="hud-icon-btn"
            style={{ marginLeft: 'auto' }}
            aria-label="Eject optical feed"
            title="Eject Optical Feed"
          >
            <X size={12} />
          </button>
        </div>
      </div>
    </aside>
  );
}
