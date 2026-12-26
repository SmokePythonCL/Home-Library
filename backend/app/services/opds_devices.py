"""Per-device passwords for OPDS readers.

KOReader only speaks HTTP Basic, so it cannot answer a captcha or a second factor.
Giving each device its own password keeps the account's password out of `/opds`.
"""

import base64
from datetime import timedelta
import re
import secrets

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import OpdsDevice, User
from app.tokens import hash_token, utcnow

MAX_DEVICES = 20


def _normalize(password: str) -> str:
    """Typed by hand on an e-reader: ignore case, spaces and dashes."""
    return re.sub(r"[\s-]", "", password).lower()


async def list_devices(db: AsyncSession, user_id: int) -> list[OpdsDevice]:
    stmt = select(OpdsDevice).where(OpdsDevice.user_id == user_id).order_by(OpdsDevice.id)
    return list((await db.execute(stmt)).scalars())


async def create_device(db: AsyncSession, user_id: int, name: str) -> tuple[OpdsDevice, str]:
    """New device and its password, which is not stored and cannot be shown again."""
    count = await db.scalar(select(func.count(OpdsDevice.id)).where(OpdsDevice.user_id == user_id))
    if (count or 0) >= MAX_DEVICES:
        raise ValueError(f"Máximo {MAX_DEVICES} dispositivos; elimina alguno que no uses")
    raw = base64.b32encode(secrets.token_bytes(10)).decode().lower()  # 80 bits, 16 characters
    device = OpdsDevice(user_id=user_id, name=name, password_hash=hash_token(raw))
    db.add(device)
    await db.commit()
    await db.refresh(device)
    return device, "-".join(raw[i : i + 4] for i in range(0, 16, 4))


async def delete_device(db: AsyncSession, user_id: int, device_id: int) -> bool:
    deleted = await db.execute(
        delete(OpdsDevice).where(OpdsDevice.id == device_id, OpdsDevice.user_id == user_id)
    )
    await db.commit()
    return deleted.rowcount == 1


async def revoke_all(db: AsyncSession, user_id: int) -> None:
    """The caller commits."""
    await db.execute(delete(OpdsDevice).where(OpdsDevice.user_id == user_id))


async def user_for_device(db: AsyncSession, username: str, password: str) -> User | None:
    row = (
        await db.execute(
            select(OpdsDevice, User)
            .join(User, User.id == OpdsDevice.user_id)
            .where(OpdsDevice.password_hash == hash_token(_normalize(password)))
            .where(User.username == username.strip().lower())
        )
    ).first()
    if row is None:
        return None
    device, user = row
    now = utcnow()
    if device.last_used_at is None or now - device.last_used_at > timedelta(minutes=5):
        device.last_used_at = now
        await db.commit()
    return user
