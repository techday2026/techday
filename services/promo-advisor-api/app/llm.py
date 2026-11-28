"""LLM backends for the agent loop: Anthropic (Claude Messages API) and OpenAI (Responses API, or
Chat Completions for OpenAI-compatible servers such as DeepSeek: OPENAI_API=chat + OPENAI_BASE_URL).

A backend owns the provider's wire format: how history messages look, how a streamed model turn is
read, and how API errors map to UI messages. The tool loop in app/agent.py only sees ModelTurn.
History is stored in the backend's own format, so a conversation started with one provider cannot
be continued with the other (start a new conversation after switching LLM_PROVIDER).
"""

import json
import logging
import os
import time
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any, Protocol

import anthropic
import openai

log = logging.getLogger(__name__)

MAX_TOKENS = 32000
# Chat Completions servers often cap output lower (DeepSeek: 8K for deepseek-chat).
CHAT_MAX_TOKENS = 8000
PING_EVERY_SECONDS = 5.0
FALLBACK_BETA = "server-side-fallback-2026-07-01"
PROVIDERS = ("anthropic", "openai")
OPENAI_APIS = ("responses", "chat")
OPENAI_DEFAULT_BASE_URL = "https://api.openai.com/v1"


@dataclass(frozen=True)
class AgentConfig:
    model: str
    effort: str
    use_fallbacks: bool
    provider: str = "anthropic"
    api: str = "responses"  # OpenAI only: "responses" or "chat" (Chat Completions)

    @classmethod
    def from_env(cls) -> AgentConfig:
        provider = os.environ.get("LLM_PROVIDER", "anthropic").strip().lower()
        if provider not in PROVIDERS:
            raise RuntimeError(f"LLM_PROVIDER must be one of {PROVIDERS}, got {provider!r}")
        if provider == "openai":
            api = os.environ.get("OPENAI_API", "responses").strip().lower()
            if api not in OPENAI_APIS:
                raise RuntimeError(f"OPENAI_API must be one of {OPENAI_APIS}, got {api!r}")
            return cls(
                model=os.environ.get("OPENAI_MODEL", "gpt-6.1-terra"),
                effort=os.environ.get("OPENAI_REASONING_EFFORT", "medium"),
                use_fallbacks=False,
                provider="openai",
                api=api,
            )
        return cls(
            model=os.environ.get("ANTHROPIC_MODEL", "claude-opus-5-5"),
            effort=os.environ.get("ANTHROPIC_EFFORT", "medium"),
            use_fallbacks=os.environ.get("ANTHROPIC_FALLBACKS", "true").lower() != "false",
        )


@dataclass
class ToolCall:
    id: str
    name: str
    input: dict[str, Any]
    # Set when the model's arguments were not valid JSON; sent back to the model as a tool error.
    input_error: str | None = None


@dataclass
class ModelTurn:
    stop: str  # "end" | "tool_use" | "refusal" | "max_tokens"
    messages: list[dict[str, Any]]  # assistant history items to append
    tool_calls: list[ToolCall] = field(default_factory=list)


class RetryTurn(Exception):
    """The model output could not be used; ask the model again."""


class Backend(Protocol):
    def user_message(self, text: str) -> dict[str, Any]: ...

    def tool_results(self, results: list[tuple[str, str, bool]]) -> list[dict[str, Any]]:
        """(tool_call_id, content, is_error) -> messages to append to history."""
        ...

    def stream(
        self, messages: list[dict[str, Any]], sink: dict[str, Any]
    ) -> Iterator[dict[str, Any]]:
        """Yield text / ping UI events; put the finished ModelTurn in sink["turn"]."""
        ...

    def error_message(self, e: Exception) -> str | None:
        """UI message for a provider error, or None when e is not one (it is then re-raised)."""
        ...


def _pings(last: float) -> tuple[bool, float]:
    now = time.monotonic()
    return (now - last > PING_EVERY_SECONDS), now


