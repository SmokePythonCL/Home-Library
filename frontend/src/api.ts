import type {
  BackupStatus,
  Book,
  ContinueReadingItem,
  CopyItem,
  EbookBookmark,
  EbookDetailResponse,
  EbookImportResponse,
  EbookItem,
  EbookProgress,
  GlobalSearchResponse,
  KindleStatus,
  McpConnection,
  OpdsDevice,
  OAuthRequestInfo,
  IsbnLookupResponse,
  LoanItem,
  LocationItem,
  MetadataCandidate,
  PhotoExtractResponse,
  ReadingLog,
  StatsResponse,
  TagItem,
  TotpChallenge,
  User,
  VisionStatus,
  AssistField,
  AssistMessage,
  BookAssistResponse,
  BookDraft,
  CategorizePreview,
  TagMerge,
  TagSuggestion,
} from './types';
import { timeoutSignal } from './utils/timeout';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Cloudflare gives up at 100 s; past that a stalled connection would leave the UI waiting forever.
const AI_TIMEOUT_MS = 105_000;

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isFormData = init.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...((init.headers as Record<string, string>) || {}),
  };

  let res: Response;
  let text: string;
  try {
    res = await fetch(path, {
      ...init,
      credentials: 'include',
      headers,
    });
    text = await res.text();
  } catch (err) {
    // Older Safari rejects with a plain AbortError; the reason tells it was the timeout.
    if ([err, init.signal?.reason].some((e) => (e as Error | undefined)?.name === 'TimeoutError')) {
      throw new Error('El servidor no respondió a tiempo. Intenta de nuevo.');
    }
    throw err;
  }

  if (res.status === 204) {
    return undefined as T;
  }

  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    const detail =
      data && typeof data === 'object' && 'detail' in data
        ? String((data as { detail: unknown }).detail)
        : `Error ${res.status}`;
    throw new ApiError(res.status, detail);
  }

  return data as T;
}

