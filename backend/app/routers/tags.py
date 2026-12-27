from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.database import get_db
from app.models import BookTag, Tag, User
from app.ratelimit import rate_limiter
from app.schemas import (
    CategorizeApplied,
    CategorizeApply,
    CategorizePreview,
    CategorizeRequest,
    TagCreate,
    TagOut,
)
from app.services.gemini import GeminiError, is_gemini_configured
from app.services.tagging import (
    apply_categorization,
    preview_categorization,
)
from app.text import normalize

router = APIRouter(prefix="/api/tags", tags=["tags"])


@router.get("", response_model=list[TagOut])
async def list_tags(
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[TagOut]:
    stmt = (
        select(Tag, func.count(BookTag.book_id).label("book_count"))
        .outerjoin(BookTag, BookTag.tag_id == Tag.id)
        .group_by(Tag.id)
        .order_by(Tag.name.asc())
    )
    rows = (await db.execute(stmt)).all()
    return [TagOut(id=t.id, name=t.name, color=t.color, book_count=cnt) for t, cnt in rows]


@router.post("", response_model=TagOut, status_code=status.HTTP_201_CREATED)
async def create_tag(
    payload: TagCreate,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> TagOut:
    # "poesia" and "Poesía" are the same tag
    names = (await db.execute(select(Tag.name))).scalars()
    if normalize(payload.name.strip()) in {normalize(n) for n in names}:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="La etiqueta ya existe")
    tag = Tag(name=payload.name.strip(), color=payload.color)
    db.add(tag)
    await db.commit()
    await db.refresh(tag)
    return TagOut(id=tag.id, name=tag.name, color=tag.color, book_count=0)


@router.post("/categorize", response_model=CategorizePreview)
async def categorize(
    payload: CategorizeRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> CategorizePreview:
    """Propose tags for the library with Gemini; nothing is saved until /categorize/apply."""
    if not is_gemini_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Configura GEMINI_API_KEY para categorizar con IA",
        )
    if not rate_limiter.allow(f"categorize:{current_user.id}", limit=15, window_seconds=60):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Demasiados intentos; espera un minuto",
        )
    try:
        return await preview_categorization(
            db, payload.reorganize, payload.skip, payload.merges
        )
    except GeminiError as exc:
        # 503, not 502: Cloudflare may replace the body of a 502 with its own error page.
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)
        ) from exc


@router.post("/categorize/apply", response_model=CategorizeApplied)
async def categorize_apply(
    payload: CategorizeApply,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> CategorizeApplied:
    try:
        return await apply_categorization(db, payload)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.delete("/{tag_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_tag(
    tag_id: int,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    tag = await db.get(Tag, tag_id)
    if tag is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Etiqueta no encontrada")
    await db.delete(tag)
    await db.commit()
