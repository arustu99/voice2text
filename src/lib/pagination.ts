import type { Book, Chapter, PageFormat, PaginatedBookPage } from '../types/book';
import { countWords } from '../types/book';

const PAGE_WORD_BUDGET: Record<PageFormat, number> = {
  trade: 260,
  a5: 235,
  letter: 375,
};

function splitLongParagraph(paragraph: string, maxWords: number): string[] {
  const words = paragraph.trim().split(/\s+/);
  if (words.length <= maxWords) {
    return [paragraph.trim()];
  }

  const sentences = paragraph.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) ?? [paragraph];
  const chunks: string[] = [];
  let currentChunk = '';

  for (const sentence of sentences) {
    const candidate = currentChunk ? `${currentChunk} ${sentence.trim()}` : sentence.trim();
    if (countWords(candidate) > maxWords && currentChunk) {
      chunks.push(currentChunk.trim());
      currentChunk = sentence.trim();
    } else {
      currentChunk = candidate;
    }
  }
  if (currentChunk.trim()) {
    chunks.push(currentChunk.trim());
  }

  // Edge case: a single massive run-on sentence with no punctuation
  const finalChunks: string[] = [];
  for (const chunk of chunks) {
    const chunkWords = chunk.split(/\s+/);
    if (chunkWords.length <= maxWords) {
      finalChunks.push(chunk);
    } else {
      for (let i = 0; i < chunkWords.length; i += maxWords) {
        finalChunks.push(chunkWords.slice(i, i + maxWords).join(' '));
      }
    }
  }

  return finalChunks;
}

export function paginateBook(
  book: Book,
  options: {
    chapterIds?: string[];
    includeTitlePage?: boolean;
  } = {}
): PaginatedBookPage[] {
  const { chapterIds, includeTitlePage = true } = options;
  const budget = PAGE_WORD_BUDGET[book.pageFormat] ?? 260;
  const chapterStartBudget = Math.round(budget * 0.68);
  const pages: PaginatedBookPage[] = [];
  let pageCounter = 1;

  if (includeTitlePage) {
    pages.push({
      pageNumber: pageCounter++,
      kind: 'title',
      bookTitle: book.title || 'Untitled Manuscript',
      subtitle: book.subtitle,
      author: book.author || 'Anonymous Author',
      paragraphs: [],
      wordCount: 0,
    });
  }

  const targetChapters: Chapter[] = chapterIds
    ? book.chapters.filter((ch) => chapterIds.includes(ch.id))
    : book.chapters;

  for (const chapter of targetChapters) {
    const rawParagraphs = chapter.content
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);

    const normalizedParagraphs: string[] = [];
    for (const p of rawParagraphs) {
      // Also honor single newlines as paragraph breaks if author pressed enter once
      const subParas = p.split(/\n/).map((s) => s.trim()).filter(Boolean);
      for (const sp of subParas) {
        normalizedParagraphs.push(...splitLongParagraph(sp, Math.round(budget * 0.6)));
      }
    }

    if (normalizedParagraphs.length === 0) {
      pages.push({
        pageNumber: pageCounter++,
        kind: 'chapter-start',
        chapterId: chapter.id,
        chapterNumber: chapter.number,
        chapterTitle: chapter.title || `Chapter ${chapter.number}`,
        bookTitle: book.title || 'Untitled Manuscript',
        author: book.author || 'Anonymous Author',
        paragraphs: [],
        wordCount: 0,
      });
      continue;
    }

    let isFirstPageOfChapter = true;
    let currentParagraphs: string[] = [];
    let currentWords = 0;

    for (const para of normalizedParagraphs) {
      const pWords = countWords(para);
      const pageLimit = isFirstPageOfChapter ? chapterStartBudget : budget;

      if (currentParagraphs.length > 0 && currentWords + pWords > pageLimit) {
        pages.push({
          pageNumber: pageCounter++,
          kind: isFirstPageOfChapter ? 'chapter-start' : 'chapter-body',
          chapterId: chapter.id,
          chapterNumber: chapter.number,
          chapterTitle: chapter.title || `Chapter ${chapter.number}`,
          bookTitle: book.title || 'Untitled Manuscript',
          author: book.author || 'Anonymous Author',
          paragraphs: currentParagraphs,
          wordCount: currentWords,
        });
        isFirstPageOfChapter = false;
        currentParagraphs = [para];
        currentWords = pWords;
      } else {
        currentParagraphs.push(para);
        currentWords += pWords;
      }
    }

    if (currentParagraphs.length > 0) {
      pages.push({
        pageNumber: pageCounter++,
        kind: isFirstPageOfChapter ? 'chapter-start' : 'chapter-body',
        chapterId: chapter.id,
        chapterNumber: chapter.number,
        chapterTitle: chapter.title || `Chapter ${chapter.number}`,
        bookTitle: book.title || 'Untitled Manuscript',
        author: book.author || 'Anonymous Author',
        paragraphs: currentParagraphs,
        wordCount: currentWords,
      });
    }
  }

  return pages;
}

export function parsePageRange(input: string, maxPage: number): Set<number> {
  const selected = new Set<number>();
  const parts = input.split(',').map((s) => s.trim()).filter(Boolean);

  for (const part of parts) {
    if (part.includes('-')) {
      const [startRaw, endRaw] = part.split('-').map((n) => parseInt(n.trim(), 10));
      if (!Number.isNaN(startRaw) && !Number.isNaN(endRaw)) {
        const low = Math.max(1, Math.min(startRaw, endRaw));
        const high = Math.min(maxPage, Math.max(startRaw, endRaw));
        for (let p = low; p <= high; p++) {
          selected.add(p);
        }
      }
    } else {
      const num = parseInt(part, 10);
      if (!Number.isNaN(num) && num >= 1 && num <= maxPage) {
        selected.add(num);
      }
    }
  }

  return selected;
}
