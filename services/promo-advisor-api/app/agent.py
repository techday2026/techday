"""Agent loop: streaming manual tool loop over the kit tools, on Claude or OpenAI (app/llm.py).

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
import threading
import time
from collections.abc import Iterator
from typing import Any

from app import kit
from app.llm import AgentConfig, RetryTurn, make_backend
from app.plain import glossary_markdown
from app.store import Store
from app.tools import ToolError, ToolRunner, tool_definitions

__all__ = ["Agent", "AgentConfig", "public_state", "summarize"]

log = logging.getLogger(__name__)

MAX_TOOL_ROUNDS = 10

APP_INSTRUCTIONS = (
    """

---
# Ghi chú của app (web)

Mục này thay cho phần "Cách trình bày" ở trên khi chạy trong web app.

## Cách trình bày trong chat

Người dùng không phải dân số liệu. Viết lời thường, như nói với chủ quán.
- Câu đầu tiên là MỘT câu kết luận: nên làm gì, cho ai, dự kiến bao nhiêu lượt, tốn bao nhiêu so với ngân sách.
- Sau đó tối đa vài dòng giải thích, chỉ nêu 2-3 con số chính (làm tròn, số người < 100 ghi "<100").
- Dòng cuối là bước tiếp theo: "**Bạn quyết:** ..." nêu một việc người dùng cần quyết.
- KHÔNG kẻ bảng markdown, không chép lại bảng số: Plan panel, panel Tệp khách, chạy thử và bản nháp đã hiển
  thị đầy đủ output tool. Cả câu trả lời khoảng 10 dòng.
- KHÔNG viết mã cảnh báo (vd CAPACITY_LT_DEMAND) hay tên trường kỹ thuật trong chat. Mỗi cảnh báo trong output
  tool có trường `plain`: dùng câu đó (hoặc diễn lại ngắn hơn) rồi nói cách xử lý. Chỉ nhắc cảnh báo ảnh hưởng
  tới quyết định; `CONSENT_UNVERIFIED` không cần nhắc.
- Khi dữ liệu là mô phỏng, nói "dữ liệu mô phỏng" một lần, ngắn gọn.
- Đổi từ ngữ theo bảng dưới (bên trái là thuật ngữ trong output tool, bên phải là chữ dùng với người dùng):

"""
    + glossary_markdown()
    + """

## Khác

- Dưới mỗi câu trả lời, UI tự hiện nút "Bạn quyết" (ưu tiên ROI/tăng trưởng, ngân sách -30%, so sánh,
  replay, chốt plan; chọn ngành; áp dụng đề xuất sau replay). Không liệt kê lại các lựa chọn đó thành menu.
- Server giữ plan / tệp / replay mới nhất: suggest_target và create_campaign_draft tự lấy plan mới nhất.
- Khi industry_resolution.status = "suggested": dừng lại hỏi xác nhận ngành, chưa gọi design_plan.
- Duyệt / từ chối bản nháp chỉ do người bấm nút trên UI. Nếu người dùng nhờ bạn duyệt, nói rõ là bạn không
  duyệt được.
