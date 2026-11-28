import asyncio
import json
import logging
from collections.abc import Iterator
from typing import Any, Literal

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.responses import PlainTextResponse, StreamingResponse
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictFloat,
    StrictInt,
    model_validator,
)

from app import campaign, kit, kitdata, knowledge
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
MAX_IMPORT_BYTES = 20 * 1024 * 1024
log = logging.getLogger(__name__)


class MessageRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class DecisionRequest(BaseModel):
    note: str | None = Field(default=None, max_length=1000)


class CodeLabel(BaseModel):
    code: str
    label: str


class ObjectiveOption(CodeLabel):
    include_buckets: list[str] = []
    exclude_buckets: list[str] = []


class ConfigChange(BaseModel):
    path: str = Field(min_length=3, max_length=200)
    # null resets the field to the kit default
    value: StrictBool | StrictInt | StrictFloat | None


class ConfigUpdateRequest(BaseModel):
    changes: list[ConfigChange] = Field(min_length=1, max_length=200)


class CampaignActionRequest(BaseModel):
    action: str = Field(min_length=1, max_length=40)
    day: int = Field(ge=1, le=90)
    # which campaign of the conversation (an approved draft); default: the current one
    draft_id: str | None = Field(default=None, max_length=40)


class CampaignUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    draft_id: str | None = Field(default=None, max_length=40)
    day: int = Field(ge=1, le=90)
    scenario: Literal["slow", "ontrack", "fast", "flat"] | None = None
    share_transactions: StrictBool | None = None
    week: int | None = Field(default=None, ge=1, le=13)
    revenue_vnd: float | None = Field(default=None, ge=0, le=10_000_000_000_000)
    advance: StrictBool = False

    @model_validator(mode="after")
    def paired_revenue(self) -> CampaignUpdateRequest:
        if (self.week is None) != (self.revenue_vnd is None):
            raise ValueError("week và revenue_vnd phải đi cùng nhau")
        return self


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
    objectives: list[ObjectiveOption]
    districts: dict[str, list[str]]
    age_groups: list[str]
    merchants: list[CatalogMerchant]
    ui: dict[str, Any]


