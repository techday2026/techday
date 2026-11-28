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
    return Store(tmp_path / "t.db")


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
