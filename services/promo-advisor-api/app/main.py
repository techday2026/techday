import asyncio

from fastapi import APIRouter, Depends, FastAPI

from app.auth import load_auth_settings, require_session
from app.auth import router as auth_router

SERVICE_NAME = "promo-advisor-api"


def create_app() -> FastAPI:
    app = FastAPI(title=SERVICE_NAME)
    # Fails fast at startup when APP_PASSWORD is missing.
    app.state.auth = load_auth_settings()
    app.state.login_lock = asyncio.Lock()

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(auth_router)

    # Every route on this router requires a logged-in session.
    protected = APIRouter(prefix="/api/v1", dependencies=[Depends(require_session)])

    @protected.get("/ping")
    def ping() -> dict[str, str]:
        return {"message": "pong", "service": SERVICE_NAME}

    app.include_router(protected)
    return app


app = create_app()
