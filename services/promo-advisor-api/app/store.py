"""SQLite storage for conversations (model history + tool state + UI transcript) and campaign drafts.

`messages` is the model history in the LLM provider's own format; `transcript` is what the web shows
when a conversation is reopened (user text, agent text, tool trace, errors), provider-agnostic.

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

# Columns added after the first release; created on startup when an older DB lacks them.
CONVERSATION_COLUMNS = {
    "transcript": "TEXT NOT NULL DEFAULT '[]'",
    "title": "TEXT",
    "updated_at": "TEXT",
    "provider": "TEXT",
}
TITLE_MAX = 80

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
            have = {r["name"] for r in c.execute("PRAGMA table_info(conversations)")}
            for name, ddl in CONVERSATION_COLUMNS.items():
                if name not in have:
                    c.execute(f"ALTER TABLE conversations ADD COLUMN {name} {ddl}")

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
    def create_conversation(self, provider: str | None = None) -> str:
        cid = uuid.uuid4().hex
        now = now_iso()
        with self._conn() as c:
            c.execute(
                "INSERT INTO conversations (id, created_at, updated_at, messages, state, provider)"
                " VALUES (?, ?, ?, ?, ?, ?)",
                (cid, now, now, "[]", "{}", provider),
            )
        return cid

    def conversation_provider(self, cid: str) -> str | None:
        with self._conn() as c:
            row = c.execute("SELECT provider FROM conversations WHERE id = ?", (cid,)).fetchone()
        return row["provider"] if row else None

    def load_transcript(self, cid: str) -> list[dict[str, Any]] | None:
        with self._conn() as c:
            row = c.execute("SELECT transcript FROM conversations WHERE id = ?", (cid,)).fetchone()
        return None if row is None else json.loads(row["transcript"])

    def append_transcript(self, cid: str, entries: list[dict[str, Any]]) -> None:
        """Adds UI entries; the first user entry also names the conversation."""
        with self._conn() as c:
            row = c.execute(
                "SELECT transcript, title FROM conversations WHERE id = ?", (cid,)
            ).fetchone()
            if row is None:
                return
            transcript = json.loads(row["transcript"]) + entries
            title = row["title"] or next(
                (_title(e["text"]) for e in entries if e.get("role") == "user" and e.get("text")),
                None,
            )
            c.execute(
                "UPDATE conversations SET transcript = ?, title = ?, updated_at = ? WHERE id = ?",
                (json.dumps(transcript, ensure_ascii=False), title, now_iso(), cid),
            )

    def delete_conversation(self, cid: str) -> bool:
        """Removes the chat; its drafts stay as the record of what a human approved or rejected."""
        with self._conn() as c:
            return c.execute("DELETE FROM conversations WHERE id = ?", (cid,)).rowcount > 0

    def list_conversations(self, limit: int = 30) -> list[dict[str, Any]]:
        """Conversations with at least one turn, most recently used first."""
        with self._conn() as c:
            rows = c.execute(
                "SELECT id, title, created_at, updated_at, json_array_length(transcript) AS entries"
                " FROM conversations WHERE json_array_length(transcript) > 0"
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


def _title(text: str) -> str:
    """'[UI] ...' button text keeps only its first sentence; long text is cut on a word."""
    t = text.removeprefix("[UI]").strip()
    if text.startswith("[UI]"):
        t = t.split(". ")[0]
    if len(t) <= TITLE_MAX:
        return t
    return t[:TITLE_MAX].rsplit(" ", 1)[0] + "…"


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
