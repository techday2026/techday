"""SQLite storage for conversations (model history + tool state) and campaign drafts.

Sandbox only: drafts never leave this DB (no production voucher API).
"""

import json
import sqlite3
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

SCHEMA = """
CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    messages TEXT NOT NULL,
    state TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS drafts (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL,
    decided_at TEXT,
    decided_by TEXT,
    decision_note TEXT,
    payload TEXT NOT NULL,
    brief_markdown TEXT NOT NULL
);
"""

DRAFT_PENDING = "pending_approval"
DRAFT_APPROVED = "approved"
DRAFT_REJECTED = "rejected"


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


class DraftNotFound(Exception):
    pass


class DraftAlreadyDecided(Exception):
    pass


class Store:
    def __init__(self, db_path: Path) -> None:
        db_path.parent.mkdir(parents=True, exist_ok=True)
        self.db_path = db_path
        with self._conn() as c:
            c.executescript(SCHEMA)

    @contextmanager
    def _conn(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path, timeout=10)
        conn.row_factory = sqlite3.Row
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    # conversations -------------------------------------------------------
    def create_conversation(self) -> str:
        cid = uuid.uuid4().hex
        with self._conn() as c:
            c.execute(
                "INSERT INTO conversations (id, created_at, messages, state) VALUES (?, ?, ?, ?)",
                (cid, now_iso(), "[]", "{}"),
            )
        return cid

    def load_conversation(self, cid: str) -> tuple[list[dict[str, Any]], dict[str, Any]] | None:
        with self._conn() as c:
            row = c.execute(
                "SELECT messages, state FROM conversations WHERE id = ?", (cid,)
            ).fetchone()
        if row is None:
            return None
        return json.loads(row["messages"]), json.loads(row["state"])

    def save_conversation(
        self, cid: str, messages: list[dict[str, Any]], state: dict[str, Any]
    ) -> None:
        with self._conn() as c:
            c.execute(
                "UPDATE conversations SET messages = ?, state = ? WHERE id = ?",
                (
                    json.dumps(messages, ensure_ascii=False),
                    json.dumps(state, ensure_ascii=False),
                    cid,
                ),
            )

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
                " brief_markdown) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    draft["draft_id"],
                    conversation_id,
                    DRAFT_PENDING,
                    draft["created_at"],
                    "agent",
                    json.dumps(payload, ensure_ascii=False),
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


def _draft_row(row: sqlite3.Row) -> dict[str, Any]:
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
        "payload": json.loads(row["payload"]),
    }
