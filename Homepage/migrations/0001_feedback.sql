-- OwlCommander Homepage Cloudflare D1 (SQLite) feedback schema and index contract.
-- Defense #1 (R-100): every column used in WHERE, JOIN, or ORDER BY must be indexed.

CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  lang TEXT,
  country TEXT,
  ua TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_feedback_created_at
  ON feedback (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_feedback_lang_created_at
  ON feedback (lang, created_at DESC);
