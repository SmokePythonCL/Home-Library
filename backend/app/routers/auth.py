from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import (
    authenticate,
    challenge_user,
    clear_session_cookie,
    confirm_password,
    create_access_token,
    create_totp_challenge,
    end_sessions,
    get_current_user,
    hash_password,
    require_admin,
    set_session_cookie,
)
from app.config import settings
from app.database import get_db
from app.models import User
from app.ratelimit import rate_limiter, require_attempt
from app.schemas import (
    ChangePasswordRequest,
    CreateUserRequest,
    LoginRequest,
    PasswordConfirmation,
    SetupRequest,
    TotpChallenge,
    TotpCode,
    TotpDisableRequest,
    TotpLoginRequest,
    UserPreferencesUpdate,
    UserPublic,
)
from app.services import opds_devices, totp, turnstile
from app.services.kindle import validate_email_address
from app.services.oauth import revoke_user_tokens

router = APIRouter(prefix="/api", tags=["auth"])


@router.get("/auth/setup-status")
async def setup_status(request: Request, db: AsyncSession = Depends(get_db)) -> dict:
    count = await db.scalar(select(func.count(User.id)))
    return {
        "needs_setup": (count or 0) == 0,
        "captcha_site_key": turnstile.site_key_for(request),
    }


@router.post("/auth/setup", response_model=UserPublic, status_code=status.HTTP_201_CREATED)
async def setup_first_admin(
    payload: SetupRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> User:
    count = await db.scalar(select(func.count(User.id)))
    if (count or 0) > 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="La configuración inicial ya fue completada",
        )

    user = User(
        username=payload.username.strip().lower(),
        display_name=payload.display_name.strip(),
        password_hash=await hash_password(payload.password),
        role="admin",
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)

    set_session_cookie(response, request, create_access_token(user))
    return user


@router.post("/auth/login", response_model=UserPublic | TotpChallenge)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> User | TotpChallenge:
    if not await turnstile.passes(request, payload.captcha_token):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Completa la verificación anti-bots e intenta de nuevo",
        )
    user = await authenticate(db, payload.username, payload.password, request)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Usuario o contraseña incorrectos",
        )
    if user.totp_enabled:
        return TotpChallenge(challenge=create_totp_challenge(user))
    set_session_cookie(response, request, create_access_token(user))
    return user


@router.post("/auth/login/totp", response_model=UserPublic)
async def login_totp(
    payload: TotpLoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> User:
    """Second step for accounts with a second factor: a TOTP code or a recovery code."""
    user = await challenge_user(db, payload.challenge)
    if user is None or not user.totp_enabled:
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="El inicio de sesión venció; ingresa tu contraseña otra vez",
        )
    # Per account: reaching this step already takes the password.
    key = f"totp:{user.id}"
    require_attempt(key)
    if not await totp.consume_code(db, user, payload.code):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Código incorrecto o ya usado"
        )
    await db.commit()
    rate_limiter.forget(key)
    set_session_cookie(response, request, create_access_token(user))
    return user


@router.post("/auth/logout")
async def logout(response: Response) -> dict[str, bool]:
    clear_session_cookie(response)
    return {"ok": True}


@router.get("/auth/me", response_model=UserPublic)
async def get_me(current_user: User = Depends(get_current_user)) -> User:
    return current_user


@router.patch("/auth/me", response_model=UserPublic)
async def update_me(
    payload: UserPreferencesUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> User:
    if "kindle_email" in payload.model_fields_set:
        raw = (payload.kindle_email or "").strip()
        if not raw:
            current_user.kindle_email = None
        else:
            try:
                current_user.kindle_email = validate_email_address(raw)
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="El correo de Kindle no es válido",
                ) from exc
    await db.commit()
    await db.refresh(current_user)
    return current_user


@router.post("/auth/change-password")
async def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    """Also closes the other sessions and disconnects MCP assistants and OPDS devices."""
    await confirm_password(current_user, payload.current_password)
    current_user.password_hash = await hash_password(payload.new_password)
    end_sessions(current_user)
    await revoke_user_tokens(db, current_user.id)
    await opds_devices.revoke_all(db, current_user.id)
    await db.commit()
    set_session_cookie(response, request, create_access_token(current_user))
    return {"ok": True}


@router.post("/auth/logout-all")
async def logout_all(
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    """Close the user's sessions on every other device; this one stays."""
    end_sessions(current_user)
    await db.commit()
    set_session_cookie(response, request, create_access_token(current_user))
    return {"ok": True}


@router.post("/auth/totp/setup")
async def totp_setup(
    payload: PasswordConfirmation,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Create a secret that takes effect once a code generated from it is confirmed."""
    if current_user.totp_enabled:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "El segundo factor ya está activo")
    await confirm_password(current_user, payload.password)
    secret = totp.new_secret()
    current_user.totp_secret = secret
    current_user.totp_last_step = 0
    await db.commit()
    return {
        "secret": secret,
        "uri": totp.provisioning_uri(secret, current_user.username, settings.app_name),
    }


@router.post("/auth/totp/enable")
async def totp_enable(
    payload: TotpCode,
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, list[str]]:
    if current_user.totp_enabled:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "El segundo factor ya está activo")
    key = f"totp:{current_user.id}"
    require_attempt(key)
    if not await totp.consume_code(db, current_user, payload.code):
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "Código incorrecto. Revisa que la hora del teléfono sea automática",
        )
    current_user.totp_enabled = True
    codes = await totp.replace_recovery_codes(db, current_user.id)
    end_sessions(current_user)
    await db.commit()
    rate_limiter.forget(key)
    set_session_cookie(response, request, create_access_token(current_user))
    return {"recovery_codes": codes}


@router.post("/auth/totp/disable")
async def totp_disable(
    payload: TotpDisableRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    if not current_user.totp_enabled:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "El segundo factor no está activo")
    await confirm_password(current_user, payload.password)
    key = f"totp:{current_user.id}"
    require_attempt(key)
    if not await totp.consume_code(db, current_user, payload.code):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Código incorrecto o ya usado")
    await totp.disable(db, current_user)
    end_sessions(current_user)
    await db.commit()
    rate_limiter.forget(key)
    set_session_cookie(response, request, create_access_token(current_user))
    return {"ok": True}


@router.get("/users", response_model=list[UserPublic])
async def list_users(
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> list[User]:
    result = await db.execute(select(User).order_by(User.created_at.asc()))
    return list(result.scalars().all())


@router.post("/users", response_model=UserPublic, status_code=status.HTTP_201_CREATED)
async def create_user(
    payload: CreateUserRequest,
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> User:
    username = payload.username.strip().lower()
    existing = await db.scalar(select(User).where(User.username == username))
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="El nombre de usuario ya existe",
        )
    user = User(
        username=username,
        display_name=payload.display_name.strip(),
        password_hash=await hash_password(payload.password),
        role=payload.role,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return user


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user(
    user_id: int,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> None:
    if user_id == admin.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No puedes eliminar tu propio usuario administrador",
        )
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado")
    await db.delete(user)
    await db.commit()
