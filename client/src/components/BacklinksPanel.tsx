import { Link2, Lock } from 'lucide-react';
import { getClearanceName, type DossierBacklink } from '../types/clearance';

interface BacklinksPanelProps {
  referencedBy?: DossierBacklink[];
  restrictedBacklinkCount?: number;
  onOpenEntry: (id: string) => void;
}

export function BacklinksPanel({
  referencedBy = [],
  restrictedBacklinkCount = 0,
  onOpenEntry,
}: BacklinksPanelProps) {
  if (referencedBy.length === 0 && restrictedBacklinkCount <= 0) {
    return null;
  }

  return (
    <section aria-label="Referenced by" className="backlinks-panel">
      <div className="backlinks-header">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <Link2 size={12} />
          <span>REFERENCED BY</span>
        </span>
        <span className="term-badge">
          {referencedBy.length} {referencedBy.length === 1 ? 'RECORD' : 'RECORDS'}
        </span>
      </div>

      {referencedBy.length > 0 && (
        <div className="backlinks-grid">
          {referencedBy.map((ref) => (
            <button
              key={ref.id}
              type="button"
              className="backlink-card"
              onClick={() => onOpenEntry(ref.id)}
            >
              <span style={{ color: 'var(--accent)', fontWeight: 600 }}>{ref.title}</span>
              <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                {ref.id} · {ref.category} · L{ref.clearance} {getClearanceName(ref.clearance).toUpperCase()}
              </span>
            </button>
          ))}
        </div>
      )}

      {restrictedBacklinkCount > 0 && (
        <div
          style={{
            marginTop: '8px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '4px 9px',
            border: '1px dashed var(--border-strong)',
            background: 'var(--bg-panel)',
            color: 'var(--text-secondary)',
            fontSize: '11px',
          }}
        >
          <Lock size={11} />
          <span>
            +{restrictedBacklinkCount} RESTRICTED{' '}
            {restrictedBacklinkCount === 1 ? 'REFERENCE' : 'REFERENCES'} (HIGHER CLEARANCE REQUIRED)
          </span>
        </div>
      )}
    </section>
  );
}
