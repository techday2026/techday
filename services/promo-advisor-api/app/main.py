import asyncio
import json
import logging
import os
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, FastAPI, HTTPException, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.agent import Agent, public_state
from app.auth import load_auth_settings, require_session
from app.auth import router as auth_router
from app.store import (
    DRAFT_APPROVED,
    DRAFT_REJECTED,
    DraftAlreadyDecided,
    DraftNotFound,
    Store,
)

SERVICE_NAME = "promo-advisor-api"
log = logging.getLogger(__name__)


class MessageRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class DecisionRequest(BaseModel):
    note: str | None = Field(default=None, max_length=1000)


class ConversationResponse(BaseModel):
    id: str
    state: dict[str, Any]


def create_app(store: Store | None = None, agent: Agent | None = None) -> FastAPI:
    app = FastAPI(title=SERVICE_NAME)
    # Fails fast at startup when APP_PASSWORD is missing.
    app.state.auth = load_auth_settings()
    app.state.login_lock = asyncio.Lock()
    store = store or Store(Path(os.environ.get("DATA_DIR", "data")) / "promo_advisor.db")
    agent = agent or Agent(store)

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(auth_router)

    # Every route on this router requires a logged-in session.
    protected = APIRouter(prefix="/api/v1", dependencies=[Depends(require_session)])

    @protected.get("/ping")
    def ping() -> dict[str, str]:
        return {"message": "pong", "service": SERVICE_NAME}

    @protected.post("/conversations", response_model=ConversationResponse, status_code=201)
    def create_conversation() -> ConversationResponse:
        cid = store.create_conversation()
        return ConversationResponse(id=cid, state=public_state(store, {}))

    @protected.get("/conversations/{cid}", response_model=ConversationResponse)
    def get_conversation(cid: str) -> ConversationResponse:
        loaded = store.load_conversation(cid)
        if loaded is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "conversation not found")
        return ConversationResponse(id=cid, state=public_state(store, loaded[1]))

    @protected.post("/conversations/{cid}/messages")
    def post_message(cid: str, body: MessageRequest) -> StreamingResponse:
        if store.load_conversation(cid) is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "conversation not found")

        def ndjson() -> Iterator[str]:
            try:
                for event in agent.run_turn(cid, body.text):
                    yield json.dumps(event, ensure_ascii=False) + "\n"
            except Exception:
                # The response is already streaming: end it cleanly instead of cutting the connection.
                log.exception("chat turn failed for conversation %s", cid)
                for event in (
                    {"type": "error", "message": "Lỗi máy chủ, thử lại."},
                    {"type": "done"},
                ):
                    yield json.dumps(event, ensure_ascii=False) + "\n"

        return StreamingResponse(
            ndjson(),
            media_type="application/x-ndjson",
            # Both nginx layers (CapRover + web) must pass events through as they arrive.
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @protected.get("/drafts/{draft_id}")
    def get_draft(draft_id: str) -> dict[str, Any]:
        try:
            return store.get_draft(draft_id)
        except DraftNotFound:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "draft not found") from None

    def decide(draft_id: str, decision: str, note: str | None) -> dict[str, Any]:
        # Human-only: these endpoints are not exposed to the agent as tools.
        try:
            return store.decide_draft(draft_id, decision, note)
        except DraftNotFound:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "draft not found") from None
        except DraftAlreadyDecided:
            raise HTTPException(status.HTTP_409_CONFLICT, "draft already decided") from None

    @protected.post("/drafts/{draft_id}/approve")
    def approve_draft(draft_id: str, body: DecisionRequest) -> dict[str, Any]:
        return decide(draft_id, DRAFT_APPROVED, body.note)

    @protected.post("/drafts/{draft_id}/reject")
    def reject_draft(draft_id: str, body: DecisionRequest) -> dict[str, Any]:
        return decide(draft_id, DRAFT_REJECTED, body.note)

    app.include_router(protected)
    return app


app = create_app()
