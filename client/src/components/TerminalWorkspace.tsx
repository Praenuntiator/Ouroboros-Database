import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Terminal as TerminalIcon } from 'lucide-react';
import { useMediaHud } from '../context/MediaHudContext';
import { extractSectionsFallback, slugifyHeading } from '../utils/dossierText';
import { BacklinksPanel } from './BacklinksPanel';
import { DossierAudioPanel } from './DossierAudioPanel';
import { DossierHeader } from './DossierHeader';
import { DossierRenderer } from './DossierRenderer';
import { DossierToc } from './DossierToc';
import { ImageLightbox, type LightboxImage } from './ImageLightbox';

export function TerminalWorkspace() {
  const {
    allEntries,
    activeEntry,
    status,
    clearance,
    openEntry,
    resolveEntry,
    canGoBack,
    canGoForward,
    goBack,
    goForward,
    breadcrumbs,
    pendingSection,
    clearPendingSection,
    shellCollapsed,
    toggleShell,
    mountVideo,
    activeAudio,
    queueAudio,
    stopAudio,
    terminalLines,
    runCommand,
  } = useMediaHud();

  const [cmdInput, setCmdInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null);

  const readerScrollRef = useRef<HTMLDivElement | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!shellCollapsed) {
      logEndRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [terminalLines, shellCollapsed]);

  const scrollToSection = (sectionId: string) => {
    const container = readerScrollRef.current;
    if (!container || !sectionId) return;

    const targetSlug = slugifyHeading(sectionId);
    const exact =
      document.getElementById(sectionId) ??
      document.getElementById(targetSlug) ??
      Array.from(container.querySelectorAll('h2, h3, h4, h5, h6')).find(
        (el) =>
          el.id === sectionId ||
          el.id === targetSlug ||
          slugifyHeading(el.textContent ?? '') === targetSlug
      );

    if (exact) {
      exact.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
  };

  const prevEntryIdRef = useRef<string | null>(null);

  // Scroll to pending [[Target#Section]] anchor or reset scroll position on dossier switch
  useEffect(() => {
    if (!activeEntry) return;
    const switchedEntry = prevEntryIdRef.current !== activeEntry.id;
    prevEntryIdRef.current = activeEntry.id;

    if (pendingSection) {
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          scrollToSection(pendingSection);
          clearPendingSection();
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        window.cancelAnimationFrame(raf2);
      };
    }

    if (switchedEntry && readerScrollRef.current) {
      readerScrollRef.current.scrollTop = 0;
    }
    return undefined;
  }, [activeEntry?.id, pendingSection, clearPendingSection]);

  const sections = useMemo(() => {
    if (!activeEntry || activeEntry.locked) return [];
    if (activeEntry.sections && activeEntry.sections.length > 0) {
      return activeEntry.sections;
    }
    return extractSectionsFallback(activeEntry.bodyMarkdown, clearance);
  }, [activeEntry, clearance]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmdInput.trim()) return;
    const val = cmdInput;
    setHistory((prev) => [val, ...prev.slice(0, 49)]);
    setHistIdx(-1);
    setCmdInput('');
    await runCommand(val);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.min(histIdx + 1, history.length - 1);
      if (history[next] !== undefined) {
        setHistIdx(next);
        setCmdInput(history[next]);
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = histIdx - 1;
      if (next < 0) {
        setHistIdx(-1);
        setCmdInput('');
      } else if (history[next] !== undefined) {
        setHistIdx(next);
        setCmdInput(history[next]);
      }
    }
  };

  return (
    <main
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--bg-root)',
        overflow: 'hidden',
        minWidth: 0,
      }}
    >
      {/* Dossier Reader */}
      <div
        ref={readerScrollRef}
        style={{ flex: 1, overflowY: 'auto', padding: '16px 22px 28px', minHeight: 0 }}
      >
        {!activeEntry ? (
          <div style={{ color: 'var(--text-muted)', fontSize: '12px' }}>
            SELECT A RECORD FROM THE ARCHIVE INDEX OR RUN &quot;open &lt;title&gt;&quot;.
          </div>
        ) : (
          <>
            <DossierHeader
              entry={activeEntry}
              allEntries={allEntries}
              canGoBack={canGoBack}
              canGoForward={canGoForward}
              onGoBack={goBack}
              onGoForward={goForward}
              breadcrumbs={breadcrumbs}
              onOpenEntry={(id) => void openEntry(id)}
              onMountVideo={mountVideo}
              onQueueAudio={queueAudio}
            />

            {!activeEntry.locked && (
              <DossierToc sections={sections} onSelectSection={scrollToSection} />
            )}

            <DossierRenderer
              entry={activeEntry}
              allEntries={allEntries}
              subHubIds={status?.subHubIds}
              clearance={clearance}
              resolveEntry={resolveEntry}
              onOpenEntry={(idOrTitle, section) => void openEntry(idOrTitle, { section })}
              onOpenLightbox={setLightboxImage}
            />

            {!activeEntry.locked && (
              <DossierAudioPanel
                entryId={activeEntry.id}
                tracks={activeEntry.media.filter((m) => m.type === 'audio')}
                activeAudio={activeAudio}
                onQueueAudio={queueAudio}
                onStopAudio={stopAudio}
                onMountVideo={mountVideo}
              />
            )}

            {!activeEntry.locked && (
              <BacklinksPanel
                referencedBy={activeEntry.referencedBy}
                restrictedBacklinkCount={activeEntry.restrictedBacklinkCount}
                onOpenEntry={(id) => void openEntry(id)}
              />
            )}
          </>
        )}
      </div>

      {/* Collapsible Bottom Interactive Command Shell */}
      <div
        style={{
          height: shellCollapsed ? '30px' : '160px',
          borderTop: '1px solid var(--border-subtle)',
          background: 'var(--bg-panel)',
          display: 'flex',
          flexDirection: 'column',
          flexShrink: 0,
          transition: 'height 140ms ease',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '6px',
            padding: '4px 12px',
            height: '30px',
            borderBottom: shellCollapsed ? 'none' : '1px solid var(--border-subtle)',
            fontSize: '10px',
            color: 'var(--text-secondary)',
            letterSpacing: '0.09em',
            flexShrink: 0,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <TerminalIcon size={11} />
            <span>COMMAND SHELL</span>
          </span>
          <button
            type="button"
            className="hud-icon-btn"
            onClick={toggleShell}
            aria-label={shellCollapsed ? 'Expand command shell' : 'Collapse command shell'}
            title={shellCollapsed ? 'Expand command shell' : 'Collapse command shell'}
            style={{ padding: '2px 5px' }}
          >
            {shellCollapsed ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
          </button>
        </div>

        {!shellCollapsed && (
          <>
            <div
              style={{
                flex: 1,
                overflowY: 'auto',
                padding: '6px 12px',
                fontSize: '11px',
                whiteSpace: 'pre-wrap',
                minHeight: 0,
              }}
            >
              {terminalLines.map((l) => (
                <div
                  key={l.id}
                  style={{
                    color:
                      l.kind === 'cmd'
                        ? 'var(--accent)'
                        : l.kind === 'warn'
                          ? 'var(--text-primary)'
                          : 'var(--text-secondary)',
                    marginBottom: '2px',
                  }}
                >
                  {l.text}
                </div>
              ))}
              <div ref={logEndRef} />
            </div>

            <form
              onSubmit={(e) => void handleSubmit(e)}
              style={{
                display: 'flex',
                alignItems: 'center',
                borderTop: '1px solid var(--border-subtle)',
                padding: '5px 12px',
                gap: '8px',
                flexShrink: 0,
              }}
            >
              <span style={{ color: 'var(--accent)', fontSize: '12px' }}>&gt;</span>
              <input
                type="text"
                aria-label="Terminal command input"
                value={cmdInput}
                onChange={(e) => setCmdInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="help | ls | search <query> | open <title> | cat <id> | auth <tier> | offline"
                style={{
                  flex: 1,
                  background: 'transparent',
                  border: 'none',
                  outline: 'none',
                  color: 'var(--text-primary)',
                  fontSize: '11px',
                  minWidth: 0,
                }}
              />
            </form>
          </>
        )}
      </div>

      <ImageLightbox image={lightboxImage} onClose={() => setLightboxImage(null)} />
    </main>
  );
}
