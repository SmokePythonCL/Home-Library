from datetime import date

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.config import settings
from app.database import get_db
from app.models import Book, Copy, Loan, Location, ReadingLog, User
from app.services.vision import is_vlm_configured

router = APIRouter(prefix="/api", tags=["stats"])


@router.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/system/vision-status")
async def vision_status(_user: User = Depends(get_current_user)) -> dict:
    vlm_active = is_vlm_configured()
    return {
        "active_engine": "vlm" if vlm_active else "rapidocr",
        "vlm_configured": vlm_active,
        "vlm_model": settings.local_vlm_model if vlm_active else None,
        "rapidocr_available": True,
    }


@router.get("/stats")
async def get_stats(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    total_books = await db.scalar(select(func.count(Book.id))) or 0
    total_copies = await db.scalar(select(func.count(Copy.id))) or 0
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

    year_start = date(date.today().year, 1, 1)
    read_this_year = (
        await db.scalar(
            select(func.count(ReadingLog.id)).where(
                (ReadingLog.user_id == current_user.id)
                & (ReadingLog.status == "read")
                & (ReadingLog.finished_at.is_not(None))
                & (ReadingLog.finished_at >= year_start)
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

    return {
        "total_books": total_books,
        "total_copies": total_copies,
        "active_loans": active_loans,
        "overdue_loans": overdue_loans,
        "read_this_year": read_this_year,
        "by_location": [
            {"id": lid, "name": name, "count": cnt} for lid, name, cnt in loc_rows
        ],
    }
