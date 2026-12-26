"""Server-side maintenance: python -m app.cli disable-2fa <usuario>"""

import argparse
import asyncio
import sys

from sqlalchemy import select

from app.auth import end_sessions
from app.database import get_session_factory, init_db
from app.models import User
from app.services import totp


async def disable_2fa(username: str) -> int:
    await init_db()
    async with get_session_factory()() as db:
        user = (
            await db.execute(select(User).where(User.username == username.strip().lower()))
        ).scalar_one_or_none()
        if user is None:
            print(f"No existe el usuario «{username}»", file=sys.stderr)
            return 1
        await totp.disable(db, user)
        end_sessions(user)
        await db.commit()
    print(f"Segundo factor desactivado para «{username}». Sus sesiones se cerraron.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(prog="app.cli")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("disable-2fa", help="Quita el segundo factor de un usuario").add_argument("username")
    return asyncio.run(disable_2fa(parser.parse_args().username))


if __name__ == "__main__":
    sys.exit(main())
