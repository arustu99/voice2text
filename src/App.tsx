import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, FileText, Lock, Mic, Plus, Printer, Shield } from 'lucide-react';
import { getVaultStatus, saveEncryptedVault } from './lib/cryptoVault';
import type { Book, Chapter, VaultPayload } from './types/book';
import { countWords, createStarterBook } from './types/book';
import { VaultLockScreen } from './components/VaultLockScreen';
import { RecordStudio } from './components/RecordStudio';
import { ManuscriptEditor } from './components/ManuscriptEditor';
import { PrintPreviewStudio } from './components/PrintPreviewStudio';
import { VaultLibraryManager } from './components/VaultLibraryManager';
import { PWAInstallButton } from './components/PWAInstallButton';
import { useOnlineStatus } from './hooks/useOnlineStatus';

type ActiveTab = 'record' | 'edit' | 'print' | 'vault';

export default function App() {
  const isOnline = useOnlineStatus();

  // Boot check for existing encrypted IndexedDB vault
  const [bootChecked, setBootChecked] = useState(false);
  const [vaultExists, setVaultExists] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | undefined>(undefined);

  // In-memory decryption key & unlocked state (never written to localStorage/sessionStorage)
  const [cryptoKey, setCryptoKey] = useState<CryptoKey | null>(null);
  const [saltBase64, setSaltBase64] = useState<string>('');
  const [payload, setPayload] = useState<VaultPayload | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('record');
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'error'>('saved');

  const saveTimerRef = useRef<number | null>(null);
  const latestStateRef = useRef<{
    key: CryptoKey | null;
    salt: string;
    payload: VaultPayload | null;
  }>({ key: null, salt: '', payload: null });

  useEffect(() => {
    latestStateRef.current = { key: cryptoKey, salt: saltBase64, payload };
  }, [cryptoKey, saltBase64, payload]);

  useEffect(() => {
    getVaultStatus()
      .then((status) => {
        setVaultExists(status.exists);
        setLastUpdatedAt(status.updatedAt);
      })
      .finally(() => setBootChecked(true));
  }, []);

  const persistImmediately = useCallback(async () => {
    const { key, salt, payload: currentPayload } = latestStateRef.current;
    if (!key || !salt || !currentPayload) return;
    setSaveStatus('saving');
    try {
      await saveEncryptedVault(key, salt, currentPayload);
      setSaveStatus('saved');
      setLastUpdatedAt(currentPayload.updatedAt);
      setVaultExists(true);
    } catch {
      setSaveStatus('error');
    }
  }, []);

  // Flush encrypted save when Android browser backgrounds or hides page
  useEffect(() => {
    const handleVisibilityOrHide = () => {
      if (document.visibilityState === 'hidden') {
        if (saveTimerRef.current) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        persistImmediately();
      }
    };
    window.addEventListener('pagehide', handleVisibilityOrHide);
    document.addEventListener('visibilitychange', handleVisibilityOrHide);
    return () => {
      window.removeEventListener('pagehide', handleVisibilityOrHide);
      document.removeEventListener('visibilitychange', handleVisibilityOrHide);
    };
  }, [persistImmediately]);

  const commitPayloadUpdate = useCallback(
    (updater: (prev: VaultPayload) => VaultPayload) => {
      const current = latestStateRef.current.payload;
      if (!current) return;
      const next = updater(current);
      const stamped: VaultPayload = {
        ...next,
        updatedAt: Date.now(),
      };
      latestStateRef.current.payload = stamped;
      setPayload(stamped);

      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
      setSaveStatus('saving');
      saveTimerRef.current = window.setTimeout(async () => {
        const { key, salt, payload: latestPayload } = latestStateRef.current;
        if (!key || !salt || !latestPayload) return;
        try {
          await saveEncryptedVault(key, salt, latestPayload);
          setSaveStatus('saved');
          setLastUpdatedAt(latestPayload.updatedAt);
          setVaultExists(true);
        } catch {
          setSaveStatus('error');
        }
      }, 250);
    },
    []
  );

  const activeBook = useMemo<Book | null>(() => {
    if (!payload || payload.books.length === 0) return null;
    return payload.books.find((b) => b.id === payload.activeBookId) ?? payload.books[0];
  }, [payload]);

  const activeChapter = useMemo<Chapter | null>(() => {
    if (!activeBook || activeBook.chapters.length === 0) return null;
    return (
      activeBook.chapters.find((c) => c.id === activeBook.activeChapterId) ??
      activeBook.chapters[0]
    );
  }, [activeBook]);

  const handleUnlocked = (result: {
    key: CryptoKey;
    saltBase64: string;
    payload: VaultPayload;
  }) => {
    setCryptoKey(result.key);
    setSaltBase64(result.saltBase64);
    setPayload(result.payload);
    setVaultExists(true);
    setLastUpdatedAt(result.payload.updatedAt);
    setSaveStatus('saved');
  };

  const handleLockVault = async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    await persistImmediately();
    setCryptoKey(null);
    setSaltBase64('');
    setPayload(null);
  };

  const updateActiveBook = (updater: (book: Book) => Book) => {
    if (!activeBook) return;
    commitPayloadUpdate((prev) => ({
      ...prev,
      books: prev.books.map((b) =>
        b.id === activeBook.id ? { ...updater(b), updatedAt: Date.now() } : b
      ),
    }));
  };

  const handleUpdateBookMeta = (
    updates: Partial<Pick<Book, 'title' | 'subtitle' | 'author' | 'pageFormat'>>
  ) => {
    updateActiveBook((b) => ({ ...b, ...updates }));
  };

  const handleUpdateChapterMeta = (
    chapterId: string,
    updates: Partial<Pick<Chapter, 'title' | 'number'>>
  ) => {
    updateActiveBook((b) => ({
      ...b,
      chapters: b.chapters.map((ch) =>
        ch.id === chapterId ? { ...ch, ...updates, updatedAt: Date.now() } : ch
      ),
    }));
  };

  const handleUpdateChapterContent = (chapterId: string, content: string) => {
    updateActiveBook((b) => ({
      ...b,
      chapters: b.chapters.map((ch) =>
        ch.id === chapterId ? { ...ch, content, updatedAt: Date.now() } : ch
      ),
    }));
  };

  const handleAppendChapterText = (
    chapterId: string,
    newText: string,
    incrementSession: boolean
  ) => {
    updateActiveBook((b) => ({
      ...b,
      chapters: b.chapters.map((ch) => {
        if (ch.id !== chapterId) return ch;
        const existing = ch.content.trim();
        const combined = existing ? `${existing}\n\n${newText.trim()}` : newText.trim();
        return {
          ...ch,
          content: combined,
          updatedAt: Date.now(),
          recordingSessions: incrementSession
            ? ch.recordingSessions + 1
            : ch.recordingSessions,
        };
      }),
    }));
  };

  const handleSelectChapter = (chapterId: string) => {
    updateActiveBook((b) => ({ ...b, activeChapterId: chapterId }));
  };

  const handleCreateChapter = () => {
    updateActiveBook((b) => {
      const nextNum =
        b.chapters.reduce((max, c) => Math.max(max, c.number), 0) + 1;
      const newChapter: Chapter = {
        id: crypto.randomUUID(),
        number: nextNum,
        title: `Chapter ${nextNum}`,
        content: '',
        updatedAt: Date.now(),
        recordingSessions: 0,
      };
      return {
        ...b,
        chapters: [...b.chapters, newChapter],
        activeChapterId: newChapter.id,
      };
    });
  };

  const handleDeleteChapter = (chapterId: string) => {
    updateActiveBook((b) => {
      if (b.chapters.length <= 1) return b;
      const filtered = b.chapters.filter((c) => c.id !== chapterId);
      const nextActive =
        b.activeChapterId === chapterId ? filtered[0].id : b.activeChapterId;
      return {
        ...b,
        chapters: filtered,
        activeChapterId: nextActive,
      };
    });
  };

  const handleMoveChapter = (chapterId: string, direction: 'up' | 'down') => {
    updateActiveBook((b) => {
      const idx = b.chapters.findIndex((c) => c.id === chapterId);
      if (idx < 0) return b;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= b.chapters.length) return b;
      const nextChapters = [...b.chapters];
      const [moved] = nextChapters.splice(idx, 1);
      nextChapters.splice(targetIdx, 0, moved);
      return { ...b, chapters: nextChapters };
    });
  };

  const handleSelectBook = (bookId: string) => {
    commitPayloadUpdate((prev) => ({
      ...prev,
      activeBookId: bookId,
    }));
    setActiveTab('record');
  };

  const handleCreateBook = (title: string) => {
    const newBook = createStarterBook();
    newBook.title = title;
    commitPayloadUpdate((prev) => ({
      ...prev,
      books: [newBook, ...prev.books],
      activeBookId: newBook.id,
    }));
    setActiveTab('record');
  };

  const handleDeleteBook = (bookId: string) => {
    commitPayloadUpdate((prev) => {
      if (prev.books.length <= 1) return prev;
      const remaining = prev.books.filter((b) => b.id !== bookId);
      const nextActiveId =
        prev.activeBookId === bookId ? remaining[0].id : prev.activeBookId;
      return {
        ...prev,
        books: remaining,
        activeBookId: nextActiveId,
      };
    });
  };

  if (!bootChecked) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm text-slate-500">Checking encrypted local storage...</p>
      </div>
    );
  }

  if (!cryptoKey || !payload || !activeBook || !activeChapter) {
    return (
      <VaultLockScreen
        vaultExists={vaultExists}
        lastUpdatedAt={lastUpdatedAt}
        onUnlocked={handleUnlocked}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Top Bar (3-zone Top Bar Contract) */}
      <header className="no-print hidden lg:block sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-3.5">
          {/* Zone 1: Single-line wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('record')}
            className="font-display text-xl font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            FolioVoice
          </button>

          {/* Zone 2: Clean single-line navigation links */}
          <nav className="flex items-center gap-7 text-sm font-medium text-slate-600" aria-label="Workspace">
            {(
              [
                { id: 'record', label: 'Record' },
                { id: 'edit', label: 'Write & Edit' },
                { id: 'print', label: 'Pages & Print' },
                { id: 'vault', label: 'Library & Vault' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === item.id
                    ? 'text-slate-900 underline decoration-blue-700 decoration-2 underline-offset-8'
                    : 'hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={handleLockVault}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Lock className="h-3.5 w-3.5" />
              Lock Vault
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Sticky Top App Bar (compact 56px) */}
      <header className="no-print lg:hidden sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-md pt-safe">
        <button
          type="button"
          onClick={() => setActiveTab('vault')}
          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100"
          aria-label="Open book library"
        >
          <BookOpen className="h-5 w-5" />
        </button>

        <div className="min-w-0 flex-1 text-center">
          <p className="truncate font-display text-sm font-semibold text-slate-900">
            {activeBook.title || 'Untitled Manuscript'}
          </p>
          <p className="truncate text-[11px] text-slate-500">
            Ch. {activeChapter.number}: {activeChapter.title || 'Untitled'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleLockVault}
          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100"
          aria-label="Lock encrypted vault"
        >
          <Lock className="h-4 w-4" />
        </button>
      </header>

      {/* Offline Banner */}
      {!isOnline && (
        <div className="no-print border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs font-medium text-amber-900">
          Offline Mode — Live speech and AES-256-GCM local saving remain active on your device.
        </div>
      )}

      {/* Main Responsive Workspace */}
      <div className="mx-auto max-w-7xl px-4 py-5 pb-24 sm:px-6 lg:grid lg:grid-cols-12 lg:gap-7 lg:py-8 lg:pb-12">
        {/* Desktop Chapter Sidebar */}
        <aside className="no-print hidden lg:col-span-3 lg:block">
          <div className="sticky top-24 space-y-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <p className="text-xs font-medium text-slate-500">Active Manuscript</p>
              <h2 className="mt-1 font-display text-lg font-semibold text-slate-900 [text-wrap:balance]">
                {activeBook.title || 'Untitled Manuscript'}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {activeBook.author ? `By ${activeBook.author}` : 'Author not set'} ·{' '}
                {saveStatus === 'saving'
                  ? 'Encrypting...'
                  : saveStatus === 'error'
                    ? 'Save error'
                    : 'Encrypted locally'}
              </p>

              <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4">
                <span className="text-xs font-semibold text-slate-700">Chapters</span>
                <button
                  type="button"
                  onClick={handleCreateChapter}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Chapter
                </button>
              </div>

              <div className="mt-2.5 space-y-1">
                {activeBook.chapters.map((ch) => {
                  const isCurrent = ch.id === activeChapter.id;
                  const words = countWords(ch.content);
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => handleSelectChapter(ch.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left transition-colors ${
                        isCurrent
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold">
                          Ch. {ch.number}: {ch.title || 'Untitled'}
                        </p>
                      </div>
                      <span
                        className={`font-mono-tabular text-[11px] shrink-0 ${
                          isCurrent ? 'text-slate-300' : 'text-slate-400'
                        }`}
                      >
                        {words}w
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
              <p className="text-xs font-medium text-slate-700">
                Android & Offline App
              </p>
              <p className="text-xs leading-relaxed text-slate-500">
                Install FolioVoice on your home screen to record chapters offline with encrypted storage.
              </p>
              <PWAInstallButton variant="card" />
            </div>
          </div>
        </aside>

        {/* Active Studio Panel */}
        <main className="lg:col-span-9">
          {activeTab === 'record' && (
            <RecordStudio
              book={activeBook}
              chapter={activeChapter}
              onUpdateBookMeta={handleUpdateBookMeta}
              onUpdateChapterMeta={handleUpdateChapterMeta}
              onSelectChapter={handleSelectChapter}
              onCreateChapter={handleCreateChapter}
              onAppendChapterText={handleAppendChapterText}
            />
          )}

          {activeTab === 'edit' && (
            <ManuscriptEditor
              book={activeBook}
              chapter={activeChapter}
              onUpdateBookMeta={handleUpdateBookMeta}
              onUpdateChapterMeta={handleUpdateChapterMeta}
              onUpdateChapterContent={handleUpdateChapterContent}
              onSelectChapter={handleSelectChapter}
              onCreateChapter={handleCreateChapter}
              onDeleteChapter={handleDeleteChapter}
              onMoveChapter={handleMoveChapter}
              onOpenPrintStudio={() => setActiveTab('print')}
            />
          )}

          {activeTab === 'print' && (
            <PrintPreviewStudio
              book={activeBook}
              activeChapterId={activeChapter.id}
            />
          )}

          {activeTab === 'vault' && (
            <VaultLibraryManager
              payload={payload}
              activeBookId={activeBook.id}
              onSelectBook={handleSelectBook}
              onCreateBook={handleCreateBook}
              onDeleteBook={handleDeleteBook}
              onRekeySuccess={({ key, saltBase64: nextSalt }) => {
                setCryptoKey(key);
                setSaltBase64(nextSalt);
              }}
              onRestoreSuccess={handleUnlocked}
              onLockVault={handleLockVault}
            />
          )}
        </main>
      </div>

      {/* Print Preview Studio renders its print-only sheets at root level when active, OR let's make sure PrintPreviewStudio works when active!
          Note: PrintPreviewStudio is mounted when activeTab === 'print', which is where users select pages and press Print. */}

      {/* Mobile Fixed Thumb-Zone Bottom Tab Bar (64px) */}
      <nav
        className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-md pb-safe"
        aria-label="Mobile navigation"
      >
        <div className="grid h-16 grid-cols-4 items-center">
          {(
            [
              { id: 'record', label: 'Record', Icon: Mic },
              { id: 'edit', label: 'Edit', Icon: FileText },
              { id: 'print', label: 'Print', Icon: Printer },
              { id: 'vault', label: 'Vault', Icon: Shield },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`flex min-h-[48px] flex-col items-center justify-center gap-1 transition-colors ${
                  active ? 'text-blue-700' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="text-[11px] font-medium tracking-tight whitespace-nowrap">
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
