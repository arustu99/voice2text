import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type { Book, Chapter, PageFormat, VaultPayload } from '../types/book';
import { createStarterBook } from '../types/book';

// Schema bounds synchronized verbatim with firebase-blueprint.json & firestore.rules
export const MAX_DISPLAY_NAME_LENGTH = 120;
export const MAX_EMAIL_LENGTH = 254;
export const MAX_BOOK_TITLE_LENGTH = 200;
export const MAX_BOOK_SUBTITLE_LENGTH = 300;
export const MAX_BOOK_AUTHOR_LENGTH = 150;
export const MAX_CHAPTER_TITLE_LENGTH = 200;
export const MAX_CHAPTER_CONTENT_LENGTH = 500000;
export const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

function clampStr(value: string | undefined | null, maxLen: number): string {
  return (value ?? '').slice(0, maxLen);
}

function sanitizePageFormat(fmt: string | undefined): PageFormat {
  if (fmt === 'trade' || fmt === 'a5' || fmt === 'letter') return fmt;
  return 'trade';
}

function toTimestampMs(val: unknown): number {
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof val === 'number') return val;
  return Date.now();
}

export async function ensureAndLoadCloudLibrary(user: User): Promise<VaultPayload> {
  const uid = user.uid;
  const userPath = `users/${uid}`;
  const booksPath = `users/${uid}/books`;

  let userSnap;
  try {
    userSnap = await getDoc(doc(db, 'users', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  if (!userSnap.exists()) {
    const starter = createStarterBook();
    if (user.displayName) {
      starter.author = clampStr(user.displayName, MAX_BOOK_AUTHOR_LENGTH);
    }
    const starterChapter = starter.chapters[0];

    const batch = writeBatch(db);
    batch.set(doc(db, 'users', uid), {
      uid,
      displayName: clampStr(user.displayName || user.email?.split('@')[0] || 'Author', MAX_DISPLAY_NAME_LENGTH),
      activeBookId: starter.id,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (user.email) {
      batch.set(doc(db, 'users', uid, 'private', 'info'), {
        uid,
        email: clampStr(user.email, MAX_EMAIL_LENGTH),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'users', uid, 'books', starter.id), {
      id: starter.id,
      ownerId: uid,
      title: clampStr(starter.title, MAX_BOOK_TITLE_LENGTH),
      subtitle: clampStr(starter.subtitle, MAX_BOOK_SUBTITLE_LENGTH),
      author: clampStr(starter.author, MAX_BOOK_AUTHOR_LENGTH),
      pageFormat: starter.pageFormat,
      activeChapterId: starterChapter.id,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'users', uid, 'books', starter.id, 'chapters', starterChapter.id), {
      id: starterChapter.id,
      ownerId: uid,
      bookId: starter.id,
      number: starterChapter.number,
      order: 0,
      title: clampStr(starterChapter.title, MAX_CHAPTER_TITLE_LENGTH),
      content: clampStr(starterChapter.content, MAX_CHAPTER_CONTENT_LENGTH),
      recordingSessions: starterChapter.recordingSessions,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, userPath);
    }

    return {
      version: 1,
      books: [starter],
      activeBookId: starter.id,
      updatedAt: Date.now(),
    };
  }

  const profileData = userSnap.data() as { activeBookId?: string };

  let booksSnap;
  try {
    const booksQuery = query(collection(db, 'users', uid, 'books'), where('ownerId', '==', uid));
    booksSnap = await getDocs(booksQuery);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, booksPath);
  }

  const books: Book[] = [];

  for (const bookDoc of booksSnap.docs) {
    const bData = bookDoc.data() as {
      id: string;
      title?: string;
      subtitle?: string;
      author?: string;
      pageFormat?: string;
      activeChapterId?: string;
      createdAt?: unknown;
      updatedAt?: unknown;
    };

    const chaptersPath = `users/${uid}/books/${bookDoc.id}/chapters`;
    let chaptersSnap;
    try {
      const chQuery = query(
        collection(db, 'users', uid, 'books', bookDoc.id, 'chapters'),
        where('ownerId', '==', uid)
      );
      chaptersSnap = await getDocs(chQuery);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, chaptersPath);
    }

    const sortedChapterDocs = [...chaptersSnap.docs].sort((a, b) => {
      const orderA = Number((a.data() as { order?: number }).order ?? 0);
      const orderB = Number((b.data() as { order?: number }).order ?? 0);
      return orderA - orderB;
    });

    const chapters: Chapter[] = sortedChapterDocs.map((chDoc) => {
      const c = chDoc.data() as {
        id: string;
        number?: number;
        title?: string;
        content?: string;
        recordingSessions?: number;
        updatedAt?: unknown;
      };
      return {
        id: c.id || chDoc.id,
        number: Number(c.number ?? 1),
        title: c.title ?? '',
        content: c.content ?? '',
        updatedAt: toTimestampMs(c.updatedAt),
        recordingSessions: Number(c.recordingSessions ?? 0),
      };
    });

    if (chapters.length === 0) {
      const fallbackCh: Chapter = {
        id: crypto.randomUUID(),
        number: 1,
        title: '',
        content: '',
        updatedAt: Date.now(),
        recordingSessions: 0,
      };
      chapters.push(fallbackCh);
    }

    books.push({
      id: bData.id || bookDoc.id,
      title: bData.title ?? '',
      subtitle: bData.subtitle ?? '',
      author: bData.author ?? '',
      pageFormat: sanitizePageFormat(bData.pageFormat),
      chapters,
      activeChapterId: bData.activeChapterId || chapters[0].id,
      createdAt: toTimestampMs(bData.createdAt),
      updatedAt: toTimestampMs(bData.updatedAt),
    });
  }

  books.sort((a, b) => b.updatedAt - a.updatedAt);

  if (books.length === 0) {
    const starter = createStarterBook();
    const starterChapter = starter.chapters[0];
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', uid, 'books', starter.id), {
      id: starter.id,
      ownerId: uid,
      title: clampStr(starter.title, MAX_BOOK_TITLE_LENGTH),
      subtitle: '',
      author: clampStr(user.displayName || '', MAX_BOOK_AUTHOR_LENGTH),
      pageFormat: starter.pageFormat,
      activeChapterId: starterChapter.id,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'users', uid, 'books', starter.id, 'chapters', starterChapter.id), {
      id: starterChapter.id,
      ownerId: uid,
      bookId: starter.id,
      number: starterChapter.number,
      order: 0,
      title: clampStr(starterChapter.title, MAX_CHAPTER_TITLE_LENGTH),
      content: '',
      recordingSessions: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', uid), {
      activeBookId: starter.id,
      updatedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, booksPath);
    }
    books.push(starter);
  }

  const activeBookId =
    profileData.activeBookId && books.some((b) => b.id === profileData.activeBookId)
      ? profileData.activeBookId
      : books[0].id;

  return {
    version: 1,
    books,
    activeBookId,
    updatedAt: Date.now(),
  };
}

export async function syncActiveBookSelection(uid: string, activeBookId: string): Promise<void> {
  if (!VALID_ID_REGEX.test(activeBookId)) return;
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      activeBookId,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function syncCreateBook(uid: string, book: Book): Promise<void> {
  const path = `users/${uid}/books/${book.id}`;
  const batch = writeBatch(db);

  batch.set(doc(db, 'users', uid, 'books', book.id), {
    id: book.id,
    ownerId: uid,
    title: clampStr(book.title, MAX_BOOK_TITLE_LENGTH),
    subtitle: clampStr(book.subtitle, MAX_BOOK_SUBTITLE_LENGTH),
    author: clampStr(book.author, MAX_BOOK_AUTHOR_LENGTH),
    pageFormat: sanitizePageFormat(book.pageFormat),
    activeChapterId: book.activeChapterId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  book.chapters.forEach((ch, index) => {
    batch.set(doc(db, 'users', uid, 'books', book.id, 'chapters', ch.id), {
      id: ch.id,
      ownerId: uid,
      bookId: book.id,
      number: Math.max(1, Math.min(10000, Math.trunc(ch.number))),
      order: index,
      title: clampStr(ch.title, MAX_CHAPTER_TITLE_LENGTH),
      content: clampStr(ch.content, MAX_CHAPTER_CONTENT_LENGTH),
      recordingSessions: Math.max(0, Math.min(100000, Math.trunc(ch.recordingSessions))),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  batch.update(doc(db, 'users', uid), {
    activeBookId: book.id,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncDeleteBook(
  uid: string,
  book: Book,
  nextActiveBookId: string
): Promise<void> {
  const path = `users/${uid}/books/${book.id}`;
  const batch = writeBatch(db);

  for (const ch of book.chapters) {
    batch.delete(doc(db, 'users', uid, 'books', book.id, 'chapters', ch.id));
  }
  batch.delete(doc(db, 'users', uid, 'books', book.id));
  if (VALID_ID_REGEX.test(nextActiveBookId)) {
    batch.update(doc(db, 'users', uid), {
      activeBookId: nextActiveBookId,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncBookFields(
  uid: string,
  bookId: string,
  updates: Partial<Pick<Book, 'title' | 'subtitle' | 'author' | 'pageFormat' | 'activeChapterId'>>
): Promise<void> {
  const path = `users/${uid}/books/${bookId}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (updates.title !== undefined) payload.title = clampStr(updates.title, MAX_BOOK_TITLE_LENGTH);
  if (updates.subtitle !== undefined) payload.subtitle = clampStr(updates.subtitle, MAX_BOOK_SUBTITLE_LENGTH);
  if (updates.author !== undefined) payload.author = clampStr(updates.author, MAX_BOOK_AUTHOR_LENGTH);
  if (updates.pageFormat !== undefined) payload.pageFormat = sanitizePageFormat(updates.pageFormat);
  if (updates.activeChapterId !== undefined && VALID_ID_REGEX.test(updates.activeChapterId)) {
    payload.activeChapterId = updates.activeChapterId;
  }

  try {
    await updateDoc(doc(db, 'users', uid, 'books', bookId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function syncCreateChapter(
  uid: string,
  bookId: string,
  chapter: Chapter,
  order: number
): Promise<void> {
  const path = `users/${uid}/books/${bookId}/chapters/${chapter.id}`;
  const batch = writeBatch(db);

  batch.set(doc(db, 'users', uid, 'books', bookId, 'chapters', chapter.id), {
    id: chapter.id,
    ownerId: uid,
    bookId,
    number: Math.max(1, Math.min(10000, Math.trunc(chapter.number))),
    order: Math.max(0, Math.min(10000, Math.trunc(order))),
    title: clampStr(chapter.title, MAX_CHAPTER_TITLE_LENGTH),
    content: clampStr(chapter.content, MAX_CHAPTER_CONTENT_LENGTH),
    recordingSessions: Math.max(0, Math.min(100000, Math.trunc(chapter.recordingSessions))),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(doc(db, 'users', uid, 'books', bookId), {
    activeChapterId: chapter.id,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function syncChapterMeta(
  uid: string,
  bookId: string,
  chapterId: string,
  updates: Partial<Pick<Chapter, 'title' | 'number'>>
): Promise<void> {
  const path = `users/${uid}/books/${bookId}/chapters/${chapterId}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (updates.title !== undefined) {
    payload.title = clampStr(updates.title, MAX_CHAPTER_TITLE_LENGTH);
  }
  if (updates.number !== undefined) {
    payload.number = Math.max(1, Math.min(10000, Math.trunc(updates.number)));
  }

  try {
    await updateDoc(doc(db, 'users', uid, 'books', bookId, 'chapters', chapterId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function syncChapterContent(
  uid: string,
  bookId: string,
  chapterId: string,
  content: string,
  recordingSessions?: number
): Promise<void> {
  const path = `users/${uid}/books/${bookId}/chapters/${chapterId}`;
  const payload: Record<string, unknown> = {
    content: clampStr(content, MAX_CHAPTER_CONTENT_LENGTH),
    updatedAt: serverTimestamp(),
  };
  if (typeof recordingSessions === 'number') {
    payload.recordingSessions = Math.max(0, Math.min(100000, Math.trunc(recordingSessions)));
  }

  try {
    await updateDoc(doc(db, 'users', uid, 'books', bookId, 'chapters', chapterId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function syncDeleteChapter(
  uid: string,
  bookId: string,
  chapterId: string,
  nextActiveChapterId: string
): Promise<void> {
  const path = `users/${uid}/books/${bookId}/chapters/${chapterId}`;
  const batch = writeBatch(db);
  batch.delete(doc(db, 'users', uid, 'books', bookId, 'chapters', chapterId));
  batch.update(doc(db, 'users', uid, 'books', bookId), {
    activeChapterId: nextActiveChapterId,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncChapterOrder(
  uid: string,
  bookId: string,
  orderedChapters: Chapter[]
): Promise<void> {
  const path = `users/${uid}/books/${bookId}/chapters`;
  const batch = writeBatch(db);
  orderedChapters.forEach((ch, idx) => {
    batch.update(doc(db, 'users', uid, 'books', bookId, 'chapters', ch.id), {
      order: idx,
      updatedAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function syncResetAllData(
  uid: string,
  oldBooks: Book[],
  freshStarter: Book
): Promise<void> {
  // Create the fresh starter book and point activeBookId to it first
  await syncCreateBook(uid, freshStarter);

  // Delete all previous books and their chapters cleanly
  for (const oldBook of oldBooks) {
    if (oldBook.id === freshStarter.id) continue;
    const path = `users/${uid}/books/${oldBook.id}`;
    const batch = writeBatch(db);
    for (const ch of oldBook.chapters) {
      batch.delete(doc(db, 'users', uid, 'books', oldBook.id, 'chapters', ch.id));
    }
    batch.delete(doc(db, 'users', uid, 'books', oldBook.id));
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }
}

