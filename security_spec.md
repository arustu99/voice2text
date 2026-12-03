# FolioVoice Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: All unmatched paths in Firestore are denied for read and write.
2. **Verified Identity**: Every authenticated read and write requires `request.auth != null`, `request.auth.uid == userId`, and `request.auth.token.email_verified == true`.
3. **Master Gate**:
   - Books under `/users/{userId}/books/{bookId}` require the parent `/users/{userId}` document to exist (or be created atomically in the same batch).
   - Chapters under `/users/{userId}/books/{bookId}/chapters/{chapterId}` require the parent Book document to exist and have `ownerId == request.auth.uid` (or be created atomically in the same batch with `ownerId == request.auth.uid`).
4. **PII Isolation**: User email is isolated in `/users/{userId}/private/info` and restricted strictly to the verified owner.
5. **Strict Schema & Bounds**: Every document enforces exact `keys().hasAll(...)` and `keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` action allowlists on update, explicit `.size()` bounds on all strings, numeric range bounds on integers, and `request.time` server timestamp enforcement.
6. **Immutable Ownership & Creation**: `uid`, `id`, `ownerId`, `bookId`, and `createdAt` cannot be modified after creation.
7. **Query Enforcement**: Every `allow list` rule evaluates `resource.data.ownerId == request.auth.uid` directly without relying on client filtering or calling `get()`/`exists()`.

## 2. Dirty Dozen Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: `request.auth == null` reading `/users/u1/books/b1`.
2. **Unverified Email Write**: `request.auth.uid == 'u1'` with `email_verified == false` creating `/users/u1/books/b1`.
3. **Cross-Tenant Read**: `u2` reading `/users/u1/books/b1`.
4. **Cross-Tenant PII Theft**: `u2` reading `/users/u1/private/info`.
5. **Identity Spoofing on Create**: `u1` creating `/users/u1/books/b1` with `ownerId: 'u2'`.
6. **Ghost Field / Shadow Update**: `u1` updating `/users/u1/books/b1` with `{ title: 'Valid', isAdmin: true, updatedAt: SERVER_TIME }`.
7. **ID Poisoning**: `u1` creating a book at `/users/u1/books/` + `'a'.repeat(500)` or `'bad$id'`.
8. **Payload Size Exhaustion (Denial of Wallet)**: `u1` updating chapter `content` with a 900,000-character string (> 500,000 limit).
9. **Client Timestamp Forgery**: `u1` creating or updating a book with a backdated `createdAt` or `updatedAt` != `request.time`.
10. **Immutable Field Tampering**: `u1` updating chapter `{ ownerId: 'u2', updatedAt: SERVER_TIME }` or `{ bookId: 'other-book', updatedAt: SERVER_TIME }`.
11. **Orphaned Chapter Creation**: `u1` creating `/users/u1/books/nonexistent/chapters/c1` without an existing or atomic parent Book.
12. **Unscoped List Query**: `u1` listing `/users/u1/books` without `where('ownerId', '==', 'u1')` or listing `/users/u2/books`.
