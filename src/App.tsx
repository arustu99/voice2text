import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { applyActionCode, onAuthStateChanged, signOut } from 'firebase/auth';
import { FileText, Lock, LogOut, Mic, Plus, Printer, RotateCcw, Shield, X } from 'lucide-react';
import { auth } from './lib/firebase';
import {
  getVaultStatus,
  loadAccountEncryptedCache,
  saveAccountEncryptedCache,
  saveEncryptedVault,
} from './lib/cryptoVault';
import {
  ensureAndLoadCloudLibrary,
  syncActiveBookSelection,
  syncBookFields,
  syncChapterContent,
  syncChapterMeta,
  syncChapterOrder,
  syncCreateBook,
  syncCreateChapter,
  syncDeleteBook,
  syncDeleteChapter,
  syncResetAllData,
} from './lib/firestoreBooks';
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

  // Boot & Firebase auth readiness
  const [bootChecked, setBootChecked] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [allowUnverifiedLocal, setAllowUnverifiedLocal] = useState(false);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);

  // Local passphrase vault status
  const [vaultExists, setVaultExists] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | undefined>(undefined);

  // Unlocked state (either Firebase account OR local passphrase key)
  const [cryptoKey, setCryptoKey] = useState<CryptoKey | null>(null);
  const [saltBase64, setSaltBase64] = useState<string>('');
  const [payload, setPayload] = useState<VaultPayload | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    const param = new URLSearchParams(window.location.search).get('tab');
    if (param === 'record' || param === 'edit' || param === 'print' || param === 'vault') {
      return param;
    }
    return 'record';
  });
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'error'>('saved');
  const [showResetModal, setShowResetModal] = useState(false);
  const [isResettingData, setIsResettingData] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const cloudTimersRef = useRef<Map<string, number>>(new Map());
  const latestStateRef = useRef<{
    key: CryptoKey | null;
    salt: string;
    payload: VaultPayload | null;
    user: User | null;
  }>({ key: null, salt: '', payload: null, user: null });

  const cloudSyncEnabled = Boolean(authUser && authUser.emailVerified && isOnline);

  useEffect(() => {
    latestStateRef.current = { key: cryptoKey, salt: saltBase64, payload, user: authUser };
  }, [cryptoKey, saltBase64, payload, authUser]);

  useEffect(() => {
    getVaultStatus()
      .then((status) => {
        setVaultExists(status.exists);
        setLastUpdatedAt(status.updatedAt);
      })
      .finally(() => setBootChecked(true));
  }, []);

  const loadAccountWorkspace = useCallback(async (user: User, forceLocalOnly = false) => {
    setAccountLoading(true);
    setAccountError(null);
    try {
      if (!forceLocalOnly && user.emailVerified && navigator.onLine) {
        const cloudPayload = await ensureAndLoadCloudLibrary(user);
        await saveAccountEncryptedCache(user.uid, cloudPayload);
        setPayload(cloudPayload);
        setLastUpdatedAt(cloudPayload.updatedAt);
        setSaveStatus('saved');
      } else {
        let localCache = await loadAccountEncryptedCache(user.uid);
        if (!localCache) {
          const starter = createStarterBook();
          if (user.displayName) starter.author = user.displayName;
          localCache = {
            version: 1,
            books: [starter],
            activeBookId: starter.id,
            updatedAt: Date.now(),
          };
          await saveAccountEncryptedCache(user.uid, localCache);
        }
        setPayload(localCache);
        setLastUpdatedAt(localCache.updatedAt);
        setSaveStatus('saved');
      }
    } catch (err) {
      // Fall back to encrypted offline cache if network/Firestore temporarily unreachable
      const cached = await loadAccountEncryptedCache(user.uid);
      if (cached) {
        setPayload(cached);
        setLastUpdatedAt(cached.updatedAt);
        setSaveStatus('saved');
      } else {
        setAccountError(err instanceof Error ? err.message : 'Could not load your account books.');
      }
    } finally {
      setAccountLoading(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    const oobCode = params.get('oobCode');

    if (mode === 'verifyEmail' && oobCode) {
      applyActionCode(auth, oobCode)
        .then(async () => {
          if (auth.currentUser) {
            await auth.currentUser.reload();
            await auth.currentUser.getIdToken(true);
            setAuthUser(auth.currentUser);
            if (auth.currentUser.emailVerified) {
              await loadAccountWorkspace(auth.currentUser);
            }
          }
        })
        .catch(() => {
          // Link may have already been applied once (e.g. link previewer); reload check below still unlocks
        })
        .finally(() => {
          params.delete('mode');
          params.delete('oobCode');
          params.delete('apiKey');
          params.delete('lang');
          const remaining = params.toString();
          const cleanUrl = `${window.location.pathname}${remaining ? `?${remaining}` : ''}${window.location.hash}`;
          window.history.replaceState({}, '', cleanUrl);
        });
    }

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      setAuthReady(true);

      if (!user) {
        setAllowUnverifiedLocal(false);
        setAccountError(null);
        // Clear account payload if not in manual local-passphrase mode
        if (!latestStateRef.current.key) {
          setPayload(null);
        }
        return;
      }

      if (user.emailVerified) {
        setCryptoKey(null);
        setSaltBase64('');
        await loadAccountWorkspace(user);
      }
    });

    return () => unsubscribe();
  }, [loadAccountWorkspace]);

  useEffect(() => {
    if (!authUser || authUser.emailVerified) return;

    let cancelled = false;
    const checkVerified = async () => {
      try {
        await authUser.reload();
        if (cancelled) return;
        const fresh = auth.currentUser;
        if (fresh?.emailVerified) {
          await fresh.getIdToken(true);
          setAuthUser(fresh);
          setCryptoKey(null);
          setSaltBase64('');
          await loadAccountWorkspace(fresh);
        }
      } catch {
        // ignore transient network errors while checking verification
      }
    };

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void checkVerified();
      }
    };

    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    const intervalId = window.setInterval(checkVerified, 5000);

    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.clearInterval(intervalId);
    };
  }, [authUser, loadAccountWorkspace]);

  const persistImmediately = useCallback(async () => {
    const { key, salt, payload: currentPayload, user } = latestStateRef.current;
    if (!currentPayload) return;

    if (user && (user.emailVerified || allowUnverifiedLocal)) {
      setSaveStatus('saving');
      try {
        await saveAccountEncryptedCache(user.uid, currentPayload);
        setSaveStatus('saved');
        setLastUpdatedAt(currentPayload.updatedAt);
      } catch {
        setSaveStatus('error');
      }
      return;
    }

    if (!key || !salt) return;
    setSaveStatus('saving');
    try {
      await saveEncryptedVault(key, salt, currentPayload);
      setSaveStatus('saved');
      setLastUpdatedAt(currentPayload.updatedAt);
      setVaultExists(true);
    } catch {
      setSaveStatus('error');
    }
  }, [allowUnverifiedLocal]);

  // Flush encrypted local save when Android browser backgrounds or hides page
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
        const { key, salt, payload: latestPayload, user } = latestStateRef.current;
        if (!latestPayload) return;

        if (user) {
          try {
            await saveAccountEncryptedCache(user.uid, latestPayload);
            setSaveStatus('saved');
            setLastUpdatedAt(latestPayload.updatedAt);
          } catch {
            setSaveStatus('error');
          }
          return;
        }

        if (!key || !salt) return;
        try {
          await saveEncryptedVault(key, salt, latestPayload);
          setSaveStatus('saved');
          setLastUpdatedAt(latestPayload.updatedAt);
          setVaultExists(true);
        } catch {
          setSaveStatus('error');
        }
      }, 60);
    },
    []
  );

  const scheduleCloudSync = useCallback((syncKey: string, task: () => Promise<void>, delayMs = 550) => {
    if (!authUser || !authUser.emailVerified || !navigator.onLine) return;
    const prevTimer = cloudTimersRef.current.get(syncKey);
    if (prevTimer) {
      window.clearTimeout(prevTimer);
    }
    const timer = window.setTimeout(() => {
      cloudTimersRef.current.delete(syncKey);
      task().catch((err) => {
        console.error('Cloud sync failed:', err);
      });
    }, delayMs);
    cloudTimersRef.current.set(syncKey, timer);
  }, [authUser]);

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

  const handleLocalVaultUnlocked = (result: {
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

  const handleLockOrSignOut = async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    await persistImmediately();

    if (authUser) {
      await signOut(auth);
      setAllowUnverifiedLocal(false);
    }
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
    if (!activeBook) return;
    const bookId = activeBook.id;
    updateActiveBook((b) => ({ ...b, ...updates }));
    if (authUser && authUser.emailVerified) {
      scheduleCloudSync(`book-meta-${bookId}`, () =>
        syncBookFields(authUser.uid, bookId, updates)
      );
    }
  };

  const handleUpdateChapterMeta = (
    chapterId: string,
    updates: Partial<Pick<Chapter, 'title' | 'number'>>
  ) => {
    if (!activeBook) return;
    const bookId = activeBook.id;
    updateActiveBook((b) => ({
      ...b,
      chapters: b.chapters.map((ch) =>
        ch.id === chapterId ? { ...ch, ...updates, updatedAt: Date.now() } : ch
      ),
    }));
    if (authUser && authUser.emailVerified) {
      scheduleCloudSync(`ch-meta-${chapterId}`, () =>
        syncChapterMeta(authUser.uid, bookId, chapterId, updates)
      );
    }
  };

  const handleUpdateChapterContent = (chapterId: string, content: string) => {
    if (!activeBook) return;
    const bookId = activeBook.id;
    updateActiveBook((b) => ({
      ...b,
      chapters: b.chapters.map((ch) =>
        ch.id === chapterId ? { ...ch, content, updatedAt: Date.now() } : ch
      ),
    }));
    if (authUser && authUser.emailVerified) {
      scheduleCloudSync(`ch-content-${chapterId}`, () =>
        syncChapterContent(authUser.uid, bookId, chapterId, content)
      );
    }
  };

  const handleAppendChapterText = (
    chapterId: string,
    newText: string,
    incrementSession: boolean
  ) => {
    if (!activeBook) return;
    const bookId = activeBook.id;
    let nextContent = newText.trim();
    let nextSessions = 0;

    updateActiveBook((b) => ({
      ...b,
      chapters: b.chapters.map((ch) => {
        if (ch.id !== chapterId) return ch;
        const existing = ch.content.trim();
        nextContent = existing ? `${existing}\n\n${newText.trim()}` : newText.trim();
        nextSessions = incrementSession ? ch.recordingSessions + 1 : ch.recordingSessions;
        return {
          ...ch,
          content: nextContent,
          updatedAt: Date.now(),
          recordingSessions: nextSessions,
        };
      }),
    }));

    if (authUser && authUser.emailVerified) {
      scheduleCloudSync(
        `ch-content-${chapterId}`,
        () => syncChapterContent(authUser.uid, bookId, chapterId, nextContent, nextSessions),
        100
      );
    }
  };

  const handleSelectChapter = (chapterId: string) => {
    if (!activeBook) return;
    const bookId = activeBook.id;
    updateActiveBook((b) => ({ ...b, activeChapterId: chapterId }));
    if (authUser && authUser.emailVerified) {
      scheduleCloudSync(`book-active-ch-${bookId}`, () =>
        syncBookFields(authUser.uid, bookId, { activeChapterId: chapterId }),
        150
      );
    }
  };

  const handleCreateChapter = () => {
    if (!activeBook) return;
    const bookId = activeBook.id;
    const nextNum = activeBook.chapters.reduce((max, c) => Math.max(max, c.number), 0) + 1;
    const newChapter: Chapter = {
      id: crypto.randomUUID(),
      number: nextNum,
      title: '',
      content: '',
      updatedAt: Date.now(),
      recordingSessions: 0,
    };
    const nextOrder = activeBook.chapters.length;

    updateActiveBook((b) => ({
      ...b,
      chapters: [...b.chapters, newChapter],
      activeChapterId: newChapter.id,
    }));

    if (authUser && authUser.emailVerified) {
      scheduleCloudSync(
        `ch-create-${newChapter.id}`,
        () => syncCreateChapter(authUser.uid, bookId, newChapter, nextOrder),
        50
      );
    }
  };

  const handleDeleteChapter = (chapterId: string) => {
    if (!activeBook || activeBook.chapters.length <= 1) return;
    const bookId = activeBook.id;
    const filtered = activeBook.chapters.filter((c) => c.id !== chapterId);
    const nextActive =
      activeBook.activeChapterId === chapterId ? filtered[0].id : activeBook.activeChapterId;

    updateActiveBook((b) => {
      if (b.chapters.length <= 1) return b;
      const nextList = b.chapters.filter((c) => c.id !== chapterId);
      const nextActiveId =
        b.activeChapterId === chapterId ? nextList[0].id : b.activeChapterId;
      return {
        ...b,
        chapters: nextList,
        activeChapterId: nextActiveId,
      };
    });

    if (authUser && authUser.emailVerified) {
      scheduleCloudSync(
        `ch-del-${chapterId}`,
        () => syncDeleteChapter(authUser.uid, bookId, chapterId, nextActive),
        50
      );
    }
  };

  const handleMoveChapter = (chapterId: string, direction: 'up' | 'down') => {
    if (!activeBook) return;
    const bookId = activeBook.id;
    const idx = activeBook.chapters.findIndex((c) => c.id === chapterId);
    if (idx < 0) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= activeBook.chapters.length) return;
    const reordered = [...activeBook.chapters];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(targetIdx, 0, moved);

    updateActiveBook(() => ({ ...activeBook, chapters: reordered }));

    if (authUser && authUser.emailVerified) {
      scheduleCloudSync(
        `ch-order-${bookId}`,
        () => syncChapterOrder(authUser.uid, bookId, reordered),
        150
      );
    }
  };

  const handleSelectBook = (bookId: string) => {
    commitPayloadUpdate((prev) => ({
      ...prev,
      activeBookId: bookId,
    }));
    if (authUser && authUser.emailVerified) {
      scheduleCloudSync(
        `active-book`,
        () => syncActiveBookSelection(authUser.uid, bookId),
        100
      );
    }
    setActiveTab('record');
  };

  const handleCreateBook = (title: string) => {
    const newBook = createStarterBook();
    newBook.title = title;
    if (authUser?.displayName) {
      newBook.author = authUser.displayName;
    }
    commitPayloadUpdate((prev) => ({
      ...prev,
      books: [newBook, ...prev.books],
      activeBookId: newBook.id,
    }));
    if (authUser && authUser.emailVerified) {
      scheduleCloudSync(`book-create-${newBook.id}`, () => syncCreateBook(authUser.uid, newBook), 50);
    }
    setActiveTab('record');
  };

  const handleDeleteBook = (bookId: string) => {
    if (!payload || payload.books.length <= 1) return;
    const target = payload.books.find((b) => b.id === bookId);
    const remaining = payload.books.filter((b) => b.id !== bookId);
    const nextActiveId =
      payload.activeBookId === bookId ? remaining[0].id : payload.activeBookId;

    commitPayloadUpdate((prev) => {
      if (prev.books.length <= 1) return prev;
      const nextBooks = prev.books.filter((b) => b.id !== bookId);
      const nextActive =
        prev.activeBookId === bookId ? nextBooks[0].id : prev.activeBookId;
      return {
        ...prev,
        books: nextBooks,
        activeBookId: nextActive,
      };
    });

    if (authUser && authUser.emailVerified && target) {
      scheduleCloudSync(
        `book-del-${bookId}`,
        () => syncDeleteBook(authUser.uid, target, nextActiveId),
        50
      );
    }
  };

  const handleRestoreAccountPayload = async (restoredPayload: VaultPayload) => {
    commitPayloadUpdate(() => restoredPayload);
    if (authUser && authUser.emailVerified) {
      for (const b of restoredPayload.books) {
        await syncCreateBook(authUser.uid, b);
      }
      await syncActiveBookSelection(authUser.uid, restoredPayload.activeBookId);
    }
  };

  const handleResetAllData = async () => {
    setIsResettingData(true);
    setResetError(null);

    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    cloudTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    cloudTimersRef.current.clear();

    try {
      const oldBooks = latestStateRef.current.payload?.books ?? [];
      const freshStarter = createStarterBook();
      if (authUser?.displayName) {
        freshStarter.author = authUser.displayName;
      }
      const freshPayload: VaultPayload = {
        version: 1,
        books: [freshStarter],
        activeBookId: freshStarter.id,
        updatedAt: Date.now(),
      };

      if (authUser) {
        if (authUser.emailVerified && navigator.onLine) {
          await syncResetAllData(authUser.uid, oldBooks, freshStarter);
        }
        await saveAccountEncryptedCache(authUser.uid, freshPayload);
      } else if (cryptoKey && saltBase64) {
        await saveEncryptedVault(cryptoKey, saltBase64, freshPayload);
        setVaultExists(true);
      }

      latestStateRef.current.payload = freshPayload;
      setPayload(freshPayload);
      setLastUpdatedAt(freshPayload.updatedAt);
      setSaveStatus('saved');
      setShowResetModal(false);
      setActiveTab('record');
    } catch (err) {
      setResetError(
        err instanceof Error ? err.message : 'Could not reset data right now. Please try again.'
      );
    } finally {
      setIsResettingData(false);
    }
  };

  if (!bootChecked || !authReady || accountLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3 p-6">
        <img
          src="/pwa-192x192.png"
          alt="Voice2Text"
          className="h-12 w-12 rounded-2xl object-cover shadow-sm ring-1 ring-slate-900/10"
        />
        <p className="text-sm text-slate-500">
          {accountLoading ? 'Loading your encrypted manuscripts...' : 'Initializing Voice2Text...'}
        </p>
      </div>
    );
  }

  if (accountError) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
          <h1 className="font-display text-lg font-semibold text-slate-900">
            Could not open your book library
          </h1>
          <p className="text-sm text-slate-600">{accountError}</p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => authUser && loadAccountWorkspace(authUser)}
              className="min-h-[42px] rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Try Again
            </button>
            <button
              type="button"
              onClick={handleLockOrSignOut}
              className="min-h-[42px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isLocalUnlocked = Boolean(cryptoKey && payload);
  const isAccountUnlocked = Boolean(
    authUser && (authUser.emailVerified || allowUnverifiedLocal) && payload
  );

  if (!payload || (!isLocalUnlocked && !isAccountUnlocked) || !activeBook || !activeChapter) {
    const pendingUnverifiedUser =
      authUser && !authUser.emailVerified && !allowUnverifiedLocal ? authUser : null;

    return (
      <VaultLockScreen
        vaultExists={vaultExists}
        lastUpdatedAt={lastUpdatedAt}
        unverifiedUser={pendingUnverifiedUser}
        onLocalVaultUnlocked={handleLocalVaultUnlocked}
        onVerificationComplete={async () => {
          if (auth.currentUser) {
            setAuthUser(auth.currentUser);
            await loadAccountWorkspace(auth.currentUser);
          }
        }}
        onContinueLocalForUser={async (user) => {
          setAllowUnverifiedLocal(true);
          await loadAccountWorkspace(user, true);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Top Bar (3-zone Top Bar Contract) */}
      <header className="no-print hidden lg:block sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-3.5">
          {/* Zone 1: Brand lockup */}
          <button
            type="button"
            onClick={() => setActiveTab('record')}
            className="inline-flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
          >
            <img
              src="/pwa-192x192.png"
              alt=""
              aria-hidden="true"
              className="h-9 w-9 rounded-lg object-cover shadow-xs ring-1 ring-slate-900/10"
            />
            <span className="leading-tight">
              <span className="block font-display text-lg font-semibold tracking-tight text-slate-900">
                Voice2Text
              </span>
              <span className="block text-[11px] font-medium text-slate-500">
                Developed by Arsalan Mansoor
              </span>
            </span>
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
              onClick={handleLockOrSignOut}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              {authUser ? <LogOut className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
              {authUser ? 'Sign Out' : 'Lock Vault'}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Sticky Top App Bar (compact 56px) */}
      <header className="no-print lg:hidden sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-md pt-safe">
        <button
          type="button"
          onClick={() => setActiveTab('vault')}
          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl transition-opacity hover:opacity-90"
          aria-label="Open book library"
        >
          <img
            src="/pwa-192x192.png"
            alt="Voice2Text"
            className="h-8 w-8 rounded-lg object-cover shadow-xs ring-1 ring-slate-900/10"
          />
        </button>

        <div className="min-w-0 flex-1 text-center">
          <p className="truncate font-display text-sm font-semibold text-slate-900">
            {activeBook.title || `Chapter ${activeChapter.number}`}
          </p>
          <p className="truncate text-[11px] text-slate-500">
            {activeBook.title
              ? `Ch. ${activeChapter.number}${activeChapter.title ? `: ${activeChapter.title}` : ''}`
              : activeChapter.title || 'Voice2Text'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleLockOrSignOut}
          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100"
          aria-label={authUser ? 'Sign out' : 'Lock encrypted vault'}
        >
          {authUser ? <LogOut className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
        </button>
      </header>

      <div className="no-print lg:hidden border-b border-slate-100 bg-white/90 px-4 py-1 text-left text-[11px] font-medium text-slate-500">
        Developed by Arsalan Mansoor
      </div>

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
              <p className="text-xs font-medium text-slate-500">Active Workspace</p>
              <h2 className="mt-1 font-display text-lg font-semibold text-slate-900 [text-wrap:balance]">
                {activeBook.title || `Chapter ${activeChapter.number}`}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {activeBook.author ? `By ${activeBook.author}` : 'Author not set'} ·{' '}
                {saveStatus === 'saving'
                  ? 'Encrypting...'
                  : saveStatus === 'error'
                    ? 'Save error'
                    : cloudSyncEnabled
                      ? 'Synced & encrypted'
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
                          Ch. {ch.number}{ch.title ? `: ${ch.title}` : ''}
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
                Install Voice2Text on your home screen to record chapters offline with encrypted storage.
              </p>
              <PWAInstallButton variant="card" />
            </div>

            <button
              type="button"
              onClick={() => {
                setResetError(null);
                setShowResetModal(true);
              }}
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs font-semibold text-slate-600 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Data & Start Fresh
            </button>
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
              onUpdateChapterContent={handleUpdateChapterContent}
              onSelectChapter={handleSelectChapter}
              onCreateChapter={handleCreateChapter}
              onAppendChapterText={handleAppendChapterText}
              onOpenEditor={() => setActiveTab('edit')}
              onOpenPrintStudio={() => setActiveTab('print')}
              onRequestResetData={() => {
                setResetError(null);
                setShowResetModal(true);
              }}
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
              onEditChapter={(chapterId) => {
                handleSelectChapter(chapterId);
                setActiveTab('edit');
              }}
            />
          )}

          {activeTab === 'vault' && (
            <VaultLibraryManager
              payload={payload}
              activeBookId={activeBook.id}
              authUser={authUser}
              cloudSyncEnabled={cloudSyncEnabled}
              onSelectBook={handleSelectBook}
              onCreateBook={handleCreateBook}
              onDeleteBook={handleDeleteBook}
              onRekeySuccess={({ key, saltBase64: nextSalt }) => {
                setCryptoKey(key);
                setSaltBase64(nextSalt);
              }}
              onRestoreSuccess={handleLocalVaultUnlocked}
              onRestoreAccountPayload={handleRestoreAccountPayload}
              onLockOrSignOut={handleLockOrSignOut}
              onRequestResetData={() => {
                setResetError(null);
                setShowResetModal(true);
              }}
            />
          )}
        </main>
      </div>

      {/* Data Reset Confirmation Modal */}
      {showResetModal && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-modal-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="reset-modal-title" className="font-display text-lg font-semibold text-slate-900">
                  Reset All Data & Start Fresh?
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  This clears all your current chapters, text, and book details so you can start completely clean from Chapter 1.
                </p>
              </div>
              <button
                type="button"
                disabled={isResettingData}
                onClick={() => setShowResetModal(false)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                aria-label="Close reset confirmation"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {resetError && (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                {resetError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isResettingData}
                onClick={() => setShowResetModal(false)}
                className="min-h-[42px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isResettingData}
                onClick={handleResetAllData}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {isResettingData ? 'Resetting...' : 'Yes, Reset & Start Fresh'}
              </button>
            </div>
          </div>
        </div>
      )}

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
