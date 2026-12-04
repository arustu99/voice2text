import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Download, FileText, Maximize2, Printer, X } from 'lucide-react';
import type { Book, PaginatedBookPage } from '../types/book';
import { containsRtlScript } from '../types/book';
import { paginateBook, parsePageRange } from '../lib/pagination';

interface PrintPreviewStudioProps {
  book: Book;
  activeChapterId: string;
  onEditChapter?: (chapterId: string) => void;
}

export const PrintPreviewStudio: React.FC<PrintPreviewStudioProps> = ({
  book,
  activeChapterId,
  onEditChapter,
}) => {
  const hasCustomBookTitle = Boolean(
    book.title.trim() && book.title.trim() !== 'Untitled Manuscript'
  );
  const [scope, setScope] = useState<'book' | 'chapter'>('book');
  const [includeTitlePage, setIncludeTitlePage] = useState<boolean>(hasCustomBookTitle);
  const [rangeInput, setRangeInput] = useState('');
  const [inspectedPage, setInspectedPage] = useState<PaginatedBookPage | null>(null);
  const [showPrintPrompt, setShowPrintPrompt] = useState(false);

  const pages = useMemo(() => {
    return paginateBook(book, {
      chapterIds: scope === 'chapter' ? [activeChapterId] : undefined,
      includeTitlePage: scope === 'book' ? includeTitlePage : false,
    });
  }, [book, scope, activeChapterId, includeTitlePage]);

  const [selectedPages, setSelectedPages] = useState<Set<number>>(() => new Set());

  // Initialize selection to all pages when page count or scope resets
  useEffect(() => {
    setSelectedPages(new Set(pages.map((p) => p.pageNumber)));
    setRangeInput('');
  }, [pages.length, scope, activeChapterId, includeTitlePage]);

  const togglePage = (pageNum: number) => {
    setSelectedPages((prev) => {
      const next = new Set(prev);
      if (next.has(pageNum)) {
        next.delete(pageNum);
      } else {
        next.add(pageNum);
      }
      return next;
    });
  };

  const selectAll = () => {
    setSelectedPages(new Set(pages.map((p) => p.pageNumber)));
    setRangeInput('');
  };

  const selectActiveChapterPages = () => {
    const matching = pages
      .filter((p) => p.chapterId === activeChapterId)
      .map((p) => p.pageNumber);
    setSelectedPages(new Set(matching));
    setRangeInput(matching.length > 0 ? matching.join(', ') : '');
  };

  const clearSelection = () => {
    setSelectedPages(new Set());
    setRangeInput('');
  };

  const handleRangeChange = (value: string) => {
    setRangeInput(value);
    if (!value.trim()) return;
    const parsed = parsePageRange(value, pages.length);
    setSelectedPages(parsed);
  };

  const pagesToPrint = useMemo(
    () => pages.filter((p) => selectedPages.has(p.pageNumber)),
    [pages, selectedPages]
  );

  const selectedPageNumbersText = useMemo(() => {
    if (pagesToPrint.length === 0) return 'None selected';
    if (pagesToPrint.length === pages.length) return `All pages (1–${pages.length})`;
    return pagesToPrint.map((p) => p.pageNumber).join(', ');
  }, [pagesToPrint, pages.length]);

  const handleOpenPrintPrompt = () => {
    setShowPrintPrompt(true);
  };

  const handleConfirmPrint = () => {
    if (pagesToPrint.length === 0) return;
    setShowPrintPrompt(false);
    window.setTimeout(() => {
      window.print();
    }, 60);
  };

  const handleDownloadMarkdown = () => {
    const lines: string[] = [];
    if (book.title.trim()) lines.push(`# ${book.title}`);
    if (book.subtitle.trim()) lines.push(`## ${book.subtitle}`);
    if (book.author.trim()) lines.push(`By ${book.author}`);
    if (lines.length > 0) lines.push('');

    for (const ch of book.chapters) {
      lines.push(`---`);
      lines.push(`## Chapter ${ch.number}${ch.title ? `: ${ch.title}` : ''}`);
      lines.push('');
      lines.push(ch.content.trim());
      lines.push('');
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = (book.title || 'chapter-notes').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    a.download = `${safeName}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderPageContent = (page: PaginatedBookPage, isPrintSheet: boolean) => {
    if (page.kind === 'title') {
      return (
        <div className="flex h-full flex-col justify-between px-6 py-8 text-center">
          <div className="flex flex-1 flex-col items-center justify-center">
            <p className="text-xs uppercase tracking-[0.22em] text-slate-400">
              Manuscript Edition
            </p>
            <h1
              dir="auto"
              className={`mt-6 font-display font-semibold tracking-tight text-slate-900 [text-wrap:balance] ${
                isPrintSheet ? 'text-4xl' : 'text-2xl'
              }`}
            >
              {page.bookTitle}
            </h1>
            {page.subtitle && (
              <p dir="auto" className={`mt-3 font-display italic text-slate-600 ${isPrintSheet ? 'text-xl' : 'text-sm'}`}>
                {page.subtitle}
              </p>
            )}
            <div className="my-8 h-px w-16 bg-slate-300" />
            <p dir="auto" className={`font-display text-slate-800 ${isPrintSheet ? 'text-lg' : 'text-sm'}`}>
              {page.author}
            </p>
          </div>
          <div className="pt-3 text-center font-mono-tabular text-xs font-medium text-slate-400">
            Page {page.pageNumber}
          </div>
        </div>
      );
    }

    return (
      <div className="flex h-full flex-col justify-between">
        <div>
          {/* Running Book Header */}
          <div className="mb-5 flex items-center justify-between border-b border-slate-100 pb-2 text-[11px] text-slate-400">
            <span className="truncate max-w-[65%]">
              {hasCustomBookTitle ? page.bookTitle : `Chapter ${page.chapterNumber}`}
            </span>
            <span className="truncate">
              Ch. {page.chapterNumber}{page.chapterTitle ? ` · ${page.chapterTitle}` : ''}
            </span>
          </div>

          {page.kind === 'chapter-start' && (
            <div className={isPrintSheet ? 'mb-8 pt-4 text-center' : 'mb-4 pt-1 text-center'}>
              <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-slate-500">
                Chapter {page.chapterNumber}
              </p>
              {page.chapterTitle && page.chapterTitle !== `Chapter ${page.chapterNumber}` && (
                <h2
                  dir="auto"
                  className={`mt-1.5 font-display font-semibold text-slate-900 [text-wrap:balance] ${
                    isPrintSheet ? 'text-2xl' : 'text-lg'
                  }`}
                >
                  {page.chapterTitle}
                </h2>
              )}
            </div>
          )}

          {page.paragraphs.length === 0 ? (
            <p className="py-8 text-center text-xs italic text-slate-400">
              This chapter has no prose yet. Record or write text to fill this page.
            </p>
          ) : (
            <div className={`book-page-prose space-y-3 text-slate-800 ${isPrintSheet ? 'text-[11.5pt]' : 'text-[12.5px]'}`}>
              {page.paragraphs.map((para, idx) => {
                const isRtl = containsRtlScript(para);
                return (
                  <p
                    key={idx}
                    dir={isRtl ? 'rtl' : 'ltr'}
                    className={
                      isRtl
                        ? 'rtl-book-prose'
                        : idx > 0 || page.kind === 'chapter-body'
                          ? 'indent-5'
                          : ''
                    }
                  >
                    {para}
                  </p>
                );
              })}
            </div>
          )}
        </div>

        <div className="mt-6 border-t border-slate-100 pt-3 text-center font-mono-tabular text-xs font-medium text-slate-500">
          Page {page.pageNumber}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Interactive Screen UI (hidden when printing) */}
      <div className="no-print space-y-6">
        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 className="font-display text-xl font-semibold text-slate-900">
                Pages & Selective Print
              </h2>
              <p className="mt-0.5 text-sm text-slate-500">
                Every page shows its page number below. Choose page numbers or click <span className="font-semibold text-slate-700">Print Pages</span> to pick which pages to print.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadMarkdown}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-4 w-4" />
                Export .md
              </button>

              <button
                type="button"
                onClick={handleOpenPrintPrompt}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 whitespace-nowrap shrink-0"
              >
                <Printer className="h-4 w-4" />
                Print Pages ({pagesToPrint.length})
              </button>
            </div>
          </div>

          {/* Scope & Page Number Controls */}
          <div className="mt-5 flex flex-col gap-3 border-t border-slate-100 pt-4 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex rounded-xl bg-slate-100 p-1" role="group" aria-label="Print scope">
                <button
                  type="button"
                  onClick={() => setScope('book')}
                  className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    scope === 'book' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All Chapters
                </button>
                <button
                  type="button"
                  onClick={() => setScope('chapter')}
                  className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    scope === 'chapter' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Current Chapter
                </button>
              </div>

              {scope === 'book' && (
                <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={includeTitlePage}
                    onChange={(e) => setIncludeTitlePage(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                  />
                  Include Title Page
                </label>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={rangeInput}
                onChange={(e) => handleRangeChange(e.target.value)}
                placeholder={`Type page # e.g. 1-${Math.min(3, pages.length)}`}
                aria-label="Page numbers to print"
                className="min-h-[40px] w-48 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono-tabular text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                onClick={selectAll}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                All ({pages.length})
              </button>
              <button
                type="button"
                onClick={clearSelection}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                Clear
              </button>
            </div>
          </div>

          {/* Quick Page Numbers Strip */}
          {pages.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
              <span className="text-xs font-medium text-slate-500">
                Page Numbers ({pages.length} total):
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {pages.map((p) => {
                  const selected = selectedPages.has(p.pageNumber);
                  return (
                    <button
                      key={p.pageNumber}
                      type="button"
                      onClick={() => togglePage(p.pageNumber)}
                      title={`Toggle Page ${p.pageNumber}`}
                      className={`min-h-[32px] min-w-[34px] rounded-lg border px-2 font-mono-tabular text-xs font-semibold transition-colors ${
                        selected
                          ? 'border-blue-700 bg-blue-700 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {p.pageNumber}
                    </button>
                  );
                })}
              </div>
              <span className="ml-auto font-mono-tabular text-xs text-slate-500">
                Selected: {selectedPageNumbersText}
              </span>
            </div>
          )}
        </section>

        {/* Paginated Page Sheet Grid */}
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {pages.map((page) => {
            const isSelected = selectedPages.has(page.pageNumber);
            return (
              <div
                key={page.pageNumber}
                className={`group relative flex flex-col rounded-2xl border bg-white transition-colors ${
                  isSelected
                    ? 'border-blue-700 ring-2 ring-blue-700/15'
                    : 'border-slate-200 opacity-80 hover:opacity-100'
                }`}
              >
                {/* Page Card Header */}
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                  <button
                    type="button"
                    onClick={() => togglePage(page.pageNumber)}
                    className="flex min-h-[36px] flex-1 items-center gap-2.5 text-left"
                  >
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-md border transition-colors ${
                        isSelected
                          ? 'border-blue-700 bg-blue-700 text-white'
                          : 'border-slate-300 bg-white text-transparent'
                      }`}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </span>
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono-tabular text-xs font-bold text-slate-900">
                      Page {page.pageNumber}
                    </span>
                    <span className="truncate text-xs text-slate-500">
                      {page.kind === 'title' ? 'Title Page' : `Ch. ${page.chapterNumber}`}
                    </span>
                  </button>

                  <div className="flex items-center gap-1">
                    {onEditChapter && page.chapterId && (
                      <button
                        type="button"
                        onClick={() => onEditChapter(page.chapterId!)}
                        className="flex min-h-[34px] items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        title={`Edit Chapter ${page.chapterNumber}`}
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Edit
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setInspectedPage(page)}
                      className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                      title="Inspect full page"
                      aria-label={`Inspect page ${page.pageNumber}`}
                    >
                      <Maximize2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Page Paper Preview */}
                <div
                  onClick={() => togglePage(page.pageNumber)}
                  className="flex-1 cursor-pointer p-5 min-h-[340px] flex flex-col justify-between"
                >
                  {renderPageContent(page, false)}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Interactive "Which Pages to Print?" Prompt Modal */}
      {showPrintPrompt && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="print-prompt-title"
        >
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h3 id="print-prompt-title" className="font-display text-lg font-semibold text-slate-900">
                  Which pages would you like to print?
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Select page numbers below or enter a range (for example <span className="font-mono-tabular">1-2, 4</span>).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPrintPrompt(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                aria-label="Close print dialog"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {/* Quick Presets & Page Number Entry */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={selectAll}
                    className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    All Pages (1–{pages.length})
                  </button>
                  <button
                    type="button"
                    onClick={selectActiveChapterPages}
                    className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Current Chapter Only
                  </button>
                  <button
                    type="button"
                    onClick={clearSelection}
                    className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Clear
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <label htmlFor="modal-page-range" className="text-xs font-medium text-slate-600 whitespace-nowrap">
                    Page #s:
                  </label>
                  <input
                    id="modal-page-range"
                    type="text"
                    value={rangeInput}
                    onChange={(e) => handleRangeChange(e.target.value)}
                    placeholder={`e.g. 1-${Math.min(2, pages.length)}`}
                    className="min-h-[38px] w-40 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono-tabular text-xs text-slate-900 focus:border-blue-700 focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              {/* Page List with Page Numbers & Preview Snippets */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {pages.map((page) => {
                  const checked = selectedPages.has(page.pageNumber);
                  const snippet =
                    page.kind === 'title'
                      ? page.bookTitle
                      : page.paragraphs[0]?.slice(0, 90) || '(Empty chapter page)';
                  return (
                    <button
                      key={page.pageNumber}
                      type="button"
                      onClick={() => togglePage(page.pageNumber)}
                      className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                        checked
                          ? 'border-blue-700 bg-blue-50/40'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                          checked
                            ? 'border-blue-700 bg-blue-700 text-white'
                            : 'border-slate-300 bg-white text-transparent'
                        }`}
                      >
                        <Check className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-tabular text-xs font-bold text-slate-900">
                            Page {page.pageNumber} of {pages.length}
                          </span>
                          <span className="truncate text-[11px] font-medium text-slate-500">
                            {page.kind === 'title' ? 'Title Page' : `Ch. ${page.chapterNumber}`}
                          </span>
                        </div>
                        <p
                          dir="auto"
                          className="mt-1 line-clamp-2 text-xs text-slate-600"
                        >
                          {snippet}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-4">
              <div className="text-xs text-slate-600">
                Printing pages:{' '}
                <span className="font-mono-tabular font-semibold text-slate-900">
                  {selectedPageNumbersText}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowPrintPrompt(false)}
                  className="min-h-[42px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={pagesToPrint.length === 0}
                  onClick={handleConfirmPrint}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-blue-700 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <Printer className="h-4 w-4" />
                  Print ({pagesToPrint.length} {pagesToPrint.length === 1 ? 'Page' : 'Pages'})
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Full Page Inspect Modal */}
      {inspectedPage && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
              <div className="flex items-center gap-3">
                <span className="rounded-md bg-slate-100 px-2.5 py-1 font-mono-tabular text-xs font-bold text-slate-900">
                  Page {inspectedPage.pageNumber} of {pages.length}
                </span>
                <span className="text-xs text-slate-500">
                  {inspectedPage.kind === 'title'
                    ? 'Title Page'
                    : `Chapter ${inspectedPage.chapterNumber}${
                        inspectedPage.chapterTitle &&
                        inspectedPage.chapterTitle !== `Chapter ${inspectedPage.chapterNumber}`
                          ? `: ${inspectedPage.chapterTitle}`
                          : ''
                      }`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setInspectedPage(null)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                aria-label="Close preview"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 sm:p-10">
              {renderPageContent(inspectedPage, true)}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3.5">
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={selectedPages.has(inspectedPage.pageNumber)}
                  onChange={() => togglePage(inspectedPage.pageNumber)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-700"
                />
                Include Page {inspectedPage.pageNumber} in print
              </label>
              <div className="flex items-center gap-2">
                {onEditChapter && inspectedPage.chapterId && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = inspectedPage.chapterId!;
                      setInspectedPage(null);
                      onEditChapter(targetId);
                    }}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Edit Chapter Text
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setInspectedPage(null)}
                  className="min-h-[40px] rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Print-Only Sheet Container rendered at body root for clean @media print isolation */}
      {typeof document !== 'undefined' &&
        createPortal(
          <div className="hidden print-only-container">
            {pagesToPrint.map((page) => (
              <article key={page.pageNumber} className="print-sheet">
                {renderPageContent(page, true)}
              </article>
            ))}
          </div>,
          document.body
        )}
    </>
  );
};
