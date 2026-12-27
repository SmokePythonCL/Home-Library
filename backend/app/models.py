from datetime import date, datetime
import json
import secrets

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="member")
    kindle_email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Carried by every session token: changing it closes them all. Random and not a counter, so
    # a token of a deleted user is worthless even if SQLite hands the id to someone new.
    session_key: Mapped[str] = mapped_column(String(32), default=lambda: secrets.token_hex(16))
    totp_secret: Mapped[str | None] = mapped_column(String(64), nullable=True)
    totp_enabled: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    totp_last_step: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    reading_logs: Mapped[list["ReadingLog"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class UserRecoveryCode(Base):
    """Single-use code that replaces the second factor; only its hash is stored."""

    __tablename__ = "user_recovery_codes"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    code_hash: Mapped[str] = mapped_column(String(64), primary_key=True)


class OpdsDevice(Base):
    """An e-reader with its own password, valid only for the OPDS catalog."""

    __tablename__ = "opds_devices"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class Location(Base):
    __tablename__ = "locations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    room: Mapped[str | None] = mapped_column(String(100), nullable=True)
    shelf: Mapped[str | None] = mapped_column(String(100), nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)

    copies: Mapped[list["Copy"]] = relationship(back_populates="location")


class Tag(Base):
    __tablename__ = "tags"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    color: Mapped[str] = mapped_column(String(20), nullable=False, default="#B4533C")

    book_links: Mapped[list["BookTag"]] = relationship(
        back_populates="tag", cascade="all, delete-orphan"
    )


class Book(Base):
    __tablename__ = "books"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    isbn13: Mapped[str | None] = mapped_column(String(13), unique=True, nullable=True, index=True)
    isbn10: Mapped[str | None] = mapped_column(String(10), nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    subtitle: Mapped[str | None] = mapped_column(String(500), nullable=True)
    authors_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    publisher: Mapped[str | None] = mapped_column(String(255), nullable=True)
    published_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    page_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    language: Mapped[str | None] = mapped_column(String(20), nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    categories_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    cover_path: Mapped[str | None] = mapped_column(String(255), nullable=True)
    source: Mapped[str] = mapped_column(String(20), nullable=False, default="manual")
    created_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=func.now(), onupdate=func.now()
    )

    copies: Mapped[list["Copy"]] = relationship(
        back_populates="book", cascade="all, delete-orphan", order_by="Copy.copy_number"
    )
    book_tags: Mapped[list["BookTag"]] = relationship(
        back_populates="book", cascade="all, delete-orphan"
    )
    reading_logs: Mapped[list["ReadingLog"]] = relationship(
        back_populates="book", cascade="all, delete-orphan"
    )
    ebooks: Mapped[list["Ebook"]] = relationship(
        back_populates="book", cascade="all, delete-orphan", order_by="Ebook.created_at.desc()"
    )

    @property
    def authors(self) -> list[str]:
        try:
            data = json.loads(self.authors_json or "[]")
            return [str(a) for a in data] if isinstance(data, list) else []
        except Exception:
            return []

    @authors.setter
    def authors(self, value: list[str]) -> None:
        self.authors_json = json.dumps([str(a).strip() for a in value if str(a).strip()], ensure_ascii=False)

    @property
    def categories(self) -> list[str]:
        try:
            data = json.loads(self.categories_json or "[]")
            return [str(c) for c in data] if isinstance(data, list) else []
        except Exception:
            return []

    @categories.setter
    def categories(self, value: list[str]) -> None:
        self.categories_json = json.dumps([str(c).strip() for c in value if str(c).strip()], ensure_ascii=False)


class BookTag(Base):
    __tablename__ = "book_tags"

    book_id: Mapped[int] = mapped_column(
        ForeignKey("books.id", ondelete="CASCADE"), primary_key=True
    )
    tag_id: Mapped[int] = mapped_column(
        ForeignKey("tags.id", ondelete="CASCADE"), primary_key=True
    )

    book: Mapped["Book"] = relationship(back_populates="book_tags")
    tag: Mapped["Tag"] = relationship(back_populates="book_links")


class Copy(Base):
    __tablename__ = "copies"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    book_id: Mapped[int] = mapped_column(
        ForeignKey("books.id", ondelete="CASCADE"), nullable=False, index=True
    )
    location_id: Mapped[int | None] = mapped_column(
        ForeignKey("locations.id", ondelete="SET NULL"), nullable=True, index=True
    )
    copy_number: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    condition: Mapped[str] = mapped_column(String(20), nullable=False, default="bueno")
    owner_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    book: Mapped["Book"] = relationship(back_populates="copies")
    location: Mapped["Location | None"] = relationship(back_populates="copies")
    loans: Mapped[list["Loan"]] = relationship(
        back_populates="copy", cascade="all, delete-orphan", order_by="Loan.loaned_at.desc()"
    )


class ReadingLog(Base):
    __tablename__ = "reading_logs"
    __table_args__ = (UniqueConstraint("user_id", "book_id", name="uq_reading_user_book"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    book_id: Mapped[int] = mapped_column(
        ForeignKey("books.id", ondelete="CASCADE"), nullable=False, index=True
    )
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="want_to_read")
    rating: Mapped[int | None] = mapped_column(Integer, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[date | None] = mapped_column(Date, nullable=True)
    finished_at: Mapped[date | None] = mapped_column(Date, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=func.now(), onupdate=func.now()
    )

    user: Mapped["User"] = relationship(back_populates="reading_logs")
    book: Mapped["Book"] = relationship(back_populates="reading_logs")


class Loan(Base):
    __tablename__ = "loans"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    copy_id: Mapped[int] = mapped_column(
        ForeignKey("copies.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # Set when a user of the app took the book; empty when it was lent to someone else.
    borrower_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    # Kept for users too, so the history survives a deleted account.
    borrower_name: Mapped[str] = mapped_column(String(150), nullable=False)
    borrower_contact: Mapped[str | None] = mapped_column(String(150), nullable=True)
    loaned_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    loaned_at: Mapped[date] = mapped_column(Date, nullable=False)
    due_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    returned_at: Mapped[date | None] = mapped_column(Date, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    copy: Mapped["Copy"] = relationship(back_populates="loans")


class Ebook(Base):
    __tablename__ = "ebooks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    book_id: Mapped[int] = mapped_column(
        ForeignKey("books.id", ondelete="CASCADE"), nullable=False, index=True
    )
    format: Mapped[str] = mapped_column(String(16), nullable=False, default="epub")
    storage_filename: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    file_size: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    uploaded_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    book: Mapped["Book"] = relationship(back_populates="ebooks")
    progress_entries: Mapped[list["EbookProgress"]] = relationship(
        back_populates="ebook", cascade="all, delete-orphan"
    )
    bookmarks: Mapped[list["EbookBookmark"]] = relationship(
        back_populates="ebook", cascade="all, delete-orphan", order_by="EbookBookmark.created_at.desc()"
    )


class EbookProgress(Base):
    __tablename__ = "ebook_progress"
    __table_args__ = (UniqueConstraint("user_id", "ebook_id", name="uq_ebook_progress_user_ebook"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    ebook_id: Mapped[int] = mapped_column(
        ForeignKey("ebooks.id", ondelete="CASCADE"), nullable=False, index=True
    )
    cfi: Mapped[str | None] = mapped_column(Text, nullable=True)
    progress: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    chapter_title: Mapped[str | None] = mapped_column(String(300), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=func.now(), onupdate=func.now()
    )

    user: Mapped["User"] = relationship()
    ebook: Mapped["Ebook"] = relationship(back_populates="progress_entries")


class EbookBookmark(Base):
    __tablename__ = "ebook_bookmarks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    ebook_id: Mapped[int] = mapped_column(
        ForeignKey("ebooks.id", ondelete="CASCADE"), nullable=False, index=True
    )
    cfi: Mapped[str] = mapped_column(Text, nullable=False)
    label: Mapped[str] = mapped_column(String(300), nullable=False, default="Marcador")
    progress: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    user: Mapped["User"] = relationship()
    ebook: Mapped["Ebook"] = relationship(back_populates="bookmarks")


class OAuthClient(Base):
    """Dynamically registered OAuth 2.1 client (RFC 7591) for the MCP endpoint."""

    __tablename__ = "oauth_clients"

    client_id: Mapped[str] = mapped_column(String(120), primary_key=True)
    client_name: Mapped[str] = mapped_column(String(160), nullable=False)
    redirect_uris_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    client_secret_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    token_endpoint_auth_method: Mapped[str] = mapped_column(String(40), nullable=False, default="none")
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    @property
    def redirect_uris(self) -> list[str]:
        try:
            data = json.loads(self.redirect_uris_json or "[]")
            return [str(u) for u in data] if isinstance(data, list) else []
        except Exception:
            return []


class OAuthCode(Base):
    __tablename__ = "oauth_codes"

    code_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    client_id: Mapped[str] = mapped_column(
        ForeignKey("oauth_clients.client_id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    redirect_uri: Mapped[str] = mapped_column(Text, nullable=False)
    code_challenge: Mapped[str] = mapped_column(String(128), nullable=False)
    scope: Mapped[str] = mapped_column(String(160), nullable=False, default="mcp")
    resource: Mapped[str] = mapped_column(Text, nullable=False, default="")
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class OAuthToken(Base):
    """Opaque access/refresh token pair; only SHA-256 hashes are stored."""

    __tablename__ = "oauth_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    client_id: Mapped[str] = mapped_column(
        ForeignKey("oauth_clients.client_id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    access_token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    refresh_token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    # Last rotated-out refresh token: presenting it again means the chain leaked -> revoke.
    previous_refresh_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    # Code that minted this token, so a replayed code revokes what it issued.
    auth_code_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    scope: Mapped[str] = mapped_column(String(160), nullable=False, default="mcp")
    resource: Mapped[str] = mapped_column(Text, nullable=False, default="")
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    refresh_expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    client: Mapped["OAuthClient"] = relationship()
