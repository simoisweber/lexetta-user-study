CREATE TABLE users (
  id          TEXT PRIMARY KEY,
  username    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pw_hash     TEXT NOT NULL,
  pw_salt     TEXT NOT NULL,
  consent_at  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TEXT NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- sentence/word are copied in so the data stays interpretable even if items.tsv changes later.
CREATE TABLE annotations (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id     TEXT NOT NULL,
  rating      INTEGER NOT NULL,
  rt_ms       INTEGER,
  sentence    TEXT NOT NULL,
  word        TEXT NOT NULL,
  word_start  INTEGER NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, item_id)
);

-- One row per opened chest; rewards is a JSON array of {id, ticket?} drawn at opening time.
CREATE TABLE chests (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chest_id    TEXT NOT NULL,
  rewards     TEXT NOT NULL,
  opened_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, chest_id)
);

CREATE TABLE lottery_tickets (
  number      INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chest_id    TEXT NOT NULL,
  reward_id   TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, reward_id)
);
