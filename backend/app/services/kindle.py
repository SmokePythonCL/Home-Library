"""Send-to-Kindle delivery over standard SMTP (stdlib smtplib, zero extra deps)."""

from __future__ import annotations

import asyncio
from email.message import EmailMessage
from pathlib import Path
import re
import smtplib

from app.config import settings
from app.services.ebooks import (
    KINDLE_FORMATS,
    mime_for_format,
    prepare_epub_for_kindle,
    slugify_download_name,
)

_EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")


class KindleConfigError(RuntimeError):
    """SMTP is not configured on the server."""


class KindleDeliveryError(RuntimeError):
    """Failed to deliver the ebook to Kindle via SMTP."""


def is_smtp_configured() -> bool:
    return bool(
        settings.smtp_host.strip()
        and settings.smtp_user.strip()
        and settings.smtp_password.strip()
    )


def smtp_from_address() -> str:
    return (settings.smtp_from.strip() or settings.smtp_user.strip())


def validate_email_address(raw: str | None) -> str:
    value = (raw or "").strip()
    if not value or "\r" in value or "\n" in value or not _EMAIL_RE.match(value):
        raise ValueError("Dirección de correo inválida")
    return value


def _send_sync(
    target_email: str,
    subject: str,
    attachment_bytes: bytes,
    attachment_filename: str,
    mime_type: str,
) -> None:
    sender = validate_email_address(smtp_from_address())
    clean_subject = re.sub(r"[\r\n]+", " ", subject).strip()[:200] or "Libro digital"

    msg = EmailMessage()
    msg["From"] = sender
    msg["To"] = target_email
    msg["Subject"] = clean_subject
    msg.set_content("Enviado desde Librería Digital.")

    maintype, subtype = mime_type.split("/", 1)
    msg.add_attachment(
        attachment_bytes,
        maintype=maintype,
        subtype=subtype,
        filename=attachment_filename,
    )

    host = settings.smtp_host.strip()
    port = int(settings.smtp_port)

    try:
        if port == 465:
            with smtplib.SMTP_SSL(host, port, timeout=30) as smtp:
                smtp.login(settings.smtp_user.strip(), settings.smtp_password)
                smtp.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=30) as smtp:
                smtp.ehlo()
                if settings.smtp_use_tls:
                    smtp.starttls()
                    smtp.ehlo()
                smtp.login(settings.smtp_user.strip(), settings.smtp_password)
                smtp.send_message(msg)
    except smtplib.SMTPAuthenticationError as exc:
        raise KindleDeliveryError(
            "Error de autenticación SMTP: revisa SMTP_USER y SMTP_PASSWORD"
        ) from exc
    except Exception as exc:
        raise KindleDeliveryError(f"No se pudo enviar el correo por SMTP: {exc}") from exc


async def send_ebook_to_kindle(
    ebook_path: Path,
    fmt: str,
    title: str,
    language: str | None,
    target_email: str,
) -> str:
    if not is_smtp_configured():
        raise KindleConfigError(
            "SMTP no configurado: define SMTP_HOST, SMTP_USER y SMTP_PASSWORD en .env"
        )
    if fmt not in KINDLE_FORMATS:
        raise ValueError(
            f"Amazon Send-to-Kindle solo acepta EPUB y PDF (este archivo es {fmt.upper()})"
        )

    clean_target = validate_email_address(target_email)
    max_bytes = settings.smtp_max_attachment_mb * 1024 * 1024
    file_size = ebook_path.stat().st_size
    if file_size > max_bytes:
        raise ValueError(
            f"El archivo pesa {file_size / (1024 * 1024):.1f} MB y supera el límite SMTP "
            f"de {settings.smtp_max_attachment_mb} MB. Descárgalo y súbelo en amazon.com/sendtokindle."
        )

    attachment_filename = slugify_download_name(title, fmt)
    mime_type = mime_for_format(fmt)

    if fmt == "epub":
        payload = await asyncio.to_thread(prepare_epub_for_kindle, ebook_path, language)
    else:
        payload = await asyncio.to_thread(ebook_path.read_bytes)

    await asyncio.to_thread(
        _send_sync,
        clean_target,
        title,
        payload,
        attachment_filename,
        mime_type,
    )
    return attachment_filename
