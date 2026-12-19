import asyncio
from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from app.config import settings
from app.database import init_db, reset_engine
from app.main import app


@pytest.fixture()
def client(tmp_path: Path):
    settings.data_dir = tmp_path / "data"
    settings.secret_key = "test-secret-key"
    settings.local_vlm_base_url = ""
    settings.gemini_api_key = ""
    settings.ensure_dirs()

    asyncio.run(reset_engine())
    asyncio.run(init_db())

    with TestClient(app) as tc:
        yield tc

    asyncio.run(reset_engine())
