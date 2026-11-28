# promo-advisor-api

Python FastAPI service. App factory in `app/main.py`, tests in `tests/`. Listens on `$PORT` (default 8000).

## Auth

- Single shared password from env `APP_PASSWORD` (required; the app refuses to start without it).
  Optional `SESSION_SECRET` (>= 32 chars) signs the session cookie; see `.env.example`.
- `POST /api/v1/auth/login` sets an HttpOnly cookie on path `/api`; `/api/v1/auth/session` checks it.
- New API routes go on a router with `Depends(require_session)` (see `app/main.py`); only `/health`
  and the auth endpoints are public.

## Agent

- `kit/promo-advisor/` is the DA kit, vendored unmodified (SKILL.md, knowledge YAML, scripts, mock data
  incl. the district aggregate). Update it by copying a new kit drop over it; `tests/test_kit.py` runs the
  kit's own test scripts. Never hardcode its thresholds in `app/`.
- `app/kit.py` wraps the scripts; `app/tools.py` exposes the five tools of `kit/promo-advisor/tool_contract.json`
  with pydantic-validated input and per-conversation state; `app/agent.py` runs the tool loop
  (system prompt = kit SKILL.md + sub-skills) and streams NDJSON events to the web.
- `app/llm.py` holds the LLM backends (`LLM_PROVIDER=anthropic|openai`): wire format, streaming and error
  messages per provider (OpenAI uses the Responses API, stateless with encrypted reasoning items in history).
  History is stored in the provider's format, so switching provider needs a new conversation.
- Numbers come only from tools. Drafts are written to SQLite (`DATA_DIR`) as `pending_approval`; only the
  human-only `POST /api/v1/drafts/{id}/approve|reject` endpoints change that, never a tool.
- Env: `LLM_PROVIDER` (default `anthropic`). Anthropic: `ANTHROPIC_API_KEY`, optional `ANTHROPIC_MODEL` /
  `ANTHROPIC_EFFORT` / `ANTHROPIC_FALLBACKS`. OpenAI: `OPENAI_API_KEY`, optional `OPENAI_MODEL` /
  `OPENAI_REASONING_EFFORT`; `OPENAI_API=chat` + `OPENAI_BASE_URL` for Chat Completions servers (DeepSeek). Plus `DATA_DIR`. See `.env.example`.

## Commands

- Setup: `make install` (creates `.venv`)
- Run: `make run`
- Test: `.venv/bin/pytest`
- Lint/format: `make lint` / `make format` (ruff)

## Conventions

- Dependencies pinned in `requirements.txt` (runtime) and `requirements-dev.txt` (dev/test).
- Request/response bodies use Pydantic models, not raw dicts, for anything beyond trivial endpoints.
- Type hints on all functions.
- Tests use `fastapi.testclient.TestClient`.

## Review guidelines (FastAPI)

- Blocking I/O (sync DB/HTTP clients, `time.sleep`) inside `async def` endpoints.
- Missing Pydantic validation, or `response_model` that leaks internal fields.
- Unpinned or added-but-unused dependencies in the requirements files.
