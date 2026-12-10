import { useEffect, useState } from 'react';
import { TopBar } from './components/TopBar.tsx';
import { StudyWorkspace } from './components/StudyWorkspace.tsx';
import { BackendOrchestratorView } from './components/BackendOrchestratorView.tsx';
import { SelfUpdaterView } from './components/SelfUpdaterView.tsx';
import { SpecAuditView } from './components/SpecAuditView.tsx';
import { BuildCenterView } from './components/BuildCenterView.tsx';
import { NewDeckModal } from './components/NewDeckModal.tsx';
import {
  DEFAULT_BACKEND_SETTINGS,
  SEED_DECKS,
  SEED_FOLDERS,
} from './data/seedDecks.ts';
import type {
  ActiveView,
  BackendSettings,
  OllamaRuntimeState,
  StudyDeck,
  StudyFolder,
  UpdateScanReport,
} from './types/quizzedlet.ts';
import {
  deleteDeckPromoteChildren,
  deleteFolderKeepDecks,
  mergeDecksIntoParentWithSubdecks,
  mergeSubdecks,
  moveDeckInHierarchy,
  promoteSubdeckToTopLevel,
  transferFlashcardBetweenDecks,
} from './utils/deckHierarchy.ts';
import { probeOllamaModels } from './utils/ollamaClient.ts';
import { isTauriRuntime } from './utils/tauriBridge.ts';

