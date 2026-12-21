from datetime import date

from fastapi import APIRouter, Depends, Request
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user, require_admin
from app.config import settings
from app.database import get_db
from app.models import Book, Copy, Ebook, Loan, Location, ReadingLog, User
from app.schemas import KindleStatusResponse
from app.services.backup import get_backup_path, get_backup_status, run_backup_now
from app.services.gemini import is_gemini_configured
from app.services.kindle import is_smtp_configured, smtp_from_address
from app.services.oauth import public_origin
from app.services.vision import active_engine, is_vlm_configured

router = APIRouter(prefix="/api", tags=["stats"])


@router.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/system/vision-status")
async def vision_status(_user: User = Depends(get_current_user)) -> dict:
    vlm_active = is_vlm_configured()
    gemini_active = is_gemini_configured()
    return {
        "active_engine": active_engine(),
        "gemini_configured": gemini_active,
        "gemini_model": settings.gemini_model if gemini_active else None,
        "vlm_configured": vlm_active,
        "vlm_model": settings.local_vlm_model if vlm_active else None,
        "rapidocr_available": True,
    }


@router.get("/system/kindle-status", response_model=KindleStatusResponse)
async def kindle_status(
    request: Request,
    _user: User = Depends(get_current_user),
) -> KindleStatusResponse:
    configured = is_smtp_configured()
    return KindleStatusResponse(
        smtp_configured=configured,
        smtp_from=smtp_from_address() if configured else None,
        max_attachment_mb=settings.smtp_max_attachment_mb,
        opds_url=f"{public_origin(request)}/opds",
    )


@router.get("/system/backup/status")
async def backup_status(_admin: User = Depends(require_admin)) -> dict:
    return get_backup_status()


@router.post("/system/backup/run")
async def backup_run(_admin: User = Depends(require_admin)) -> dict:
    await run_backup_now()
    return get_backup_status()


@router.get("/system/backup/download")
async def backup_download(_admin: User = Depends(require_admin)) -> FileResponse:
    path = get_backup_path()
    if not path.exists():
        path = await run_backup_now()
    return FileResponse(
        path=path,
        media_type="application/zip",
        filename="library-backup-latest.zip",
    )


@router.get("/stats")
async def get_stats(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    total_books = await db.scalar(select(func.count(Book.id))) or 0
    total_copies = await db.scalar(select(func.count(Copy.id))) or 0
    total_ebooks = await db.scalar(select(func.count(func.distinct(Ebook.book_id)))) or 0
    without_cover = (
        await db.scalar(
            select(func.count(Book.id)).where(Book.cover_path.is_(None) | (Book.cover_path == ""))
        )
        or 0
    )
    active_loans = (
        await db.scalar(select(func.count(Loan.id)).where(Loan.returned_at.is_(None))) or 0
    )
    overdue_loans = (
        await db.scalar(
            select(func.count(Loan.id)).where(
                (Loan.returned_at.is_(None))
                & (Loan.due_date.is_not(None))
                & (Loan.due_date < date.today())
            )
        )
        or 0
    )

    current_year = date.today().year
    year_start = date(current_year, 1, 1)
    read_this_year = (
        await db.scalar(
            select(func.count(ReadingLog.id)).where(
                (ReadingLog.user_id == current_user.id)
                & (ReadingLog.status == "read")
                & (
                    (ReadingLog.finished_at >= year_start)
                    | (
                        ReadingLog.finished_at.is_(None)
                        & (func.strftime("%Y", ReadingLog.updated_at) == str(current_year))
                    )
                )
            )
        )
        or 0
    )

    loc_rows = (
        await db.execute(
            select(Location.id, Location.name, func.count(Copy.id))
            .outerjoin(Copy, Copy.location_id == Location.id)
            .group_by(Location.id)
            .order_by(func.count(Copy.id).desc())
        )
    ).all()

    # Reading breakdown for current user
    status_rows = (
        await db.execute(
            select(ReadingLog.status, func.count(ReadingLog.id))
            .where(ReadingLog.user_id == current_user.id)
            .group_by(ReadingLog.status)
        )
    ).all()
    reading_counts = {
        "want_to_read": 0,
        "reading": 0,
        "read": 0,
        "abandoned": 0,
    }
    for st, cnt in status_rows:
        if st in reading_counts:
            reading_counts[st] = cnt

    avg_rating = await db.scalar(
        select(func.avg(ReadingLog.rating)).where(
            (ReadingLog.user_id == current_user.id) & (ReadingLog.rating.is_not(None))
        )
    )

    # Monthly finished count for current year (1..12)
    month_expr = func.strftime(
        "%m", func.coalesce(ReadingLog.finished_at, ReadingLog.updated_at)
    )
    year_expr = func.strftime(
        "%Y", func.coalesce(ReadingLog.finished_at, ReadingLog.updated_at)
    )
    monthly_rows = (
        await db.execute(
            select(month_expr.label("m"), func.count(ReadingLog.id))
            .where(
                (ReadingLog.user_id == current_user.id)
                & (ReadingLog.status == "read")
                & (year_expr == str(current_year))
            )
            .group_by("m")
        )
    ).all()
    monthly_map = {int(m): cnt for m, cnt in monthly_rows if m}
    read_by_month = [{"month": m, "count": monthly_map.get(m, 0)} for m in range(1, 13)]

    recent_rows = (
        await db.execute(
            select(Book.id, Book.title, Book.cover_path, ReadingLog.rating, ReadingLog.finished_at, ReadingLog.updated_at)
            .join(ReadingLog, ReadingLog.book_id == Book.id)
            .where((ReadingLog.user_id == current_user.id) & (ReadingLog.status == "read"))
            .order_by(func.coalesce(ReadingLog.finished_at, ReadingLog.updated_at).desc())
            .limit(6)
        )
    ).all()

    return {
        "total_books": total_books,
        "total_copies": total_copies,
        "total_ebooks": total_ebooks,
        "without_cover": without_cover,
        "active_loans": active_loans,
        "overdue_loans": overdue_loans,
        "read_this_year": read_this_year,
        "avg_rating": round(float(avg_rating), 1) if avg_rating is not None else None,
        "reading_counts": reading_counts,
        "read_by_month": read_by_month,
        "recent_finished": [
            {
                "book_id": bid,
                "title": btitle,
                "cover_path": cpath,
                "rating": rating,
                "date": str(fin or (upd.date() if upd else "")),
            }
            for bid, btitle, cpath, rating, fin, upd in recent_rows
        ],
        "by_location": [
            {"id": lid, "name": name, "count": cnt} for lid, name, cnt in loc_rows
        ],
    }
