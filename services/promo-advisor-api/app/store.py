"""Storage for conversations (model history + tool state + UI transcript) and campaign drafts.

PostgreSQL at DATABASE_URL (required). The schema is the numbered SQL files in migrations/, applied in
order at startup and recorded in `schema_migrations`; a new table or column is a new file, never an edit
of an applied one. In queries, `?` is a parameter and `?j` a JSON parameter (jsonb).

`messages` is the model history in the LLM provider's own format; `transcript` is what the web shows
when a conversation is reopened (user text, agent text, tool trace, errors), provider-agnostic.

Sandbox only: drafts never leave this DB (no production voucher API).
"""

import json
import os
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool, PoolTimeout

MIGRATIONS_DIR = Path(__file__).resolve().parents[1] / "migrations"
# Any constant works: it only keeps two instances from migrating the same DB at once.
MIGRATION_LOCK_ID = 7_340_201
TITLE_MAX = 80
CONNECT_TIMEOUT_SECONDS = 5
POOL_MAX_SIZE = 10

DRAFT_PENDING = "pending_approval"
DRAFT_APPROVED = "approved"
DRAFT_REJECTED = "rejected"


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="microseconds")


def _dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


def _loads(value: Any) -> Any:
    """jsonb comes back decoded; a JSON string stored as text is decoded here."""
    return json.loads(value) if isinstance(value, str) else value


class DraftNotFound(Exception):
    pass


class DraftAlreadyDecided(Exception):
    pass


class _Conn:
    """A pooled connection that takes `?` / `?j` placeholders."""

    def __init__(self, raw: Any) -> None:
        self.raw = raw

    def execute(self, sql: str, params: tuple[Any, ...] = ()) -> Any:
        return self.raw.execute(sql.replace("?j", "%s::jsonb").replace("?", "%s"), params)


def migration_files() -> list[tuple[str, Path]]:
    """(version, file) in order; the version is the file name without .sql (e.g. 0001_init)."""
    return [(f.stem, f) for f in sorted(MIGRATIONS_DIR.glob("*.sql"))]


