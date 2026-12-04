import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  FileAudio,
  FileText,
  Languages,
  Mic,
  Pause,
  Play,
  Plus,
  Printer,
  RotateCcw,
  Square,
  Wand2,
} from 'lucide-react';
import type { Book, Chapter, DictationStyle } from '../types/book';
import { containsRtlScript, countWords, DICTATION_LANGUAGES } from '../types/book';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: Event) => void) | null;
  start: () => void;
  stop: () => void;
}

interface RecordStudioProps {
  book: Book;
  chapter: Chapter;
  onUpdateBookMeta: (updates: Partial<Pick<Book, 'title' | 'subtitle' | 'author'>>) => void;
  onUpdateChapterMeta: (chapterId: string, updates: Partial<Pick<Chapter, 'title' | 'number'>>) => void;
  onUpdateChapterContent: (chapterId: string, content: string) => void;
  onSelectChapter: (chapterId: string) => void;
  onCreateChapter: () => void;
  onAppendChapterText: (chapterId: string, newText: string, incrementSession: boolean) => void;
  onOpenEditor: () => void;
  onOpenPrintStudio: () => void;
  onRequestResetData?: () => void;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode audio recording.'));
    reader.readAsDataURL(blob);
  });
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

async function safeReadJson<T extends Record<string, unknown>>(response: Response): Promise<T> {
  const text = await response.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return {} as T;
  }
}

