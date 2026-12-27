export interface User {
  id: number;
  username: string;
  display_name: string;
  role: 'admin' | 'member';
  kindle_email?: string | null;
  totp_enabled?: boolean;
  created_at?: string;
}

/** The password was right; the second factor is still missing. */
export interface TotpChallenge {
  needs_totp: true;
  challenge: string;
}

export interface OpdsDevice {
  id: number;
  name: string;
  created_at: string | null;
  last_used_at: string | null;
}

export interface LocationItem {
  id: number;
  name: string;
  room?: string | null;
  shelf?: string | null;
  description?: string | null;
  copy_count: number;
}

export interface TagItem {
  id: number;
  name: string;
  color: string;
  book_count: number;
}

export interface LoanSummary {
  id: number;
  copy_id: number;
  borrower_user_id?: number | null;
  borrower_name: string;
  borrower_contact?: string | null;
  loaned_at: string;
  due_date?: string | null;
  returned_at?: string | null;
  notes?: string | null;
}

export interface CopyItem {
  id: number;
  book_id: number;
  location_id?: number | null;
  location_name?: string | null;
  copy_number: number;
  condition: 'nuevo' | 'bueno' | 'usado' | 'danado' | string;
  owner_name?: string | null;
  notes?: string | null;
  active_loan?: LoanSummary | null;
}

export interface ReadingLog {
  id: number;
  user_id: number;
  book_id: number;
  status: 'want_to_read' | 'reading' | 'read' | 'abandoned';
  rating?: number | null;
  notes?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  updated_at?: string | null;
}

export interface EbookProgress {
  cfi?: string | null;
  progress: number;
  chapter_title?: string | null;
  updated_at?: string | null;
}

export interface EbookBookmark {
  id: number;
  ebook_id: number;
  cfi: string;
  label: string;
  progress: number;
  created_at?: string | null;
}

export interface ContinueReadingItem {
  ebook_id: number;
  book_id: number;
  title: string;
  authors: string[];
  cover_path?: string | null;
  format: string;
  progress: number;
  chapter_title?: string | null;
  updated_at?: string | null;
}

export interface EbookItem {
  id: number;
  book_id: number;
  format: 'epub' | 'pdf' | 'azw3' | 'mobi' | 'cbz' | 'fb2' | string;
  original_filename: string;
  file_size: number;
  kindle_supported: boolean;
  created_at?: string | null;
  progress?: EbookProgress | null;
}

export interface EbookImportResponse {
  action: 'created' | 'attached_existing';
  book: Book;
  ebook: EbookItem;
}

export interface EbookDetailResponse {
  ebook: EbookItem;
  book: {
    id: number;
    title: string;
    subtitle?: string | null;
    authors: string[];
    cover_path?: string | null;
  };
}

export interface KindleStatus {
  smtp_configured: boolean;
  smtp_from?: string | null;
  max_attachment_mb: number;
  opds_url: string;
}

export interface Book {
  id: number;
  isbn13?: string | null;
  isbn10?: string | null;
  title: string;
  subtitle?: string | null;
  authors: string[];
  publisher?: string | null;
  published_year?: number | null;
  page_count?: number | null;
  language?: string | null;
  description?: string | null;
  categories: string[];
  cover_path?: string | null;
  source: string;
  created_at?: string;
  updated_at?: string;
  copies: CopyItem[];
  ebooks: EbookItem[];
  tags: TagItem[];
  reading?: ReadingLog | null;
  copy_count: number;
  available_count: number;
  has_ebook: boolean;
  digital_formats: string[];
}

export interface LoanItem {
  id: number;
  copy_id: number;
  book_id: number;
  book_title: string;
  book_cover_path?: string | null;
  copy_number: number;
  borrower_user_id?: number | null;
  borrower_name: string;
  borrower_contact?: string | null;
  loaned_at: string;
  due_date?: string | null;
  returned_at?: string | null;
  notes?: string | null;
  is_overdue: boolean;
}

