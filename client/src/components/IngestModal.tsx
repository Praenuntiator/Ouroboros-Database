import React, { useEffect, useState } from 'react';
import { RefreshCw, Upload, X } from 'lucide-react';
import { useMediaHud } from '../context/MediaHudContext';
import {
  IS_STATIC_MODE,
  ingestArchiveFile,
  triggerArchiveRelay,
} from '../services/archiveClient';

function sanitizeIngestError(errorCode?: string): string {
  if (!errorCode) return 'ARCHIVE INGESTION FAILED.';
  if (errorCode === 'STATIC_NODE_READONLY') {
    return 'CLOUD SNAPSHOT NODE — UPLOAD A JSON ARCHIVE BUNDLE FOR LOCAL SESSION VIEWING.';
  }
  if (errorCode === 'DISCORD_NOT_CONFIGURED') {
    return 'LIVE ARCHIVE RELAY NOT CONFIGURED. UPLOAD A RELAY LOG EXPORT (.JSON) INSTEAD.';
  }
  if (errorCode === 'NO_XML_PROVIDED') {
    return 'NO ARCHIVE XML BUNDLE PROVIDED.';
  }
  if (errorCode === 'INVALID_DISCORD_EXPORT') {
    return 'INVALID RELAY LOG EXPORT FORMAT.';
  }
  return 'ARCHIVE INGESTION FAILED. VERIFY FILE FORMAT.';
}

export function IngestModal() {
  const { ingestOpen, setIngestOpen, refreshEntries, status } = useMediaHud();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!ingestOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIngestOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ingestOpen, setIngestOpen]);

  if (!ingestOpen) return null;

  const uploadFile = async (kind: 'miraheze' | 'discord', file: File) => {
    setBusy(true);
    setMessage(null);
    try {
      const data = await ingestArchiveFile(kind, file);
      if (data.ok) {
        setMessage(
          IS_STATIC_MODE
            ? `LOADED ${data.imported ?? 0} ${(data.imported ?? 0) === 1 ? 'ARCHIVE RECORD' : 'ARCHIVE RECORDS'} INTO ACTIVE SESSION.`
            : `INGESTED ${data.imported ?? 0} ${(data.imported ?? 0) === 1 ? 'ARCHIVE RECORD' : 'ARCHIVE RECORDS'}.`
        );
        await refreshEntries();
      } else {
        setMessage(sanitizeIngestError(data.error));
      }
    } catch {
      setMessage('ARCHIVE INGESTION REQUEST FAILED.');
    } finally {
      setBusy(false);
    }
  };

  const triggerRelaySync = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const data = await triggerArchiveRelay();
      if (data.ok) {
        setMessage(`ARCHIVE RELAY SYNC COMPLETE: ${data.imported ?? 0} ${(data.imported ?? 0) === 1 ? 'TRANSMISSION' : 'TRANSMISSIONS'}.`);
        await refreshEntries();
      } else {
        setMessage(sanitizeIngestError(data.error));
      }
    } catch {
      setMessage('LIVE ARCHIVE RELAY UNREACHABLE.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => setIngestOpen(false)}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Archive Ingestion"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '460px',
          maxWidth: '92vw',
          background: 'var(--bg-panel)',
          border: '1px solid var(--border-strong)',
          padding: '18px',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '1px solid var(--border-subtle)',
            paddingBottom: '10px',
            marginBottom: '14px',
          }}
        >
          <span
            style={{
              fontSize: '12px',
              fontWeight: 700,
              letterSpacing: '0.12em',
              color: 'var(--accent)',
            }}
          >
            ARCHIVE INGESTION
          </span>
          <button
            type="button"
            className="hud-icon-btn"
            onClick={() => setIngestOpen(false)}
            aria-label="Close archive ingestion modal"
            title="Close (Esc)"
          >
            <X size={13} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '11px' }}>
          <label style={boxStyle}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--accent)' }}>
              <Upload size={12} />
              <span>ARCHIVE XML BUNDLE (.XML)</span>
            </div>
            <input
              type="file"
              accept=".xml"
              disabled={busy}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const f = e.target.files?.[0];
                if (f) void uploadFile('miraheze', f);
              }}
              style={{ marginTop: '8px', color: 'var(--text-secondary)', fontSize: '11px', width: '100%' }}
            />
          </label>

          <label style={boxStyle}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--accent)' }}>
              <Upload size={12} />
              <span>RELAY LOG EXPORT (.JSON)</span>
            </div>
            <input
              type="file"
              accept=".json"
              disabled={busy}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const f = e.target.files?.[0];
                if (f) void uploadFile('discord', f);
              }}
              style={{ marginTop: '8px', color: 'var(--text-secondary)', fontSize: '11px', width: '100%' }}
            />
          </label>

          <div style={boxStyle}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <span style={{ color: 'var(--text-secondary)' }}>
                LIVE ARCHIVE RELAY ({status?.discordConfigured ? 'ONLINE' : 'STANDBY'})
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void triggerRelaySync()}
                className="hud-btn"
              >
                <RefreshCw size={11} />
                <span>SYNC</span>
              </button>
            </div>
          </div>

          {message && (
            <div
              role="status"
              style={{
                padding: '8px 10px',
                border: '1px solid var(--border-strong)',
                background: 'var(--bg-root)',
                color: 'var(--text-primary)',
              }}
            >
              {message}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const boxStyle: React.CSSProperties = {
  display: 'block',
  padding: '10px 12px',
  border: '1px solid var(--border-subtle)',
  background: 'var(--bg-root)',
};
