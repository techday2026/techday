-- Conversations (model history + tool state + web transcript) and campaign drafts.
-- IF NOT EXISTS: databases created before migrations existed already have these tables.
CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    messages JSONB NOT NULL,
    state JSONB NOT NULL
);
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS transcript JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS updated_at TEXT;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS provider TEXT;
CREATE INDEX IF NOT EXISTS conversations_updated_at ON conversations (updated_at);

CREATE TABLE IF NOT EXISTS drafts (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL,
    decided_at TEXT,
    decided_by TEXT,
    decision_note TEXT,
    payload JSONB NOT NULL,
    brief_markdown TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS drafts_conversation_id ON drafts (conversation_id);
