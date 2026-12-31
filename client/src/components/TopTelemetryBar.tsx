import { useEffect, useState } from 'react';
import { Monitor, PanelLeft, PanelRight, Shield, Upload, Volume2, VolumeX } from 'lucide-react';
import { useMediaHud } from '../context/MediaHudContext';
import { CLEARANCE_TIERS, type ClearanceLevel } from '../types/clearance';

export function TopTelemetryBar() {
  const {
    clearance,
    setClearance,
    status,
    scanlines,
    setScanlines,
    sfxEnabled,
    setSfxEnabled,
    setIngestOpen,
    openEntry,
    railCollapsed,
    toggleRail,
    videoCollapsed,
    toggleVideo,
  } = useMediaHud();

  const [utcTime, setUtcTime] = useState(() => new Date().toISOString().slice(11, 19));

  useEffect(() => {
    const id = setInterval(() => {
      setUtcTime(new Date().toISOString().slice(11, 19));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <header
      className="telemetry-header"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 14px',
        height: '44px',
        background: 'var(--bg-panel)',
        borderBottom: '1px solid var(--border-subtle)',
        gap: '10px',
        flexShrink: 0,
        minWidth: 0,
        overflow: 'hidden',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
        <button
          type="button"
          onClick={toggleRail}
          title={railCollapsed ? 'Open archive index' : 'Close archive index'}
          aria-label={railCollapsed ? 'Open archive index' : 'Close archive index'}
          className={`hud-icon-btn mobile-only-btn${!railCollapsed ? ' hud-btn--active' : ''}`}
        >
          <PanelLeft size={13} />
        </button>
        <span
          className="telemetry-brand"
          style={{
            fontWeight: 700,
            letterSpacing: '0.16em',
            fontSize: '13px',
            color: 'var(--accent)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          OUROBOROS DATABASE
        </span>
        <span
          className="telemetry-count"
          style={{
            color: 'var(--text-secondary)',
            fontSize: '11px',
            whiteSpace: 'nowrap',
          }}
        >
          {status ? `${status.totalEntries} FILES` : 'SYNCING...'}
        </span>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border-strong)',
            padding: '3px 8px',
            fontSize: '11px',
            color: 'var(--text-secondary)',
          }}
        >
          <Shield size={12} />
          <span className="telemetry-desktop-only" style={{ color: 'var(--text-muted)', letterSpacing: '0.06em' }}>
            CLEARANCE
          </span>
          <select
            aria-label="Dynamic Clearance"
            value={clearance}
            onChange={(e) => setClearance(Number(e.target.value) as ClearanceLevel)}
            style={{
              background: 'transparent',
              color: 'var(--accent)',
              border: 'none',
              outline: 'none',
              fontSize: '11px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {CLEARANCE_TIERS.map((tier) => (
              <option
                key={tier.level}
                value={tier.level}
                style={{ background: '#0e0e10', color: '#ebebef' }}
              >
                {tier.name}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          onClick={() => void openEntry('Symbol Key')}
          title="Open Symbol Key"
          aria-label="Open Symbol Key"
          className="hud-btn"
        >
          <span aria-hidden="true">⸿</span>
          <span className="telemetry-desktop-only">KEY</span>
        </button>

        <button
          type="button"
          onClick={() => setIngestOpen(true)}
          title="Open archive ingestion console"
          aria-label="Ingest archive data"
          className="hud-btn telemetry-ingest-btn"
        >
          <Upload size={12} />
          <span className="telemetry-desktop-only">INGEST</span>
        </button>

        <button
          type="button"
          onClick={toggleVideo}
          title={videoCollapsed ? 'Expand optical viewport' : 'Collapse optical viewport'}
          aria-label={videoCollapsed ? 'Expand optical viewport' : 'Collapse optical viewport'}
          className={`hud-icon-btn${!videoCollapsed ? ' hud-btn--active' : ''}`}
        >
          <PanelRight size={12} />
        </button>

        <button
          type="button"
          onClick={() => setSfxEnabled(!sfxEnabled)}
          title="Toggle terminal audio cues"
          aria-label="Toggle terminal audio cues"
          className={`hud-icon-btn telemetry-desktop-only${sfxEnabled ? ' hud-btn--active' : ''}`}
        >
          {sfxEnabled ? <Volume2 size={12} /> : <VolumeX size={12} />}
        </button>

        <button
          type="button"
          onClick={() => setScanlines(!scanlines)}
          title="Toggle subtle scanlines"
          aria-label="Toggle subtle scanlines"
          className={`hud-icon-btn telemetry-desktop-only${scanlines ? ' hud-btn--active' : ''}`}
        >
          <Monitor size={12} />
        </button>

        <span
          className="telemetry-desktop-only"
          style={{
            fontSize: '11px',
            color: 'var(--text-secondary)',
            letterSpacing: '0.08em',
            minWidth: '64px',
            textAlign: 'right',
            whiteSpace: 'nowrap',
          }}
        >
          {utcTime}Z
        </span>
      </div>
    </header>
  );
}
