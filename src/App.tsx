import { useEffect, useState } from 'react';
import { TopBar } from './components/TopBar.tsx';
import { StudyWorkspace } from './components/StudyWorkspace.tsx';
import { BackendOrchestratorView } from './components/BackendOrchestratorView.tsx';
import { SelfUpdaterView } from './components/SelfUpdaterView.tsx';
import { SpecAuditView } from './components/SpecAuditView.tsx';
import { BuildCenterView } from './components/BuildCenterView.tsx';
import { NewDeckModal } from './components/NewDeckModal.tsx';
import { DEFAULT_BACKEND_SETTINGS, SEED_DECKS } from './data/seedDecks.ts';
import type {
  ActiveView,
  BackendSettings,
  OllamaRuntimeState,
  StudyDeck,
  UpdateScanReport,
} from './types/quizzedlet.ts';

const STORAGE_KEYS = {
  decks: 'quizzedlet_decks_v26',
  settings: 'quizzedlet_settings_v26',
  theme: 'quizzedlet_theme_v26',
  scanReport: 'quizzedlet_scan_report_v26',
};

function readStoredJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [activeView, setActiveView] = useState<ActiveView>('study');
  const [decks, setDecks] = useState<StudyDeck[]>(() =>
    readStoredJson<StudyDeck[]>(STORAGE_KEYS.decks, SEED_DECKS)
  );
  const [activeDeckId, setActiveDeckId] = useState<string>(() => {
    const stored = readStoredJson<StudyDeck[]>(STORAGE_KEYS.decks, SEED_DECKS);
    return stored[0]?.id ?? SEED_DECKS[0].id;
  });
  const [settings, setSettings] = useState<BackendSettings>(() => ({
    ...DEFAULT_BACKEND_SETTINGS,
    ...readStoredJson<Partial<BackendSettings>>(STORAGE_KEYS.settings, {}),
  }));
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEYS.theme) === 'dark';
    } catch {
      return false;
    }
  });
  const [scanReport, setScanReport] = useState<UpdateScanReport | null>(() =>
    readStoredJson<UpdateScanReport | null>(STORAGE_KEYS.scanReport, null)
  );
  const [ollamaState, setOllamaState] = useState<OllamaRuntimeState>({
    status: 'idle',
    managedByApp: false,
    installedModels: [],
    activeModel: DEFAULT_BACKEND_SETTINGS.localWorkhorseModel,
    pullProgressPct: 0,
    statusDetail:
      'Click "Probe Local Daemon" to attach to a running Ollama server on localhost:11434 or your LAN host.',
  });
  const [newDeckModalOpen, setNewDeckModalOpen] = useState(false);

  // Sync light/dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem(STORAGE_KEYS.theme, darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage quota errors
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.decks, JSON.stringify(decks));
    } catch {
      // Ignore storage quota errors
    }
  }, [decks]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
    }
  }, [settings]);

  useEffect(() => {
    if (!scanReport) return;
    try {
      window.localStorage.setItem(STORAGE_KEYS.scanReport, JSON.stringify(scanReport));
    } catch {
      // Ignore storage quota errors
    }
  }, [scanReport]);

  const handleUpdateDeck = (updated: StudyDeck) => {
    setDecks((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
  };

  const handleDeleteDeck = (deckId: string) => {
    setDecks((prev) => {
      const remaining = prev.filter((d) => d.id !== deckId);
      if (activeDeckId === deckId && remaining.length > 0) {
        setActiveDeckId(remaining[0].id);
      }
      return remaining;
    });
  };

  const handleDeckCreated = (deck: StudyDeck) => {
    setDecks((prev) => [deck, ...prev]);
    setActiveDeckId(deck.id);
    setActiveView('study');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <TopBar
        activeView={activeView}
        onSelectView={setActiveView}
        onOpenNewDeck={() => setNewDeckModalOpen(true)}
      />

      {activeView === 'study' && (
        <StudyWorkspace
          decks={decks}
          activeDeckId={activeDeckId}
          settings={settings}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((prev) => !prev)}
          onSelectDeck={setActiveDeckId}
          onUpdateDeck={handleUpdateDeck}
          onDeleteDeck={handleDeleteDeck}
          onOpenNewDeck={() => setNewDeckModalOpen(true)}
          onJumpToBackends={() => setActiveView('backends')}
        />
      )}

      {activeView === 'backends' && (
        <BackendOrchestratorView
          settings={settings}
          ollamaState={ollamaState}
          onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
          onUpdateOllamaState={(patch) => setOllamaState((prev) => ({ ...prev, ...patch }))}
        />
      )}

      {activeView === 'updater' && (
        <SelfUpdaterView
          settings={settings}
          report={scanReport}
          onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
          onReportUpdated={setScanReport}
        />
      )}

      {activeView === 'spec' && <SpecAuditView />}

      {activeView === 'builds' && <BuildCenterView />}

      <NewDeckModal
        isOpen={newDeckModalOpen}
        settings={settings}
        onClose={() => setNewDeckModalOpen(false)}
        onDeckCreated={handleDeckCreated}
      />
    </div>
  );
}