export const RecordStudio: React.FC<RecordStudioProps> = ({
  book,
  chapter,
  onUpdateBookMeta,
  onUpdateChapterMeta,
  onUpdateChapterContent,
  onSelectChapter,
  onCreateChapter,
  onAppendChapterText,
  onOpenEditor,
  onOpenPrintStudio,
  onRequestResetData,
}) => {
  const isOnline = useOnlineStatus();

  const [dictationStyle, setDictationStyle] = useState<DictationStyle>('book');
  const [inputLanguage, setInputLanguage] = useState<string>(() => {
    try {
      return localStorage.getItem('voice2text_input_language') || 'en-US';
    } catch {
      return 'en-US';
    }
  });
  const [recordingState, setRecordingState] = useState<'idle' | 'recording' | 'paused'>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const selectedLanguageObj =
    DICTATION_LANGUAGES.find((l) => l.code === inputLanguage) ?? DICTATION_LANGUAGES[0];

  const handleLanguageChange = (code: string) => {
    setInputLanguage(code);
    try {
      localStorage.setItem('voice2text_input_language', code);
    } catch {
      // ignore storage errors
    }
  };

  // Live SpeechRecognition interim + final transcript
  const [liveFinalTranscript, setLiveFinalTranscript] = useState('');
  const [liveInterimTranscript, setLiveInterimTranscript] = useState('');

  // Latest recorded segment & auto-save status
  const [lastSegmentRaw, setLastSegmentRaw] = useState('');
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isReformatting, setIsReformatting] = useState(false);
  const [isEditingInline, setIsEditingInline] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState(false);

  // Audio & editor refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const liveTranscriptAccumRef = useRef<string>('');
  const fileUploadRef = useRef<HTMLInputElement | null>(null);
  const savedTextAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const recordingStateRef = useRef<'idle' | 'recording' | 'paused'>('idle');

  useEffect(() => {
    recordingStateRef.current = recordingState;
  }, [recordingState]);

  // Scroll saved text area to the latest end when reopening or adding text
  useEffect(() => {
    const el = savedTextAreaRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [chapter.id, chapter.recordingSessions]);

  useEffect(() => {
    return () => {
      cleanupAudioResources();
    };
  }, []);

  const cleanupAudioResources = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore stop errors
      }
      recognitionRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
  };

  const drawWaveform = () => {
    const canvas = canvasRef.current;
    const analyser = analyserRef.current;
    if (!canvas || !analyser) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    const renderFrame = () => {
      if (!analyserRef.current) return;
      analyser.getByteFrequencyData(dataArray);

      const width = canvas.width;
      const height = canvas.height;
      ctx.clearRect(0, 0, width, height);

      const barCount = 36;
      const barWidth = Math.max(3, Math.floor((width - (barCount - 1) * 4) / barCount));
      const step = Math.max(1, Math.floor(bufferLength / barCount));

      for (let i = 0; i < barCount; i++) {
        const value = dataArray[i * step] ?? 0;
        const normalized = Math.max(0.08, value / 255);
        const barHeight = Math.round(normalized * (height - 8));
        const x = i * (barWidth + 4);
        const y = Math.round((height - barHeight) / 2);

        ctx.fillStyle = recordingStateRef.current === 'paused' ? '#94A3B8' : '#1D4ED8';
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barHeight, 3);
        ctx.fill();
      }

      rafRef.current = requestAnimationFrame(renderFrame);
    };

    rafRef.current = requestAnimationFrame(renderFrame);
  };

  const startLiveSpeechPreview = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) return;

    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = inputLanguage === 'auto' ? navigator.language || 'en-US' : inputLanguage;

      rec.onresult = (event) => {
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res[0]?.transcript ?? '';
          if (res.isFinal) {
            finalChunk += text + ' ';
          } else {
            interimChunk += text;
          }
        }
        if (finalChunk) {
          liveTranscriptAccumRef.current = (liveTranscriptAccumRef.current + ' ' + finalChunk).trim();
          setLiveFinalTranscript(liveTranscriptAccumRef.current);
        }
        setLiveInterimTranscript(interimChunk);
      };

      rec.onerror = () => {
        // Silently degrade to audio recording only
      };

      rec.start();
      recognitionRef.current = rec;
    } catch {
      // Browser speech recognition optional
    }
  };

  const startRecording = async () => {
    setErrorMessage(null);
    setStatusMessage(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMessage('Microphone recording is not available in this browser. You can upload an audio file or write in the Manuscript tab.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      analyserRef.current = analyser;

      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const chosenType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t));
      const recorder = chosenType ? new MediaRecorder(stream, { mimeType: chosenType }) : new MediaRecorder(stream);

      audioChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      recorder.start(500);
      mediaRecorderRef.current = recorder;

      liveTranscriptAccumRef.current = '';
      setLiveFinalTranscript('');
      setLiveInterimTranscript('');
      setElapsedSeconds(0);
      setRecordingState('recording');

      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);

      startLiveSpeechPreview();
      drawWaveform();
    } catch {
      setErrorMessage('Microphone access was denied or unavailable. Grant mic permission on your device or upload an audio memo.');
    }
  };

  const pauseOrResumeRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder) return;

    if (recordingState === 'recording') {
      recorder.pause();
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
      setRecordingState('paused');
    } else if (recordingState === 'paused') {
      recorder.resume();
      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
      startLiveSpeechPreview();
      setRecordingState('recording');
    }
  };

  const triggerAutoSavedToast = () => {
    setSavedToast(true);
    window.setTimeout(() => setSavedToast(false), 3200);
  };

  const processRecordedBlob = async (blob: Blob, fallbackText: string) => {
    const chapterLabel = chapter.title ? `Chapter ${chapter.number}: ${chapter.title}` : `Chapter ${chapter.number}`;

    if (!isOnline) {
      if (fallbackText.trim()) {
        const clean = fallbackText.trim();
        setLastSegmentRaw(clean);
        onAppendChapterText(chapter.id, clean, true);
        triggerAutoSavedToast();
        setStatusMessage(`Offline mode: auto-saved your live transcript to ${chapterLabel}.`);
      } else {
        setErrorMessage('You are offline and browser live speech did not capture text. Connect to transcribe recorded audio.');
      }
      return;
    }

    setIsTranscribing(true);
    setStatusMessage('Converting recording to text and auto-saving...');
    try {
      const base64 = await blobToBase64(blob);
      const mimeType = blob.type || 'audio/webm';
      const response = await fetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: base64,
          mimeType,
          mode: dictationStyle,
          language: inputLanguage,
          bookTitle: book.title || 'Untitled Manuscript',
          chapterTitle: chapterLabel,
          previousContext: chapter.content.slice(-500),
        }),
      });

      const data = await safeReadJson<{ error?: string; rawTranscript?: string; formattedText?: string }>(response);
      if (!response.ok) {
        throw new Error(data.error || `Transcription failed (${response.status}).`);
      }

      const converted = (data.formattedText || data.rawTranscript || '').trim();
      if (!converted) {
        if (fallbackText.trim()) {
          const clean = fallbackText.trim();
          setLastSegmentRaw(clean);
          onAppendChapterText(chapter.id, clean, true);
          triggerAutoSavedToast();
          setStatusMessage(`Auto-saved live browser speech transcript to ${chapterLabel}.`);
        } else {
          setStatusMessage('No speech was detected in that recording.');
        }
        return;
      }

      setLastSegmentRaw(data.rawTranscript || converted);
      onAppendChapterText(chapter.id, converted, true);
      triggerAutoSavedToast();
      setStatusMessage(`Transcribed & auto-saved to ${chapterLabel}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Transcription error.';
      if (fallbackText.trim()) {
        const clean = fallbackText.trim();
        setLastSegmentRaw(clean);
        onAppendChapterText(chapter.id, clean, true);
        triggerAutoSavedToast();
        setStatusMessage(`Cloud transcription unavailable (${msg}). Auto-saved your on-device transcript.`);
      } else {
        setStatusMessage(null);
        setErrorMessage(msg);
      }
    } finally {
      setIsTranscribing(false);
    }
  };

  const stopAndConvert = () => {
    const recorder = mediaRecorderRef.current;
    const fallbackText = (liveTranscriptAccumRef.current + ' ' + liveInterimTranscript).trim();

    if (!recorder) {
      cleanupAudioResources();
      setRecordingState('idle');
      return;
    }

    recorder.onstop = async () => {
      const mimeType = recorder.mimeType || 'audio/webm';
      const blob = new Blob(audioChunksRef.current, { type: mimeType });
      cleanupAudioResources();
      setRecordingState('idle');
      await processRecordedBlob(blob, fallbackText);
    };

    try {
      recorder.stop();
    } catch {
      cleanupAudioResources();
      setRecordingState('idle');
    }
  };

  const handleAudioFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    await processRecordedBlob(file, '');
    e.target.value = '';
  };

  const handlePolishSavedChapter = async () => {
    const sourceText = chapter.content.trim();
    if (!sourceText || !isOnline) return;

    setIsReformatting(true);
    setErrorMessage(null);
    try {
      const response = await fetch('/api/format-prose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText: sourceText,
          style: dictationStyle === 'verbatim' ? 'book' : dictationStyle,
          language: containsRtlScript(sourceText) ? 'auto' : inputLanguage,
          bookTitle: book.title || 'Untitled Manuscript',
          chapterTitle: `Chapter ${chapter.number}${chapter.title ? `: ${chapter.title}` : ''}`,
        }),
      });
      const data = await safeReadJson<{ error?: string; formattedText?: string }>(response);
      if (!response.ok) {
        throw new Error(data.error || `Could not polish chapter text (${response.status}).`);
      }
      if (data.formattedText) {
        onUpdateChapterContent(chapter.id, data.formattedText);
        triggerAutoSavedToast();
        setStatusMessage('Polished prose and auto-saved.');
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to polish chapter text.');
    } finally {
      setIsReformatting(false);
    }
  };

  const chapterWords = countWords(chapter.content);
  const displayChapterHeading = chapter.title
    ? `Chapter ${chapter.number}: ${chapter.title}`
    : `Chapter ${chapter.number}`;

  return (
    <div className="space-y-6">
      {/* Chapter Name (Primary) & Book Title (Optional) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-end">
          <div className="md:col-span-5">
            <label htmlFor="rec-chapter-title" className="block text-xs font-medium text-slate-600">
              Chapter {chapter.number} Name
            </label>
            <input
              id="rec-chapter-title"
              type="text"
              dir="auto"
              value={chapter.title}
              onChange={(e) => onUpdateChapterMeta(chapter.id, { title: e.target.value })}
              placeholder={`Enter Chapter ${chapter.number} name`}
              className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 font-display text-base font-semibold text-slate-900 focus:border-blue-700 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="md:col-span-4">
            <label htmlFor="rec-book-title" className="block text-xs font-medium text-slate-500">
              Book Title <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              id="rec-book-title"
              type="text"
              dir="auto"
              value={book.title}
              onChange={(e) => onUpdateBookMeta({ title: e.target.value })}
              placeholder="Book title (optional)"
              className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-medium text-slate-900 focus:border-blue-700 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2 md:col-span-3">
            <select
              aria-label="Switch chapter"
              value={chapter.id}
              onChange={(e) => onSelectChapter(e.target.value)}
              className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-800 focus:border-blue-700 focus:outline-none"
            >
              {book.chapters.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  Ch. {ch.number}{ch.title ? `: ${ch.title}` : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onCreateChapter}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900"
              title="Add new chapter"
              aria-label="Add new chapter"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            Active: <span className="font-semibold text-slate-700">{displayChapterHeading}</span> ·{' '}
            <span className="font-mono-tabular">{chapterWords}</span> words saved
          </span>
          <div className="flex flex-wrap items-center gap-3">
            {(savedToast || chapter.content.trim().length > 0) && (
              <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                <Check className="h-3.5 w-3.5" />
                {savedToast ? `Auto-saved to Chapter ${chapter.number}` : 'Auto-saved · Resumes from here'}
              </span>
            )}
            {onRequestResetData && (
              <button
                type="button"
                disabled={recordingState !== 'idle' || isTranscribing}
                onClick={onRequestResetData}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-500 transition-colors hover:bg-red-50 hover:text-red-700 disabled:opacity-40"
                title="Clear all saved data and start fresh"
              >
                <RotateCcw className="h-3 w-3" />
                Reset Data
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Main Recording Console */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-8">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="font-display text-xl font-semibold text-slate-900">
              Voice Dictation Studio
            </h2>
            <p className="mt-0.5 text-sm text-slate-500">
              Speak naturally—pauses, dialogue, and ideas become structured book paragraphs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-auto">
            {/* Input Language Selector */}
            <label className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 focus-within:border-blue-700 focus-within:bg-white">
              <Languages className="h-3.5 w-3.5 shrink-0 text-blue-700" />
              <select
                aria-label="Spoken input language"
                value={inputLanguage}
                disabled={recordingState !== 'idle'}
                onChange={(e) => handleLanguageChange(e.target.value)}
                className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none disabled:opacity-60"
              >
                {DICTATION_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </label>

            {/* Formatting Style Segmented Control */}
            <div className="inline-flex rounded-xl bg-slate-100 p-1" role="group" aria-label="Writing style">
              {(
                [
                  { id: 'book', label: 'Book Prose' },
                  { id: 'memoir', label: 'Memoir' },
                  { id: 'clean', label: 'Clean' },
                  { id: 'verbatim', label: 'Verbatim' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDictationStyle(opt.id)}
                  className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    dictationStyle === opt.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Waveform & Timer Box */}
        <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-5">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 text-sm font-medium text-slate-700">
              {recordingState === 'recording' ? (
                <>
                  <span className="h-2.5 w-2.5 rounded-full bg-red-600 animate-pulse" />
                  <span>Recording to Chapter {chapter.number}</span>
                </>
              ) : recordingState === 'paused' ? (
                <span>Recording paused</span>
              ) : isTranscribing ? (
                <span>Converting speech to book prose...</span>
              ) : (
                <span>Ready to record</span>
              )}
            </div>
            <span className="font-mono-tabular text-xl font-medium text-slate-900">
              {formatTimer(elapsedSeconds)}
            </span>
          </div>

          <div className="mt-4 flex h-20 items-center justify-center overflow-hidden rounded-xl bg-white px-3 border border-slate-200/80">
            {recordingState === 'idle' ? (
              <p className="text-xs text-slate-400">
                Tap Record below to capture your voice or import an audio memo
              </p>
            ) : (
              <canvas
                ref={canvasRef}
                width={520}
                height={68}
                className="h-full w-full max-w-lg"
              />
            )}
          </div>

          {(liveFinalTranscript || liveInterimTranscript) && (
            <div className="mt-4 rounded-xl border border-slate-200 bg-white p-3.5 text-sm leading-relaxed text-slate-700">
              <p className="mb-1 text-xs font-medium text-slate-400">Live Speech Preview</p>
              <p
                dir={
                  selectedLanguageObj.isRtl || containsRtlScript(liveFinalTranscript + liveInterimTranscript)
                    ? 'rtl'
                    : 'ltr'
                }
                className={
                  selectedLanguageObj.isRtl || containsRtlScript(liveFinalTranscript + liveInterimTranscript)
                    ? 'font-display leading-[2.1] text-right'
                    : undefined
                }
              >
                {liveFinalTranscript}{' '}
                <span className="text-slate-400">{liveInterimTranscript}</span>
              </p>
            </div>
          )}

          {/* Thumb-Friendly Primary Controls */}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            {recordingState === 'idle' ? (
              <>
                <button
                  type="button"
                  disabled={isTranscribing}
                  onClick={startRecording}
                  className="inline-flex min-h-[52px] items-center justify-center gap-2.5 rounded-2xl bg-blue-700 px-7 py-3 text-sm font-semibold text-white shadow-sm transition-transform active:scale-[0.98] hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <Mic className="h-5 w-5" />
                  {isTranscribing ? 'Processing Audio...' : 'Start Recording'}
                </button>

                <input
                  ref={fileUploadRef}
                  type="file"
                  accept="audio/*"
                  onChange={handleAudioFileUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isTranscribing}
                  onClick={() => fileUploadRef.current?.click()}
                  className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border border-slate-300 bg-white px-5 py-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <FileAudio className="h-4 w-4" />
                  Import Audio File
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={pauseOrResumeRecording}
                  className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  {recordingState === 'paused' ? (
                    <>
                      <Play className="h-4 w-4" />
                      Resume
                    </>
                  ) : (
                    <>
                      <Pause className="h-4 w-4" />
                      Pause
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={stopAndConvert}
                  className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-2xl bg-red-600 px-7 py-3 text-sm font-semibold text-white shadow-sm transition-transform active:scale-[0.98] hover:bg-red-700 whitespace-nowrap shrink-0"
                >
                  <Square className="h-4 w-4 fill-current" />
                  Stop & Convert to Text
                </button>
              </>
            )}
          </div>
        </div>

        {statusMessage && (
          <p className="mt-4 text-sm text-slate-600">{statusMessage}</p>
        )}
        {errorMessage && (
          <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {errorMessage}
          </div>
        )}
      </section>

      {/* Auto-Saved Chapter Text (immediately visible after stopping & when reopening app) */}
      {(chapter.content.trim().length > 0 || isTranscribing || Boolean(lastSegmentRaw)) && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-lg font-semibold text-slate-900">
                  {displayChapterHeading} — Text
                </h3>
                <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                  <Check className="h-3 w-3" />
                  Auto-saved
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                Every recording and edit is saved automatically—next time you open Voice2Text, you resume right here.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isOnline && chapter.content.trim() && (
                <button
                  type="button"
                  disabled={isReformatting || isTranscribing}
                  onClick={handlePolishSavedChapter}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  {isReformatting ? 'Polishing...' : 'Polish Prose'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setIsEditingInline(true);
                  window.setTimeout(() => savedTextAreaRef.current?.focus(), 20);
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <FileText className="h-3.5 w-3.5" />
                {isEditingInline ? 'Editing Below' : 'Edit Text'}
              </button>
              <button
                type="button"
                onClick={onOpenEditor}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                Full Editor
              </button>
              <button
                type="button"
                disabled={!chapter.content.trim()}
                onClick={onOpenPrintStudio}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Printer className="h-3.5 w-3.5" />
                Print Pages
              </button>
            </div>
          </div>

          <textarea
            ref={savedTextAreaRef}
            value={chapter.content}
            onFocus={() => setIsEditingInline(true)}
            onChange={(e) => onUpdateChapterContent(chapter.id, e.target.value)}
            rows={9}
            dir={selectedLanguageObj.isRtl || containsRtlScript(chapter.content) ? 'rtl' : 'ltr'}
            placeholder={
              isTranscribing
                ? 'Transcribing audio recording...'
                : selectedLanguageObj.code.startsWith('ur')
                  ? 'آپ کی اردو تحریر یہاں ظاہر ہوگی...'
                  : 'Your recorded text will appear and auto-save here...'
            }
            className={`mt-4 w-full rounded-xl border p-4 font-display text-base text-slate-900 transition-colors focus:border-blue-700 focus:bg-white focus:outline-none ${
              isEditingInline
                ? 'border-blue-300 bg-white'
                : 'border-slate-200 bg-slate-50'
            } ${
              selectedLanguageObj.isRtl || containsRtlScript(chapter.content)
                ? 'text-right leading-[2.15]'
                : 'leading-relaxed'
            }`}
          />

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span className="font-mono-tabular">
              {chapterWords} {chapterWords === 1 ? 'word' : 'words'} in {displayChapterHeading}
            </span>
            <span>
              Tap inside the text above anytime to edit—changes auto-save automatically.
            </span>
          </div>
        </section>
      )}
    </div>
  );
};
