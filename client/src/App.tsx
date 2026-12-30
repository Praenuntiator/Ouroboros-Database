import { MediaHudProvider, useMediaHud } from './context/MediaHudContext';
import { TopTelemetryBar } from './components/TopTelemetryBar';
import { ArchiveIndexRail } from './components/ArchiveIndexRail';
import { TerminalWorkspace } from './components/TerminalWorkspace';
import { VideoViewport } from './components/VideoViewport';
import { AudioDeck } from './components/AudioDeck';
import { IngestModal } from './components/IngestModal';

function HudShell() {
  const { scanlines, railCollapsed, toggleRail, videoCollapsed, toggleVideo } = useMediaHud();

  return (
    <div className={`hud-root${scanlines ? ' scanlines' : ''}`}>
      <TopTelemetryBar />
      <div className="hud-body">
        {(!railCollapsed || !videoCollapsed) && (
          <div
            className="mobile-drawer-backdrop"
            role="presentation"
            onClick={() => {
              if (!railCollapsed) toggleRail();
              if (!videoCollapsed) toggleVideo();
            }}
          />
        )}
        <ArchiveIndexRail />
        <TerminalWorkspace />
        <VideoViewport />
      </div>
      <AudioDeck />
      <IngestModal />
    </div>
  );
}

export function App() {
  return (
    <MediaHudProvider>
      <HudShell />
    </MediaHudProvider>
  );
}

export default App;
