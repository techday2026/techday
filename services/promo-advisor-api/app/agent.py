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

from app import campaign, kit, knowledge
from app.llm import AgentConfig, RetryTurn, make_backend
from app.store import Store
from app.tools import ToolError, ToolRunner, tool_definitions

__all__ = ["Agent", "AgentConfig", "public_state", "summarize"]

log = logging.getLogger(__name__)

MAX_TOOL_ROUNDS = 10

APP_INSTRUCTIONS = """

---
# Ghi chú của app (web)

- UI có Plan panel, panel Tệp khách, replay, theo dõi chương trình và bản nháp: chúng tự hiển thị đầy đủ
  output tool. Trong chat theo "Cách trình bày" (chế độ Chủ quán): tối đa 3 câu, KHÔNG kẻ bảng markdown, không
  chép lại bảng số, không từ chuyên môn, không mã cảnh báo.
- Dưới mỗi câu trả lời, UI tự hiện nút "Bạn quyết" (ưu tiên, ngân sách -30%, so sánh, chạy thử, chốt plan;
  chọn ngành; áp dụng đề xuất). Không liệt kê lại các lựa chọn đó thành menu.
- Mỗi câu trả lời kết thúc bằng một dòng "**Bước tiếp theo:** ..." nêu việc người dùng cần làm tiếp.
- Bảng Hiện tại / Sau khi chỉnh của estimate_campaign_change do UI hiện; trong chat chỉ nêu chênh lệch chính
  và hỏi người dùng có áp dụng không. Áp dụng chỉnh do người bấm trên UI, agent không tự áp dụng.
- Server giữ plan / tệp / replay mới nhất: suggest_target và create_campaign_draft tự lấy plan mới nhất.
- Khi industry_resolution.status = "suggested": dừng lại hỏi xác nhận ngành, chưa gọi design_plan.
- Duyệt / từ chối bản nháp chỉ do người bấm nút trên UI. Nếu người dùng nhờ bạn duyệt, nói rõ là bạn không
  duyệt được.
- Phiên có "source_draft" là phiên chỉnh kế hoạch của một chương trình đã có (mã DRAFT-…): plan và tệp khách
  đã được chép sẵn, nên khi người dùng muốn đổi gì thì gọi lại design_plan / suggest_target với thay đổi đó. Gửi
  duyệt lại sẽ tạo bản nháp mới (mã mới); chương trình gốc giữ nguyên.
- Không nhắc "dữ liệu mô phỏng" / "mock" trong câu trả lời: UI không hiện nhãn này.
- Tin nhắn có tiền tố "[UI]" là thao tác người dùng bấm trên giao diện (chọn tệp, áp dụng đề xuất, ...).
- Sau khi người duyệt bản nháp, app chạy chương trình mô phỏng REPLAY_BM_01 (màn hình Chương trình). Trạng
  thái và các chỉnh người đã áp dụng nằm ở state "campaign"; monitor_campaign tự bỏ qua hành động đã áp dụng.
"""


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
        "monitor": state.get("monitor"),
        "estimate": state.get("estimate"),
        "campaign": campaign.public(campaign.get(state)),
        "draft": draft,
        # the program this conversation edits (a draft or campaign made elsewhere), if any
        "source_draft": state.get("source_draft"),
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
        if name == "monitor_campaign":
            keys = ", ".join(x["key"] for x in out["suggestions"]) or "không có"
            return f"ngày {out['day']}: đề xuất {keys}"
        if name == "estimate_campaign_change":
            b, a = out["before"], out["after"]
            return (
                f"lượt cả kỳ {b['total_redeems']:,} → {a['total_redeems']:,} ·"
                f" chi phí {b['total_cost_vnd']:,}đ → {a['total_cost_vnd']:,}đ"
            ).replace(",", ".")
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
        # Rules edited on the Cấu hình page: rewrite the runtime knowledge, refresh the prompt.
        if knowledge.ensure_current(self.store):
            backend.system = kit.system_prompt() + APP_INSTRUCTIONS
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
