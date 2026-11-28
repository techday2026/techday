-- The campaign / draft list is ordered by the latest decision or creation.
CREATE INDEX IF NOT EXISTS drafts_activity ON drafts ((COALESCE(decided_at, created_at)) DESC);
