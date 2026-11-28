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
  plus the kit v3.2 tools `monitor_campaign` (`scripts/monitor.py`) and `estimate_campaign_change`
  (`scripts/estimate_change.py`), with pydantic-validated input and per-conversation state; `app/agent.py` runs
  the tool loop (system prompt = kit SKILL.md + sub-skills + `knowledge/ui_copy.yaml`, `monitor.yaml`,
  `flow.yaml`) and streams NDJSON events to the web. `suggest_target` takes the v3.1 `custom_*` fields for a
  user-picked audience (`targeting.custom`). Both v3.2 tools only estimate / suggest; nothing applies a change.
- `app/llm.py` holds the LLM backends (`LLM_PROVIDER=anthropic|openai`): wire format, streaming and error
  messages per provider (OpenAI uses the Responses API, stateless with encrypted reasoning items in history).
  History is stored in the provider's format, so switching provider needs a new conversation.
- Storage (`app/store.py`): PostgreSQL only, `DATABASE_URL` required (fails fast when unset or unreachable),
  through a psycopg connection pool. `?` is a parameter, `?j` a JSON parameter (`jsonb`).
- Schema changes are numbered files in `migrations/` (`0004_<what>.sql`), applied in order at startup and
  recorded in `schema_migrations` (an advisory lock keeps instances from racing). Never edit an applied file;
  add a new one, idempotent where it can be (`IF NOT EXISTS`).
- Campaigns: every approved draft is one (`state["campaigns"][draft_id]`, `app/campaign.py`); only the
  human-only `/conversations/{id}/campaign/actions` endpoint changes them. `GET /campaigns` lists drafts and
  campaigns.
  Each campaign snapshots the approved payload; `app/simulation.py` generates deterministic aggregate mock
  rows for that snapshot, and the unchanged replay kit computes metrics. Actions affect days after the
  recorded action day. The human-only `PATCH /conversations/{id}/campaign` controls the scenario, simulated
  day, transaction sharing and weekly revenue. Scenario reset clears simulation adjustments. Existing
  campaigns are backfilled from their own draft payload. These controls do not connect to real MoMo APIs.
- Kit data: the kit's `mock_data/output/*.csv` live in Postgres (`kit_<name>` tables, all TEXT, migration
  0004), loaded from the kit's CSV the first time; the Cấu hình > Dữ liệu tab imports a CSV (same columns) or
  resets a table to the kit's file. The kit scripts read the tables, not the files: `app/kitdata.py` replaces
  `benchmark` / `replay`'s `read_csv`, and `s4_target` runs through `python -m app.s4_runner`, which points
  its `open` at the tables. A new kit column needs a new migration.
- Agent rules (Cấu hình page): `app/knowledge.py` stores overrides of the kit's `knowledge/*.yaml` in the DB
  and writes them into a runtime copy of the kit that the scripts run from (`KIT_RUNTIME_DIR`, default a
  temp dir); the vendored kit is never written. Only number / on-off leaves of the sections in `EDITABLE`
  change; `flow.yaml:agent_can_approve` is locked.
- Numbers come only from tools. Drafts are written to the DB as `pending_approval`; only the
  human-only `POST /api/v1/drafts/{id}/approve|reject` endpoints change that, never a tool.
- Env: `LLM_PROVIDER` (default `anthropic`). Anthropic: `ANTHROPIC_API_KEY`, optional `ANTHROPIC_MODEL` /
  `ANTHROPIC_EFFORT` / `ANTHROPIC_FALLBACKS`. OpenAI: `OPENAI_API_KEY`, optional `OPENAI_MODEL` /
  `OPENAI_REASONING_EFFORT`; `OPENAI_API=chat` + `OPENAI_BASE_URL` for Chat Completions servers (DeepSeek). Plus
  `DATABASE_URL` (Postgres, required). See `.env.example`.

## Commands

- Setup: `make install` (creates `.venv`)
- Run: `make run` (loads `.env` when present, so `DATABASE_URL` there points the local app at Postgres)
- Test: `.venv/bin/pytest` with `TEST_DATABASE_URL` (env or `.env`): a separate Postgres database whose
  name contains `test`; the tests drop its tables. `make ci` starts the GitHub runner's Postgres for it.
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
