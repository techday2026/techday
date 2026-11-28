"""Agent loop and HTTP endpoints, with a scripted fake in place of the Claude API."""

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app import auth
from app.agent import Agent, AgentConfig
from app.main import create_app
from app.store import Store
from tests.conftest import make_store

CONFIRMED = {
    "industry": "fnb_restaurant",
    "industry_confirmed": True,
    "scale": "micro",
    "objective": "increase_aov",
    "budget": 10_000_000,
    "days": 14,
    "aov": 35_000,
    "margin_pct": 0.5,
}


class Block(SimpleNamespace):
    def to_dict(self, mode: str = "python") -> dict[str, Any]:
        return dict(vars(self))


def text(t: str) -> Block:
    return Block(type="text", text=t)


def tool(i: str, name: str, args: dict[str, Any]) -> Block:
    return Block(type="tool_use", id=i, name=name, input=args)


class FakeStream:
    def __init__(self, blocks: list[Block], stop_reason: str) -> None:
        self.message = SimpleNamespace(content=blocks, stop_reason=stop_reason)

    def __enter__(self) -> FakeStream:
        return self

    def __exit__(self, *exc: object) -> None:
        return None

    def __iter__(self):
        for b in self.message.content:
            if b.type == "text":
                yield SimpleNamespace(type="text", text=b.text)

    def get_final_message(self) -> SimpleNamespace:
        return self.message


class FakeClient:
    def __init__(self, turns: list[tuple[list[Block], str]]) -> None:
        self.turns = list(turns)
        self.requests: list[dict[str, Any]] = []
        self.beta = SimpleNamespace(messages=SimpleNamespace(stream=self._stream))

    def _stream(self, **params: Any) -> FakeStream:
        self.requests.append(json.loads(json.dumps(params, ensure_ascii=False)))
        blocks, stop = self.turns.pop(0)
        return FakeStream(blocks, stop)


CONFIG = AgentConfig(model="claude-opus-5-5", effort="medium", use_fallbacks=True)


@pytest.fixture
def store(tmp_path: Path) -> Store:
    return make_store(tmp_path)


def run(agent: Agent, cid: str, msg: str) -> list[dict[str, Any]]:
    return list(agent.run_turn(cid, msg))


def test_turn_runs_tools_streams_text_and_saves_history(store: Store) -> None:
    client = FakeClient(
        [
            ([text("Mình tính plan."), tool("t1", "design_plan", CONFIRMED)], "tool_use"),
            ([tool("t2", "suggest_target", {"location": "Hồ Chí Minh|Quận 1"})], "tool_use"),
            ([text("Plan v1 xong. **Bạn quyết:** chọn tệp.")], "end_turn"),
        ]
    )
    agent = Agent(store, client=client, config=CONFIG)
    cid = store.create_conversation()
    events = run(agent, cid, "Tiệm bánh mì Q1 ...")

    types = [e["type"] for e in events]
    assert types[-1] == "done" and "error" not in types
    ends = [e for e in events if e["type"] == "tool_end"]
    assert [e["name"] for e in ends] == ["design_plan", "suggest_target"]
    assert all(e["ok"] for e in ends)
    assert "1.532 lượt" in ends[0]["summary"]
    assert "".join(e["text"] for e in events if e["type"] == "text").startswith("Mình tính plan.")
    final_state = [e for e in events if e["type"] == "state"][-1]["state"]
    assert final_state["plan_version"] == 1 and final_state["target"] is not None

    req = client.requests[0]
    assert req["model"] == "claude-opus-5-5"
    assert req["fallbacks"] == "default" and req["betas"] == ["server-side-fallback-2026-07-01"]
    assert req["system"][0]["cache_control"] == {"type": "ephemeral"}
    assert "Promo Advisor" in req["system"][0]["text"]
    assert {t["name"] for t in req["tools"]} >= {"design_plan", "create_campaign_draft"}

    history, _ = store.load_conversation(cid)
    assert [m["role"] for m in history] == [
        "user",
        "assistant",
        "user",
        "assistant",
        "user",
        "assistant",
    ]
    assert history[2]["content"][0]["tool_use_id"] == "t1"


def test_tool_error_goes_back_to_model(store: Store) -> None:
    client = FakeClient(
        [
            ([tool("t1", "suggest_target", {})], "tool_use"),
            ([text("Cần plan trước.")], "end_turn"),
        ]
    )
    agent = Agent(store, client=client, config=CONFIG)
    cid = store.create_conversation()
    events = run(agent, cid, "tệp khách?")
    end = next(e for e in events if e["type"] == "tool_end")
    assert end["ok"] is False and "design_plan" in end["error"]
    result = client.requests[1]["messages"][-1]["content"][0]
    assert result["is_error"] is True


def test_refusal_does_not_run_tools_or_save(store: Store) -> None:
    client = FakeClient([([tool("t1", "design_plan", CONFIRMED)], "refusal")])
    agent = Agent(store, client=client, config=CONFIG)
    cid = store.create_conversation()
    events = run(agent, cid, "...")
    assert not [e for e in events if e["type"] == "tool_start"]
    assert any(e["type"] == "error" for e in events)
    assert store.load_conversation(cid)[0] == []


