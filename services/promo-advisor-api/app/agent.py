"""Agent loop: Claude Messages API (streaming, manual tool loop) over the kit tools.

run_turn() is a generator of UI events (dicts) for one user message:
  {"type": "text", "text": "..."}                         streamed reply text
  {"type": "status", "status": "thinking" | "tool"}        progress hint
  {"type": "tool_start", "id", "name", "input"}
  {"type": "tool_end", "id", "name", "ok", "duration_ms", "summary", "error"?}
  {"type": "state", "state": {...}}                        plan / target / replay / draft panels
  {"type": "error", "message": "..."}
  {"type": "done"}
History and state are saved only when the turn completes, so a failed turn can be retried.
"""

import json
import logging
import os
import threading
import time
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

import anthropic

from app import kit
from app.store import Store
from app.tools import ToolError, ToolRunner, tool_definitions

log = logging.getLogger(__name__)

MAX_TOOL_ROUNDS = 10
MAX_TOKENS = 32000
PING_EVERY_SECONDS = 5.0
FALLBACK_BETA = "server-side-fallback-2026-07-01"

APP_INSTRUCTIONS = """

---
# Ghi chú của app (web)

- UI có Plan panel, panel Tệp khách, replay và bản nháp: chúng tự hiển thị đầy đủ output tool. Trong chat
  chỉ viết phần kết luận, giải thích ngắn và câu hỏi tiếp theo; không chép lại toàn bộ bảng số.
- Mỗi câu trả lời kết thúc bằng một dòng "**Bạn quyết:** ..." nêu việc người dùng cần quyết tiếp.
- Server giữ plan / tệp / replay mới nhất: suggest_target và create_campaign_draft tự lấy plan mới nhất.
- Khi industry_resolution.status = "suggested": dừng lại hỏi xác nhận ngành, chưa gọi design_plan.
- Duyệt / từ chối bản nháp chỉ do người bấm nút trên UI. Nếu người dùng nhờ bạn duyệt, nói rõ là bạn không
  duyệt được.
- Tin nhắn có tiền tố "[UI]" là thao tác người dùng bấm trên giao diện (chọn tệp, áp dụng đề xuất, ...).
"""


@dataclass(frozen=True)
class AgentConfig:
    model: str
    effort: str
    use_fallbacks: bool

    @classmethod
    def from_env(cls) -> AgentConfig:
        return cls(
            model=os.environ.get("ANTHROPIC_MODEL", "claude-opus-5-5"),
            effort=os.environ.get("ANTHROPIC_EFFORT", "medium"),
            use_fallbacks=os.environ.get("ANTHROPIC_FALLBACKS", "true").lower() != "false",
        )


def public_state(store: Store, state: dict[str, Any]) -> dict[str, Any]:
    draft = None
    if state.get("draft_id"):
        try:
            draft = store.get_draft(state["draft_id"])
            draft.pop("payload", None)
        except Exception:  # noqa: BLE001 - a missing draft must not break the panel
            log.exception("draft %s not found", state["draft_id"])
    return {
        "industry_resolution": state.get("industry_resolution"),
        "benchmark": (state.get("benchmark") or {}).get("benchmark"),
        "plan": state.get("plan"),
        "plan_version": state.get("plan_version", 0),
        "plan_changes": state.get("plan_changes", []),
        "target": state.get("target"),
        "target_stale": state.get("target_stale", False),
        "replay": state.get("replay"),
        "draft": draft,
    }


def summarize(name: str, out: dict[str, Any]) -> str:
    """One line for the tool trace."""
    try:
        if name == "get_industry_benchmark":
            r, b = out["industry_resolution"], out["benchmark"]
            return f"ngành {r['industry']} ({r['status']}) · peer n={b['n_campaigns']} · RR {b['redeem_rate']:.1%}"
        if name == "design_plan":
            p, t = out["primary"], out["totals"]
            return (
                f"plan v{out['plan_version']} · chính {p['voucher_type']} · {t['redeems']:,} lượt ·"
                f" {t['cost_vnd']:,}đ · đầy đủ {out['input_completeness_pct']}%"
            ).replace(",", ".")
        if name == "suggest_target":
            rec = out["options"][0]["targeting"]["recommended"]
            return f"recommended: pool ~{rec['pool']:,} · {rec['expected_redeem']:,} lượt".replace(
                ",", "."
            )
        if name == "fetch_campaign_performance":
            f = out["forecast_vs_actual"]
            return f"ngày {out['through_day']}: {f['redeems_actual']} / {f['redeems_forecast']} ({f['delta_pct']}%)"
        if name == "create_campaign_draft":
            return f"{out['draft_id']} · {out['status']}"
    except KeyError, TypeError, IndexError:
        pass
    return "ok"


