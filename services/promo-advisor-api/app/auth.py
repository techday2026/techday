"""Single shared-password login.

The password comes from env `APP_PASSWORD`. A successful login sets an HttpOnly cookie holding
`<expiry>.<hmac>` signed with `SESSION_SECRET` (random per process when unset, so a restart logs
everyone out). Protected routes depend on `require_session`.
"""

import asyncio
import hashlib
import hmac
import os
import secrets
import time
from dataclasses import dataclass

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

COOKIE_NAME = "pa_session"
COOKIE_PATH = "/api"
SESSION_TTL_SECONDS = 12 * 60 * 60
# Each failed attempt holds the lock this long, so guesses are capped at about one per second
# across all clients (client IPs are not trustworthy behind the CapRover + nginx proxies).
FAILED_LOGIN_DELAY_SECONDS = 1.0


@dataclass(frozen=True)
class AuthSettings:
    password: str
    secret: bytes
    cookie_secure: bool


def load_auth_settings() -> AuthSettings:
    password = os.environ.get("APP_PASSWORD", "")
    if not password:
        raise RuntimeError("APP_PASSWORD is required")
    secret = os.environ.get("SESSION_SECRET", "")
    if secret and len(secret) < 32:
        raise RuntimeError("SESSION_SECRET must be at least 32 characters")
    return AuthSettings(
        password=password,
        secret=secret.encode() if secret else secrets.token_bytes(32),
        cookie_secure=os.environ.get("COOKIE_SECURE", "true").lower() != "false",
    )


def _sign(secret: bytes, payload: str) -> str:
    return hmac.new(secret, payload.encode(), hashlib.sha256).hexdigest()


def issue_token(settings: AuthSettings, now: float | None = None) -> str:
    expires = int((now if now is not None else time.time()) + SESSION_TTL_SECONDS)
    return f"{expires}.{_sign(settings.secret, str(expires))}"


def token_is_valid(settings: AuthSettings, token: str, now: float | None = None) -> bool:
    expires, _, signature = token.partition(".")
    if not expires.isdigit() or not signature:
        return False
    if not hmac.compare_digest(signature, _sign(settings.secret, expires)):
        return False
    return int(expires) > (now if now is not None else time.time())


def require_session(request: Request) -> None:
    token = request.cookies.get(COOKIE_NAME, "")
    if not token_is_valid(request.app.state.auth, token):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="not authenticated")


class LoginRequest(BaseModel):
    password: str = Field(min_length=1, max_length=256)


class SessionResponse(BaseModel):
    authenticated: bool


router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


@router.post("/login", response_model=SessionResponse)
async def login(body: LoginRequest, request: Request, response: Response) -> SessionResponse:
    settings: AuthSettings = request.app.state.auth
    async with request.app.state.login_lock:
        if not hmac.compare_digest(body.password.encode(), settings.password.encode()):
            await asyncio.sleep(FAILED_LOGIN_DELAY_SECONDS)
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="invalid password")
    response.set_cookie(
        COOKIE_NAME,
        issue_token(settings),
        max_age=SESSION_TTL_SECONDS,
        path=COOKIE_PATH,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
    )
    return SessionResponse(authenticated=True)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, response: Response) -> None:
    settings: AuthSettings = request.app.state.auth
    response.delete_cookie(
        COOKIE_NAME,
        path=COOKIE_PATH,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
    )


@router.get("/session", response_model=SessionResponse, dependencies=[Depends(require_session)])
def session() -> SessionResponse:
    return SessionResponse(authenticated=True)
