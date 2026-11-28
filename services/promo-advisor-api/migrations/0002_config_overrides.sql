-- Agent rules edited on the Cấu hình page: overrides of the kit's knowledge/*.yaml, and their history.
CREATE TABLE IF NOT EXISTS config_overrides (
    path TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS config_history (
    id TEXT PRIMARY KEY,
    changed_at TEXT NOT NULL,
    path TEXT NOT NULL,
    value_before JSONB,
    value_after JSONB,
    was_reset INTEGER NOT NULL DEFAULT 0
);