class Agent:
    def __init__(self, store: Store, client: Any | None = None, config: AgentConfig | None = None):
        self.store = store
        self.config = config or AgentConfig.from_env()
        self._client = client
        self.system = kit.system_prompt() + APP_INSTRUCTIONS
        self.tools = tool_definitions()
        self._locks: dict[str, threading.Lock] = {}
        self._locks_guard = threading.Lock()

    @property
    def client(self) -> Any:
        if self._client is None:
            self._client = anthropic.Anthropic()
        return self._client

    def lock_for(self, cid: str) -> threading.Lock:
        with self._locks_guard:
            return self._locks.setdefault(cid, threading.Lock())

    def _request(self, messages: list[dict[str, Any]]) -> dict[str, Any]:
        params: dict[str, Any] = {
            "model": self.config.model,
            "max_tokens": MAX_TOKENS,
            "system": [
                {"type": "text", "text": self.system, "cache_control": {"type": "ephemeral"}}
            ],
            "tools": self.tools,
            "messages": messages,
            "cache_control": {"type": "ephemeral"},
            "output_config": {"effort": self.config.effort},
        }
        if self.config.use_fallbacks:
            params["betas"] = [FALLBACK_BETA]
            params["fallbacks"] = "default"
        return params

    def run_turn(self, cid: str, text: str) -> Iterator[dict[str, Any]]:
        lock = self.lock_for(cid)
        if not lock.acquire(blocking=False):
            yield {"type": "error", "message": "Agent đang xử lý tin nhắn trước, đợi một chút."}
            yield {"type": "done"}
            return
        try:
            yield from self._turn(cid, text)
        finally:
            lock.release()

    def _turn(self, cid: str, text: str) -> Iterator[dict[str, Any]]:
        loaded = self.store.load_conversation(cid)
        if loaded is None:
            yield {"type": "error", "message": "Không tìm thấy cuộc hội thoại."}
            yield {"type": "done"}
            return
        history, state = loaded
        messages = [*history, {"role": "user", "content": [{"type": "text", "text": text}]}]
        runner = ToolRunner(self.store, cid, state)

        for _ in range(MAX_TOOL_ROUNDS):
            response = None
            try:
                yield {"type": "status", "status": "thinking"}
                yield from self._stream(messages, sink := {})
                response = sink["message"]
            except ValueError:
                # Tool input JSON the SDK could not parse at all (eager input streaming): retry the turn.
                log.warning("unparseable tool input, retrying model turn")
                continue
            except anthropic.AuthenticationError:
                yield {
                    "type": "error",
                    "message": "API key Claude không hợp lệ (ANTHROPIC_API_KEY).",
                }
                break
            except anthropic.RateLimitError:
                yield {
                    "type": "error",
                    "message": "Claude API đang giới hạn tốc độ, thử lại sau ít phút.",
                }
                break
            except anthropic.APIStatusError as e:
                log.error("Claude API error %s: %s", e.status_code, e.message)
                yield {"type": "error", "message": f"Claude API lỗi {e.status_code}."}
                break
            except anthropic.APIConnectionError:
                yield {"type": "error", "message": "Không kết nối được Claude API."}
                break
            except anthropic.AnthropicError as e:
                log.error("Claude client error: %s", e)
                yield {"type": "error", "message": "Lỗi khi gọi Claude API."}
                break
            except TypeError as e:
                # The SDK raises TypeError when no credentials resolve (no ANTHROPIC_API_KEY etc.).
                if "authentication" not in str(e):
                    raise
                log.error("Claude API credentials missing")
                yield {"type": "error", "message": "Chưa cấu hình Claude API (ANTHROPIC_API_KEY)."}
                break

            content = [block.to_dict(mode="json") for block in response.content]
            messages.append({"role": "assistant", "content": content})
            tool_uses = [b for b in response.content if b.type == "tool_use"]

            if response.stop_reason == "refusal":
                yield {"type": "error", "message": "Claude từ chối yêu cầu này."}
                break
            if response.stop_reason == "max_tokens" and tool_uses:
                yield {
                    "type": "error",
                    "message": "Câu trả lời quá dài, bị cắt giữa chừng. Thử lại.",
                }
                break
            if not tool_uses:
                self.store.save_conversation(cid, messages, state)
                break

            yield {"type": "status", "status": "tool"}
            results = []
            for block in tool_uses:
                yield {
                    "type": "tool_start",
                    "id": block.id,
                    "name": block.name,
                    "input": block.input,
                }
                start = time.perf_counter()
                try:
                    out = runner.run(block.name, block.input)
                    ms = int((time.perf_counter() - start) * 1000)
                    results.append(
                        {
                            "type": "tool_result",
                            "tool_use_id": block.id,
                            "content": json.dumps(out, ensure_ascii=False),
                        }
                    )
                    yield {
                        "type": "tool_end",
                        "id": block.id,
                        "name": block.name,
                        "ok": True,
                        "duration_ms": ms,
                        "summary": summarize(block.name, out),
                    }
                except ToolError as e:
                    ms = int((time.perf_counter() - start) * 1000)
                    results.append(
                        {
                            "type": "tool_result",
                            "tool_use_id": block.id,
                            "is_error": True,
                            "content": str(e),
                        }
                    )
                    yield {
                        "type": "tool_end",
                        "id": block.id,
                        "name": block.name,
                        "ok": False,
                        "duration_ms": ms,
                        "summary": "lỗi",
                        "error": str(e),
                    }
            messages.append({"role": "user", "content": results})
            yield {"type": "state", "state": public_state(self.store, state)}
        else:
            yield {"type": "error", "message": "Agent gọi tool quá nhiều vòng, dừng lại."}

        yield {"type": "state", "state": public_state(self.store, state)}
        yield {"type": "done"}

    def _stream(
        self, messages: list[dict[str, Any]], sink: dict[str, Any]
    ) -> Iterator[dict[str, Any]]:
        last = time.monotonic()
        with self.client.beta.messages.stream(**self._request(messages)) as stream:
            for event in stream:
                if event.type == "text":
                    yield {"type": "text", "text": event.text}
                    last = time.monotonic()
                elif time.monotonic() - last > PING_EVERY_SECONDS:
                    yield {"type": "ping"}
                    last = time.monotonic()
            sink["message"] = stream.get_final_message()
