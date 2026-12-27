from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import get_current_user
from app.database import get_db
from app.models import Copy, Loan, User
from app.schemas import CheckoutCreate, LoanCreate, LoanOut

router = APIRouter(prefix="/api/loans", tags=["loans"])


def _serialize_loan(loan: Loan) -> LoanOut:
    today = date.today()
    is_overdue = (
        loan.returned_at is None and loan.due_date is not None and loan.due_date < today
    )
    return LoanOut(
        id=loan.id,
        copy_id=loan.copy_id,
        book_id=loan.copy.book_id,
        book_title=loan.copy.book.title,
        book_cover_path=loan.copy.book.cover_path,
        copy_number=loan.copy.copy_number,
        borrower_user_id=loan.borrower_user_id,
        borrower_name=loan.borrower_name,
        borrower_contact=loan.borrower_contact,
        loaned_at=loan.loaned_at,
        due_date=loan.due_date,
        returned_at=loan.returned_at,
        notes=loan.notes,
        is_overdue=is_overdue,
    )


@router.get("", response_model=list[LoanOut])
async def list_loans(
    active_only: bool = Query(default=False),
    mine: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[LoanOut]:
    stmt = (
        select(Loan)
        .options(selectinload(Loan.copy).selectinload(Copy.book))
        .order_by(Loan.returned_at.is_(None).desc(), Loan.loaned_at.desc(), Loan.id.desc())
    )
    if active_only:
        stmt = stmt.where(Loan.returned_at.is_(None))
    if mine:
        stmt = stmt.where(Loan.borrower_user_id == current_user.id)
    loans = (await db.execute(stmt)).scalars().all()
    return [_serialize_loan(l) for l in loans]


async def _open_loan(db: AsyncSession, loan: Loan) -> LoanOut:
    """Save `loan` unless its copy is already out."""
    if await db.get(Copy, loan.copy_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ejemplar no encontrado")

    # Takes SQLite's write lock before the check: two people tapping at once cannot both pass.
    await db.execute(update(Copy).where(Copy.id == loan.copy_id).values(id=Copy.id))
    active = await db.scalar(
        select(Loan).where((Loan.copy_id == loan.copy_id) & (Loan.returned_at.is_(None)))
    )
    if active is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Este ejemplar ya lo tiene {active.borrower_name}",
        )

    db.add(loan)
    await db.commit()

    stmt = (
        select(Loan)
        .where(Loan.id == loan.id)
        .options(selectinload(Loan.copy).selectinload(Copy.book))
    )
    return _serialize_loan((await db.execute(stmt)).scalar_one())


@router.post("", response_model=LoanOut, status_code=status.HTTP_201_CREATED)
async def create_loan(
    payload: LoanCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LoanOut:
    """Lend a copy to someone who has no account."""
    loan = Loan(
        copy_id=payload.copy_id,
        borrower_name=payload.borrower_name.strip(),
        borrower_contact=payload.borrower_contact.strip() if payload.borrower_contact else None,
        loaned_by=current_user.id,
        loaned_at=payload.loaned_at or date.today(),
        due_date=payload.due_date,
        notes=payload.notes.strip() if payload.notes else None,
    )
    return await _open_loan(db, loan)


@router.post("/checkout", response_model=LoanOut, status_code=status.HTTP_201_CREATED)
async def checkout(
    payload: CheckoutCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LoanOut:
    """The signed-in user takes a copy for themselves."""
    loan = Loan(
        copy_id=payload.copy_id,
        borrower_user_id=current_user.id,
        borrower_name=current_user.display_name,
        loaned_by=current_user.id,
        loaned_at=date.today(),
        due_date=payload.due_date,
    )
    return await _open_loan(db, loan)


@router.post("/{loan_id}/return", response_model=LoanOut)
async def return_loan(
    loan_id: int,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LoanOut:
    stmt = (
        select(Loan)
        .where(Loan.id == loan_id)
        .options(selectinload(Loan.copy).selectinload(Copy.book))
    )
    loan = (await db.execute(stmt)).scalar_one_or_none()
    if loan is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Préstamo no encontrado")
    if loan.returned_at is None:
        loan.returned_at = date.today()
        await db.commit()
        await db.refresh(loan)
    return _serialize_loan(loan)
