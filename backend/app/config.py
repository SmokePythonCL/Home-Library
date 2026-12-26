from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    app_name: str = "Librería Digital"
    secret_key: str = "dev-insecure-secret-key-change-in-production"
    data_dir: Path = Path("./data")
    static_dir: Path = Path("./static")

    # External metadata providers
    google_books_api_key: str = ""

    # Optional local VLM (OpenAI-compatible /v1/chat/completions)
    local_vlm_base_url: str = ""
    local_vlm_api_key: str = ""
    local_vlm_model: str = ""

    # Optional Gemini (Interactions API) for cover photo extraction; tried before the local VLM
    gemini_api_key: str = ""
    gemini_model: str = "gemini-helium"
    gemini_fallback_model: str = "gemini-3.5-flash-lite"
    gemini_timeout_seconds: float = 25.0

    # Public HTTPS origin (e.g. https://biblioteca.example.com) used as OAuth issuer and MCP resource
    public_url: str = ""

    # Cloudflare Turnstile on logins that arrive through the tunnel; empty = no captcha
    turnstile_site_key: str = ""
    turnstile_secret: str = ""

    # Digital books & Send-to-Kindle (SMTP)
    max_ebook_mb: int = 150
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_use_tls: bool = True
    smtp_max_attachment_mb: int = 25

    # Auth / session
    jwt_algorithm: str = "HS256"
    jwt_expire_hours: int = 24 * 30  # 30 days for home PWA convenience
    cookie_name: str = "hl_session"

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def db_path(self) -> Path:
        return self.data_dir / "library.db"

    @property
    def covers_dir(self) -> Path:
        return self.data_dir / "covers"

    @property
    def ebooks_dir(self) -> Path:
        return self.data_dir / "ebooks"

    def ensure_dirs(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.covers_dir.mkdir(parents=True, exist_ok=True)
        self.ebooks_dir.mkdir(parents=True, exist_ok=True)


settings = Settings()