class Store:
    def __init__(self, url: str) -> None:
        """url: postgres:// or postgresql:// (DATABASE_URL)."""
        if not url.startswith(("postgres://", "postgresql://")):
            raise ValueError("DATABASE_URL must be a postgres:// or postgresql:// URL")
        self.url = url
        # Reuse connections: a remote Postgres costs a round trip per new connection.
        self.pool = ConnectionPool(
            url,
            min_size=1,
            max_size=POOL_MAX_SIZE,
            kwargs={"row_factory": dict_row, "connect_timeout": CONNECT_TIMEOUT_SECONDS},
            check=ConnectionPool.check_connection,
            timeout=CONNECT_TIMEOUT_SECONDS * 2,
            open=False,
        )
        # Fails fast at startup when the DB is unreachable.
        try:
            self.pool.open(wait=True, timeout=CONNECT_TIMEOUT_SECONDS)
        except PoolTimeout:
            self.pool.close()
            raise ConnectionError(
                f"cannot connect to Postgres at DATABASE_URL within {CONNECT_TIMEOUT_SECONDS}s"
            ) from None
        self.applied = self.migrate()

    @classmethod
    def from_env(cls) -> Store:
        url = os.environ.get("DATABASE_URL", "").strip()
        if not url:
            raise RuntimeError("DATABASE_URL is required (postgresql://user:password@host:5432/db)")
        return cls(url)

    @property
    def kind(self) -> str:
        return "postgres"

    def close(self) -> None:
        self.pool.close()

    def migrate(self) -> list[str]:
        """Applies the migrations this DB has not run yet, each in its own transaction. Returns them."""
        done: list[str] = []
        with self._conn() as c:
            c.execute(
                "CREATE TABLE IF NOT EXISTS schema_migrations"
                " (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)"
            )
        for version, path in migration_files():
            with self._conn() as c:
                # Serialises concurrent starts; released at the end of this transaction.
                c.execute("SELECT pg_advisory_xact_lock(?)", (MIGRATION_LOCK_ID,))
                row = c.execute(
                    "SELECT 1 FROM schema_migrations WHERE version = ?", (version,)
                ).fetchone()
                if row is not None:
                    continue
                # A file holds several statements: run without parameters (no placeholder rewrite).
                c.raw.execute(path.read_text("utf-8"))
                c.execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)",
                    (version, now_iso()),
                )
                done.append(version)
        return done

    @contextmanager
    def _conn(self) -> Iterator[_Conn]:
        """One transaction: committed when the block ends, rolled back on an exception."""
        with self.pool.connection() as conn:
            yield _Conn(conn)

    # conversations -------------------------------------------------------
    def create_conversation(self, provider: str | None = None) -> str:
        cid = uuid.uuid4().hex
        now = now_iso()
        with self._conn() as c:
            c.execute(
                "INSERT INTO conversations (id, created_at, updated_at, messages, state, provider)"
                " VALUES (?, ?, ?, ?j, ?j, ?)",
                (cid, now, now, "[]", "{}", provider),
            )
        return cid

    def conversation_meta(self, cid: str) -> dict[str, Any] | None:
        """Title, last use and state of one conversation."""
        with self._conn() as c:
            row = c.execute(
                "SELECT id, title, created_at, updated_at, state FROM conversations WHERE id = ?",
                (cid,),
            ).fetchone()
        if row is None:
            return None
        return {
            "id": row["id"],
            "title": row["title"] or "Phiên không tên",
            "updated_at": row["updated_at"] or row["created_at"],
            "state": _loads(row["state"]) or {},
        }

    def set_title(self, cid: str, title: str) -> None:
        with self._conn() as c:
            c.execute("UPDATE conversations SET title = ? WHERE id = ?", (_title(title), cid))

    def conversation_provider(self, cid: str) -> str | None:
        with self._conn() as c:
            row = c.execute("SELECT provider FROM conversations WHERE id = ?", (cid,)).fetchone()
        return row["provider"] if row else None

    def load_transcript(self, cid: str) -> list[dict[str, Any]] | None:
        with self._conn() as c:
            row = c.execute("SELECT transcript FROM conversations WHERE id = ?", (cid,)).fetchone()
        return None if row is None else _loads(row["transcript"])

    def append_transcript(self, cid: str, entries: list[dict[str, Any]]) -> None:
        """Adds UI entries; the first user entry also names the conversation."""
        lock = " FOR UPDATE"
        with self._conn() as c:
            row = c.execute(
                "SELECT transcript, title FROM conversations WHERE id = ?" + lock, (cid,)
            ).fetchone()
            if row is None:
                return
            transcript = _loads(row["transcript"]) + entries
            title = row["title"] or next(
                (_title(e["text"]) for e in entries if e.get("role") == "user" and e.get("text")),
                None,
            )
            c.execute(
                "UPDATE conversations SET transcript = ?j, title = ?, updated_at = ? WHERE id = ?",
                (_dumps(transcript), title, now_iso(), cid),
            )

    def delete_conversation(self, cid: str) -> bool:
        """Removes the chat; its drafts stay as the record of what a human approved or rejected."""
        with self._conn() as c:
            return c.execute("DELETE FROM conversations WHERE id = ?", (cid,)).rowcount > 0

    def list_conversations(self, limit: int = 30) -> list[dict[str, Any]]:
        """Conversations with at least one turn, most recently used first."""
        length = "jsonb_array_length"
        with self._conn() as c:
            rows = c.execute(
                f"SELECT id, title, created_at, updated_at, {length}(transcript) AS entries"
                f" FROM conversations WHERE {length}(transcript) > 0"
                " ORDER BY COALESCE(updated_at, created_at) DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [
            {
                "id": r["id"],
                "title": r["title"] or "Phiên không tên",
                "created_at": r["created_at"],
                "updated_at": r["updated_at"] or r["created_at"],
                "entries": r["entries"],
            }
            for r in rows
        ]

    def list_drafts(self, status: str | None = None) -> list[dict[str, Any]]:
        """Drafts (optionally of one status), most recent activity first."""
        where, params = (" WHERE status = ?", (status,)) if status else ("", ())
        with self._conn() as c:
            rows = c.execute(
                "SELECT id, conversation_id, status, created_at, decided_at, payload FROM drafts"
                + where
                + " ORDER BY COALESCE(decided_at, created_at) DESC",
                params,
            ).fetchall()
        return [
            {
                "draft_id": r["id"],
                "conversation_id": r["conversation_id"],
                "draft_status": r["status"],
                "created_at": r["created_at"],
                "decided_at": r["decided_at"],
                "payload": _loads(r["payload"]),
            }
            for r in rows
        ]

    def approved_drafts(self) -> list[dict[str, Any]]:
        """Approved drafts: each one is a campaign."""
        return self.list_drafts(DRAFT_APPROVED)

    def drafts_with_conversations(self) -> list[tuple[dict[str, Any], dict[str, Any] | None]]:
        """Every draft with its conversation (title, last use, state) in one query; None when deleted."""
        with self._conn() as c:
            rows = c.execute(
                "SELECT d.id, d.conversation_id, d.status, d.created_at, d.decided_at, d.payload,"
                " c.id AS cid, c.title, c.created_at AS c_created, c.updated_at, c.state"
                " FROM drafts d LEFT JOIN conversations c ON c.id = d.conversation_id"
                " ORDER BY COALESCE(d.decided_at, d.created_at) DESC"
            ).fetchall()
        out = []
        for r in rows:
            draft = {
                "draft_id": r["id"],
                "conversation_id": r["conversation_id"],
                "draft_status": r["status"],
                "created_at": r["created_at"],
                "decided_at": r["decided_at"],
                "payload": _loads(r["payload"]),
            }
            conv = None
            if r["cid"] is not None:
                conv = {
                    "id": r["cid"],
                    "title": r["title"] or "Phiên không tên",
                    "updated_at": r["updated_at"] or r["c_created"],
                    "state": _loads(r["state"]) or {},
                }
            out.append((draft, conv))
        return out

    def load_conversation(self, cid: str) -> tuple[list[dict[str, Any]], dict[str, Any]] | None:
        with self._conn() as c:
            row = c.execute(
                "SELECT messages, state FROM conversations WHERE id = ?", (cid,)
            ).fetchone()
        if row is None:
            return None
        return _loads(row["messages"]), _loads(row["state"])

    def save_conversation(
        self, cid: str, messages: list[dict[str, Any]], state: dict[str, Any]
    ) -> None:
        with self._conn() as c:
            c.execute(
                "UPDATE conversations SET messages = ?j, state = ?j WHERE id = ?",
                (_dumps(messages), _dumps(state), cid),
            )

    def save_state(self, cid: str, state: dict[str, Any]) -> None:
        """State only (human actions between turns); history is untouched."""
        with self._conn() as c:
            c.execute("UPDATE conversations SET state = ?j WHERE id = ?", (_dumps(state), cid))

    # config overrides (Cấu hình page) ---------------------------------------
    def config_version(self) -> str:
        """Changes whenever an override is saved or removed (count + latest write)."""
        with self._conn() as c:
            row = c.execute(
                "SELECT COUNT(*) AS n, MAX(changed_at) AS latest FROM config_history"
            ).fetchone()
        return f"{row['n']}|{row['latest'] or ''}"

    def load_overrides(self) -> dict[str, Any]:
        with self._conn() as c:
            rows = c.execute("SELECT path, value FROM config_overrides").fetchall()
        return {r["path"]: _loads(r["value"]) for r in rows}

    def save_overrides(self, sets: list[tuple[str, Any]], entries: list[dict[str, Any]]) -> None:
        """Upserts (value) or removes (None) overrides and logs each change, in one transaction."""
        at = now_iso()
        with self._conn() as c:
            for path, value in sets:
                c.execute("DELETE FROM config_overrides WHERE path = ?", (path,))
                if value is not None:
                    c.execute(
                        "INSERT INTO config_overrides (path, value, updated_at) VALUES (?, ?j, ?)",
                        (path, _dumps(value), at),
                    )
            for e in entries:
                c.execute(
                    "INSERT INTO config_history (id, changed_at, path, value_before, value_after, was_reset)"
                    " VALUES (?, ?, ?, ?j, ?j, ?)",
                    (
                        uuid.uuid4().hex,
                        at,
                        e["path"],
                        _dumps(e["before"]),
                        _dumps(e["after"]),
                        1 if e["reset"] else 0,
                    ),
                )

    def config_history(self, limit: int = 100) -> list[dict[str, Any]]:
        with self._conn() as c:
            rows = c.execute(
                "SELECT changed_at, path, value_before, value_after, was_reset FROM config_history"
                " ORDER BY changed_at DESC, id LIMIT ?",
                (limit,),
            ).fetchall()
        return [
            {
                "at": r["changed_at"],
                "path": r["path"],
                "before": _loads(r["value_before"]),
                "after": _loads(r["value_after"]),
                "reset": bool(r["was_reset"]),
            }
            for r in rows
        ]

    # drafts --------------------------------------------------------------
    def create_draft(
        self, conversation_id: str, payload: dict[str, Any], brief_markdown: str
    ) -> dict[str, Any]:
        draft = {
            "draft_id": "DRAFT-" + uuid.uuid4().hex[:8].upper(),
            "conversation_id": conversation_id,
            "status": DRAFT_PENDING,
            "created_at": now_iso(),
            "created_by": "agent",
        }
        with self._conn() as c:
            c.execute(
                "INSERT INTO drafts (id, conversation_id, status, created_at, created_by, payload,"
                " brief_markdown) VALUES (?, ?, ?, ?, ?, ?j, ?)",
                (
                    draft["draft_id"],
                    conversation_id,
                    DRAFT_PENDING,
                    draft["created_at"],
                    "agent",
                    _dumps(payload),
                    brief_markdown,
                ),
            )
        return {**draft, "brief_markdown": brief_markdown}

    def get_draft(self, draft_id: str) -> dict[str, Any]:
        with self._conn() as c:
            row = c.execute("SELECT * FROM drafts WHERE id = ?", (draft_id,)).fetchone()
        if row is None:
            raise DraftNotFound(draft_id)
        return _draft_row(row)

    def decide_draft(self, draft_id: str, status: str, note: str | None) -> dict[str, Any]:
        """Human decision. Only a pending draft can be decided, exactly once."""
        with self._conn() as c:
            cur = c.execute(
                "UPDATE drafts SET status = ?, decided_at = ?, decided_by = 'human', decision_note = ?"
                " WHERE id = ? AND status = ?",
                (status, now_iso(), note, draft_id, DRAFT_PENDING),
            )
            if cur.rowcount == 0:
                exists = c.execute("SELECT 1 FROM drafts WHERE id = ?", (draft_id,)).fetchone()
                if exists is None:
                    raise DraftNotFound(draft_id)
                raise DraftAlreadyDecided(draft_id)
        return self.get_draft(draft_id)


def _title(text: str) -> str:
    """'[UI] ...' button text keeps only its first sentence; long text is cut on a word."""
    t = text.removeprefix("[UI]").strip()
    if text.startswith("[UI]"):
        t = t.split(". ")[0]
    if len(t) <= TITLE_MAX:
        return t
    return t[:TITLE_MAX].rsplit(" ", 1)[0] + "…"


def _draft_row(row: Any) -> dict[str, Any]:
    return {
        "draft_id": row["id"],
        "conversation_id": row["conversation_id"],
        "status": row["status"],
        "created_at": row["created_at"],
        "created_by": row["created_by"],
        "decided_at": row["decided_at"],
        "decided_by": row["decided_by"],
        "decision_note": row["decision_note"],
        "brief_markdown": row["brief_markdown"],
        "payload": _loads(row["payload"]),
    }