def test_missing_credentials_is_reported_not_raised(store: Store) -> None:
    class NoKey:
        beta = SimpleNamespace(
            messages=SimpleNamespace(
                stream=lambda **_: (_ for _ in ()).throw(
                    TypeError('"Could not resolve authentication method. Expected one of api_key"')
                )
            )
        )

    agent = Agent(store, client=NoKey(), config=CONFIG)
    cid = store.create_conversation()
    events = run(agent, cid, "xin chào")
    assert events[-1] == {"type": "done"}
    assert any("ANTHROPIC_API_KEY" in e.get("message", "") for e in events if e["type"] == "error")


def test_stream_endpoint_always_ends_with_done(
    store: Store, monkeypatch: pytest.MonkeyPatch
) -> None:
    class Boom(Agent):
        def run_turn(self, cid: str, text: str):
            yield {"type": "status", "status": "thinking"}
            raise RuntimeError("boom")

    app = create_app(store=store, agent=Boom(store, client=object(), config=CONFIG))
    client = TestClient(app)
    client.post("/api/v1/auth/login", json={"password": "test-password"})
    cid = client.post("/api/v1/conversations").json()["id"]
    res = client.post(f"/api/v1/conversations/{cid}/messages", json={"text": "x"})
    events = [json.loads(line) for line in res.text.splitlines() if line]
    assert [e["type"] for e in events] == ["status", "error", "done"]


@pytest.fixture
def http(store: Store, monkeypatch: pytest.MonkeyPatch) -> tuple[TestClient, FakeClient]:
    monkeypatch.setattr(auth, "FAILED_LOGIN_DELAY_SECONDS", 0)
    fake = FakeClient(
        [
            ([tool("t1", "design_plan", CONFIRMED)], "tool_use"),
            ([tool("t2", "suggest_target", {"location": "Hồ Chí Minh|Quận 1"})], "tool_use"),
            ([tool("t3", "create_campaign_draft", {"target_set": "recommended"})], "tool_use"),
            ([text("Đã tạo bản nháp, chờ bạn duyệt.")], "end_turn"),
        ]
    )
    app = create_app(store=store, agent=Agent(store, client=fake, config=CONFIG))
    client = TestClient(app)
    return client, fake


def test_endpoints_require_login(http: tuple[TestClient, FakeClient]) -> None:
    client, _ = http
    assert client.post("/api/v1/conversations").status_code == 401
    assert client.post("/api/v1/drafts/DRAFT-X/approve", json={}).status_code == 401


def test_chat_stream_then_human_approves_once(http: tuple[TestClient, FakeClient]) -> None:
    client, _ = http
    client.post("/api/v1/auth/login", json={"password": "test-password"})
    cid = client.post("/api/v1/conversations").json()["id"]

    res = client.post(f"/api/v1/conversations/{cid}/messages", json={"text": "chốt plan"})
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("application/x-ndjson")
    assert res.headers["x-accel-buffering"] == "no"
    events = [json.loads(line) for line in res.text.splitlines() if line]
    draft = [e for e in events if e["type"] == "state"][-1]["state"]["draft"]
    assert draft["status"] == "pending_approval" and draft["created_by"] == "agent"

    approved = client.post(f"/api/v1/drafts/{draft['draft_id']}/approve", json={"note": "ok"})
    assert approved.status_code == 200
    assert approved.json()["status"] == "approved" and approved.json()["decided_by"] == "human"
    again = client.post(f"/api/v1/drafts/{draft['draft_id']}/reject", json={})
    assert again.status_code == 409

    state = client.get(f"/api/v1/conversations/{cid}").json()["state"]
    assert state["draft"]["status"] == "approved"


def test_unknown_conversation_and_draft(http: tuple[TestClient, FakeClient]) -> None:
    client, _ = http
    client.post("/api/v1/auth/login", json={"password": "test-password"})
    assert client.post("/api/v1/conversations/nope/messages", json={"text": "x"}).status_code == 404
    assert client.post("/api/v1/drafts/nope/approve", json={}).status_code == 404
    assert client.post("/api/v1/conversations", json={}).status_code == 201


# --- OpenAI backend (Responses API) ---------------------------------------------------------------
OPENAI_CONFIG = AgentConfig(
    model="gpt-6.1-terra", effort="medium", use_fallbacks=False, provider="openai"
)


class Item(SimpleNamespace):
    def model_dump(self, **_: Any) -> dict[str, Any]:
        return dict(vars(self))


def oa_text(t: str) -> SimpleNamespace:
    return SimpleNamespace(type="response.output_text.delta", delta=t)


def oa_done(*items: Item, status: str = "completed", reason: str | None = None) -> SimpleNamespace:
    details = SimpleNamespace(reason=reason) if reason else None
    response = SimpleNamespace(
        status=status, output=list(items), incomplete_details=details, error=None
    )
    kind = "response.completed" if status == "completed" else f"response.{status}"
    return SimpleNamespace(type=kind, response=response)


