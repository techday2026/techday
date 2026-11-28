"""Tests run on a dedicated Postgres: TEST_DATABASE_URL (env or .env). Its tables are dropped and
recreated by the tests, so the database name must contain "test"; the real DATABASE_URL is never used.
"""

import os
from pathlib import Path
from urllib.parse import urlparse

import pytest
from dotenv import dotenv_values

_ENV_FILE = Path(__file__).resolve().parents[1] / ".env"
TEST_URL = (
    os.environ.get("TEST_DATABASE_URL") or dotenv_values(_ENV_FILE).get("TEST_DATABASE_URL") or ""
).strip()
if not TEST_URL:
    pytest.exit(
        "Cần TEST_DATABASE_URL: một Postgres riêng cho test (bảng sẽ bị xoá), vd"
        " postgresql://postgres:postgres@localhost:5432/promo_advisor_test. Đặt trong env hoặc .env.",
        returncode=4,
    )
if "test" not in (urlparse(TEST_URL).path or "").lower():
    pytest.exit("TEST_DATABASE_URL phải trỏ tới database có chữ 'test' trong tên", returncode=4)

# Set before app.main is imported: the module builds the app (and its Store) at import time.
os.environ["DATABASE_URL"] = TEST_URL
os.environ.setdefault("APP_PASSWORD", "test-password")
os.environ.setdefault("COOKIE_SECURE", "false")

from app import knowledge  # noqa: E402
from app.store import Store  # noqa: E402

# kit_* data tables are not dropped: they hold the kit data every test reads.
TABLES = "conversations, drafts, config_overrides, config_history, schema_migrations"
_open: list[Store] = []


def reset_db() -> None:
    import psycopg

    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        conn.execute(f"DROP TABLE IF EXISTS {TABLES}")


def make_store(tmp_path: Path | None = None) -> Store:
    """A Store on an empty test database (all tables dropped, migrations re-run)."""
    reset_db()
    store = Store(TEST_URL)
    _open.append(store)
    return store


@pytest.fixture(scope="session", autouse=True)
def _kit_data() -> None:
    """The kit_* data tables are kept between tests (reset_db leaves them): load them once."""
    from app import kitdata

    make_store()
    kitdata.ensure_loaded()
    yield
    kitdata.close()


@pytest.fixture(autouse=True)
def _cleanup() -> None:
    yield
    # Close pools so a long run does not exhaust Postgres connections.
    while _open:
        _open.pop().close()
    # Config edits from one test must not leak into the next (the runtime kit is per process).
    if knowledge._applied_version is not None:
        knowledge.write_runtime({})
        knowledge._applied_version = None
