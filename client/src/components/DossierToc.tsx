import { useState } from 'react';
import { ChevronDown, ChevronRight, List } from 'lucide-react';
import type { DossierSection } from '../types/clearance';

interface DossierTocProps {
  sections: DossierSection[];
  onSelectSection: (sectionId: string) => void;
}

export function DossierToc({ sections, onSelectSection }: DossierTocProps) {
  const [expanded, setExpanded] = useState(true);

  if (sections.length < 2) return null;

  return (
    <nav aria-label="Document sections" className="dossier-toc">
      <button
        type="button"
        className="dossier-toc-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <List size={12} />
          <span>DOCUMENT SECTIONS ({sections.length})</span>
        </span>
        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>

      {expanded && (
        <ol className="dossier-toc-list">
          {sections.map((sec, idx) => {
            const indentLevel = Math.max(0, Math.min(4, sec.level - 2));
            return (
              <li key={`${sec.id}-${idx}`}>
                <button
                  type="button"
                  className="dossier-toc-btn"
                  style={{ paddingLeft: `${8 + indentLevel * 14}px` }}
                  onClick={() => onSelectSection(sec.id)}
                >
                  <span style={{ color: 'var(--text-muted)', fontSize: '10px', flexShrink: 0 }}>
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <span
                    style={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {sec.title}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </nav>
  );
}