class AnthropicBackend:
    def __init__(
        self, config: AgentConfig, system: str, tools: list[dict[str, Any]], client: Any = None
    ):
        self.config = config
        self.system = system
        self.tools = tools
        self._client = client

    @property
    def client(self) -> Any:
        if self._client is None:
            self._client = anthropic.Anthropic()
        return self._client

    def user_message(self, text: str) -> dict[str, Any]:
        return {"role": "user", "content": [{"type": "text", "text": text}]}

    def tool_results(self, results: list[tuple[str, str, bool]]) -> list[dict[str, Any]]:
        blocks = []
        for tid, content, is_error in results:
            block: dict[str, Any] = {"type": "tool_result", "tool_use_id": tid, "content": content}
            if is_error:
                block["is_error"] = True
            blocks.append(block)
        return [{"role": "user", "content": blocks}]

    def _request(self, messages: list[dict[str, Any]]) -> dict[str, Any]:
        params: dict[str, Any] = {
            "model": self.config.model,
            "max_tokens": MAX_TOKENS,
            "system": [
                {"type": "text", "text": self.system, "cache_control": {"type": "ephemeral"}}
            ],
            "tools": [{**t, "eager_input_streaming": True} for t in self.tools],
            "messages": messages,
            "cache_control": {"type": "ephemeral"},
            "output_config": {"effort": self.config.effort},
        }
        if self.config.use_fallbacks:
            params["betas"] = [FALLBACK_BETA]
            params["fallbacks"] = "default"
        return params

    def stream(
        self, messages: list[dict[str, Any]], sink: dict[str, Any]
    ) -> Iterator[dict[str, Any]]:
        last = time.monotonic()
        try:
            with self.client.beta.messages.stream(**self._request(messages)) as stream:
                for event in stream:
                    if event.type == "text":
                        yield {"type": "text", "text": event.text}
                        last = time.monotonic()
                    else:
                        due, now = _pings(last)
                        if due:
                            yield {"type": "ping"}
                            last = now
                response = stream.get_final_message()
        except ValueError as e:
            # Tool input JSON the SDK could not parse at all (eager input streaming).
            raise RetryTurn from e

        calls = [
            ToolCall(id=b.id, name=b.name, input=b.input)
            for b in response.content
            if b.type == "tool_use"
        ]
        stop = {"refusal": "refusal", "max_tokens": "max_tokens"}.get(response.stop_reason)
        sink["turn"] = ModelTurn(
            stop=stop or ("tool_use" if calls else "end"),
            messages=[
                {
                    "role": "assistant",
                    "content": [b.to_dict(mode="json") for b in response.content],
                }
            ],
            tool_calls=calls,
        )

    def error_message(self, e: Exception) -> str | None:
        if isinstance(e, anthropic.AuthenticationError):
            return "API key Claude không hợp lệ (ANTHROPIC_API_KEY)."
        if isinstance(e, anthropic.RateLimitError):
            return "Claude API đang giới hạn tốc độ, thử lại sau ít phút."
        if isinstance(e, anthropic.APIStatusError):
            log.error("Claude API error %s: %s", e.status_code, e.message)
            return f"Claude API lỗi {e.status_code}."
        if isinstance(e, anthropic.APIConnectionError):
            return "Không kết nối được Claude API."
        if isinstance(e, anthropic.AnthropicError):
            log.error("Claude client error: %s", e)
            return "Lỗi khi gọi Claude API."
        # The SDK raises TypeError when no credentials resolve (no ANTHROPIC_API_KEY etc.).
        if isinstance(e, TypeError) and "authentication" in str(e):
            log.error("Claude API credentials missing")
            return "Chưa cấu hình Claude API (ANTHROPIC_API_KEY)."
        return None


class OpenAIStreamError(Exception):
    """The Responses stream reported an error or a failed response."""