export interface MetadataCandidate {
  isbn13?: string | null;
  isbn10?: string | null;
  title?: string | null;
  subtitle?: string | null;
  authors: string[];
  publisher?: string | null;
  published_year?: number | null;
  page_count?: number | null;
  language?: string | null;
  description?: string | null;
  categories: string[];
  cover_url?: string | null;
  providers: string[];
}

export interface IsbnLookupResponse {
  isbn13?: string | null;
  isbn10?: string | null;
  exists_locally: boolean;
  existing_book?: Book | null;
  metadata?: MetadataCandidate | null;
  found_external: boolean;
}

export interface PhotoExtractResponse {
  engine: 'gemini' | 'vlm' | 'rapidocr';
  extracted: MetadataCandidate;
  raw_text: string;
  /** Why Gemini failed, when another engine had to read the photo. */
  warning?: string | null;
  uploaded_cover_path?: string | null;
  suggestions: MetadataCandidate[];
}

export interface StatsResponse {
  total_books: number;
  total_copies: number;
  total_ebooks: number;
  without_cover: number;
  active_loans: number;
  overdue_loans: number;
  read_this_year: number;
  avg_rating: number | null;
  reading_counts: {
    want_to_read: number;
    reading: number;
    read: number;
    abandoned: number;
  };
  read_by_month: { month: number; count: number }[];
  recent_finished: {
    book_id: number;
    title: string;
    cover_path?: string | null;
    rating?: number | null;
    date: string;
  }[];
  by_location: { id: number; name: string; count: number }[];
}

export interface BackupStatus {
  exists: boolean;
  updated_at: string | null;
  size_bytes: number;
  next_due_at: string | null;
  interval_days: number;
}

export interface VisionStatus {
  active_engine: 'gemini' | 'vlm' | 'rapidocr';
  gemini_configured: boolean;
  gemini_model?: string | null;
  vlm_configured: boolean;
  vlm_model?: string | null;
  rapidocr_available: boolean;
}

export interface OAuthRequestInfo {
  client_name: string;
  redirect_host: string;
  redirect_is_loopback: boolean;
  scope: string;
}

export interface McpConnection {
  id: number;
  client_name: string;
  user_name: string;
  is_mine: boolean;
  created_at: string | null;
  last_used_at: string | null;
}

export interface GlobalSearchResponse {
  books_total: number;
  books: {
    id: number;
    title: string;
    subtitle: string | null;
    authors: string[];
    published_year: number | null;
    cover_path: string | null;
    locations: string[];
  }[];
  authors: { name: string; book_count: number }[];
  locations: { id: number; name: string; room: string | null; book_count: number }[];
  tags: { id: number; name: string; color: string; book_count: number }[];
  loans: {
    id: number;
    borrower_name: string;
    due_date: string | null;
    book_id: number;
    book_title: string;
  }[];
}

export type AssistField =
  | 'title'
  | 'subtitle'
  | 'authors'
  | 'publisher'
  | 'published_year'
  | 'page_count'
  | 'language'
  | 'description'
  | 'isbn13'
  | 'categories';

export interface BookDraft {
  title?: string | null;
  subtitle?: string | null;
  authors?: string[];
  publisher?: string | null;
  published_year?: number | null;
  page_count?: number | null;
  language?: string | null;
  description?: string | null;
  isbn13?: string | null;
  categories?: string[];
}

export interface AssistMessage {
  role: 'user' | 'model';
  text: string;
}

export interface BookAssistResponse {
  reply: string;
  changes: Partial<BookDraft>;
}

export interface TagSuggestion {
  book_id: number;
  title: string;
  authors: string[];
  tag_ids: number[];
  remove_tag_ids: number[];
}

export interface TagMerge {
  tag_id: number;
  into_tag_id: number;
}

export interface CategorizePreview {
  suggestions: TagSuggestion[];
  merges: TagMerge[];
  merges_failed: boolean;
  obsolete_tags: TagItem[];
  reviewed: number;
  failed: number;
  remaining: number;
}
