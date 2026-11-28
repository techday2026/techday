import asyncio
import json
import logging
import os
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, status
from fastapi.responses import PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field

from app import kit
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
from app.tools import TargetInput, ToolError, ToolRunner

SERVICE_NAME = "promo-advisor-api"
log = logging.getLogger(__name__)


class MessageRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class DecisionRequest(BaseModel):
    note: str | None = Field(default=None, max_length=1000)


class CodeLabel(BaseModel):
    code: str
    label: str


class CatalogMerchant(BaseModel):
    merchant_id: str
    merchant_name: str
    industry: str
    scale: str
    region: str
    has_customers: bool


class CatalogResponse(BaseModel):
    industries: list[CodeLabel]
    scales: list[str]
    objectives: list[CodeLabel]
    districts: dict[str, list[str]]
    age_groups: list[str]
    merchants: list[CatalogMerchant]


class DataTableInfo(BaseModel):
    name: str
    rows: int


class DataInfoResponse(BaseModel):
    source: str
    tables: list[DataTableInfo]


class DataTableResponse(BaseModel):
    name: str
    columns: list[str]
    rows: list[list[str]]
    total: int
    matched: int


class TranscriptTool(BaseModel):
    id: str
    name: str
    input: Any = None
    ok: bool | None = None
    summary: str | None = None
    error: str | None = None
    duration_ms: int | None = None


class TranscriptEntry(BaseModel):
    role: str
    text: str = ""
    trace: list[TranscriptTool] = []
    error: str | None = None


class ConversationResponse(BaseModel):
    id: str
    state: dict[str, Any]
    transcript: list[TranscriptEntry] = []


class ConversationSummary(BaseModel):
    id: str
    title: str
    created_at: str
    updated_at: str
    entries: int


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

    @protected.get("/catalog", response_model=CatalogResponse)
    def get_catalog() -> CatalogResponse:
        # Form choices from the kit (mock merchants are simulated data, not real merchants).
        return CatalogResponse.model_validate(kit.catalog())

    # Read-only viewer over the kit's CSVs (team mock data, the same files the tools read).
    def table_or_404(name: str) -> tuple[list[str], list[list[str]]]:
        if name not in kit.data_tables():
            raise HTTPException(status.HTTP_404_NOT_FOUND, "table not found")
        return kit.read_table(name)

    @protected.get("/data", response_model=DataInfoResponse)
    def data_info() -> DataInfoResponse:
        return DataInfoResponse(
            source="team_csv",
            tables=[
                DataTableInfo(name=n, rows=len(kit.read_table(n)[1])) for n in kit.data_tables()
            ],
        )

    @protected.get("/data/{name}", response_model=DataTableResponse)
    def data_table(
        name: str,
        q: str = Query(default="", max_length=100),
        limit: int = Query(default=200, ge=1, le=500),
    ) -> DataTableResponse:
        columns, rows = table_or_404(name)
        needle = q.strip().lower()
        matched = [r for r in rows if any(needle in v.lower() for v in r)] if needle else rows
        return DataTableResponse(
            name=name, columns=columns, rows=matched[:limit], total=len(rows), matched=len(matched)
        )

    @protected.get("/data/{name}/csv", response_class=PlainTextResponse)
    def data_csv(name: str) -> PlainTextResponse:
        table_or_404(name)
        return PlainTextResponse(
            kit.data_tables()[name].read_text("utf-8"), media_type="text/csv; charset=utf-8"
        )

    @protected.post("/conversations", response_model=ConversationResponse, status_code=201)
    def create_conversation() -> ConversationResponse:
        cid = store.create_conversation(agent.config.provider)
        return ConversationResponse(id=cid, state=public_state(store, {}))

    @protected.get("/conversations", response_model=list[ConversationSummary])
    def list_conversations(
        limit: int = Query(default=30, ge=1, le=100),
    ) -> list[ConversationSummary]:
        return [ConversationSummary(**c) for c in store.list_conversations(limit)]

    @protected.get("/conversations/{cid}", response_model=ConversationResponse)
    def get_conversation(cid: str) -> ConversationResponse:
        loaded = store.load_conversation(cid)
        if loaded is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "conversation not found")
        return ConversationResponse(
            id=cid,
            state=public_state(store, loaded[1]),
            transcript=store.load_transcript(cid) or [],
        )

    @protected.delete("/conversations/{cid}", status_code=204)
    def delete_conversation(cid: str) -> None:
        if agent.lock_for(cid).locked():
            raise HTTPException(status.HTTP_409_CONFLICT, "conversation is busy")
        if not store.delete_conversation(cid):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "conversation not found")

    @protected.post("/conversations/{cid}/target/preview")
    def preview_target(cid: str, body: TargetInput) -> dict[str, Any]:
        """Live audience counts for other filters; calls the kit directly, no LLM, saves nothing."""
        loaded = store.load_conversation(cid)
        if loaded is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "conversation not found")
        try:
            return ToolRunner(store, cid, loaded[1]).preview_target(body.model_dump())
        except ToolError as e:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e)) from None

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
            draft = store.decide_draft(draft_id, decision, note)
            label = "Duyệt" if decision == DRAFT_APPROVED else "Từ chối"
            store.append_transcript(
                draft["conversation_id"], [{"role": "user", "text": f"{label} {draft_id}"}]
            )
            return draft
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
