import React, { useRef, useState } from 'react';
import { BookOpen, Eye, EyeOff, KeyRound, Lock, ShieldCheck, Upload } from 'lucide-react';
import {
  createEncryptedVault,
  deleteVaultCompletely,
  importEncryptedVaultRecord,
  unlockEncryptedVault,
} from '../lib/cryptoVault';
import type { VaultPayload } from '../types/book';
import { createStarterBook } from '../types/book';
import { PWAInstallButton } from './PWAInstallButton';

interface VaultLockScreenProps {
  vaultExists: boolean;
  lastUpdatedAt?: number;
  onUnlocked: (result: { key: CryptoKey; saltBase64: string; payload: VaultPayload }) => void;
}

export const VaultLockScreen: React.FC<VaultLockScreenProps> = ({
  vaultExists,
  lastUpdatedAt,
  onUnlocked,
}) => {
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [initialBookTitle, setInitialBookTitle] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  // Import backup state
  const [pendingBackupJson, setPendingBackupJson] = useState<string | null>(null);
  const [backupFileName, setBackupFileName] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!passphrase || passphrase.length < 4) {
      setErrorMsg('Please enter a passphrase of at least 4 characters.');
      return;
    }

    setIsProcessing(true);
    try {
      if (pendingBackupJson) {
        const restored = await importEncryptedVaultRecord(pendingBackupJson, passphrase);
        onUnlocked(restored);
        return;
      }

      if (vaultExists) {
        const result = await unlockEncryptedVault(passphrase);
        onUnlocked(result);
      } else {
        if (passphrase !== confirmPassphrase) {
          setErrorMsg('Passphrases do not match.');
          setIsProcessing(false);
          return;
        }
        const starterBook = createStarterBook();
        if (initialBookTitle.trim()) {
          starterBook.title = initialBookTitle.trim();
        }
        const payload: VaultPayload = {
          version: 1,
          books: [starterBook],
          activeBookId: starterBook.id,
          updatedAt: Date.now(),
        };
        const { key, saltBase64 } = await createEncryptedVault(passphrase, payload);
        onUnlocked({ key, saltBase64, payload });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'INVALID_PASSPHRASE') {
        setErrorMsg('Incorrect passphrase. Could not decrypt your local book vault.');
      } else {
        setErrorMsg(msg || 'Unable to access encrypted storage.');
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleBackupFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    const text = await file.text();
    setPendingBackupJson(text);
    setBackupFileName(file.name);
  };

  const handleConfirmReset = async () => {
    setIsProcessing(true);
    try {
      await deleteVaultCompletely();
      window.location.reload();
    } catch {
      setErrorMsg('Could not reset local storage.');
      setIsProcessing(false);
    }
  };

  const formattedLastSave = lastUpdatedAt
    ? new Date(lastUpdatedAt).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
            <BookOpen className="h-5 w-5" />
          </div>
          <span className="font-display text-xl font-semibold tracking-tight text-slate-900">
            FolioVoice
          </span>
        </div>
        <PWAInstallButton variant="compact" />
      </div>

      <main className="mx-auto my-8 grid w-full max-w-5xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
        <div className="lg:col-span-6 space-y-5">
          <p className="text-xs font-medium tracking-wide text-blue-700">
            On-Device Encrypted Book Studio
          </p>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl [text-wrap:balance]">
            Speak your chapters. Keep them encrypted on your phone.
          </h1>
          <p className="text-base leading-relaxed text-slate-600">
            Record voice sessions that convert cleanly into formatted book chapters. Every word is encrypted locally on your Android device using AES-256-GCM before saving—resume anytime and print only the pages you choose.
          </p>

          <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-sm font-semibold text-slate-900">AES-256-GCM Local Vault</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Your passphrase derives the encryption key in memory via PBKDF2. Plaintext manuscripts are never written to storage.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-sm font-semibold text-slate-900">Selective Page Printing</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Preview numbered book pages and print single pages, custom ranges, or whole chapters directly from mobile.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                {vaultExists || pendingBackupJson ? (
                  <Lock className="h-5 w-5" />
                ) : (
                  <ShieldCheck className="h-5 w-5" />
                )}
              </div>
              <div>
                <h2 className="font-display text-xl font-semibold text-slate-900">
                  {pendingBackupJson
                    ? 'Unlock Encrypted Backup'
                    : vaultExists
                      ? 'Unlock Your Book Vault'
                      : 'Create Your Encrypted Vault'}
                </h2>
                <p className="text-xs text-slate-500">
                  {pendingBackupJson
                    ? `File: ${backupFileName}`
                    : vaultExists
                      ? formattedLastSave
                        ? `Encrypted local vault · Last saved ${formattedLastSave}`
                        : 'Encrypted local storage detected on this device'
                      : 'Set a passphrase to encrypt your books on this device'}
                </p>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {!vaultExists && !pendingBackupJson && (
                <div>
                  <label htmlFor="starter-book-title" className="block text-sm font-medium text-slate-700">
                    First Book Title (optional)
                  </label>
                  <input
                    id="starter-book-title"
                    type="text"
                    value={initialBookTitle}
                    onChange={(e) => setInitialBookTitle(e.target.value)}
                    placeholder="e.g. Memories of the Coast"
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
                  />
                </div>
              )}

              <div>
                <label htmlFor="vault-passphrase" className="block text-sm font-medium text-slate-700">
                  {vaultExists || pendingBackupJson ? 'Vault Passphrase' : 'Create Vault Passphrase'}
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="vault-passphrase"
                    type={showPassphrase ? 'text' : 'password'}
                    autoComplete={vaultExists ? 'current-password' : 'new-password'}
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Enter at least 4 characters"
                    required
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-3.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassphrase((v) => !v)}
                    className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                    aria-label={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
                  >
                    {showPassphrase ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {!vaultExists && !pendingBackupJson && (
                <div>
                  <label htmlFor="vault-passphrase-confirm" className="block text-sm font-medium text-slate-700">
                    Confirm Passphrase
                  </label>
                  <input
                    id="vault-passphrase-confirm"
                    type={showPassphrase ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassphrase}
                    onChange={(e) => setConfirmPassphrase(e.target.value)}
                    placeholder="Re-enter your passphrase"
                    required
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
                  />
                </div>
              )}

              {errorMsg && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
                  {errorMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={isProcessing}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
              >
                <KeyRound className="h-4 w-4" />
                {isProcessing
                  ? 'Deriving Key & Decrypting...'
                  : pendingBackupJson
                    ? 'Restore & Unlock Vault'
                    : vaultExists
                      ? 'Unlock & Resume Writing'
                      : 'Create Encrypted Vault'}
              </button>
            </form>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <input
                ref={fileInputRef}
                type="file"
                accept=".fvault,.json,application/json"
                onChange={handleBackupFileSelect}
                className="hidden"
              />
              {pendingBackupJson ? (
                <button
                  type="button"
                  onClick={() => {
                    setPendingBackupJson(null);
                    setBackupFileName('');
                    setErrorMsg(null);
                  }}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancel backup restore
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-blue-700"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Restore .fvault backup
                </button>
              )}

              {vaultExists && !pendingBackupJson && (
                <div>
                  {!showResetConfirm ? (
                    <button
                      type="button"
                      onClick={() => setShowResetConfirm(true)}
                      className="min-h-[40px] text-xs font-medium text-slate-500 hover:text-red-700"
                    >
                      Forgot passphrase? Reset vault
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-red-700">Erase local vault?</span>
                      <button
                        type="button"
                        onClick={handleConfirmReset}
                        className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                      >
                        Confirm Erase
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowResetConfirm(false)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      <footer className="mx-auto w-full max-w-5xl text-center text-xs text-slate-500">
        Encrypted locally in browser IndexedDB · Works offline once installed on Android
      </footer>
    </div>
  );
};
