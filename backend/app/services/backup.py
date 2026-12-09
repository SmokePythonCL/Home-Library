import asyncio
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import sqlite3
import tempfile
import zipfile

from app.config import settings

BACKUP_INTERVAL_SECONDS = 7 * 24 * 60 * 60  # 1 week
CHECK_INTERVAL_SECONDS = 6 * 60 * 60        # Check every 6 hours


def get_backup_path() -> Path:
    return settings.data_dir / "backups" / "library-backup-latest.zip"


def _create_backup_sync() -> Path:
    settings.ensure_dirs()
    backup_path = get_backup_path()
    backup_path.parent.mkdir(parents=True, exist_ok=True)

    # Clean up any leftover non-latest zip files so backups never accumulate
    for old_file in backup_path.parent.glob("*.zip*"):
        if old_file != backup_path:
            try:
                old_file.unlink()
            except OSError:
                pass

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_dir_path = Path(tmpdir)
        db_snapshot = tmp_dir_path / "library.db"
        tmp_zip = backup_path.with_suffix(".zip.tmp")

        # Consistent SQLite online backup (safe under WAL mode)
        if settings.db_path.exists():
            src_conn = sqlite3.connect(str(settings.db_path))
            dst_conn = sqlite3.connect(str(db_snapshot))
            try:
                src_conn.backup(dst_conn)
            finally:
                dst_conn.close()
                src_conn.close()

        with zipfile.ZipFile(tmp_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            if db_snapshot.exists():
                zf.write(db_snapshot, arcname="library.db")
            if settings.covers_dir.exists():
                for cover_file in settings.covers_dir.iterdir():
                    if cover_file.is_file():
                        zf.write(cover_file, arcname=f"covers/{cover_file.name}")

        # Atomic replace: always replaces the previous backup
        os.replace(tmp_zip, backup_path)

    return backup_path


async def run_backup_now() -> Path:
    return await asyncio.to_thread(_create_backup_sync)


def get_backup_status() -> dict:
    backup_path = get_backup_path()
    if not backup_path.exists():
        return {
            "exists": False,
            "updated_at": None,
            "size_bytes": 0,
            "next_due_at": None,
            "interval_days": 7,
        }
    stat = backup_path.stat()
    updated = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc)
    next_due = updated + timedelta(seconds=BACKUP_INTERVAL_SECONDS)
    return {
        "exists": True,
        "updated_at": updated.isoformat(),
        "size_bytes": stat.st_size,
        "next_due_at": next_due.isoformat(),
        "interval_days": 7,
    }


def is_backup_due() -> bool:
    backup_path = get_backup_path()
    if not backup_path.exists():
        return True
    age = datetime.now(timezone.utc).timestamp() - backup_path.stat().st_mtime
    return age >= BACKUP_INTERVAL_SECONDS


async def weekly_backup_loop() -> None:
    """Background loop that ensures a weekly backup exists and replaces the previous one."""
    # Small initial delay so app startup completes immediately
    await asyncio.sleep(10)
    while True:
        try:
            if is_backup_due():
                await run_backup_now()
        except Exception:
            pass
        await asyncio.sleep(CHECK_INTERVAL_SECONDS)
