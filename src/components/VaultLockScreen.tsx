import React, { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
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
  unverifiedUser: User | null;
  onLocalVaultUnlocked: (result: { key: CryptoKey; saltBase64: string; payload: VaultPayload }) => void;
  onVerificationComplete: () => Promise<void>;
  onContinueLocalForUser: (user: User) => Promise<void>;
}

function formatAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not enabled yet in Firebase Console (Authentication → Sign-in method → Email/Password). Use Continue with Google below, or enable Email/Password in Firebase Console.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before finishing. Please try again.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please check your details or switch to Register.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Switch to Sign In to log in.';
    case 'auth/weak-password':
      return 'Please choose a password with at least 6 characters.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    default:
      return err instanceof Error ? err.message : 'Unable to sign in right now.';
  }
}

export const VaultLockScreen: React.FC<VaultLockScreenProps> = ({
  vaultExists,
  lastUpdatedAt,
  unverifiedUser,
  onLocalVaultUnlocked,
  onVerificationComplete,
  onContinueLocalForUser,
}) => {
  const [authMode, setAuthMode] = useState<'account' | 'local'>('account');
  const [emailTab, setEmailTab] = useState<'signin' | 'register'>('signin');

  // Account auth fields
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isAuthLoading, setIsAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);

  // Local passphrase vault fields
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

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = window.setTimeout(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [resendCooldown]);

  const sendSafeVerification = async (user: User) => {
    try {
      await sendEmailVerification(user, {
        url: `${window.location.origin}/`,
        handleCodeInApp: true,
      });
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/unauthorized-continue-uri' || code === 'auth/invalid-continue-uri') {
        await sendEmailVerification(user);
      } else {
        throw err;
      }
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setAuthNotice(null);
    setIsAuthLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleEmailAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setAuthError('Please enter your email address.');
      return;
    }
    if (password.length < 6) {
      setAuthError('Password must be at least 6 characters.');
      return;
    }

    setIsAuthLoading(true);
    try {
      if (emailTab === 'register') {
        const cred = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
        if (displayName.trim()) {
          await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 120) });
        }
        await sendSafeVerification(cred.user);
        setResendCooldown(30);
        setAuthNotice('Account created! Check the newest email in your inbox (or spam) and tap the link.');
      } else {
        await signInWithEmailAndPassword(auth, trimmedEmail, password);
      }
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    setAuthError(null);
    setAuthNotice(null);
    if (!email.trim()) {
      setAuthError('Enter your email address above first, then tap Forgot password.');
      return;
    }
    setIsAuthLoading(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setAuthNotice(`Password reset link sent to ${email.trim()}.`);
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleCheckVerification = async () => {
    if (!unverifiedUser) return;
    setAuthError(null);
    setAuthNotice(null);
    setIsAuthLoading(true);
    try {
      await unverifiedUser.reload();
      await unverifiedUser.getIdToken(true);
      if (auth.currentUser?.emailVerified) {
        await onVerificationComplete();
      } else {
        setAuthError('Not verified yet. In Gmail, open the newest email at the bottom of the thread, or tap Continue with Google below.');
      }
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleResendVerification = async () => {
    if (!unverifiedUser || resendCooldown > 0) return;
    setAuthError(null);
    setAuthNotice(null);
    setIsAuthLoading(true);
    try {
      await sendSafeVerification(unverifiedUser);
      setResendCooldown(30);
      setAuthNotice(`Sent a fresh verification link to ${unverifiedUser.email}. Open only the newest email (older links expire automatically).`);
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleLocalVaultSubmit = async (e: React.FormEvent) => {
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
        onLocalVaultUnlocked(restored);
        return;
      }

      if (vaultExists) {
        const result = await unlockEncryptedVault(passphrase);
        onLocalVaultUnlocked(result);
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
        onLocalVaultUnlocked({ key, saltBase64, payload });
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
        <div className="flex items-center gap-3">
          <img
            src="/pwa-192x192.png"
            alt="Voice2Text logo"
            className="h-10 w-10 rounded-xl object-cover shadow-xs ring-1 ring-slate-900/10"
          />
          <div className="leading-tight">
            <span className="block font-display text-xl font-semibold tracking-tight text-slate-900">
              Voice2Text
            </span>
            <span className="block text-[11px] font-medium text-slate-500">
              Developed by Arsalan Mansoor
            </span>
          </div>
        </div>
        <PWAInstallButton variant="compact" />
      </div>

      <main className="mx-auto my-8 grid w-full max-w-5xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
        <div className="lg:col-span-6 space-y-5">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-[#142738] shadow-sm">
            <img
              src="/assets/aistudio/Gemini_Generated_Image_1htn3w1htn3w1htn_316f910a.jpg"
              alt="Voice2Text — Secure Voice to Chapters on Android"
              className="aspect-[11/6] w-full object-cover object-center"
            />
          </div>
          <p className="text-xs font-medium tracking-wide text-blue-700">
            Voice-to-Book Studio for Android & Web
          </p>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl [text-wrap:balance]">
            Speak your chapters. Resume anywhere on your phone.
          </h1>
          <p className="text-base leading-relaxed text-slate-600">
            Sign in with Google or email to start recording chapters right away. Your manuscripts stay encrypted on your device with AES-256-GCM for offline writing, sync to your private account, and print any pages you choose.
          </p>

          <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-sm font-semibold text-slate-900">AES-256-GCM On-Device Cache</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Chapters stay encrypted locally in IndexedDB on Android so you can dictate offline and export encrypted backups anytime.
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
            {unverifiedUser ? (
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                    <Mail className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="font-display text-xl font-semibold text-slate-900">
                      Verify your email address
                    </h2>
                    <p className="text-xs text-slate-500">
                      {unverifiedUser.email}
                    </p>
                  </div>
                </div>

                <p className="text-sm leading-relaxed text-slate-600">
                  Confirm your email to enable cloud sync across devices. In Gmail, open the <strong>newest email at the bottom</strong> of the thread (sending a new email expires older links). If you use Gmail, you can verify instantly with Google below.
                </p>

                {authNotice && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800">
                    {authNotice}
                  </div>
                )}
                {authError && (
                  <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
                    {authError}
                  </div>
                )}

                <div className="space-y-2.5 pt-1">
                  <button
                    type="button"
                    disabled={isAuthLoading}
                    onClick={handleCheckVerification}
                    className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {isAuthLoading ? 'Checking...' : "I've Verified — Continue"}
                  </button>

                  <button
                    type="button"
                    disabled={isAuthLoading}
                    onClick={handleGoogleSignIn}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                  >
                    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                      />
                    </svg>
                    Verify Instantly with Google (Gmail)
                  </button>

                  <button
                    type="button"
                    disabled={isAuthLoading}
                    onClick={() => onContinueLocalForUser(unverifiedUser)}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-100"
                  >
                    Record Locally on Device Meanwhile
                  </button>

                  <div className="flex items-center justify-between pt-2 text-xs">
                    <button
                      type="button"
                      disabled={isAuthLoading || resendCooldown > 0}
                      onClick={handleResendVerification}
                      className="inline-flex items-center gap-1.5 font-medium text-blue-700 hover:text-blue-800 disabled:text-slate-400"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend verification link'}
                    </button>
                    <button
                      type="button"
                      onClick={() => signOut(auth)}
                      className="font-medium text-slate-500 hover:text-slate-800"
                    >
                      Sign out
                    </button>
                  </div>
                </div>
              </div>
            ) : authMode === 'account' ? (
              <div>
                <h2 className="font-display text-xl font-semibold text-slate-900">
                  Sign in or create account
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  One tap with Google (Gmail), or register with your email and password.
                </p>

                {/* Primary Google Sign-In */}
                <button
                  type="button"
                  disabled={isAuthLoading}
                  onClick={handleGoogleSignIn}
                  className="mt-5 flex min-h-[48px] w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 shadow-xs transition-colors hover:bg-slate-50 disabled:opacity-60"
                >
                  <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                  Continue with Google (Gmail)
                </button>

                <div className="my-5 flex items-center gap-3">
                  <div className="h-px flex-1 bg-slate-200" />
                  <span className="text-xs font-medium text-slate-400">or use email</span>
                  <div className="h-px flex-1 bg-slate-200" />
                </div>

                {/* Email Sign In / Register Switch */}
                <div className="grid grid-cols-2 rounded-xl bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setEmailTab('signin');
                      setAuthError(null);
                      setAuthNotice(null);
                    }}
                    className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                      emailTab === 'signin'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEmailTab('register');
                      setAuthError(null);
                      setAuthNotice(null);
                    }}
                    className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                      emailTab === 'register'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Register Account
                  </button>
                </div>

                <form onSubmit={handleEmailAuthSubmit} className="mt-4 space-y-3.5">
                  {emailTab === 'register' && (
                    <div>
                      <label htmlFor="auth-display-name" className="block text-xs font-medium text-slate-700">
                        Author Name (optional)
                      </label>
                      <input
                        id="auth-display-name"
                        type="text"
                        autoComplete="name"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Your name on book title pages"
                        className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
                      />
                    </div>
                  )}

                  <div>
                    <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700">
                      Email Address
                    </label>
                    <input
                      id="auth-email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      required
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700">
                        Password
                      </label>
                      {emailTab === 'signin' && (
                        <button
                          type="button"
                          onClick={handleForgotPassword}
                          className="text-xs font-medium text-blue-700 hover:text-blue-800"
                        >
                          Forgot password?
                        </button>
                      )}
                    </div>
                    <div className="relative mt-1">
                      <input
                        id="auth-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={emailTab === 'register' ? 'new-password' : 'current-password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={emailTab === 'register' ? 'At least 6 characters' : 'Enter your password'}
                        required
                        className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white py-2 pl-3.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  {authNotice && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
                      {authNotice}
                    </div>
                  )}
                  {authError && (
                    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs leading-relaxed text-red-800">
                      {authError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isAuthLoading}
                    className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
                  >
                    <Mail className="h-4 w-4" />
                    {isAuthLoading
                      ? 'Please wait...'
                      : emailTab === 'register'
                        ? 'Register with Email'
                        : 'Sign In with Email'}
                  </button>
                </form>

                <div className="mt-5 border-t border-slate-100 pt-4 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('local');
                      setAuthError(null);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-blue-700"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    {vaultExists
                      ? 'Unlock offline local passphrase vault instead'
                      : 'Or use offline local passphrase vault (no account)'}
                  </button>
                </div>
              </div>
            ) : (
              <div>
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
                          ? 'Unlock Local Book Vault'
                          : 'Create Local Encrypted Vault'}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {pendingBackupJson
                        ? `File: ${backupFileName}`
                        : vaultExists
                          ? formattedLastSave
                            ? `Encrypted on device · Last saved ${formattedLastSave}`
                            : 'Encrypted local storage detected on this device'
                          : 'Set a passphrase to encrypt books purely offline on this device'}
                    </p>
                  </div>
                </div>

                <form onSubmit={handleLocalVaultSubmit} className="mt-6 space-y-4">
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
                          Reset local vault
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

                <div className="mt-3 text-center">
                  <button
                    type="button"
                    onClick={() => setAuthMode('account')}
                    className="text-xs font-semibold text-blue-700 hover:text-blue-800"
                  >
                    ← Back to Google & Email Sign-In
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      <footer className="mx-auto w-full max-w-5xl text-center text-xs text-slate-500">
        Encrypted locally in browser IndexedDB · Installable on Android Chrome for offline use
      </footer>
    </div>
  );
};
