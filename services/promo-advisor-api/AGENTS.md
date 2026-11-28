# promo-advisor-api

Python FastAPI service. App factory in `app/main.py`, tests in `tests/`. Listens on `$PORT` (default 8000).

## Auth

- Single shared password from env `APP_PASSWORD` (required; the app refuses to start without it).
  Optional `SESSION_SECRET` (>= 32 chars) signs the session cookie; see `.env.example`.
- `POST /api/v1/auth/login` sets an HttpOnly cookie on path `/api`; `/api/v1/auth/session` checks it.
- New API routes go on a router with `Depends(require_session)` (see `app/main.py`); only `/health`
  and the auth endpoints are public.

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
