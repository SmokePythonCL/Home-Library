from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field


# --- Auth & Users ---
MIN_PASSWORD_LENGTH = 10


class UserPublic(BaseModel):
    id: int
    username: str
    display_name: str
    role: Literal["admin", "member"]
    kindle_email: str | None = None
    totp_enabled: bool = False
    created_at: datetime | None = None

    model_config = {"from_attributes": True}


class UserPreferencesUpdate(BaseModel):
    kindle_email: str | None = Field(default=None, max_length=255)


class SetupRequest(BaseModel):
    username: str = Field(min_length=2, max_length=64)
    display_name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=128)


class LoginRequest(BaseModel):
    username: str = Field(max_length=64)
    password: str = Field(max_length=128)
    captcha_token: str | None = None


class TotpChallenge(BaseModel):
    """The password was right; the second factor is still missing."""

    needs_totp: Literal[True] = True
    challenge: str


class TotpLoginRequest(BaseModel):
    challenge: str = Field(max_length=1024)
    code: str = Field(max_length=20)


class PasswordConfirmation(BaseModel):
    password: str = Field(max_length=128)


class TotpCode(BaseModel):
    code: str = Field(max_length=20)


class TotpDisableRequest(PasswordConfirmation, TotpCode):
    pass


class OpdsDeviceCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class OpdsDeviceOut(BaseModel):
    id: int
    name: str
    created_at: datetime | None = None
    last_used_at: datetime | None = None

    model_config = {"from_attributes": True}


class OpdsDeviceCreated(OpdsDeviceOut):
    password: str


class CreateUserRequest(BaseModel):
    username: str = Field(min_length=2, max_length=64)
    display_name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=128)
    role: Literal["admin", "member"] = "member"


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(max_length=128)
    new_password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=128)


# --- Locations & Tags ---
class LocationCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    room: str = Field(min_length=1, max_length=100)
    shelf: str | None = None
    description: str | None = None


class LocationUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    room: str | None = None
    shelf: str | None = None
    description: str | None = None


class LocationOut(BaseModel):
    id: int
    name: str
    room: str | None = None
    shelf: str | None = None
    description: str | None = None
    copy_count: int = 0

    model_config = {"from_attributes": True}


class TagCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    color: str = Field(default="#B4533C", max_length=20)


class TagOut(BaseModel):
    id: int
    name: str
    color: str
    book_count: int = 0

    model_config = {"from_attributes": True}


class CategorizeRequest(BaseModel):
    # False: only books without tags, and only adds. True: every book, replacing its common tags.
    reorganize: bool = False
    skip: int = Field(default=0, ge=0)
    # Merges proposed by the first run; None asks Gemini for them.
    merges: list["TagMerge"] | None = Field(default=None, max_length=500)


class TagSuggestion(BaseModel):
    book_id: int
    title: str
    authors: list[str]
    tag_ids: list[int]  # to add
    remove_tag_ids: list[int] = Field(default_factory=list)


class TagMerge(BaseModel):
    tag_id: int
    into_tag_id: int


class CategorizePreview(BaseModel):
    suggestions: list[TagSuggestion]
    merges: list[TagMerge] = Field(default_factory=list)
    merges_failed: bool = False
    # Tags auto-created from external catalog subjects; the user picks which ones to delete.
    obsolete_tags: list[TagOut]
    reviewed: int
    failed: int
    remaining: int


class TagAssignment(BaseModel):
    book_id: int
    tag_ids: list[int] = Field(max_length=20)
    remove_tag_ids: list[int] = Field(default_factory=list, max_length=100)


class CategorizeApply(BaseModel):
    assignments: list[TagAssignment] = Field(default_factory=list, max_length=500)
    merges: list[TagMerge] = Field(default_factory=list, max_length=500)
    delete_tag_ids: list[int] = Field(default_factory=list, max_length=500)


class CategorizeApplied(BaseModel):
    books_updated: int
    tags_deleted: int


# --- Copies & Loans ---
class CopyCreate(BaseModel):
    location_id: int | None = None
    condition: Literal["nuevo", "bueno", "usado", "danado"] = "bueno"
    owner_name: str | None = None
    notes: str | None = None


class CopyUpdate(BaseModel):
    location_id: int | None = None
    condition: Literal["nuevo", "bueno", "usado", "danado"] | None = None
    owner_name: str | None = None
    notes: str | None = None


