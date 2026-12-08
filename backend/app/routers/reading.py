from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.database import get_db
from app.models import Book, ReadingLog, User
from app.schemas import ReadingLogOut, ReadingLogUpsert

router = APIRouter(prefix="/api/books", tags=["reading"])


@router.put("/{book_id}/reading", response_model=ReadingLogOut)
async def upsert_reading_log(
    book_id: int,
    payload: ReadingLogUpsert,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ReadingLog:
    book = await db.get(Book, book_id)
    if book is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Libro no encontrado")

    stmt = select(ReadingLog).where(
        (ReadingLog.book_id == book_id) & (ReadingLog.user_id == current_user.id)
    )
    log = (await db.execute(stmt)).scalar_one_or_none()

    if log is None:
        log = ReadingLog(
            user_id=current_user.id,
            book_id=book_id,
            status=payload.status,
            rating=payload.rating,
            notes=payload.notes,
            started_at=payload.started_at,
            finished_at=payload.finished_at,
        )
        db.add(log)
    else:
        log.status = payload.status
        log.rating = payload.rating
        log.notes = payload.notes
        log.started_at = payload.started_at
        log.finished_at = payload.finished_at

    await db.commit()
    await db.refresh(log)
    return log
