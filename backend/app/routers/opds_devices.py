"""E-readers allowed into the OPDS catalog (Settings page)."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.database import get_db
from app.models import OpdsDevice, User
from app.schemas import OpdsDeviceCreate, OpdsDeviceCreated, OpdsDeviceOut
from app.services import opds_devices

router = APIRouter(prefix="/api/opds/devices", tags=["opds"])


@router.get("", response_model=list[OpdsDeviceOut])
async def list_devices(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[OpdsDevice]:
    return await opds_devices.list_devices(db, current_user.id)


@router.post("", response_model=OpdsDeviceCreated, status_code=status.HTTP_201_CREATED)
async def create_device(
    payload: OpdsDeviceCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> OpdsDeviceCreated:
    name = payload.name.strip()
    if not name:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Escribe un nombre para el dispositivo")
    try:
        device, password = await opds_devices.create_device(db, current_user.id, name)
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    return OpdsDeviceCreated(**OpdsDeviceOut.model_validate(device).model_dump(), password=password)


@router.delete("/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_device(
    device_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    if not await opds_devices.delete_device(db, current_user.id, device_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Dispositivo no encontrado")
