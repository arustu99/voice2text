export type PageFormat = 'trade' | 'a5' | 'letter';

export type DictationStyle = 'book' | 'memoir' | 'clean' | 'verbatim';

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
