import { useEffect, useRef, useState } from 'react';
import {
  Headphones,
  ListMusic,
  Pause,
  Play,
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
import { resolveMediaUrl } from '../services/archiveClient';

export function AudioDeck() {
  const {
    activeAudio,
    audioQueue,
    activeAudioIndex,
    setActiveAudioIndex,
    stopAudio,
    clearAudioQueue,
  } = useMediaHud();

  const audioRef = useRef<HTMLAudioElement | null>(null);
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

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !activeAudio) {
      setPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      return;
    }
    el.volume = volume;
    el.muted = muted;
    el.play()
      .then(() => setPlaying(true))
      .catch(() => setPlaying(false));
  }, [activeAudio]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume;
      audioRef.current.muted = muted;
    }
  }, [volume, muted]);

  // Monochrome canvas spectrum visualizer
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

      if (analyserRef.current && playing && !muted) {
        analyserRef.current.getByteFrequencyData(data);
      } else {
        for (let i = 0; i < data.length; i++) {
          data[i] =
            playing && !muted
              ? Math.floor(42 + 32 * Math.sin(Date.now() / 160 + i))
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
  }, [playing, muted]);

  const ensureAnalyser = () => {
    const el = audioRef.current;
    if (!el || analyserRef.current) return;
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
    const el = audioRef.current;
    if (!el || !activeAudio) return;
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
        src={activeAudio ? resolveMediaUrl(activeAudio.url) : ''}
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

      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: '150px', maxWidth: '210px', flexShrink: 1 }}>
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
            {activeAudio ? `${formatTimeSec(safeCurrent)} / ${formatTimeSec(duration)}` : 'QUEUE EMPTY'}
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
          title="Loop Audio"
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
        disabled={!activeAudio}
        onChange={(e) => {
          const val = Number(e.target.value);
          if (audioRef.current && Number.isFinite(val)) {
            audioRef.current.currentTime = val;
          }
          setCurrentTime(val);
        }}
        style={{ flex: 1, minWidth: '80px', accentColor: '#c2c2ca', cursor: activeAudio ? 'pointer' : 'default' }}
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
        <div className="audio-queue-drawer" role="region" aria-label="Audio queue drawer">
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
                    {isActive && <span className="term-badge">ACTIVE</span>}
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
