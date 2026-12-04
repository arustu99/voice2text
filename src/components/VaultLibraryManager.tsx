import React, { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  BookPlus,
  Check,
  Cloud,
  Download,
  KeyRound,
  Lock,
  LogOut,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Book, VaultPayload } from '../types/book';
import { countWords } from '../types/book';
import {
  createEncryptedBackupJson,
  exportEncryptedVaultRecord,
  getAccountCacheByteSize,
  getVaultStatus,
  importEncryptedVaultRecord,
  rekeyEncryptedVault,
} from '../lib/cryptoVault';
import { PWAInstallButton } from './PWAInstallButton';

interface VaultLibraryManagerProps {
  payload: VaultPayload;
  activeBookId: string;
  authUser: User | null;
  cloudSyncEnabled: boolean;
  onSelectBook: (bookId: string) => void;
  onCreateBook: (title: string) => void;
  onDeleteBook: (bookId: string) => void;
  onRekeySuccess: (result: { key: CryptoKey; saltBase64: string }) => void;
  onRestoreSuccess: (result: { key: CryptoKey; saltBase64: string; payload: VaultPayload }) => void;
  onRestoreAccountPayload?: (payload: VaultPayload) => void;
  onLockOrSignOut: () => void;
  onRequestResetData?: () => void;
}

