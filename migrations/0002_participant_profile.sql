-- Background data asked for after consent: age, mother tongue and the LexTALE vocabulary test.
ALTER TABLE users ADD COLUMN age INTEGER;
ALTER TABLE users ADD COLUMN native_language TEXT;
ALTER TABLE users ADD COLUMN profile_at TEXT;
ALTER TABLE users ADD COLUMN lextale_score REAL;
ALTER TABLE users ADD COLUMN lextale_at TEXT;

-- One row per LexTALE trial; item/is_word are copied in like sentence/word in annotations.
CREATE TABLE lextale_responses (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idx         INTEGER NOT NULL,
  item        TEXT NOT NULL,
  is_word     INTEGER NOT NULL,
  answer      INTEGER NOT NULL,
  rt_ms       INTEGER,
  PRIMARY KEY (user_id, idx)
);
