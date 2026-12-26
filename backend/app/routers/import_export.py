import asyncio
import json

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.database import get_db
from app.models import User
from app.services.excel import (
    TARGET_FIELDS,
    InvalidSpreadsheetError,
    commit_import,
    export_catalog,
    parse_tabular_file,
    suggest_mapping,
)
from app.uploads import MAX_SPREADSHEET_MB, read_upload

router = APIRouter(prefix="/api", tags=["import-export"])


@router.post("/import/preview")
async def import_preview(
    file: UploadFile = File(...),
    _user: User = Depends(get_current_user),
) -> dict:
    raw = await read_upload(file, MAX_SPREADSHEET_MB)
    try:
        headers, rows = await asyncio.to_thread(parse_tabular_file, file.filename or "upload.xlsx", raw)
    except InvalidSpreadsheetError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    if not headers:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No se encontraron columnas en el archivo",
        )
    return {
        "headers": headers,
        "suggested_mapping": suggest_mapping(headers),
        "target_fields": TARGET_FIELDS,
        "total_rows": len(rows),
        "preview_rows": rows[:10],
    }


@router.post("/import/commit")
async def import_commit(
    file: UploadFile = File(...),
    mapping_json: str = Form(...),
    enrich_isbn: bool = Form(default=False),
    default_location_id: int | None = Form(default=None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    raw = await read_upload(file, MAX_SPREADSHEET_MB)
    try:
        mapping = json.loads(mapping_json)
        if not isinstance(mapping, dict):
            raise ValueError("Invalid mapping")
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Mapeo de columnas inválido",
        )

    try:
        return await commit_import(
            db=db,
            filename=file.filename or "upload.xlsx",
            raw_bytes=raw,
            column_mapping={str(k): str(v) for k, v in mapping.items()},
            user_id=current_user.id,
            enrich_isbn=enrich_isbn,
            default_location_id=default_location_id,
        )
    except InvalidSpreadsheetError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.get("/export")
async def export_library(
    format: str = Query(default="xlsx", pattern="^(xlsx|csv|json)$"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    content, media_type, filename = await export_catalog(db, format, current_user.id)
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