export const VaultLibraryManager: React.FC<VaultLibraryManagerProps> = ({
  payload,
  activeBookId,
  authUser,
  cloudSyncEnabled,
  onSelectBook,
  onCreateBook,
  onDeleteBook,
  onRekeySuccess,
  onRestoreSuccess,
  onRestoreAccountPayload,
  onLockOrSignOut,
  onRequestResetData,
}) => {
  const [newBookTitle, setNewBookTitle] = useState('');
  const [confirmDeleteBookId, setConfirmDeleteBookId] = useState<string | null>(null);
  const [vaultBytes, setVaultBytes] = useState<number>(0);

  // Account-mode export passphrase prompt
  const [showExportPrompt, setShowExportPrompt] = useState(false);
  const [exportPass, setExportPass] = useState('');
  const [exportError, setExportError] = useState<string | null>(null);

  // Change passphrase form (local vault mode)
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [rekeyStatus, setRekeyStatus] = useState<string | null>(null);
  const [rekeyError, setRekeyError] = useState<string | null>(null);
  const [isRekeying, setIsRekeying] = useState(false);

  // Import backup state
  const [importPass, setImportPass] = useState('');
  const [pendingImportText, setPendingImportText] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (authUser) {
      getAccountCacheByteSize(authUser.uid).then((bytes) => setVaultBytes(bytes));
    } else {
      getVaultStatus().then((status) => {
        if (status.byteSize) setVaultBytes(status.byteSize);
      });
    }
  }, [payload.updatedAt, authUser]);

  const handleCreateBook = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateBook(newBookTitle.trim() || 'Untitled Book');
    setNewBookTitle('');
  };

  const downloadBackupText = (jsonText: string) => {
    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.download = `voice2text-backup-${dateStamp}.fvault`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportBackup = async () => {
    if (authUser) {
      setExportError(null);
      setShowExportPrompt((v) => !v);
      return;
    }
    const jsonText = await exportEncryptedVaultRecord();
    downloadBackupText(jsonText);
  };

  const handleConfirmAccountExport = async (e: React.FormEvent) => {
    e.preventDefault();
    setExportError(null);
    if (exportPass.length < 4) {
      setExportError('Choose a backup passphrase of at least 4 characters.');
      return;
    }
    const jsonText = await createEncryptedBackupJson(exportPass, payload);
    downloadBackupText(jsonText);
    setExportPass('');
    setShowExportPrompt(false);
  };

  const handleChangePassphrase = async (e: React.FormEvent) => {
    e.preventDefault();
    setRekeyError(null);
    setRekeyStatus(null);
    if (newPass.length < 4) {
      setRekeyError('New passphrase must be at least 4 characters.');
      return;
    }
    if (newPass !== confirmPass) {
      setRekeyError('Passphrases do not match.');
      return;
    }
    setIsRekeying(true);
    try {
      const res = await rekeyEncryptedVault(newPass, payload);
      onRekeySuccess(res);
      setNewPass('');
      setConfirmPass('');
      setRekeyStatus('Vault re-encrypted with your new passphrase.');
    } catch {
      setRekeyError('Failed to update vault passphrase.');
    } finally {
      setIsRekeying(false);
    }
  };

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    const text = await file.text();
    setPendingImportText(text);
    e.target.value = '';
  };

  const handleConfirmImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingImportText) return;
    setImportError(null);
    try {
      const restored = await importEncryptedVaultRecord(pendingImportText, importPass);
      setPendingImportText(null);
      setImportPass('');
      if (authUser && onRestoreAccountPayload) {
        onRestoreAccountPayload(restored.payload);
      } else {
        onRestoreSuccess(restored);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setImportError(
        msg === 'INVALID_PASSPHRASE'
          ? 'Incorrect passphrase for this backup file.'
          : msg || 'Could not decrypt backup file.'
      );
    }
  };

  const getBookStats = (b: Book) => {
    const words = b.chapters.reduce((sum, c) => sum + countWords(c.content), 0);
    return {
      chapters: b.chapters.length,
      words,
      pages: Math.max(1, Math.ceil(words / 260)),
    };
  };

  return (
    <div className="space-y-6">
      {/* Book Library Section */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-semibold text-slate-900">
              Your Saved Books
            </h2>
            <p className="mt-0.5 text-sm text-slate-500">
              Tap any book to resume writing or dictating right where you left off.
            </p>
          </div>
          <button
            type="button"
            onClick={onLockOrSignOut}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            {authUser ? <LogOut className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            {authUser ? 'Sign Out' : 'Lock Vault Now'}
          </button>
        </div>

        <form onSubmit={handleCreateBook} className="mt-5 flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={newBookTitle}
            onChange={(e) => setNewBookTitle(e.target.value)}
            placeholder="New book title (e.g. Field Notes from 2026)"
            className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <BookPlus className="h-4 w-4" />
            Create Book
          </button>
        </form>

        <div className="mt-5 divide-y divide-slate-100 rounded-xl border border-slate-200">
          {payload.books.map((b) => {
            const isActive = b.id === activeBookId;
            const stats = getBookStats(b);
            return (
              <div
                key={b.id}
                className={`flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between ${
                  isActive ? 'bg-blue-50/40' : 'bg-white'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectBook(b.id)}
                  className="flex flex-1 flex-col items-start text-left"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-display text-base font-semibold text-slate-900">
                      {b.title || 'Untitled Manuscript'}
                    </span>
                    {isActive && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700">
                        <Check className="h-3.5 w-3.5" />
                        Active
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-500 font-mono-tabular">
                    {stats.chapters} {stats.chapters === 1 ? 'chapter' : 'chapters'} · {stats.words} words · ~{stats.pages} pages · Updated{' '}
                    {new Date(b.updatedAt).toLocaleDateString()}
                  </p>
                </button>

                <div className="flex items-center gap-2 self-end sm:self-center">
                  {!isActive && (
                    <button
                      type="button"
                      onClick={() => onSelectBook(b.id)}
                      className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      Resume
                    </button>
                  )}

                  {payload.books.length > 1 && (
                    confirmDeleteBookId === b.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteBook(b.id);
                            setConfirmDeleteBookId(null);
                          }}
                          className="min-h-[40px] rounded-xl bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteBookId(null)}
                          className="min-h-[40px] rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteBookId(b.id)}
                        className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                        aria-label={`Delete ${b.title}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Android PWA Install + Encrypted Storage Details */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-display text-lg font-semibold text-slate-900">
                Android Local Encryption & Backup
              </h3>
              <p className="text-xs text-slate-500 font-mono-tabular">
                AES-256-GCM · {(vaultBytes / 1024).toFixed(1)} KB encrypted on device
              </p>
            </div>
          </div>

          <p className="mt-4 text-sm leading-relaxed text-slate-600">
            Your entire library is encrypted in your browser’s IndexedDB before hitting device storage. Export an encrypted <span className="font-mono-tabular">.fvault</span> file to back up or move your books to another Android phone.
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleExportBackup}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-4 w-4" />
              Export Encrypted Backup
            </button>

            <input
              ref={importInputRef}
              type="file"
              accept=".fvault,.json,application/json"
              onChange={handleSelectBackupFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Upload className="h-4 w-4" />
              Import Backup
            </button>

            <PWAInstallButton variant="card" />
          </div>

          {showExportPrompt && (
            <form onSubmit={handleConfirmAccountExport} className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <p className="text-xs font-semibold text-slate-800">
                Set a passphrase to encrypt this portable <span className="font-mono-tabular">.fvault</span> backup:
              </p>
              <input
                type="password"
                value={exportPass}
                onChange={(e) => setExportPass(e.target.value)}
                placeholder="At least 4 characters"
                required
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              />
              {exportError && <p className="text-xs text-red-700">{exportError}</p>}
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
                >
                  Encrypt & Download
                </button>
                <button
                  type="button"
                  onClick={() => setShowExportPrompt(false)}
                  className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {pendingImportText && (
            <form onSubmit={handleConfirmImport} className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <p className="text-xs font-semibold text-slate-800">
                Enter the passphrase for this backup file to restore it:
              </p>
              <input
                type="password"
                value={importPass}
                onChange={(e) => setImportPass(e.target.value)}
                placeholder="Backup passphrase"
                required
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              />
              {importError && <p className="text-xs text-red-700">{importError}</p>}
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
                >
                  Decrypt & Restore
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingImportText(null);
                    setImportPass('');
                  }}
                  className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </section>

        {/* Right Card: Signed-in Account Sync Info OR Local Passphrase Change */}
        {authUser ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-800">
                  <Cloud className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-display text-lg font-semibold text-slate-900">
                    Signed-In Account
                  </h3>
                  <p className="text-xs text-slate-500">
                    {authUser.email || 'Authenticated author'}
                  </p>
                </div>
              </div>

              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600 space-y-2">
                <p>
                  <strong className="text-slate-900">Cloud Sync:</strong>{' '}
                  {cloudSyncEnabled
                    ? 'Active — your books and chapters automatically sync to your account and stay encrypted locally on this device.'
                    : 'Local-only until you verify your email address.'}
                </p>
                <p className="text-xs text-slate-500">
                  Signed in as {authUser.displayName || authUser.email}. You can sign in on Android Chrome with the same Google or email account to resume writing.
                </p>
              </div>
            </div>

            <div className="mt-5">
              <button
                type="button"
                onClick={onLockOrSignOut}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <LogOut className="h-4 w-4" />
                Sign Out of Account
              </button>
            </div>
          </section>
        ) : (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-800">
                <KeyRound className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-display text-lg font-semibold text-slate-900">
                  Change Vault Passphrase
                </h3>
                <p className="text-xs text-slate-500">
                  Re-encrypts all books and chapters with a fresh PBKDF2 salt
                </p>
              </div>
            </div>

            <form onSubmit={handleChangePassphrase} className="mt-4 space-y-3">
              <div>
                <label htmlFor="new-vault-pass" className="block text-xs font-medium text-slate-600">
                  New Passphrase
                </label>
                <input
                  id="new-vault-pass"
                  type="password"
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  placeholder="At least 4 characters"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-700 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="confirm-new-vault-pass" className="block text-xs font-medium text-slate-600">
                  Confirm New Passphrase
                </label>
                <input
                  id="confirm-new-vault-pass"
                  type="password"
                  value={confirmPass}
                  onChange={(e) => setConfirmPass(e.target.value)}
                  placeholder="Re-enter new passphrase"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-700 focus:bg-white focus:outline-none"
                />
              </div>

              {rekeyError && <p className="text-xs text-red-700">{rekeyError}</p>}
              {rekeyStatus && <p className="text-xs font-medium text-emerald-700">{rekeyStatus}</p>}

              <button
                type="submit"
                disabled={isRekeying}
                className="min-h-[44px] rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {isRekeying ? 'Re-encrypting...' : 'Update Passphrase'}
              </button>
            </form>
          </section>
        )}
      </div>

      {/* Start Fresh / Reset All Data */}
      {onRequestResetData && (
        <section className="rounded-2xl border border-red-200 bg-white p-5 sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="font-display text-lg font-semibold text-slate-900">
                Start Fresh (Reset All Data)
              </h3>
              <p className="mt-0.5 text-sm text-slate-600">
                Erase all existing books, chapters, and recorded text so you can start completely clean from Chapter 1.
              </p>
            </div>
            <button
              type="button"
              onClick={onRequestResetData}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-4 w-4" />
              Reset All Data
            </button>
          </div>
        </section>
      )}
    </div>
  );
};