class LoanSummary(BaseModel):
    id: int
    copy_id: int
    borrower_user_id: int | None = None
    borrower_name: str
    borrower_contact: str | None = None
    loaned_at: date
    due_date: date | None = None
    returned_at: date | None = None
    notes: str | None = None

    model_config = {"from_attributes": True}


class CopyOut(BaseModel):
    id: int
    book_id: int
    location_id: int | None = None
    location_name: str | None = None
    copy_number: int
    condition: str
    owner_name: str | None = None
    notes: str | None = None
    active_loan: LoanSummary | None = None


class LoanCreate(BaseModel):
    copy_id: int
    borrower_name: str = Field(min_length=1, max_length=150)
    borrower_contact: str | None = None
    loaned_at: date | None = None
    due_date: date | None = None
    notes: str | None = None


class CheckoutCreate(BaseModel):
    copy_id: int
    due_date: date | None = None


class LoanOut(BaseModel):
    id: int
    copy_id: int
    book_id: int
    book_title: str
    book_cover_path: str | None = None
    copy_number: int
    borrower_user_id: int | None = None
    borrower_name: str
    borrower_contact: str | None = None
    loaned_at: date
    due_date: date | None = None
    returned_at: date | None = None
    notes: str | None = None
    is_overdue: bool = False


# --- Reading Logs ---
class ReadingLogUpsert(BaseModel):
    status: Literal["want_to_read", "reading", "read", "abandoned"] = "want_to_read"
    rating: int | None = Field(default=None, ge=1, le=5)
    notes: str | None = None
    started_at: date | None = None
    finished_at: date | None = None


class ReadingLogOut(BaseModel):
    id: int
    user_id: int
    book_id: int
    status: str
    rating: int | None = None
    notes: str | None = None
    started_at: date | None = None
    finished_at: date | None = None
    updated_at: datetime | None = None

    model_config = {"from_attributes": True}


# --- Ebooks & Kindle ---
EbookFormat = Literal["epub", "pdf", "azw3", "mobi", "cbz", "fb2"]
KINDLE_SUPPORTED_FORMATS = {"epub", "pdf"}


class EbookProgressUpsert(BaseModel):
    cfi: str | None = Field(default=None, max_length=2000)
    progress: float = Field(default=0.0, ge=0.0, le=1.0)
    chapter_title: str | None = Field(default=None, max_length=300)


class EbookProgressOut(BaseModel):
    cfi: str | None = None
    progress: float = 0.0
    chapter_title: str | None = None
    updated_at: datetime | None = None

    model_config = {"from_attributes": True}


class EbookBookmarkCreate(BaseModel):
    cfi: str = Field(min_length=1, max_length=2000)
    label: str = Field(default="Marcador", min_length=1, max_length=300)
    progress: float = Field(default=0.0, ge=0.0, le=1.0)


class EbookBookmarkOut(BaseModel):
    id: int
    ebook_id: int
    cfi: str
    label: str
    progress: float
    created_at: datetime | None = None

    model_config = {"from_attributes": True}


class ContinueReadingItem(BaseModel):
    ebook_id: int
    book_id: int
    title: str
    authors: list[str]
    cover_path: str | None = None
    format: str
    progress: float
    chapter_title: str | None = None
    updated_at: datetime | None = None


class EbookOut(BaseModel):
    id: int
    book_id: int
    format: str
    original_filename: str
    file_size: int
    kindle_supported: bool = False
    created_at: datetime | None = None
    progress: EbookProgressOut | None = None


class SendKindleRequest(BaseModel):
    target_email: str | None = Field(default=None, max_length=255)


class SendKindleResponse(BaseModel):
    ok: bool = True
    sent_to: str
    filename: str


class KindleStatusResponse(BaseModel):
    smtp_configured: bool
    smtp_from: str | None = None
    max_attachment_mb: int
    opds_url: str


# --- Books ---
class BookCreate(BaseModel):
    isbn13: str | None = None
    isbn10: str | None = None
    title: str = Field(min_length=1, max_length=500)
    subtitle: str | None = None
    authors: list[str] = Field(default_factory=list)
    publisher: str | None = None
    published_year: int | None = None
    page_count: int | None = None
    language: str | None = None
    description: str | None = None
    categories: list[str] = Field(default_factory=list)
    cover_url: str | None = None
    cover_path: str | None = None
    source: Literal["isbn", "ocr", "vlm", "gemini", "excel", "ebook", "manual"] = "manual"
    tag_ids: list[int] = Field(default_factory=list)
    auto_tags: bool = True
    create_physical_copy: bool = True
    # Initial copy options
    location_id: int | None = None
    condition: Literal["nuevo", "bueno", "usado", "danado"] = "bueno"
    owner_name: str | None = None
    copy_notes: str | None = None


