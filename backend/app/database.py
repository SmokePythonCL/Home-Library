from collections.abc import AsyncGenerator

from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

from app.config import settings
from app.text import normalize


class Base(DeclarativeBase):
    """Base class for SQLAlchemy ORM models."""


_engine: AsyncEngine | None = None
_session_factory: async_sessionmaker[AsyncSession] | None = None


def get_database_url() -> str:
    return f"sqlite+aiosqlite:///{settings.db_path}"


def get_engine() -> AsyncEngine:
    global _engine
    if _engine is None:
        settings.ensure_dirs()
        _engine = create_async_engine(
            get_database_url(),
            echo=False,
            future=True,
            connect_args={"timeout": 30},
        )

        @event.listens_for(_engine.sync_engine, "connect")
        def _set_sqlite_pragmas(dbapi_connection, _connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA journal_mode=WAL;")
            cursor.execute("PRAGMA foreign_keys=ON;")
            cursor.execute("PRAGMA synchronous=NORMAL;")
            cursor.close()
            dbapi_connection.create_function("hl_norm", 1, normalize, deterministic=True)

    return _engine


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    global _session_factory
    if _session_factory is None:
        _session_factory = async_sessionmaker(
            bind=get_engine(),
            class_=AsyncSession,
            expire_on_commit=False,
            autoflush=False,
        )
    return _session_factory


async def reset_engine() -> None:
    """Dispose current engine (useful for tests when changing data_dir)."""
    global _engine, _session_factory
    if _engine is not None:
        await _engine.dispose()
    _engine = None
    _session_factory = None


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    factory = get_session_factory()
    async with factory() as session:
        yield session


FTS_SETUP_STATEMENTS = [
    """
    CREATE VIRTUAL TABLE IF NOT EXISTS books_fts USING fts5(
        title,
        subtitle,
        authors_text,
        publisher,
        isbn13,
        isbn10,
        description,
        content='books',
        content_rowid='id',
        tokenize='unicode61 remove_diacritics 2'
    );
    """,
    """
    CREATE TRIGGER IF NOT EXISTS books_ai AFTER INSERT ON books BEGIN
        INSERT INTO books_fts(
            rowid, title, subtitle, authors_text, publisher, isbn13, isbn10, description
        ) VALUES (
            new.id,
            COALESCE(new.title, ''),
            COALESCE(new.subtitle, ''),
            COALESCE(new.authors_json, ''),
            COALESCE(new.publisher, ''),
            COALESCE(new.isbn13, ''),
            COALESCE(new.isbn10, ''),
            COALESCE(new.description, '')
        );
    END;
    """,
    """
    CREATE TRIGGER IF NOT EXISTS books_ad AFTER DELETE ON books BEGIN
        INSERT INTO books_fts(
            books_fts, rowid, title, subtitle, authors_text, publisher, isbn13, isbn10, description
        ) VALUES (
            'delete',
            old.id,
            COALESCE(old.title, ''),
            COALESCE(old.subtitle, ''),
            COALESCE(old.authors_json, ''),
            COALESCE(old.publisher, ''),
            COALESCE(old.isbn13, ''),
            COALESCE(old.isbn10, ''),
            COALESCE(old.description, '')
        );
    END;
    """,
    """
    CREATE TRIGGER IF NOT EXISTS books_au AFTER UPDATE ON books BEGIN
        INSERT INTO books_fts(
            books_fts, rowid, title, subtitle, authors_text, publisher, isbn13, isbn10, description
        ) VALUES (
            'delete',
            old.id,
            COALESCE(old.title, ''),
            COALESCE(old.subtitle, ''),
            COALESCE(old.authors_json, ''),
            COALESCE(old.publisher, ''),
            COALESCE(old.isbn13, ''),
            COALESCE(old.isbn10, ''),
            COALESCE(old.description, '')
        );
        INSERT INTO books_fts(
            rowid, title, subtitle, authors_text, publisher, isbn13, isbn10, description
        ) VALUES (
            new.id,
            COALESCE(new.title, ''),
            COALESCE(new.subtitle, ''),
            COALESCE(new.authors_json, ''),
            COALESCE(new.publisher, ''),
            COALESCE(new.isbn13, ''),
            COALESCE(new.isbn10, ''),
            COALESCE(new.description, '')
        );
    END;
    """,
]


# There are no migrations: columns added to each table after its first release.
ADDED_COLUMNS = {
    "users": {
        "kindle_email": "VARCHAR(255)",
        "session_key": "VARCHAR(32) NOT NULL DEFAULT ''",
        "totp_secret": "VARCHAR(64)",
        "totp_enabled": "BOOLEAN NOT NULL DEFAULT 0",
        "totp_last_step": "INTEGER NOT NULL DEFAULT 0",
    },
    "loans": {
        "borrower_user_id": "INTEGER REFERENCES users(id) ON DELETE SET NULL",
    },
}


async def init_db() -> None:
    """Create all tables and FTS5 virtual table + triggers."""
    import app.models  # noqa: F401 - ensure models are registered
    from app.services.tagging import seed_common_tags

    engine = get_engine()
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        # Column by column: SQLite commits each ALTER on its own, so a start that was cut
        # short must be able to pick up where it left off.
        for table, columns in ADDED_COLUMNS.items():
            info = (await conn.execute(text(f"PRAGMA table_info({table})"))).all()
            existing = {row[1] for row in info}
            for name, ddl in columns.items():
                if name not in existing:
                    await conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}"))
        await conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_loans_borrower_user_id ON loans (borrower_user_id)"
            )
        )
        await conn.execute(
            text("UPDATE users SET session_key = lower(hex(randomblob(16))) WHERE session_key = ''")
        )
        for stmt in FTS_SETUP_STATEMENTS:
            await conn.execute(text(stmt))
        await seed_common_tags(conn)
