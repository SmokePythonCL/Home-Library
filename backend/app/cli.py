"""Server-side maintenance for people who cannot log in.

python -m app.cli disable-2fa <usuario>
python -m app.cli reset-password <usuario>
"""

import argparse
import asyncio
import getpass
import sys

from sqlalchemy import select

from app.auth import end_sessions, hash_password
from app.database import get_session_factory, init_db
from app.models import User
from app.schemas import MIN_PASSWORD_LENGTH
from app.services import opds_devices, totp
from app.services.oauth import revoke_user_tokens


async def run(command: str, username: str, new_password: str | None = None) -> int:
    await init_db()
    async with get_session_factory()() as db:
        user = (
            await db.execute(select(User).where(User.username == username.strip().lower()))
        ).scalar_one_or_none()
        if user is None:
            print(f"No existe el usuario «{username}»", file=sys.stderr)
            return 1
        if command == "disable-2fa":
            await totp.disable(db, user)
            done = "Segundo factor desactivado"
        else:
            assert new_password is not None
            user.password_hash = await hash_password(new_password)
            await revoke_user_tokens(db, user.id)
            await opds_devices.revoke_all(db, user.id)
            done = "Contraseña cambiada"
        end_sessions(user)
        await db.commit()
    print(f"{done} para «{username}». Sus sesiones se cerraron.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(prog="app.cli")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("disable-2fa", help="Quita el segundo factor").add_argument("username")
    commands.add_parser("reset-password", help="Cambia la contraseña").add_argument("username")
    args = parser.parse_args()
    new_password = None
    if args.command == "reset-password":
        new_password = getpass.getpass("Contraseña nueva: ")
        if len(new_password) < MIN_PASSWORD_LENGTH:
            print(f"Debe tener al menos {MIN_PASSWORD_LENGTH} caracteres", file=sys.stderr)
            return 1
    return asyncio.run(run(args.command, args.username, new_password))


if __name__ == "__main__":
    sys.exit(main())