class OpenAIBackend:
    """Responses API, stateless (store=False).

    History is the list of Responses input items: user messages, the model's output items (reasoning
    with encrypted_content, message, function_call) and function_call_output items. Reasoning items are
    sent back so reasoning models keep their chain across tool calls.
    """

    def __init__(
        self, config: AgentConfig, system: str, tools: list[dict[str, Any]], client: Any = None
    ):
        self.config = config
        self.system = system
        self.tools = [
            {
                "type": "function",
                "name": t["name"],
                "description": t["description"],
                "parameters": t["input_schema"],
                "strict": False,
            }
            for t in tools
        ]
        self._client = client

    @property
    def client(self) -> Any:
        if self._client is None:
            # An empty OPENAI_BASE_URL (copied from .env.example) would become the SDK's base URL.
            base_url = os.environ.get("OPENAI_BASE_URL", "").strip() or OPENAI_DEFAULT_BASE_URL
            self._client = openai.OpenAI(base_url=base_url)
        return self._client

    def user_message(self, text: str) -> dict[str, Any]:
        return {"role": "user", "content": text}

    def tool_results(self, results: list[tuple[str, str, bool]]) -> list[dict[str, Any]]:
        return [
            {
                "type": "function_call_output",
                "call_id": tid,
                "output": f"ERROR: {content}" if is_error else content,
            }
            for tid, content, is_error in results
        ]

    def _request(self, messages: list[dict[str, Any]]) -> dict[str, Any]:
        params: dict[str, Any] = {
            "model": self.config.model,
            "instructions": self.system,
            "input": messages,
            "tools": self.tools,
            "max_output_tokens": MAX_TOKENS,
            "store": False,
            "include": ["reasoning.encrypted_content"],
            "stream": True,
        }
        if self.config.effort:
            params["reasoning"] = {"effort": self.config.effort}
        return params

    def stream(
        self, messages: list[dict[str, Any]], sink: dict[str, Any]
    ) -> Iterator[dict[str, Any]]:
        last = time.monotonic()
        refused = False
        final: Any = None

        for ev in self.client.responses.create(**self._request(messages)):
            if ev.type == "response.output_text.delta":
                yield {"type": "text", "text": ev.delta}
                last = time.monotonic()
                continue
            if ev.type == "response.refusal.delta":
                refused = True
            elif ev.type in ("response.completed", "response.incomplete", "response.failed"):
                final = ev.response
            elif ev.type == "error":
                raise OpenAIStreamError(getattr(ev, "message", None) or "stream error")
            due, now = _pings(last)
            if due:
                yield {"type": "ping"}
                last = now

        if final is None:
            raise OpenAIStreamError("stream ended without a response")
        if final.status == "failed":
            err = getattr(final, "error", None)
            raise OpenAIStreamError(getattr(err, "message", None) or "response failed")

        items = [o.model_dump(mode="json", exclude_none=True, by_alias=True) for o in final.output]
        tool_calls = [
            _parse_call(o["call_id"], o["name"], o.get("arguments", ""))
            for o in items
            if o.get("type") == "function_call"
        ]
        refused = refused or any(
            part.get("type") == "refusal"
            for o in items
            if o.get("type") == "message"
            for part in o.get("content", [])
        )
        reason = (
            getattr(final.incomplete_details, "reason", None) if final.incomplete_details else None
        )
        if refused or reason == "content_filter":
            stop = "refusal"
        elif reason == "max_output_tokens":
            stop = "max_tokens"
        else:
            stop = "tool_use" if tool_calls else "end"
        sink["turn"] = ModelTurn(stop=stop, messages=items, tool_calls=tool_calls)

    def error_message(self, e: Exception) -> str | None:
        if isinstance(e, OpenAIStreamError):
            log.error("OpenAI stream error: %s", e)
            return f"OpenAI API lỗi: {e}"
        if isinstance(e, openai.AuthenticationError):
            return "API key OpenAI không hợp lệ (OPENAI_API_KEY)."
        if isinstance(e, openai.RateLimitError):
            return "OpenAI API đang giới hạn tốc độ hoặc hết quota, thử lại sau."
        if isinstance(e, openai.BadRequestError | openai.NotFoundError):
            # Request/config problem (model name, params); its message helps fix .env.
            log.error("OpenAI API error %s: %s", e.status_code, e.message)
            return f"OpenAI API lỗi {e.status_code}: {e.message}"
        if isinstance(e, openai.APIStatusError):
            log.error("OpenAI API error %s: %s", e.status_code, e.message)
            return f"OpenAI API lỗi {e.status_code}."
        if isinstance(e, openai.APIConnectionError):
            return "Không kết nối được OpenAI API."
        if isinstance(e, openai.OpenAIError):
            # Also raised by the client constructor when OPENAI_API_KEY is not set.
            if "credentials" in str(e).lower() or "api_key" in str(e):
                log.error("OpenAI API credentials missing")
                return "Chưa cấu hình OpenAI API (OPENAI_API_KEY)."
            log.error("OpenAI client error: %s", e)
            return "Lỗi khi gọi OpenAI API."
        return None


