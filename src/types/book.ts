export type PageFormat = 'trade' | 'a5' | 'letter';

export type DictationStyle = 'book' | 'memoir' | 'clean' | 'verbatim';

export interface DictationLanguageOption {
  code: string;
  label: string;
  isRtl: boolean;
}

export const DICTATION_LANGUAGES: DictationLanguageOption[] = [
  { code: 'en-US', label: 'English (US)', isRtl: false },
  { code: 'en-GB', label: 'English (UK)', isRtl: false },
  { code: 'ur-PK', label: 'Urdu (اردو)', isRtl: true },
  { code: 'ar-SA', label: 'Arabic (العربية)', isRtl: true },
  { code: 'hi-IN', label: 'Hindi (हिन्दी)', isRtl: false },
  { code: 'es-ES', label: 'Spanish (Español)', isRtl: false },
  { code: 'fr-FR', label: 'French (Français)', isRtl: false },
  { code: 'auto', label: 'Auto-Detect Spoken Language', isRtl: false },
];

export function containsRtlScript(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text);
}

export interface Chapter {
  id: string;
  number: number;
  title: string;
  content: string;
  updatedAt: number;
  recordingSessions: number;
}

export interface Book {
  id: string;
  title: string;
  subtitle: string;
  author: string;
  pageFormat: PageFormat;
  chapters: Chapter[];
  activeChapterId: string;
  createdAt: number;
  updatedAt: number;
}

export interface VaultPayload {
  version: 1;
  books: Book[];
  activeBookId: string;
  updatedAt: number;
}

export interface PaginatedBookPage {
  pageNumber: number;
  kind: 'title' | 'chapter-start' | 'chapter-body';
  chapterId?: string;
  chapterNumber?: number;
  chapterTitle?: string;
  bookTitle: string;
  subtitle?: string;
  author: string;
  paragraphs: string[];
  wordCount: number;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function createStarterBook(): Book {
  const now = Date.now();
  const chapterId = crypto.randomUUID();
  return {
    id: crypto.randomUUID(),
    title: 'Untitled Manuscript',
    subtitle: '',
    author: '',
    pageFormat: 'trade',
    activeChapterId: chapterId,
    createdAt: now,
    updatedAt: now,
    chapters: [
      {
        id: chapterId,
        number: 1,
        title: 'The Beginning',
        content: '',
        updatedAt: now,
        recordingSessions: 0,
      },
    ],
  };
}