const STORAGE_KEYS = {
  decks: 'quizzedlet_decks_v26',
  folders: 'quizzedlet_folders_v26',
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
  const [folders, setFolders] = useState<StudyFolder[]>(() =>
    readStoredJson<StudyFolder[]>(STORAGE_KEYS.folders, SEED_FOLDERS)
  );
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
    installedModelDetails: [],
    activeModel: DEFAULT_BACKEND_SETTINGS.localWorkhorseModel,
    pullProgressPct: 0,
    statusDetail:
      'Click "Probe Local Daemon" to attach to a running Ollama server on localhost:11434 or your LAN host.',
  });
  const [newDeckModalOpen, setNewDeckModalOpen] = useState(false);
  const [newDeckMinimized, setNewDeckMinimized] = useState(false);
  const [newDeckTarget, setNewDeckTarget] = useState<{
    folderId: string | null;
    parentDeckId: string | null;
    appendToDeckId: string | null;
  }>({ folderId: null, parentDeckId: null, appendToDeckId: null });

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
      window.localStorage.setItem(STORAGE_KEYS.folders, JSON.stringify(folders));
    } catch {
      // Ignore storage quota errors
    }
  }, [folders]);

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

  // Auto-detect installed local Ollama models on startup ONLY in Tauri desktop/mobile builds
  useEffect(() => {
    const isTauriApp = isTauriRuntime();
    if (!isTauriApp) return;
    let active = true;
    void probeOllamaModels(settings.localEndpoint, {
      autoSpawnInTauri: false,
      timeoutMs: 1500,
    }).then((res) => {
      if (!active || !res.reachable) return;
      const names = res.models.map((m) => m.name);
      setOllamaState((prev) => ({
        ...prev,
        status: 'ready',
        managedByApp: res.managedByUs,
        installedModels: names,
        installedModelDetails: res.models,
        activeModel: names[0] ?? prev.activeModel,
        statusDetail: `Auto-detected local Ollama daemon (${names.length} model${names.length === 1 ? '' : 's'} installed).`,
        lastCheckedAt: new Date().toISOString(),
      }));
    });
    return () => {
      active = false;
    };
  }, [settings.localEndpoint]);

  const handleCreateFolder = (name: string): StudyFolder => {
    const trimmed = name.trim();
    const created: StudyFolder = {
      id: `folder-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      createdAt: new Date().toISOString().slice(0, 10),
    };
    setFolders((prev) => [...prev, created]);
    return created;
  };

  const handleRenameFolder = (folderId: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    setFolders((prev) =>
      prev.map((f) => (f.id === folderId ? { ...f, name: trimmed } : f))
    );
  };

  const handleDeleteFolder = (folderId: string) => {
    const result = deleteFolderKeepDecks(folders, decks, folderId);
    setFolders(result.folders);
    setDecks(result.decks);
  };

  const handleMoveDeck = (
    deckId: string,
    targetFolderId: string | null,
    targetParentDeckId: string | null
  ) => {
    setDecks((prev) =>
      moveDeckInHierarchy(prev, deckId, targetFolderId, targetParentDeckId)
    );
  };

  const handlePromoteSubdeck = (subdeckId: string, targetFolderId?: string | null) => {
    setDecks((prev) => promoteSubdeckToTopLevel(prev, subdeckId, targetFolderId));
  };

  const handleMergeDecks = (
    sourceDeckId: string,
    targetDeckId: string,
    mergedTitle?: string
  ) => {
    let nextActiveId = targetDeckId;
    setDecks((prev) => {
      const result = mergeDecksIntoParentWithSubdecks(
        prev,
        sourceDeckId,
        targetDeckId,
        mergedTitle
      );
      nextActiveId = result.mergedParentId;
      return result.decks;
    });
    setActiveDeckId(nextActiveId);
  };

  const handleMergeSubdecks = (
    sourceSubdeckId: string,
    targetSubdeckId: string,
    mergedTitle?: string
  ) => {
    let nextActiveId = targetSubdeckId;
    setDecks((prev) => {
      const result = mergeSubdecks(prev, sourceSubdeckId, targetSubdeckId, mergedTitle);
      nextActiveId = result.mergedDeckId;
      return result.decks;
    });
    setActiveDeckId(nextActiveId);
  };

  const handleTransferFlashcard = (
    sourceDeckId: string,
    cardId: string,
    targetDeckId: string,
    mode: 'copy' | 'move'
  ) => {
    setDecks((prev) =>
      transferFlashcardBetweenDecks(prev, sourceDeckId, cardId, targetDeckId, mode)
    );
  };

  const handleUpdateDeck = (updated: StudyDeck) => {
    setDecks((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
  };

  const handleDeleteDeck = (deckId: string) => {
    setDecks((prev) => {
      const remaining = deleteDeckPromoteChildren(prev, deckId);
      if (activeDeckId === deckId && remaining.length > 0) {
        setActiveDeckId(remaining[0].id);
      }
      return remaining;
    });
  };

  const handleOpenNewDeck = (opts?: {
    folderId?: string | null;
    parentDeckId?: string | null;
    appendToDeckId?: string | null;
  }) => {
    // If modal is already open & minimized (e.g. generating in background), restore it without losing progress
    if (newDeckModalOpen && newDeckMinimized) {
      setNewDeckMinimized(false);
      return;
    }
    setNewDeckTarget({
      folderId: opts?.folderId ?? null,
      parentDeckId: opts?.parentDeckId ?? null,
      appendToDeckId: opts?.appendToDeckId ?? null,
    });
    setNewDeckMinimized(false);
    setNewDeckModalOpen(true);
  };

  const handleDecksCreated = (
    createdDecks: StudyDeck[],
    options?: { autoSelect?: boolean; selectDeckId?: string }
  ) => {
    if (createdDecks.length === 0) return;
    setDecks((prev) => [...createdDecks, ...prev]);
    if (options?.autoSelect !== false) {
      setActiveDeckId(options?.selectDeckId ?? createdDecks[0].id);
      setActiveView('study');
    }
  };

  const handleDeckExpanded = (
    updatedDeck: StudyDeck,
    options?: { autoSelect?: boolean }
  ) => {
    setDecks((prev) => prev.map((d) => (d.id === updatedDeck.id ? updatedDeck : d)));
    if (options?.autoSelect !== false) {
      setActiveDeckId(updatedDeck.id);
      setActiveView('study');
    }
  };

  const appendToDeck = newDeckTarget.appendToDeckId
    ? decks.find((d) => d.id === newDeckTarget.appendToDeckId) ?? null
    : null;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <TopBar
        activeView={activeView}
        onSelectView={setActiveView}
        onOpenNewDeck={() => handleOpenNewDeck()}
      />

      {activeView === 'study' && (
        <StudyWorkspace
          folders={folders}
          decks={decks}
          activeDeckId={activeDeckId}
          settings={settings}
          ollamaState={ollamaState}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((prev) => !prev)}
          onUpdateOllamaState={(patch) => setOllamaState((prev) => ({ ...prev, ...patch }))}
          onSelectDeck={setActiveDeckId}
          onUpdateDeck={handleUpdateDeck}
          onDeleteDeck={handleDeleteDeck}
          onCreateFolder={handleCreateFolder}
          onRenameFolder={handleRenameFolder}
          onDeleteFolder={handleDeleteFolder}
          onMoveDeck={handleMoveDeck}
          onPromoteSubdeck={handlePromoteSubdeck}
          onMergeDecks={handleMergeDecks}
          onMergeSubdecks={handleMergeSubdecks}
          onTransferFlashcard={handleTransferFlashcard}
          onOpenNewDeck={handleOpenNewDeck}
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
        minimized={newDeckMinimized}
        settings={settings}
        ollamaState={ollamaState}
        folders={folders}
        decks={decks}
        initialFolderId={newDeckTarget.folderId}
        initialParentDeckId={newDeckTarget.parentDeckId}
        appendToDeck={appendToDeck}
        onCreateFolder={handleCreateFolder}
        onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
        onUpdateOllamaState={(patch) => setOllamaState((prev) => ({ ...prev, ...patch }))}
        onMinimize={() => setNewDeckMinimized(true)}
        onRestore={() => setNewDeckMinimized(false)}
        onOpenCreatedDeck={(deckId) => {
          setActiveDeckId(deckId);
          setActiveView('study');
          setNewDeckMinimized(false);
          setNewDeckModalOpen(false);
        }}
        onClose={() => {
          setNewDeckMinimized(false);
          setNewDeckModalOpen(false);
        }}
        onDecksCreated={handleDecksCreated}
        onDeckExpanded={handleDeckExpanded}
      />
    </div>
  );
}
