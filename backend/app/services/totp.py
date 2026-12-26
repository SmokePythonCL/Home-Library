"""Second factor: time-based codes (RFC 6238, SHA-1, 6 digits, 30 s) and recovery codes."""

import base64
import hashlib
import hmac
import re
import secrets
import struct
import time
from urllib.parse import quote, urlencode

from sqlalchemy import delete, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import User, UserRecoveryCode
from app.tokens import hash_token

STEP_SECONDS = 30
DIGITS = 6
ALLOWED_DRIFT_STEPS = 1
RECOVERY_CODES = 8


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode()


def code_at(secret: str, step: int, digits: int = DIGITS) -> str:
    digest = hmac.new(base64.b32decode(secret), struct.pack(">Q", step), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    number = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(number % 10**digits).zfill(digits)


def matching_step(secret: str, code: str) -> int | None:
    current = int(time.time() // STEP_SECONDS)
    for step in range(current - ALLOWED_DRIFT_STEPS, current + ALLOWED_DRIFT_STEPS + 1):
        if hmac.compare_digest(code_at(secret, step), code):
            return step
    return None


def provisioning_uri(secret: str, username: str, issuer: str) -> str:
    query = urlencode({"secret": secret, "issuer": issuer}, quote_via=quote)
    return f"otpauth://totp/{quote(issuer)}:{quote(username)}?{query}"


async def replace_recovery_codes(db: AsyncSession, user_id: int) -> list[str]:
    """New set of single-use codes; only their hashes are stored. The caller commits."""
    raw = [base64.b32encode(secrets.token_bytes(7)).decode()[:10] for _ in range(RECOVERY_CODES)]
    await db.execute(delete(UserRecoveryCode).where(UserRecoveryCode.user_id == user_id))
    db.add_all(UserRecoveryCode(user_id=user_id, code_hash=hash_token(code)) for code in raw)
    return [f"{code[:5]}-{code[5:]}" for code in raw]


def _normalize(code: str) -> str:
    return re.sub(r"[\s-]", "", code).upper()


def is_totp_code(code: str) -> bool:
    """False for recovery codes, and for anything else that is not six digits."""
    return re.fullmatch(rf"[0-9]{{{DIGITS}}}", _normalize(code)) is not None


async def consume_code(db: AsyncSession, user: User, code: str) -> bool:
    """Accept a TOTP code once, or spend a recovery code. The caller commits."""
    code = _normalize(code)
    if is_totp_code(code):
        step = matching_step(user.totp_secret, code) if user.totp_secret else None
        if step is None:
            return False
        # The WHERE makes the check and the mark one operation: a code works once.
        used = await db.execute(
            update(User).where(User.id == user.id, User.totp_last_step < step).values(totp_last_step=step)
        )
    else:
        used = await db.execute(
            delete(UserRecoveryCode).where(
                UserRecoveryCode.user_id == user.id, UserRecoveryCode.code_hash == hash_token(code)
            )
        )
    return used.rowcount == 1


async def disable(db: AsyncSession, user: User) -> None:
    """The caller commits."""
    user.totp_enabled = False
    user.totp_secret = None
    user.totp_last_step = 0
    await db.execute(delete(UserRecoveryCode).where(UserRecoveryCode.user_id == user.id))