- Tin nhắn có tiền tố "[UI]" là thao tác người dùng bấm trên giao diện (chọn tệp, áp dụng đề xuất, ...).
"""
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


def _record(reply: dict[str, Any], event: dict[str, Any]) -> None:
    """Builds the transcript entry the web shows when the conversation is reopened."""
    kind = event.get("type")
    if kind == "text":
        reply["text"] += event["text"]
    elif kind == "tool_start":
        reply["trace"].append({"id": event["id"], "name": event["name"], "input": event["input"]})
    elif kind == "tool_end":
        for t in reply["trace"]:
            if t["id"] == event["id"]:
                t.update(
                    ok=event["ok"],
                    summary=event.get("summary"),
                    error=event.get("error"),
                    duration_ms=event.get("duration_ms"),
                )
    elif kind == "error":
        reply["error"] = event["message"]


class Agent:
    def __init__(self, store: Store, client: Any | None = None, config: AgentConfig | None = None):
        self.store = store
        self.config = config or AgentConfig.from_env()
        self.backend = make_backend(
            self.config, kit.system_prompt() + APP_INSTRUCTIONS, tool_definitions(), client
        )
        self._locks: dict[str, threading.Lock] = {}
        self._locks_guard = threading.Lock()

    def lock_for(self, cid: str) -> threading.Lock:
        with self._locks_guard:
            return self._locks.setdefault(cid, threading.Lock())

    def run_turn(self, cid: str, text: str) -> Iterator[dict[str, Any]]:
        lock = self.lock_for(cid)
        if not lock.acquire(blocking=False):
            yield {"type": "error", "message": "Agent đang xử lý tin nhắn trước, đợi một chút."}
            yield {"type": "done"}
            return
        try:
            provider = self.store.conversation_provider(cid)
            if provider and provider != self.config.provider:
                # History is stored in the provider's own wire format; it cannot be replayed to another.
                yield {
                    "type": "error",
                    "message": f"Phiên này tạo bằng {provider}; server đang dùng"
                    f" {self.config.provider}. Mở phiên mới để chat tiếp.",
                }
                yield {"type": "done"}
                return
            reply: dict[str, Any] = {"role": "assistant", "text": "", "trace": []}
            for event in self._turn(cid, text):
                _record(reply, event)
                yield event
            self.store.append_transcript(cid, [{"role": "user", "text": text}, reply])
        finally:
            lock.release()

    def _turn(self, cid: str, text: str) -> Iterator[dict[str, Any]]:
        loaded = self.store.load_conversation(cid)
        if loaded is None:
            yield {"type": "error", "message": "Không tìm thấy cuộc hội thoại."}
            yield {"type": "done"}
            return
        history, state = loaded
        backend = self.backend
        messages = [*history, backend.user_message(text)]
        runner = ToolRunner(self.store, cid, state)

        for _ in range(MAX_TOOL_ROUNDS):
            try:
                yield {"type": "status", "status": "thinking"}
                yield from backend.stream(messages, sink := {})
                turn = sink["turn"]
            except RetryTurn:
                log.warning("unusable model output, retrying model turn")
                continue
            except Exception as e:
                message = backend.error_message(e)
                if message is None:
                    raise
                yield {"type": "error", "message": message}
                break

            if turn.stop == "refusal":
                yield {"type": "error", "message": "Model từ chối yêu cầu này."}
                break
            if turn.stop == "max_tokens" and turn.tool_calls:
                yield {
                    "type": "error",
                    "message": "Câu trả lời quá dài, bị cắt giữa chừng. Thử lại.",
                }
                break
            messages.extend(turn.messages)
            if not turn.tool_calls:
                self.store.save_conversation(cid, messages, state)
                break

            yield {"type": "status", "status": "tool"}
            results: list[tuple[str, str, bool]] = []
            for call in turn.tool_calls:
                yield {
                    "type": "tool_start",
                    "id": call.id,
                    "name": call.name,
                    "input": call.input,
                }
                start = time.perf_counter()
                try:
                    if call.input_error:
                        raise ToolError(call.input_error)
                    out = runner.run(call.name, call.input)
                    ms = int((time.perf_counter() - start) * 1000)
                    results.append((call.id, json.dumps(out, ensure_ascii=False), False))
                    yield {
                        "type": "tool_end",
                        "id": call.id,
                        "name": call.name,
                        "ok": True,
                        "duration_ms": ms,
                        "summary": summarize(call.name, out),
                    }
                except ToolError as e:
                    ms = int((time.perf_counter() - start) * 1000)
                    results.append((call.id, str(e), True))
                    yield {
                        "type": "tool_end",
                        "id": call.id,
                        "name": call.name,
                        "ok": False,
                        "duration_ms": ms,
                        "summary": "lỗi",
                        "error": str(e),
                    }
            messages.extend(backend.tool_results(results))
            yield {"type": "state", "state": public_state(self.store, state)}
        else:
            yield {"type": "error", "message": "Agent gọi tool quá nhiều vòng, dừng lại."}

        yield {"type": "state", "state": public_state(self.store, state)}
        yield {"type": "done"}
