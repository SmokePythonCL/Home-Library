"""Helpers shared by everything that stores random credentials."""

from datetime import datetime, timezone
import hashlib


def utcnow() -> datetime:
    """Naive UTC, like the timestamps in the database."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def hash_token(token: str) -> str:
    """For random tokens only: a fast hash is not enough for passwords people choose."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()