def oa_reasoning() -> Item:
    return Item(type="reasoning", id="rs_1", summary=[], encrypted_content="enc")


def oa_message(t: str) -> Item:
    return Item(type="message", role="assistant", content=[{"type": "output_text", "text": t}])


def oa_call(i: str, name: str, args: dict[str, Any] | str) -> Item:
    raw = args if isinstance(args, str) else json.dumps(args, ensure_ascii=False)
    return Item(type="function_call", call_id=i, name=name, arguments=raw)


class FakeOpenAI:
    def __init__(self, turns: list[list[SimpleNamespace]]) -> None:
        self.turns = list(turns)
        self.requests: list[dict[str, Any]] = []
        self.responses = SimpleNamespace(create=self._create)

    def _create(self, **params: Any) -> list[SimpleNamespace]:
        self.requests.append(json.loads(json.dumps(params, ensure_ascii=False)))
        return self.turns.pop(0)


def test_openai_turn_runs_tools_and_saves_history(store: Store) -> None:
    client = FakeOpenAI(
        [
            [
                oa_text("Mình tính plan."),
                oa_done(
                    oa_reasoning(),
                    oa_message("Mình tính plan."),
                    oa_call("c1", "design_plan", CONFIRMED),
                ),
            ],
            [oa_done(oa_call("c2", "suggest_target", {"location": "Hồ Chí Minh|Quận 1"}))],
            [
                oa_text("Plan v1 xong. "),
                oa_text("**Bạn quyết:** chọn tệp."),
                oa_done(oa_message("Plan v1 xong. **Bạn quyết:** chọn tệp.")),
            ],
        ]
    )
    agent = Agent(store, client=client, config=OPENAI_CONFIG)
    cid = store.create_conversation()
    events = run(agent, cid, "Tiệm bánh mì Q1 ...")

    types = [e["type"] for e in events]
    assert types[-1] == "done" and "error" not in types
    ends = [e for e in events if e["type"] == "tool_end"]
    assert [e["name"] for e in ends] == ["design_plan", "suggest_target"]
    assert all(e["ok"] for e in ends)
    assert "1.532 lượt" in ends[0]["summary"]

    req = client.requests[0]
    assert req["model"] == "gpt-6.1-terra" and req["stream"] is True
    assert req["reasoning"] == {"effort": "medium"}
    assert req["store"] is False and req["include"] == ["reasoning.encrypted_content"]
    assert "Promo Advisor" in req["instructions"]
    assert {t["name"] for t in req["tools"]} >= {"design_plan", "create_campaign_draft"}
    assert all("eager_input_streaming" not in t for t in req["tools"])
    # The reasoning item goes back to the model on the next call.
    assert client.requests[1]["input"][1]["type"] == "reasoning"

    history, _ = store.load_conversation(cid)
    kinds = [m.get("type", m.get("role")) for m in history]
    assert kinds == [
        "user",
        "reasoning",
        "message",
        "function_call",
        "function_call_output",
        "function_call",
        "function_call_output",
        "message",
    ]
    assert history[4]["call_id"] == "c1"


def test_openai_bad_tool_arguments_go_back_as_error(store: Store) -> None:
    client = FakeOpenAI(
        [
            [oa_done(oa_call("c1", "suggest_target", '{"loc'))],
            [oa_done(oa_message("Xin lỗi."))],
        ]
    )
    agent = Agent(store, client=client, config=OPENAI_CONFIG)
    cid = store.create_conversation()
    events = run(agent, cid, "tệp khách?")
    end = next(e for e in events if e["type"] == "tool_end")
    assert end["ok"] is False and "JSON" in end["error"]
    result = client.requests[1]["input"][-1]
    assert result["type"] == "function_call_output" and result["output"].startswith("ERROR:")


def test_openai_incomplete_and_failed_are_reported(store: Store) -> None:
    client = FakeOpenAI(
        [
            [
                oa_done(
                    oa_call("c1", "design_plan", "{"),
                    status="incomplete",
                    reason="max_output_tokens",
                )
            ],
            [oa_done(status="failed")],
        ]
    )
    agent = Agent(store, client=client, config=OPENAI_CONFIG)
    cid = store.create_conversation()
    for _ in range(2):
        events = run(agent, cid, "x")
        assert not [e for e in events if e["type"] == "tool_start"]
        assert any(e["type"] == "error" for e in events) and events[-1] == {"type": "done"}
    assert store.load_conversation(cid)[0] == []