class DataTableInfo(BaseModel):
    name: str
    rows: int
    columns: list[str] = []
    loaded_at: str | None = None
    source: str | None = None  # "kit" (the DA kit's CSV) or "import"
    used_by: list[str] = []  # tools / screens that read this table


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
    # Postgres at DATABASE_URL (required); migrations run here; fails fast when the DB is unreachable.
    store = store or Store.from_env()
    log.info("storage: postgres · migrations applied now: %s", store.applied or "none")
    # The kit's data tables, loaded from the kit's CSV the first time.
    if loaded := kitdata.ensure_loaded():
        log.info("kit data: loaded %s from the kit", ", ".join(loaded))
    # Drafts approved before campaigns existed get their campaign now (idempotent).
    if added := campaign.backfill(store):
        log.info("campaigns: started %d for previously approved drafts", added)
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
        knowledge.ensure_current(store)
        # Form choices from the kit (mock merchants are simulated data, not real merchants).
        return CatalogResponse.model_validate(kit.catalog())

    @protected.get("/config")
    def get_config() -> dict[str, Any]:
        # Agent rules: kit knowledge/*.yaml defaults + overrides saved from the Cấu hình page.
        return knowledge.view(store)

    @protected.put("/config")
    def update_config(body: ConfigUpdateRequest) -> dict[str, Any]:
        try:
            changed = knowledge.apply_changes(store, [(c.path, c.value) for c in body.changes])
        except knowledge.ConfigError as e:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e)) from None
        log.info("config: %d field(s) changed", len(changed))
        return {**knowledge.view(store), "changed": changed}

    # Read-only viewer over the kit's CSVs (team mock data, the same files the tools read).
    def table_or_404(name: str) -> tuple[list[str], list[list[str]]]:
        if name not in kit.data_tables():
            raise HTTPException(status.HTTP_404_NOT_FOUND, "table not found")
        return kit.read_table(name)

    @protected.get("/data", response_model=DataInfoResponse)
    def data_info() -> DataInfoResponse:
        # The kit's data, stored in Postgres (kit_* tables): the same rows the tools read.
        return DataInfoResponse(
            source="postgres",
            tables=[DataTableInfo(**t) for t in kitdata.info()],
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
        return PlainTextResponse(kitdata.csv_text(name), media_type="text/csv; charset=utf-8")

    @protected.post("/data/{name}/import", response_model=DataInfoResponse)
    async def data_import(name: str, request: Request) -> DataInfoResponse:
        # Human-only: replaces a dataset with an uploaded CSV (same columns), in one transaction.
        if name not in kit.data_tables():
            raise HTTPException(status.HTTP_404_NOT_FOUND, "table not found")
        body = await request.body()
        if len(body) > MAX_IMPORT_BYTES:
            raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "file quá lớn (tối đa 20 MB)")
        try:
            text = body.decode("utf-8")
        except UnicodeDecodeError:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, "file phải là CSV mã hoá UTF-8"
            ) from None
        try:
            n = await asyncio.to_thread(kitdata.import_csv, name, text)
        except kitdata.DataError as e:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e)) from None
        log.info("data: imported %d rows into %s", n, name)
        return await asyncio.to_thread(data_info)

    @protected.post("/data/{name}/reset", response_model=DataInfoResponse)
    def data_reset(name: str) -> DataInfoResponse:
        if name not in kit.data_tables():
            raise HTTPException(status.HTTP_404_NOT_FOUND, "table not found")
        kitdata.reset(name)
        log.info("data: %s reset to the kit's file", name)
        return data_info()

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

    def state_or_404(cid: str) -> dict[str, Any]:
        loaded = store.load_conversation(cid)
        if loaded is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "conversation not found")
        return loaded[1]

    @protected.get("/conversations/{cid}/campaign")
    def get_campaign(
        cid: str,
        day: int | None = Query(default=None, ge=1, le=90),
        draft_id: str | None = Query(default=None, max_length=40),
    ) -> dict[str, Any]:
        state = state_or_404(cid)
        knowledge.ensure_current(store)
        try:
            return campaign.view(state, day, draft_id)
        except campaign.CampaignError as e:
            raise HTTPException(status.HTTP_404_NOT_FOUND, str(e)) from None
        except kit.KitError as e:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e)) from None

    @protected.post("/conversations/{cid}/campaign/actions")
    def campaign_action(cid: str, body: CampaignActionRequest) -> dict[str, Any]:
        # Human-only (update_campaign): the agent only suggests and estimates.
        lock = agent.lock_for(cid)
        if not lock.acquire(blocking=False):
            raise HTTPException(status.HTTP_409_CONFLICT, "conversation is busy")
        try:
            state = state_or_404(cid)
            knowledge.ensure_current(store)
            try:
                entry = campaign.act(state, body.action, body.day, body.draft_id)
            except campaign.CampaignError as e:
                raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from None
            except kit.KitError as e:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e)) from None
            store.save_state(cid, state)
            store.append_transcript(cid, [{"role": "user", "text": f"Áp dụng: {entry['label']}"}])
            return {**campaign.view(state, body.day, body.draft_id), "entry": entry}
        finally:
            lock.release()

    @protected.patch("/conversations/{cid}/campaign")
    def update_campaign(cid: str, body: CampaignUpdateRequest) -> dict[str, Any]:
        lock = agent.lock_for(cid)
        if not lock.acquire(blocking=False):
            raise HTTPException(status.HTTP_409_CONFLICT, "conversation is busy")
        try:
            state = state_or_404(cid)
            knowledge.ensure_current(store)
            try:
                result = campaign.update(state, body.model_dump(exclude_none=True))
            except campaign.CampaignError as e:
                raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from None
            except kit.KitError as e:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e)) from None
            store.save_state(cid, state)
            return result
        finally:
            lock.release()

    @protected.get("/campaigns")
    def list_campaigns(
        status_filter: str | None = Query(
            default=None,
            alias="status",
            pattern="^(running|paused|ended|pending_approval|rejected)$",
        ),
    ) -> list[dict[str, Any]]:
        # One row per draft: approved ones are campaigns, the rest are drafts awaiting (or refused)
        # approval. A deleted conversation's drafts stay listed as unavailable.
        rows = [campaign.summary(d, conv) for d, conv in store.drafts_with_conversations()]
        return [r for r in rows if not status_filter or r["status"] == status_filter]

    @protected.get("/drafts/{draft_id}")
    def get_draft(draft_id: str) -> dict[str, Any]:
        try:
            return store.get_draft(draft_id)
        except DraftNotFound:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "draft not found") from None

    def decide(draft_id: str, decision: str, note: str | None) -> dict[str, Any]:
        # Human-only: these endpoints are not exposed to the agent as tools.
        try:
            cid = store.get_draft(draft_id)["conversation_id"]
        except DraftNotFound:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "draft not found") from None
        lock = agent.lock_for(cid)
        if not lock.acquire(blocking=False):
            raise HTTPException(status.HTTP_409_CONFLICT, "conversation is busy")
        try:
            draft = store.decide_draft(draft_id, decision, note)
            label = "Duyệt" if decision == DRAFT_APPROVED else "Từ chối"
            store.append_transcript(cid, [{"role": "user", "text": f"{label} {draft_id}"}])
            loaded = store.load_conversation(cid)
            if decision == DRAFT_APPROVED and loaded is not None:
                # An approved draft starts the (simulated) campaign.
                campaign.start(loaded[1], draft_id, payload=draft["payload"])
                store.save_state(cid, loaded[1])
            return draft
        except DraftNotFound:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "draft not found") from None
        except DraftAlreadyDecided:
            raise HTTPException(status.HTTP_409_CONFLICT, "draft already decided") from None
        finally:
            lock.release()

    @protected.post("/drafts/{draft_id}/edit", response_model=ConversationResponse, status_code=201)
    def edit_draft(draft_id: str) -> ConversationResponse:
        """A new conversation that starts from this draft's plan, to change it with the agent."""
        try:
            draft = store.get_draft(draft_id)
        except DraftNotFound:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "draft not found") from None
        src = store.conversation_meta(draft["conversation_id"])
        if src is None or not src["state"].get("plan"):
            raise HTTPException(
                status.HTTP_409_CONFLICT, "phiên gốc của bản nháp không còn kế hoạch để chỉnh"
            )
        cid = store.create_conversation(agent.config.provider)
        state = campaign.fork_state(src["state"], draft_id)
        store.save_conversation(cid, [], state)
        store.set_title(cid, f"Chỉnh {draft_id} · {src['title']}")
        return ConversationResponse(id=cid, state=public_state(store, state))

    @protected.post("/drafts/{draft_id}/approve")
    def approve_draft(draft_id: str, body: DecisionRequest) -> dict[str, Any]:
        return decide(draft_id, DRAFT_APPROVED, body.note)

    @protected.post("/drafts/{draft_id}/reject")
    def reject_draft(draft_id: str, body: DecisionRequest) -> dict[str, Any]:
        return decide(draft_id, DRAFT_REJECTED, body.note)

    app.include_router(protected)
    return app


app = create_app()
