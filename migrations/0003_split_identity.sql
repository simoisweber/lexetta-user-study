-- Identity and research data are split into two sides that the admin dashboard never joins.
--
--   Nickname side: accounts, sessions, chests, lottery_tickets
--     Who someone is (nickname + password) and what they won, so rewards can be handed out.
--
--   Study side:    participants, annotations, lextale_responses
--     The research data, keyed by study_id: a second random id with no relation to the
--     nickname. Nothing on this side stores a name.
--
-- accounts.study_id is the only place the two sides meet. It is deliberately not a foreign
-- key, it is read only while serving a logged-in request, and no admin query touches it.
--
-- Rebuilds the schema from scratch (the study had no real participants at this point).

DROP TABLE IF EXISTS lextale_responses;
DROP TABLE IF EXISTS lottery_tickets;
DROP TABLE IF EXISTS chests;
DROP TABLE IF EXISTS annotations;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS users;

-- ---------- nickname side ----------

CREATE TABLE accounts (
  id          TEXT PRIMARY KEY,
  username    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pw_hash     TEXT NOT NULL,
  pw_salt     TEXT NOT NULL,
  study_id    TEXT NOT NULL UNIQUE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at  TEXT NOT NULL
);
CREATE INDEX sessions_account ON sessions(account_id);

-- One row per opened chest; rewards is a JSON array of the rewards drawn at opening time.
CREATE TABLE chests (
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  chest_id    TEXT NOT NULL,
  rewards     TEXT NOT NULL,
  opened_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (account_id, chest_id)
);

CREATE TABLE lottery_tickets (
  number      INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  chest_id    TEXT NOT NULL,
  reward_id   TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (account_id, reward_id)
);

-- ---------- study side ----------

CREATE TABLE participants (
  study_id        TEXT PRIMARY KEY,
  age             INTEGER,
  native_language TEXT,
  lextale_score   REAL,
  consent_at      TEXT,
  profile_at      TEXT,
  lextale_at      TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

-- sentence/word are copied in so the data stays interpretable even if the items change later.
CREATE TABLE annotations (
  study_id    TEXT NOT NULL REFERENCES participants(study_id) ON DELETE CASCADE,
  item_id     TEXT NOT NULL,
  rating      INTEGER NOT NULL,
  rt_ms       INTEGER,
  sentence    TEXT NOT NULL,
  word        TEXT NOT NULL,
  word_start  INTEGER NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (study_id, item_id)
);

-- One row per LexTALE trial; item/is_word are copied in like sentence/word in annotations.
CREATE TABLE lextale_responses (
  study_id    TEXT NOT NULL REFERENCES participants(study_id) ON DELETE CASCADE,
  idx         INTEGER NOT NULL,
  item        TEXT NOT NULL,
  is_word     INTEGER NOT NULL,
  answer      INTEGER NOT NULL,
  rt_ms       INTEGER,
  PRIMARY KEY (study_id, idx)
);