export const api = {
  // Auth
  setupStatus: () =>
    request<{ needs_setup: boolean; captcha_site_key: string | null }>('/api/auth/setup-status'),
  setup: (body: { username: string; display_name: string; password: string }) =>
    request<User>('/api/auth/setup', { method: 'POST', body: JSON.stringify(body) }),
  login: (body: { username: string; password: string; captcha_token: string | null }) =>
    request<User | TotpChallenge>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  loginTotp: (body: { challenge: string; code: string }) =>
    request<User>('/api/auth/login/totp', { method: 'POST', body: JSON.stringify(body) }),
  logoutAll: () => request<{ ok: boolean }>('/api/auth/logout-all', { method: 'POST' }),
  setupTotp: (password: string) =>
    request<{ secret: string; uri: string }>('/api/auth/totp/setup', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  enableTotp: (code: string) =>
    request<{ recovery_codes: string[] }>('/api/auth/totp/enable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  disableTotp: (body: { password: string; code: string }) =>
    request<{ ok: boolean }>('/api/auth/totp/disable', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  listOpdsDevices: () => request<OpdsDevice[]>('/api/opds/devices'),
  createOpdsDevice: (name: string) =>
    request<OpdsDevice & { password: string }>('/api/opds/devices', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  deleteOpdsDevice: (id: number) => request<void>(`/api/opds/devices/${id}`, { method: 'DELETE' }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  me: () => request<User>('/api/auth/me'),
  updateMe: (body: { kindle_email?: string | null }) =>
    request<User>('/api/auth/me', { method: 'PATCH', body: JSON.stringify(body) }),
  changePassword: (body: { current_password: string; new_password: string }) =>
    request<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  listUsers: () => request<User[]>('/api/users'),
  createUser: (body: {
    username: string;
    display_name: string;
    password: string;
    role: 'admin' | 'member';
  }) => request<User>('/api/users', { method: 'POST', body: JSON.stringify(body) }),
  deleteUser: (id: number) => request<void>(`/api/users/${id}`, { method: 'DELETE' }),

  // Books
  listBooks: (params: Record<string, string | number | boolean | undefined> = {}) => {
    const sp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== false) sp.set(k, String(v));
    });
    const qs = sp.toString();
    return request<{ items: Book[]; total: number }>(`/api/books${qs ? `?${qs}` : ''}`);
  },
  globalSearch: (q: string, signal?: AbortSignal) =>
    request<GlobalSearchResponse>(`/api/search?q=${encodeURIComponent(q)}&limit=6`, { signal }),
  getBook: (id: number) => request<Book>(`/api/books/${id}`),
  validateOAuthRequest: (params: Record<string, string>) =>
    request<OAuthRequestInfo>(
      `/api/oauth/authorize/validate?${new URLSearchParams(params).toString()}`
    ),
  authorizeOAuth: (body: Record<string, string | null>) =>
    request<{ redirect_to: string }>('/api/oauth/authorize', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  listMcpConnections: () => request<McpConnection[]>('/api/oauth/connections'),
  revokeMcpConnection: (id: number) =>
    request<void>(`/api/oauth/connections/${id}`, { method: 'DELETE' }),
  createBook: (body: Record<string, unknown>) =>
    request<Book>('/api/books', { method: 'POST', body: JSON.stringify(body) }),
  updateBook: (id: number, body: Record<string, unknown>) =>
    request<Book>(`/api/books/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteBook: (id: number) => request<void>(`/api/books/${id}`, { method: 'DELETE' }),
  bulkUpdateBooks: (body: {
    book_ids: number[];
    location_id?: number | null;
    add_tag_id?: number | null;
  }) =>
    request<{ updated: number }>('/api/books/bulk-update', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  lookupIsbn: (isbn: string) =>
    request<IsbnLookupResponse>(`/api/books/lookup/${encodeURIComponent(isbn)}`),
  searchExternalBooks: (q: string) =>
    request<MetadataCandidate[]>(`/api/books/search-external?q=${encodeURIComponent(q)}`),
  searchCovers: (q: string) =>
    request<{ title?: string; authors: string[]; cover_url: string }[]>(
      `/api/books/search-covers?q=${encodeURIComponent(q)}`
    ),
  extractPhoto: (file: File, opts: { backFile?: File | null; isbn?: string | null } = {}) => {
    const fd = new FormData();
    fd.append('file', file);
    if (opts.backFile) fd.append('back_file', opts.backFile);
    if (opts.isbn) fd.append('isbn', opts.isbn);
    return request<PhotoExtractResponse>('/api/books/extract-photo', {
      method: 'POST',
      body: fd,
      signal: timeoutSignal(AI_TIMEOUT_MS),
    });
  },
  uploadTempCover: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{ cover_path: string }>('/api/books/upload-cover', { method: 'POST', body: fd });
  },
  uploadCoverFromUrl: (url: string) =>
    request<{ cover_path: string }>('/api/books/upload-cover-url', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  uploadCover: (bookId: number, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<Book>(`/api/books/${bookId}/cover`, { method: 'POST', body: fd });
  },

  // Copies
  addCopy: (bookId: number, body: Record<string, unknown>) =>
    request<CopyItem>(`/api/books/${bookId}/copies`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateCopy: (bookId: number, copyId: number, body: Record<string, unknown>) =>
    request<CopyItem>(`/api/books/${bookId}/copies/${copyId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteCopy: (bookId: number, copyId: number) =>
    request<void>(`/api/books/${bookId}/copies/${copyId}`, { method: 'DELETE' }),

  // Digital books (Ebooks) & Kindle
  importEbook: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<EbookImportResponse>('/api/ebooks/import', { method: 'POST', body: fd });
  },
  attachEbook: (bookId: number, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<EbookItem>(`/api/books/${bookId}/ebooks`, { method: 'POST', body: fd });
  },
  getEbookDetail: (ebookId: number) => request<EbookDetailResponse>(`/api/ebooks/${ebookId}`),
  deleteEbook: (ebookId: number) => request<void>(`/api/ebooks/${ebookId}`, { method: 'DELETE' }),
  getEbookProgress: (ebookId: number) => request<EbookProgress>(`/api/ebooks/${ebookId}/progress`),
  saveEbookProgress: (
    ebookId: number,
    body: { cfi?: string | null; progress: number; chapter_title?: string | null }
  ) =>
    request<EbookProgress>(`/api/ebooks/${ebookId}/progress`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  continueReading: () => request<ContinueReadingItem[]>('/api/ebooks/continue-reading'),
  listBookmarks: (ebookId: number) => request<EbookBookmark[]>(`/api/ebooks/${ebookId}/bookmarks`),
  createBookmark: (ebookId: number, body: { cfi: string; label: string; progress: number }) =>
    request<EbookBookmark>(`/api/ebooks/${ebookId}/bookmarks`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteBookmark: (ebookId: number, bookmarkId: number) =>
    request<void>(`/api/ebooks/${ebookId}/bookmarks/${bookmarkId}`, { method: 'DELETE' }),
  sendToKindle: (ebookId: number, targetEmail?: string | null) =>
    request<{ ok: boolean; sent_to: string; filename: string }>(
      `/api/ebooks/${ebookId}/send-kindle`,
      {
        method: 'POST',
        body: JSON.stringify({ target_email: targetEmail || null }),
      }
    ),
  kindleStatus: () => request<KindleStatus>('/api/system/kindle-status'),

  // Reading
  upsertReading: (bookId: number, body: Record<string, unknown>) =>
    request<ReadingLog>(`/api/books/${bookId}/reading`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  // Locations & Tags
  listLocations: () => request<LocationItem[]>('/api/locations'),
  createLocation: (body: { name: string; room: string; shelf?: string; description?: string }) =>
    request<LocationItem>('/api/locations', { method: 'POST', body: JSON.stringify(body) }),
  updateLocation: (
    id: number,
    body: { name?: string; room?: string; shelf?: string; description?: string }
  ) =>
    request<LocationItem>(`/api/locations/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteLocation: (id: number) => request<void>(`/api/locations/${id}`, { method: 'DELETE' }),

  listTags: () => request<TagItem[]>('/api/tags'),
  createTag: (body: { name: string; color: string }) =>
    request<TagItem>('/api/tags', { method: 'POST', body: JSON.stringify(body) }),
  categorizeTags: (body: { reorganize: boolean; skip: number; merges: TagMerge[] | null }) =>
    request<CategorizePreview>('/api/tags/categorize', {
      method: 'POST',
      body: JSON.stringify(body),
      signal: timeoutSignal(AI_TIMEOUT_MS),
    }),
  applyCategorization: (body: {
    assignments: Pick<TagSuggestion, 'book_id' | 'tag_ids' | 'remove_tag_ids'>[];
    merges: TagMerge[];
    delete_tag_ids: number[];
  }) =>
    request<{ books_updated: number; tags_deleted: number }>('/api/tags/categorize/apply', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteTag: (id: number) => request<void>(`/api/tags/${id}`, { method: 'DELETE' }),

  // Loans
  listLoans: (params: { active_only?: boolean; mine?: boolean } = {}) =>
    request<LoanItem[]>(
      `/api/loans?active_only=${params.active_only ?? false}&mine=${params.mine ?? false}`
    ),
  checkoutCopy: (copyId: number) =>
    request<LoanItem>('/api/loans/checkout', {
      method: 'POST',
      body: JSON.stringify({ copy_id: copyId }),
    }),
  createLoan: (body: Record<string, unknown>) =>
    request<LoanItem>('/api/loans', { method: 'POST', body: JSON.stringify(body) }),
  returnLoan: (loanId: number) =>
    request<LoanItem>(`/api/loans/${loanId}/return`, { method: 'POST' }),

  // Import / Export
  importPreview: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{
      headers: string[];
      suggested_mapping: Record<string, string>;
      target_fields: string[];
      total_rows: number;
      preview_rows: Record<string, string>[];
    }>('/api/import/preview', { method: 'POST', body: fd });
  },
  importCommit: (
    file: File,
    mapping: Record<string, string>,
    enrichIsbn: boolean,
    defaultLocationId?: number | null
  ) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('mapping_json', JSON.stringify(mapping));
    fd.append('enrich_isbn', String(enrichIsbn));
    if (defaultLocationId) fd.append('default_location_id', String(defaultLocationId));
    return request<{
      imported_books: number;
      added_copies: number;
      skipped: number;
      errors: string[];
    }>('/api/import/commit', { method: 'POST', body: fd });
  },

  // Stats & System
  stats: () => request<StatsResponse>('/api/stats'),
  visionStatus: () => request<VisionStatus>('/api/system/vision-status'),
  assistBook: (body: {
    draft: BookDraft;
    messages: AssistMessage[];
    cover_path?: string | null;
    fields: AssistField[];
  }) =>
    request<BookAssistResponse>('/api/books/assist', {
      method: 'POST',
      body: JSON.stringify(body),
      signal: timeoutSignal(AI_TIMEOUT_MS),
    }),
  backupStatus: () => request<BackupStatus>('/api/system/backup/status'),
  runBackup: () => request<BackupStatus>('/api/system/backup/run', { method: 'POST' }),
};