def test_openai_missing_key_is_reported(store: Store, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    agent = Agent(store, config=OPENAI_CONFIG)
    cid = store.create_conversation()
    events = run(agent, cid, "xin chào")
    assert events[-1] == {"type": "done"}
    assert any("OPENAI_API_KEY" in e.get("message", "") for e in events if e["type"] == "error")


def test_config_from_env_selects_provider(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.delenv("OPENAI_MODEL", raising=False)
    monkeypatch.delenv("OPENAI_REASONING_EFFORT", raising=False)
    cfg = AgentConfig.from_env()
    assert (cfg.provider, cfg.model, cfg.effort) == ("openai", "gpt-6.1-terra", "medium")
    monkeypatch.delenv("LLM_PROVIDER")
    assert AgentConfig.from_env().provider == "anthropic"
    monkeypatch.setenv("LLM_PROVIDER", "gemini")
    with pytest.raises(RuntimeError):
        AgentConfig.from_env()


# --- OpenAI-compatible Chat Completions (OPENAI_API=chat, e.g. DeepSeek) ------------------------
CHAT_CONFIG = AgentConfig(
    model="deepseek-chat", effort="", use_fallbacks=False, provider="openai", api="chat"
)


def cc_chunk(
    content: str | None = None,
    tool_calls: list[SimpleNamespace] | None = None,
    finish: str | None = None,
    reasoning: str | None = None,
) -> SimpleNamespace:
    delta = SimpleNamespace(
        content=content, refusal=None, tool_calls=tool_calls, reasoning_content=reasoning
    )
    return SimpleNamespace(choices=[SimpleNamespace(delta=delta, finish_reason=finish)])


def cc_call(i: str, name: str, args: dict[str, Any]) -> list[SimpleNamespace]:
    """One tool call streamed in two argument fragments, as the API does."""
    raw = json.dumps(args, ensure_ascii=False)
    half = len(raw) // 2

    def part(arguments: str, **kw: Any) -> SimpleNamespace:
        fn = SimpleNamespace(name=kw.get("name"), arguments=arguments)
        return SimpleNamespace(index=0, id=kw.get("id"), function=fn)

    return [
        cc_chunk(tool_calls=[part(raw[:half], id=i, name=name)]),
        cc_chunk(tool_calls=[part(raw[half:])]),
        cc_chunk(finish="tool_calls"),
    ]


class FakeChat:
    def __init__(self, turns: list[list[SimpleNamespace]]) -> None:
        self.turns = list(turns)
        self.requests: list[dict[str, Any]] = []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    def _create(self, **params: Any) -> list[SimpleNamespace]:
        self.requests.append(json.loads(json.dumps(params, ensure_ascii=False)))
        return self.turns.pop(0)


def test_chat_api_turn_runs_tools_and_keeps_reasoning(store: Store) -> None:
    client = FakeChat(
        [
            [cc_chunk(reasoning="cần plan"), *cc_call("c1", "design_plan", CONFIRMED)],
            [cc_chunk("Plan v1 xong. **Bạn quyết:** chọn tệp.", finish="stop")],
        ]
    )
    agent = Agent(store, client=client, config=CHAT_CONFIG)
    cid = store.create_conversation()
    events = run(agent, cid, "Tiệm bánh mì Q1 ...")

    assert "error" not in [e["type"] for e in events]
    end = next(e for e in events if e["type"] == "tool_end")
    assert end["name"] == "design_plan" and end["ok"] is True

    req = client.requests[0]
    assert req["model"] == "deepseek-chat" and "reasoning_effort" not in req
    assert req["messages"][0]["role"] == "system"
    assert {t["function"]["name"] for t in req["tools"]} >= {"design_plan"}
    # reasoning_content goes back with the assistant tool-call message.
    assistant = client.requests[1]["messages"][2]
    assert assistant["reasoning_content"] == "cần plan"
    assert assistant["tool_calls"][0]["function"]["name"] == "design_plan"

    history, _ = store.load_conversation(cid)
    assert [m["role"] for m in history] == ["user", "assistant", "tool", "assistant"]
    assert history[2]["tool_call_id"] == "c1"


def test_openai_api_env_selects_chat_backend(monkeypatch: pytest.MonkeyPatch, store: Store) -> None:
    from app.llm import OpenAIBackend, OpenAIChatBackend

    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API", "chat")
    cfg = AgentConfig.from_env()
    assert cfg.api == "chat"
    assert type(Agent(store, client=object(), config=cfg).backend) is OpenAIChatBackend
    monkeypatch.delenv("OPENAI_API")
    assert (
        type(Agent(store, client=object(), config=AgentConfig.from_env()).backend) is OpenAIBackend
    )
    monkeypatch.setenv("OPENAI_API", "graphql")
    with pytest.raises(RuntimeError):
        AgentConfig.from_env()


def test_empty_openai_base_url_falls_back_to_default(
    monkeypatch: pytest.MonkeyPatch, store: Store
) -> None:
    monkeypatch.setenv("OPENAI_API_KEY", "test")
    monkeypatch.setenv("OPENAI_BASE_URL", "")
    agent = Agent(store, config=OPENAI_CONFIG)
    assert str(agent.backend.client.base_url).startswith("https://api.openai.com/v1")
    monkeypatch.setenv("OPENAI_BASE_URL", "https://api.deepseek.com")
    agent = Agent(store, config=CHAT_CONFIG)
    assert str(agent.backend.client.base_url).startswith("https://api.deepseek.com")


# --- chat history ------------------------------------------------------------------------------
def test_turn_is_saved_to_the_transcript_and_listed(store: Store) -> None:
    client = FakeClient(
        [
            ([text("Mình tính plan."), tool("t1", "design_plan", CONFIRMED)], "tool_use"),
            ([text("Plan v1 xong.")], "end_turn"),
        ]
    )
    agent = Agent(store, client=client, config=CONFIG)
    cid = store.create_conversation("anthropic")
    run(agent, cid, "[UI] Ưu tiên ROI. Chạy lại design_plan với preference=roi.")

    transcript = store.load_transcript(cid)
    assert [e["role"] for e in transcript] == ["user", "assistant"]
    assert transcript[0]["text"].startswith("[UI] Ưu tiên ROI")
    reply = transcript[1]
    assert reply["text"] == "Mình tính plan.Plan v1 xong."
    assert reply["trace"][0]["name"] == "design_plan" and reply["trace"][0]["ok"] is True
    assert "1.532 lượt" in reply["trace"][0]["summary"]

    store.create_conversation("anthropic")  # empty: not listed
    listed = store.list_conversations()
    assert [c["id"] for c in listed] == [cid]
    assert listed[0]["title"] == "Ưu tiên ROI" and listed[0]["entries"] == 2


def test_failed_turn_is_kept_in_the_transcript_with_its_error(store: Store) -> None:
    client = FakeClient([([tool("t1", "design_plan", CONFIRMED)], "refusal")])
    agent = Agent(store, client=client, config=CONFIG)
    cid = store.create_conversation("anthropic")
    run(
        agent,
        cid,
        "Tiệm bánh mì ở Q1, 1 cửa hàng, muốn tăng giá trị đơn bằng combo bánh mì + nước,"
        " ngân sách 10 triệu, chạy 14 ngày",
    )
    transcript = store.load_transcript(cid)
    assert transcript[1]["error"]
    assert store.load_conversation(cid)[0] == []  # model history still not saved, so a retry works
    assert store.list_conversations()[0]["title"].endswith("…")


def test_conversation_from_another_provider_is_refused(store: Store) -> None:
    agent = Agent(store, client=FakeClient([]), config=CONFIG)
    cid = store.create_conversation("openai")
    events = run(agent, cid, "xin chào")
    assert events[0]["type"] == "error" and "openai" in events[0]["message"]
    assert store.load_transcript(cid) == []


def test_migrations_upgrade_an_old_database_and_run_once() -> None:
    import psycopg

    from app.store import migration_files
    from tests.conftest import TEST_URL, make_store, reset_db

    # a database from before migrations: conversations without the later columns
    reset_db()
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        conn.execute(
            "CREATE TABLE conversations (id TEXT PRIMARY KEY, created_at TEXT NOT NULL,"
            " messages JSONB NOT NULL, state JSONB NOT NULL)"
        )
        conn.execute(
            "INSERT INTO conversations VALUES ('old', '2026-11-27T00:00:00+00:00', '[]', '{}')"
        )
    store = Store(TEST_URL)
    try:
        assert store.applied == [v for v, _ in migration_files()]
        assert store.load_transcript("old") == []
        store.append_transcript("old", [{"role": "user", "text": "hi"}])
        assert store.list_conversations()[0]["id"] == "old"
        assert store.migrate() == []  # recorded in schema_migrations: nothing runs twice
    finally:
        store.close()
    assert make_store().applied  # a fresh database gets every migration


def test_history_endpoints_and_draft_decision_note(http: tuple[TestClient, FakeClient]) -> None:
    client, _ = http
    client.post("/api/v1/auth/login", json={"password": "test-password"})
    assert client.get("/api/v1/conversations").json() == []
    cid = client.post("/api/v1/conversations").json()["id"]
    res = client.post(f"/api/v1/conversations/{cid}/messages", json={"text": "chốt plan"})
    draft = [json.loads(x) for x in res.text.splitlines() if x][-2]["state"]["draft"]
    client.post(f"/api/v1/drafts/{draft['draft_id']}/approve", json={})

    listed = client.get("/api/v1/conversations").json()
    assert listed[0]["id"] == cid and listed[0]["title"] == "chốt plan"
    conv = client.get(f"/api/v1/conversations/{cid}").json()
    roles = [e["role"] for e in conv["transcript"]]
    assert roles == ["user", "assistant", "user"]
    assert [t["name"] for t in conv["transcript"][1]["trace"]] == [
        "design_plan",
        "suggest_target",
        "create_campaign_draft",
    ]
    assert conv["transcript"][2]["text"] == f"Duyệt {draft['draft_id']}"
    assert client.get("/api/v1/conversations", params={"limit": 0}).status_code == 422


def test_delete_conversation_keeps_its_drafts(
    http: tuple[TestClient, FakeClient], store: Store
) -> None:
    client, _ = http
    assert client.delete("/api/v1/conversations/x").status_code == 401
    client.post("/api/v1/auth/login", json={"password": "test-password"})
    cid = client.post("/api/v1/conversations").json()["id"]
    res = client.post(f"/api/v1/conversations/{cid}/messages", json={"text": "chốt plan"})
    draft = [json.loads(x) for x in res.text.splitlines() if x][-2]["state"]["draft"]

    assert client.delete(f"/api/v1/conversations/{cid}").status_code == 204
    assert client.get(f"/api/v1/conversations/{cid}").status_code == 404
    assert client.get("/api/v1/conversations").json() == []
    assert client.delete(f"/api/v1/conversations/{cid}").status_code == 404
    assert client.get(f"/api/v1/drafts/{draft['draft_id']}").status_code == 200


def test_delete_is_refused_while_a_turn_runs(store: Store, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(auth, "FAILED_LOGIN_DELAY_SECONDS", 0)
    agent = Agent(store, client=FakeClient([]), config=CONFIG)
    client = TestClient(create_app(store=store, agent=agent))
    client.post("/api/v1/auth/login", json={"password": "test-password"})
    cid = client.post("/api/v1/conversations").json()["id"]
    with agent.lock_for(cid):
        assert client.delete(f"/api/v1/conversations/{cid}").status_code == 409
    assert client.delete(f"/api/v1/conversations/{cid}").status_code == 204


def test_store_needs_a_reachable_postgres(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DATABASE_URL", raising=False)
    with pytest.raises(RuntimeError, match="DATABASE_URL is required"):
        Store.from_env()
    with pytest.raises(ValueError, match="postgres"):
        Store("data/promo_advisor.db")
    # An unreachable server fails at startup, not on the first chat.
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@127.0.0.1:1/none")
    with pytest.raises(ConnectionError, match="cannot connect"):
        Store.from_env()


def test_approved_draft_starts_campaign_and_human_applies_changes(
    http: tuple[TestClient, FakeClient],
) -> None:
    client, _ = http
    client.post("/api/v1/auth/login", json={"password": "test-password"})
    cid = client.post("/api/v1/conversations").json()["id"]
    assert client.get(f"/api/v1/conversations/{cid}/campaign").status_code == 404

    res = client.post(f"/api/v1/conversations/{cid}/messages", json={"text": "chốt plan"})
    draft = [json.loads(x) for x in res.text.splitlines() if x][-2]["state"]["draft"]
    client.post(f"/api/v1/drafts/{draft['draft_id']}/approve", json={})

    view = client.get(f"/api/v1/conversations/{cid}/campaign", params={"day": 7}).json()
    assert view["campaign"]["status"] == "running" and view["day"] == 7

    listed = client.get("/api/v1/campaigns").json()
    assert [r["conversation_id"] for r in listed] == [cid]
    row = listed[0]
    assert row["status"] == "running" and row["draft_id"] == draft["draft_id"]
    assert row["budget_vnd"] == 10_000_000 and row["primary"]["voucher_type"]
    assert row["started_at"] and row["applied_count"] == 0
    assert "WEAK_SEGMENT" in {s["key"] for s in view["monitor"]["suggestions"]}
    assert all(sum(d["hour_histogram"]) == d["redeems"] for d in view["replay"]["days"])
    assert [lvl["key"] for lvl in view["data_levels"]] == ["campaign", "momo_txn", "total_revenue"]

    url = f"/api/v1/conversations/{cid}/campaign/actions"
    narrowed = client.post(url, json={"action": "narrow", "day": 7}).json()
    assert narrowed["entry"]["label"] == "Ngừng gửi cho nhóm dùng ít"
    assert not any("narrow" in s["actions"] for s in narrowed["monitor"]["suggestions"])

    boosted = client.post(url, json={"action": "boost", "day": 7}).json()
    e = boosted["entry"]
    assert e["after"]["cost_per_redeem_vnd"] > e["before"]["cost_per_redeem_vnd"]
    assert boosted["projection"] == e["after"]

    assert client.post(url, json={"action": "apply_estimate", "day": 7}).status_code == 409
    assert client.post(url, json={"action": "drop_table", "day": 7}).status_code == 409
    assert (
        client.post(url, json={"action": "pause", "day": 8}).json()["campaign"]["status"]
        == "paused"
    )
    assert client.post(url, json={"action": "boost", "day": 8}).status_code == 409
    client.post(url, json={"action": "resume", "day": 8})
    ended = client.post(url, json={"action": "end", "day": 9}).json()
    assert ended["campaign"]["status"] == "ended" and ended["day"] == 14
    assert ended["monitor"]["suggestions"] == []
    assert client.post(url, json={"action": "resume", "day": 9}).status_code == 409
    assert client.get("/api/v1/campaigns", params={"status": "running"}).json() == []
    ended_rows = client.get("/api/v1/campaigns", params={"status": "ended"}).json()
    assert ended_rows[0]["applied_count"] == 5
    assert client.get("/api/v1/campaigns", params={"status": "bogus"}).status_code == 422

    state = client.get(f"/api/v1/conversations/{cid}").json()["state"]
    assert [a["action"] for a in state["campaign"]["applied"]] == [
        "narrow",
        "boost",
        "pause",
        "resume",
        "end",
    ]


def test_catalog_serves_shared_ui_copy(http: tuple[TestClient, FakeClient]) -> None:
    client, _ = http
    client.post("/api/v1/auth/login", json={"password": "test-password"})
    cat = client.get("/api/v1/catalog").json()
    assert cat["ui"]["copy"]["modes"] == {"merchant": "Chủ quán", "internal": "Nội bộ"}
    assert cat["ui"]["flow"]["agent_can_approve"] is False
    winback = next(o for o in cat["objectives"] if o["code"] == "winback")
    assert "active" in winback["exclude_buckets"]


def test_config_page_edits_rules_without_touching_the_kit(
    http: tuple[TestClient, FakeClient],
) -> None:
    from app import kit

    client, _ = http
    client.post("/api/v1/auth/login", json={"password": "test-password"})
    kit_monitor = (kit.KIT_KNOWLEDGE / "monitor.yaml").read_text("utf-8")
    cfg = client.get("/api/v1/config").json()
    fields = {f["path"]: f for tab in cfg["tabs"] for f in tab["fields"]}
    f = fields["monitor.yaml:thresholds.min_day"]
    assert f["value"] == 2 and f["default"] == 2 and f["kind"] == "number"
    assert f["help"] == "bắt đầu đánh giá từ ngày này"
    assert fields["flow.yaml:agent_can_approve"]["locked"] is True
    assert "objectives/winback.yaml:voucher_rules.effective_discount_pct.0" in fields

    put = lambda changes: client.put("/api/v1/config", json={"changes": changes})  # noqa: E731
    # rejected: locked, unknown, wrong type, negative, non-integer for an integer
    assert put([{"path": "flow.yaml:agent_can_approve", "value": True}]).status_code == 422
    assert put([{"path": "common.yaml:objectives", "value": 1}]).status_code == 422
    assert put([{"path": "monitor.yaml:automation.auto_pause", "value": 1}]).status_code == 422
    assert put([{"path": "monitor.yaml:thresholds.pace_low", "value": -1}]).status_code == 422
    assert put([{"path": "monitor.yaml:thresholds.min_day", "value": 1.5}]).status_code == 422
    assert client.get("/api/v1/config").json()["history"] == []

    res = put(
        [
            {"path": "monitor.yaml:thresholds.min_day", "value": 1},
            {"path": "monitor.yaml:automation.auto_pause", "value": True},
        ]
    ).json()
    assert len(res["changed"]) == 2
    fields = {f["path"]: f for tab in res["tabs"] for f in tab["fields"]}
    assert fields["monitor.yaml:thresholds.min_day"]["changed"] is True
    assert res["history"][0]["before"] in (2, False)

    # the rules the tools read changed; the vendored kit did not
    assert (kit.KIT_KNOWLEDGE / "monitor.yaml").read_text("utf-8") == kit_monitor
    assert kit.ui_config()["thresholds"]["min_day"] == 1
    rp = kit.fetch_campaign_performance("REPLAY_BM_01", 1)
    assert [s["key"] for s in kit.monitor_campaign(rp, [])["suggestions"]] != ["WAITING"]

    reset = put([{"path": "monitor.yaml:thresholds.min_day", "value": None}]).json()
    assert reset["changed"][0]["reset"] is True
    assert kit.ui_config()["thresholds"]["min_day"] == 2
    assert len(reset["history"]) == 3


def test_every_approved_draft_is_a_campaign_including_older_ones(
    http: tuple[TestClient, FakeClient], store: Store
) -> None:
    from app import campaign

    client, _ = http
    client.post("/api/v1/auth/login", json={"password": "test-password"})
    cid = client.post("/api/v1/conversations").json()["id"]
    res = client.post(f"/api/v1/conversations/{cid}/messages", json={"text": "chốt plan"})
    first = [json.loads(x) for x in res.text.splitlines() if x][-2]["state"]["draft"]
    client.post(f"/api/v1/drafts/{first['draft_id']}/approve", json={})

    # a second plan approved in the same conversation is a second campaign, and the current one
    _, state = store.load_conversation(cid)
    payload = store.get_draft(first["draft_id"])["payload"]
    second = store.create_draft(cid, payload, "brief 2")
    client.post(f"/api/v1/drafts/{second['draft_id']}/approve", json={})
    rows = client.get("/api/v1/campaigns").json()
    assert [r["draft_id"] for r in rows] == [second["draft_id"], first["draft_id"]]
    assert [r["is_current"] for r in rows] == [True, False]
    assert all(r["available"] and r["status"] == "running" for r in rows)

    # each campaign keeps its own status
    url = f"/api/v1/conversations/{cid}/campaign/actions"
    client.post(url, json={"action": "end", "day": 3, "draft_id": first["draft_id"]})
    view = client.get(
        f"/api/v1/conversations/{cid}/campaign", params={"draft_id": first["draft_id"]}
    ).json()
    assert view["campaign"]["status"] == "ended" and view["is_current"] is False
    assert client.get(f"/api/v1/conversations/{cid}/campaign").json()["campaign"]["status"] == (
        "running"
    )

    # a draft approved before campaigns existed (old state shape) gets one on startup
    cid2 = store.create_conversation("anthropic")
    old = store.create_draft(cid2, payload, "brief old")
    store.decide_draft(old["draft_id"], "approved", None)
    assert campaign.backfill(store) == 1
    assert campaign.backfill(store) == 0
    assert old["draft_id"] in {r["draft_id"] for r in client.get("/api/v1/campaigns").json()}
    legacy = {"campaign": {**campaign.start({}, "D-LEGACY"), "status": "paused"}}
    assert campaign.get(legacy)["status"] == "paused" and legacy["campaign_current"] == "D-LEGACY"


def test_data_endpoints_read_postgres_and_import_is_validated(
    http: tuple[TestClient, FakeClient],
) -> None:
    from app import kitdata

    client, _ = http
    client.post("/api/v1/auth/login", json={"password": "test-password"})
    info = client.get("/api/v1/data").json()
    assert info["source"] == "postgres"
    assert {t["name"]: t["rows"] for t in info["tables"]}["campaign_history"] == 3000
    csv_body = client.get("/api/v1/data/merchant_location/csv").text
    assert csv_body.startswith("merchant_id,city,district,location_source\n")

    url = "/api/v1/data/merchant_location/import"
    bad = client.post(url, content="merchant_id,city\nM1,HN\n")
    assert bad.status_code == 422 and "thiếu cột" in bad.json()["detail"]
    assert client.post("/api/v1/data/nope/import", content="a\n1\n").status_code == 404
    try:
        ok = client.post(
            url,
            content="merchant_id,city,district,location_source\nM00001,Hà Nội,Cầu Giấy,declared\n",
        )
        assert ok.status_code == 200
        row = next(t for t in ok.json()["tables"] if t["name"] == "merchant_location")
        assert row["rows"] == 1 and row["source"] == "import"
    finally:
        assert client.post("/api/v1/data/merchant_location/reset").status_code == 200
    kitdata.versions()


def test_edit_a_program_in_a_new_conversation_and_estimate_any_campaign(
    http: tuple[TestClient, FakeClient], store: Store
) -> None:
    from app import campaign
    from app.tools import ToolRunner

    client, _ = http
    client.post("/api/v1/auth/login", json={"password": "test-password"})
    cid = client.post("/api/v1/conversations").json()["id"]
    res = client.post(f"/api/v1/conversations/{cid}/messages", json={"text": "chốt plan"})
    first = [json.loads(x) for x in res.text.splitlines() if x][-2]["state"]["draft"]
    assert client.post("/api/v1/drafts/nope/edit").status_code == 404

    # a new conversation with the plan, pointing at the program it edits
    forked = client.post(f"/api/v1/drafts/{first['draft_id']}/edit")
    assert forked.status_code == 201
    new = forked.json()
    assert new["id"] != cid and new["state"]["source_draft"] == first["draft_id"]
    assert new["state"]["plan"]["totals"]["redeems"] > 0 and new["state"]["draft"] is None
    _, new_state = store.load_conversation(new["id"])
    assert "campaigns" not in new_state and new_state["target"]  # the plan, not the campaign
    assert store.conversation_meta(new["id"])["title"].startswith(f"Chỉnh {first['draft_id']}")

    # two campaigns in one conversation: the older one can be estimated and adjusted too
    client.post(f"/api/v1/drafts/{first['draft_id']}/approve", json={})
    payload = store.get_draft(first["draft_id"])["payload"]
    second = store.create_draft(cid, payload, "brief 2")
    client.post(f"/api/v1/drafts/{second['draft_id']}/approve", json={})
    _, state = store.load_conversation(cid)
    runner = ToolRunner(store, cid, state)
    est = runner.run(
        "estimate_campaign_change",
        {"through_day": 7, "budget_mul": 1.2, "draft_id": first["draft_id"]},
    )
    assert est["draft_id"] == first["draft_id"]
    with pytest.raises(Exception, match="không có chương trình"):
        runner.run(
            "estimate_campaign_change",
            {"through_day": 7, "budget_mul": 1.2, "draft_id": "DRAFT-00000000"},
        )
    # the estimate applies to its own campaign only
    with pytest.raises(campaign.CampaignError, match="ước tính đang mở là của chương trình"):
        campaign.act(state, "apply_estimate", 7, second["draft_id"])
    entry = campaign.act(state, "apply_estimate", 7, first["draft_id"])
    assert entry["after"]["budget_vnd"] == est["after"]["budget_vnd"]
    assert campaign.get(state, second["draft_id"])["applied"] == []
