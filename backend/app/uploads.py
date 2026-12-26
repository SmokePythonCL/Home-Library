"""Bounded reads of uploaded files."""

from fastapi import HTTPException, UploadFile, status

MAX_IMAGE_MB = 15
MAX_SPREADSHEET_MB = 15
_READ_CHUNK = 1024 * 1024


async def read_upload(file: UploadFile, max_mb: int) -> bytes:
    """Contents of the upload; 413 over the limit, 400 when empty."""
    max_bytes = max_mb * 1024 * 1024
    chunks: list[bytes] = []
    total = 0
    while chunk := await file.read(_READ_CHUNK):
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"El archivo supera el límite de {max_mb} MB",
            )
        chunks.append(chunk)
    if not total:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Archivo vacío")
    return b"".join(chunks)