class BookUpdate(BaseModel):
    isbn13: str | None = None
    isbn10: str | None = None
    title: str | None = Field(default=None, min_length=1, max_length=500)
    subtitle: str | None = None
    authors: list[str] | None = None
    publisher: str | None = None
    published_year: int | None = None
    page_count: int | None = None
    language: str | None = None
    description: str | None = None
    categories: list[str] | None = None
    cover_path: str | None = None
    tag_ids: list[int] | None = None


class BookOut(BaseModel):
    id: int
    isbn13: str | None = None
    isbn10: str | None = None
    title: str
    subtitle: str | None = None
    authors: list[str]
    publisher: str | None = None
    published_year: int | None = None
    page_count: int | None = None
    language: str | None = None
    description: str | None = None
    categories: list[str]
    cover_path: str | None = None
    source: str
    created_at: datetime | None = None
    updated_at: datetime | None = None
    copies: list[CopyOut] = Field(default_factory=list)
    ebooks: list[EbookOut] = Field(default_factory=list)
    tags: list[TagOut] = Field(default_factory=list)
    reading: ReadingLogOut | None = None
    copy_count: int = 0
    available_count: int = 0
    has_ebook: bool = False
    digital_formats: list[str] = Field(default_factory=list)


class EbookImportResponse(BaseModel):
    action: Literal["created", "attached_existing"]
    book: BookOut
    ebook: EbookOut


# --- Metadata / OCR ---
class MetadataCandidate(BaseModel):
    isbn13: str | None = None
    isbn10: str | None = None
    title: str | None = None
    subtitle: str | None = None
    authors: list[str] = Field(default_factory=list)
    publisher: str | None = None
    published_year: int | None = None
    page_count: int | None = None
    language: str | None = None
    description: str | None = None
    categories: list[str] = Field(default_factory=list)
    cover_url: str | None = None
    providers: list[str] = Field(default_factory=list)


class IsbnLookupResponse(BaseModel):
    isbn13: str | None = None
    isbn10: str | None = None
    exists_locally: bool = False
    existing_book: BookOut | None = None
    metadata: MetadataCandidate | None = None
    found_external: bool = False


class PhotoExtractResponse(BaseModel):
    engine: Literal["gemini", "vlm", "rapidocr"]
    extracted: MetadataCandidate
    raw_text: str = ""
    warning: str | None = None  # why Gemini failed, when another engine had to read the photo
    uploaded_cover_path: str | None = None
    suggestions: list[MetadataCandidate] = Field(default_factory=list)


ASSIST_FIELDS = (
    "title",
    "subtitle",
    "authors",
    "publisher",
    "published_year",
    "page_count",
    "language",
    "description",
    "isbn13",
    "categories",
)
AssistField = Literal[
    "title",
    "subtitle",
    "authors",
    "publisher",
    "published_year",
    "page_count",
    "language",
    "description",
    "isbn13",
    "categories",
]


class BookDraft(BaseModel):
    """Book fields as currently shown in an edit form (unsaved)."""

    title: str | None = Field(default=None, max_length=500)
    subtitle: str | None = Field(default=None, max_length=500)
    authors: list[str] = Field(default_factory=list, max_length=20)
    publisher: str | None = Field(default=None, max_length=300)
    published_year: int | None = None
    page_count: int | None = None
    language: str | None = Field(default=None, max_length=10)
    description: str | None = Field(default=None, max_length=5000)
    isbn13: str | None = Field(default=None, max_length=20)
    categories: list[str] = Field(default_factory=list, max_length=20)


class AssistMessage(BaseModel):
    role: Literal["user", "model"]
    text: str = Field(min_length=1, max_length=2000)


class BookAssistRequest(BaseModel):
    draft: BookDraft
    messages: list[AssistMessage] = Field(min_length=1, max_length=20)
    cover_path: str | None = Field(default=None, max_length=200)
    fields: list[AssistField] = Field(default_factory=lambda: list(ASSIST_FIELDS))


class BookAssistResponse(BaseModel):
    reply: str
    # Only the fields the model proposes to change; the client applies them on confirmation.
    changes: dict[str, str | int | list[str] | None] = Field(default_factory=dict)