def _parse_call(call_id: str, name: str, arguments: str) -> ToolCall:
    try:
        args = json.loads(arguments or "{}")
    except json.JSONDecodeError:
        return ToolCall(call_id, name, {}, "arguments không phải JSON hợp lệ, gọi lại tool.")
    if not isinstance(args, dict):
        return ToolCall(call_id, name, {}, "arguments phải là một JSON object.")
    return ToolCall(call_id, name, args)


class OpenAIChatBackend(OpenAIBackend):
    """Chat Completions, for OpenAI-compatible servers without the Responses API (e.g. DeepSeek).

    History is Chat Completions messages. A reasoning model's `reasoning_content` (DeepSeek thinking
    mode) is kept on the assistant message so it goes back to the server during tool calls.
    """

    def __init__(
        self, config: AgentConfig, system: str, tools: list[dict[str, Any]], client: Any = None
    ):
        super().__init__(config, system, tools, client)
        self.tools = [
            {
                "type": "function",
                "function": {
                    "name": t["name"],
                    "description": t["description"],
                    "parameters": t["input_schema"],
                },
            }
            for t in tools
        ]

    def tool_results(self, results: list[tuple[str, str, bool]]) -> list[dict[str, Any]]:
        return [
            {
                "role": "tool",
                "tool_call_id": tid,
                "content": f"ERROR: {content}" if is_error else content,
            }
            for tid, content, is_error in results
        ]

    def _request(self, messages: list[dict[str, Any]]) -> dict[str, Any]:
        params: dict[str, Any] = {
            "model": self.config.model,
            "max_tokens": CHAT_MAX_TOKENS,
            "messages": [{"role": "system", "content": self.system}, *messages],
            "tools": self.tools,
            "stream": True,
        }
        if self.config.effort:
            params["reasoning_effort"] = self.config.effort
        return params

    def stream(
        self, messages: list[dict[str, Any]], sink: dict[str, Any]
    ) -> Iterator[dict[str, Any]]:
        last = time.monotonic()
        text: list[str] = []
        reasoning: list[str] = []
        refused = False
        calls: dict[int, dict[str, str]] = {}
        finish: str | None = None

        for chunk in self.client.chat.completions.create(**self._request(messages)):
            if not chunk.choices:
                continue
            choice = chunk.choices[0]
            delta = choice.delta
            if delta.content:
                text.append(delta.content)
                yield {"type": "text", "text": delta.content}
                last = time.monotonic()
            else:
                due, now = _pings(last)
                if due:
                    yield {"type": "ping"}
                    last = now
            extra = getattr(delta, "reasoning_content", None)
            if extra:
                reasoning.append(extra)
            if getattr(delta, "refusal", None):
                refused = True
            for tc in delta.tool_calls or []:
                acc = calls.setdefault(tc.index, {"id": "", "name": "", "arguments": ""})
                if tc.id:
                    acc["id"] = tc.id
                if tc.function and tc.function.name:
                    acc["name"] += tc.function.name
                if tc.function and tc.function.arguments:
                    acc["arguments"] += tc.function.arguments
            if choice.finish_reason:
                finish = choice.finish_reason

        message: dict[str, Any] = {"role": "assistant", "content": "".join(text)}
        if reasoning:
            message["reasoning_content"] = "".join(reasoning)
        tool_calls = []
        if calls:
            message["tool_calls"] = []
            for acc in (calls[i] for i in sorted(calls)):
                message["tool_calls"].append(
                    {
                        "id": acc["id"],
                        "type": "function",
                        "function": {"name": acc["name"], "arguments": acc["arguments"]},
                    }
                )
                tool_calls.append(_parse_call(acc["id"], acc["name"], acc["arguments"]))

        if refused or finish == "content_filter":
            stop = "refusal"
        elif finish == "length":
            stop = "max_tokens"
        else:
            stop = "tool_use" if tool_calls else "end"
        sink["turn"] = ModelTurn(stop=stop, messages=[message], tool_calls=tool_calls)


def make_backend(
    config: AgentConfig, system: str, tools: list[dict[str, Any]], client: Any = None
) -> Backend:
    if config.provider == "openai":
        cls = OpenAIChatBackend if config.api == "chat" else OpenAIBackend
        return cls(config, system, tools, client)
    return AnthropicBackend(config, system, tools, client)
