import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import settings
from app.database import init_db
from app.routers import (
    auth,
    books,
    ebooks,
    import_export,
    loans,
    locations,
    mcp,
    oauth,
    opds,
    reading,
    search,
    stats,
    tags,
)
from app.services.backup import weekly_backup_loop


logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings.ensure_dirs()
    if not settings.public_url.strip():
        logger.warning(
            "PUBLIC_URL no está definido: el issuer OAuth del MCP se deduce de los headers Host/X-Forwarded-Host"
        )
    await init_db()
    backup_task = asyncio.create_task(weekly_backup_loop())
    try:
        yield
    finally:
        backup_task.cancel()
        try:
            await backup_task
        except asyncio.CancelledError:
            pass


app = FastAPI(title=settings.app_name, lifespan=lifespan)

# API Routers
app.include_router(auth.router)
app.include_router(books.router)
app.include_router(ebooks.router)
app.include_router(locations.router)
app.include_router(tags.router)
app.include_router(reading.router)
app.include_router(loans.router)
app.include_router(import_export.router)
app.include_router(stats.router)
app.include_router(search.router)
app.include_router(oauth.router)
app.include_router(mcp.router)
app.include_router(opds.router)

# Serve cached local book covers
settings.ensure_dirs()
app.mount("/covers", StaticFiles(directory=str(settings.covers_dir)), name="covers")


# Serve built PWA static assets if present
static_root = Path(settings.static_dir)
if static_root.exists() and (static_root / "index.html").exists():
    assets_dir = static_root / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa(full_path: str):
        if full_path == "opds" or full_path.startswith(("api/", "covers/", ".well-known/", "opds/")):
            raise HTTPException(status_code=404, detail="Not found")
        candidate = static_root / full_path
        no_cache_names = {"sw.js", "registerSW.js", "manifest.webmanifest", "index.html"}
        # The SPA hosts the OAuth consent page: never let other sites frame it (clickjacking).
        spa_headers = {
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Content-Security-Policy": "frame-ancestors 'none'",
            "X-Frame-Options": "DENY",
        }
        if full_path and candidate.is_file():
            if candidate.suffix == ".html":
                # Also when the service worker precaches /index.html directly.
                headers = spa_headers
            elif candidate.name in no_cache_names or full_path.startswith("workbox-"):
                headers = {"Cache-Control": "no-cache, no-store, must-revalidate"}
            else:
                headers = {}
            return FileResponse(candidate, headers=headers)
        return FileResponse(static_root / "index.html", headers=spa_headers)
