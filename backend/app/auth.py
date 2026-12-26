import asyncio
from datetime import datetime, timedelta, timezone
from functools import lru_cache
import secrets
from typing import Any

import bcrypt
import jwt
from fastapi import Cookie, Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models import User
from app.ratelimit import client_network, rate_limiter, require_attempt
from app.services import totp

CHALLENGE_TTL = timedelta(minutes=5)
TOTP_PURPOSE = "totp"
BCRYPT_ROUNDS = 12


def _hash_sync(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=BCRYPT_ROUNDS)).decode("utf-8")


def _verify_sync(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except ValueError:
        return False


# bcrypt is slow on purpose: off the event loop, or each login would freeze the app.
async def hash_password(password: str) -> str:
    return await asyncio.to_thread(_hash_sync, password)


async def verify_password(password: str, password_hash: str) -> bool:
    return await asyncio.to_thread(_verify_sync, password, password_hash)


@lru_cache(maxsize=1)
def _dummy_hash() -> str:
    return _hash_sync(secrets.token_hex(16))


async def authenticate(db: AsyncSession, username: str, password: str, request: Request) -> User | None:
    """User for these credentials, or None. Attempts are limited per network and never per
    account, so nobody can lock someone else out by failing on purpose."""
    key = f"login:{client_network(request)}"
    require_attempt(key)
    user = (
        await db.execute(select(User).where(User.username == username.strip().lower()))
    ).scalar_one_or_none()
    # bcrypt also runs for unknown users: response time must not reveal which ones exist.
    password_hash = user.password_hash if user else await asyncio.to_thread(_dummy_hash)
    if not await verify_password(password, password_hash) or user is None:
        return None
    # Only this attempt: wiping the counter would let a family member guess someone else's
    # password without limit by logging in with their own account in between.
    rate_limiter.release(key)
    return user


async def confirm_password(user: User, password: str) -> None:
    """Ask again for the password of a signed-in user before a sensitive change."""
    key = f"confirm-password:{user.id}"
    require_attempt(key)
    if not await verify_password(password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="La contraseña actual es incorrecta"
        )
    rate_limiter.forget(key)


async def check_second_factor(db: AsyncSession, user: User, code: str, request: Request) -> bool:
    """Spend a TOTP or recovery code. The caller commits."""
    if totp.is_totp_code(code):
        # Per account: six digits could be guessed from many addresses at once.
        key = f"totp:{user.id}"
    else:
        # Recovery codes are too long to guess. Limiting them per network keeps a way in for
        # the owner while someone who knows the password burns the TOTP attempts.
        key = f"recovery:{user.id}:{client_network(request)}"
    require_attempt(key)
    if not await totp.consume_code(db, user, code):
        return False
    rate_limiter.forget(key)
    return True


def _encode(user: User, ttl: timedelta, **claims: Any) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user.id),
        "sk": user.session_key,
        "iat": int(now.timestamp()),
        "exp": int((now + ttl).timestamp()),
        **claims,
    }
    return jwt.encode(payload, settings.secret_key, algorithm=settings.jwt_algorithm)


def create_access_token(user: User) -> str:
    return _encode(user, timedelta(hours=settings.jwt_expire_hours))


def create_totp_challenge(user: User) -> str:
    return _encode(user, CHALLENGE_TTL, purpose=TOTP_PURPOSE)


async def _user_for_token(db: AsyncSession, token: str | None, purpose: str | None) -> User | None:
    if not token:
        return None
    try:
        payload = jwt.decode(token, settings.secret_key, algorithms=[settings.jwt_algorithm])
        user_id = int(payload["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        return None
    # A login challenge is signed with the same key but only proves the password.
    if payload.get("purpose") != purpose:
        return None
    user = await db.get(User, user_id)
    if user is None or not user.session_key or payload.get("sk") != user.session_key:
        return None
    return user


async def session_user(db: AsyncSession, token: str | None) -> User | None:
    """User of a live session token. The only place that accepts one."""
    return await _user_for_token(db, token, purpose=None)


async def challenge_user(db: AsyncSession, token: str) -> User | None:
    return await _user_for_token(db, token, purpose=TOTP_PURPOSE)


def end_sessions(user: User) -> None:
    """Invalidate every session of the user. The caller commits."""
    user.session_key = secrets.token_hex(16)


def set_session_cookie(response: Response, request: Request, token: str) -> None:
    proto = request.headers.get("x-forwarded-proto", request.url.scheme)
    is_https = proto == "https"
    response.set_cookie(
        key=settings.cookie_name,
        value=token,
        httponly=True,
        samesite="lax",
        secure=is_https,
        max_age=settings.jwt_expire_hours * 3600,
        path="/",
    )


async def commit_and_renew_session(
    db: AsyncSession, user: User, request: Request, response: Response
) -> None:
    """Save the pending changes, closing every session of the user except the current one."""
    end_sessions(user)
    await db.commit()
    set_session_cookie(response, request, create_access_token(user))


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(key=settings.cookie_name, path="/")


async def get_current_user(
    request: Request,
    db: AsyncSession = Depends(get_db),
    hl_session: str | None = Cookie(default=None, alias=settings.cookie_name),
) -> User:
    token = hl_session
    if not token:
        auth_header = request.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()

    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="No autenticado",
        )

    user = await session_user(db, token)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesión inválida o expirada",
        )
    return user


async def require_admin(current_user: User = Depends(get_current_user)) -> User:
    if current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Se requieren permisos de administrador",
        )
    return current_user
