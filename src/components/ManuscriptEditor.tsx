import React, { useState } from 'react';
import { ArrowDown, ArrowUp, BookOpen, Plus, Printer, Trash2, Wand2 } from 'lucide-react';
import type { Book, Chapter, PageFormat } from '../types/book';
import { containsRtlScript, countWords } from '../types/book';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface ManuscriptEditorProps {
  book: Book;
  chapter: Chapter;
  onUpdateBookMeta: (updates: Partial<Pick<Book, 'title' | 'subtitle' | 'author' | 'pageFormat'>>) => void;
  onUpdateChapterMeta: (chapterId: string, updates: Partial<Pick<Chapter, 'title' | 'number'>>) => void;
  onUpdateChapterContent: (chapterId: string, content: string) => void;
  onSelectChapter: (chapterId: string) => void;
  onCreateChapter: () => void;
  onDeleteChapter: (chapterId: string) => void;
  onMoveChapter: (chapterId: string, direction: 'up' | 'down') => void;
  onOpenPrintStudio: () => void;
}

export const ManuscriptEditor: React.FC<ManuscriptEditorProps> = ({
  book,
  chapter,
  onUpdateBookMeta,
  onUpdateChapterMeta,
  onUpdateChapterContent,
  onSelectChapter,
  onCreateChapter,
  onDeleteChapter,
  onMoveChapter,
  onOpenPrintStudio,
}) => {
  const isOnline = useOnlineStatus();
  const [isPolishing, setIsPolishing] = useState(false);
  const [polishError, setPolishError] = useState<string | null>(null);
  const [confirmDeleteChapterId, setConfirmDeleteChapterId] = useState<string | null>(null);

  const chapterWords = countWords(chapter.content);
  const totalBookWords = book.chapters.reduce((sum, ch) => sum + countWords(ch.content), 0);
  const estimatedPages = Math.max(1, Math.ceil(chapterWords / 260));
  const chapterIndex = book.chapters.findIndex((c) => c.id === chapter.id);

  const handlePolishChapter = async () => {
    if (!chapter.content.trim() || !isOnline) return;
    setIsPolishing(true);
    setPolishError(null);
    try {
      const response = await fetch('/api/format-prose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText: chapter.content,
          style: 'book',
          language: containsRtlScript(chapter.content) ? 'auto' : undefined,
          bookTitle: book.title,
          chapterTitle: `Chapter ${chapter.number}: ${chapter.title}`,
        }),
      });
      const rawBody = await response.text();
      let data: { error?: string; formattedText?: string } = {};
      if (rawBody) {
        try {
          data = JSON.parse(rawBody) as { error?: string; formattedText?: string };
        } catch {
          data = {};
        }
      }
      if (!response.ok) {
        throw new Error(data.error || `Could not polish chapter text (${response.status}).`);
      }
      if (data.formattedText) {
        onUpdateChapterContent(chapter.id, data.formattedText);
      }
    } catch (err) {
      setPolishError(err instanceof Error ? err.message : 'Unable to format prose.');
    } finally {
      setIsPolishing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Book Metadata Panel */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Book Details
          </h2>
          <span className="text-xs text-slate-500 font-mono-tabular">
            {book.chapters.length} {book.chapters.length === 1 ? 'chapter' : 'chapters'} · {totalBookWords} total words
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2">
            <label htmlFor="edit-book-title" className="block text-xs font-medium text-slate-500">
              Book Title <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              id="edit-book-title"
              type="text"
              dir="auto"
              value={book.title}
              onChange={(e) => onUpdateBookMeta({ title: e.target.value })}
              placeholder="Book title (optional)"
              className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 font-display text-base font-semibold text-slate-900 focus:border-blue-700 focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="edit-book-author" className="block text-xs font-medium text-slate-500">
              Author Name
            </label>
            <input
              id="edit-book-author"
              type="text"
              value={book.author}
              onChange={(e) => onUpdateBookMeta({ author: e.target.value })}
              placeholder="Author name"
              className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-700 focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="edit-page-format" className="block text-xs font-medium text-slate-500">
              Book Page Size
            </label>
            <select
              id="edit-page-format"
              value={book.pageFormat}
              onChange={(e) => onUpdateBookMeta({ pageFormat: e.target.value as PageFormat })}
              className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-700 focus:bg-white focus:outline-none"
            >
              <option value="trade">Trade Paperback (6×9 in)</option>
              <option value="a5">Pocket Book (A5)</option>
              <option value="letter">Manuscript (US Letter)</option>
            </select>
          </div>

          <div className="sm:col-span-2 lg:col-span-4">
            <label htmlFor="edit-book-subtitle" className="block text-xs font-medium text-slate-500">
              Subtitle (optional)
            </label>
            <input
              id="edit-book-subtitle"
              type="text"
              value={book.subtitle}
              onChange={(e) => onUpdateBookMeta({ subtitle: e.target.value })}
              placeholder="Optional subtitle printed on the title page"
              className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-700 focus:bg-white focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* Chapter Navigation Bar (especially handy on mobile) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {book.chapters.map((ch) => {
              const active = ch.id === chapter.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => onSelectChapter(ch.id)}
                  className={`min-h-[40px] rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  Ch. {ch.number}{ch.title ? `: ${ch.title}` : ''}
                </button>
              );
            })}
            <button
              type="button"
              onClick={onCreateChapter}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-blue-700 hover:border-blue-700 hover:bg-blue-50/50 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              New Chapter
            </button>
          </div>
        </div>
      </section>

      {/* Active Chapter Editor */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
        <div className="flex flex-col gap-4 border-b border-slate-100 pb-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="sm:col-span-3">
              <label htmlFor="edit-chapter-num" className="block text-xs font-medium text-slate-500">
                Chapter #
              </label>
              <input
                id="edit-chapter-num"
                type="number"
                min={1}
                value={chapter.number}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10);
                  if (!Number.isNaN(val) && val > 0) {
                    onUpdateChapterMeta(chapter.id, { number: val });
                  }
                }}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono-tabular text-sm font-medium text-slate-900 focus:border-blue-700 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="sm:col-span-9">
              <label htmlFor="edit-chapter-title" className="block text-xs font-medium text-slate-500">
                Chapter Title
              </label>
              <input
                id="edit-chapter-title"
                type="text"
                dir="auto"
                value={chapter.title}
                onChange={(e) => onUpdateChapterMeta(chapter.id, { title: e.target.value })}
                placeholder="Enter chapter title"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 font-display text-base font-semibold text-slate-900 focus:border-blue-700 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={chapterIndex <= 0}
              onClick={() => onMoveChapter(chapter.id, 'up')}
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
              title="Move chapter earlier"
              aria-label="Move chapter earlier"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={chapterIndex >= book.chapters.length - 1}
              onClick={() => onMoveChapter(chapter.id, 'down')}
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
              title="Move chapter later"
              aria-label="Move chapter later"
            >
              <ArrowDown className="h-4 w-4" />
            </button>

            {book.chapters.length > 1 && (
              confirmDeleteChapterId === chapter.id ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteChapter(chapter.id);
                      setConfirmDeleteChapterId(null);
                    }}
                    className="min-h-[40px] rounded-xl bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                  >
                    Delete Ch. {chapter.number}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteChapterId(null)}
                    className="min-h-[40px] rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteChapterId(chapter.id)}
                  className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                  title="Delete chapter"
                  aria-label="Delete chapter"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )
            )}
          </div>
        </div>

        {/* Editor Toolbar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-500 font-mono-tabular">
            {chapterWords} words · ~{estimatedPages} {estimatedPages === 1 ? 'page' : 'pages'}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isOnline && (
              <button
                type="button"
                disabled={!chapter.content.trim() || isPolishing}
                onClick={handlePolishChapter}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Wand2 className="h-3.5 w-3.5" />
                {isPolishing ? 'Formatting Prose...' : 'Polish Into Book Prose'}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenPrintStudio}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <Printer className="h-3.5 w-3.5" />
              View & Print Pages
            </button>
          </div>
        </div>

        {polishError && (
          <div role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
            {polishError}
          </div>
        )}

        <textarea
          value={chapter.content}
          onChange={(e) => onUpdateChapterContent(chapter.id, e.target.value)}
          rows={16}
          dir={containsRtlScript(chapter.content) ? 'rtl' : 'ltr'}
          placeholder={`Begin typing or record your voice for Chapter ${chapter.number}: ${chapter.title || 'Untitled'}...\n\nSeparate paragraphs with a blank line for clean book pagination.`}
          className={`mt-4 min-h-[360px] w-full rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:p-6 font-display text-base sm:text-[17px] text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:bg-white focus:outline-none ${
            containsRtlScript(chapter.content) ? 'text-right leading-[2.2]' : 'leading-[1.75]'
          }`}
        />

        {chapter.content.trim().length === 0 && (
          <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
            <BookOpen className="h-3.5 w-3.5" />
            <span>Every edit is automatically encrypted on your device with AES-256-GCM.</span>
          </div>
        )}
      </section>
    </div>
  );
};
