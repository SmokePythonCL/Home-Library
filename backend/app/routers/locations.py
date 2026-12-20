from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.database import get_db
from app.models import Copy, Location, User
from app.schemas import LocationCreate, LocationOut, LocationUpdate

router = APIRouter(prefix="/api/locations", tags=["locations"])

NAME_TAKEN = "Ya existe un estante con ese nombre; usa uno distinto"


@router.get("", response_model=list[LocationOut])
async def list_locations(
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[LocationOut]:
    stmt = (
        select(Location, func.count(Copy.id).label("copy_count"))
        .outerjoin(Copy, Copy.location_id == Location.id)
        .group_by(Location.id)
        .order_by(Location.name.asc())
    )
    rows = (await db.execute(stmt)).all()
    return [
        LocationOut(
            id=loc.id,
            name=loc.name,
            room=loc.room,
            shelf=loc.shelf,
            description=loc.description,
            copy_count=cnt,
        )
        for loc, cnt in rows
    ]


@router.post("", response_model=LocationOut, status_code=status.HTTP_201_CREATED)
async def create_location(
    payload: LocationCreate,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LocationOut:
    existing = await db.scalar(select(Location).where(Location.name == payload.name.strip()))
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=NAME_TAKEN)
    loc = Location(
        name=payload.name.strip(),
        room=payload.room,
        shelf=payload.shelf,
        description=payload.description,
    )
    db.add(loc)
    await db.commit()
    await db.refresh(loc)
    return LocationOut(
        id=loc.id,
        name=loc.name,
        room=loc.room,
        shelf=loc.shelf,
        description=loc.description,
        copy_count=0,
    )


@router.patch("/{location_id}", response_model=LocationOut)
async def update_location(
    location_id: int,
    payload: LocationUpdate,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LocationOut:
    loc = await db.get(Location, location_id)
    if loc is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ubicación no encontrada")
    if payload.name is not None:
        name = payload.name.strip()
        duplicate = await db.scalar(
            select(Location.id).where(Location.name == name, Location.id != loc.id)
        )
        if duplicate:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=NAME_TAKEN)
        loc.name = name
    if payload.room is not None:
        loc.room = payload.room
    if payload.shelf is not None:
        loc.shelf = payload.shelf
    if payload.description is not None:
        loc.description = payload.description
    await db.commit()
    await db.refresh(loc)
    cnt = await db.scalar(select(func.count(Copy.id)).where(Copy.location_id == loc.id))
    return LocationOut(
        id=loc.id,
        name=loc.name,
        room=loc.room,
        shelf=loc.shelf,
        description=loc.description,
        copy_count=cnt or 0,
    )


@router.delete("/{location_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_location(
    location_id: int,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    loc = await db.get(Location, location_id)
    if loc is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ubicación no encontrada")
    await db.delete(loc)
    await db.commit()
