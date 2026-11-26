-- Web Push: one row per device a person turned notifications on for. The subscription
-- (the push service's address and the device's keys) is stored encrypted; its hash only
-- serves to recognise the same device again.
CREATE TABLE push_subscriptions (
  id                     TEXT PRIMARY KEY,
  home_id                TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  member_id              TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  endpoint_hash          TEXT NOT NULL UNIQUE,
  subscription_encrypted TEXT NOT NULL,
  failures               INTEGER NOT NULL DEFAULT 0,
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX push_subscriptions_member ON push_subscriptions (member_id);

-- The feed for the updates card: what someone in the home did, in a few words.
CREATE TABLE activity (
  id         TEXT PRIMARY KEY,
  home_id    TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  member_id  TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  section    TEXT NOT NULL CHECK (section IN ('meals', 'shopping', 'exercise', 'events')),
  text       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX activity_home_created ON activity (home_id, created_at);

-- One-tap messages between the people of a home.
CREATE TABLE nudges (
  id          TEXT PRIMARY KEY,
  home_id     TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  from_member TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  to_member   TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('book_sport', 'booked_mine', 'what_eating', 'going_shopping')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  read_at     TEXT
);
CREATE INDEX nudges_to_member ON nudges (to_member, created_at);

-- Everything newer than this is "unread" for the person.
ALTER TABLE members ADD COLUMN updates_seen_at TEXT;

-- The Sunday planning reminder, HH:MM in the home's time zone.
ALTER TABLE homes ADD COLUMN reminder_time TEXT NOT NULL DEFAULT '18:00';

-- Scheduled jobs. A row means "this occurrence of this job was handled", so each one runs
-- exactly once, also when it was missed because the server was down. scope is a home id,
-- or '' for jobs of the whole server.
CREATE TABLE job_runs (
  job    TEXT NOT NULL,
  scope  TEXT NOT NULL,
  key    TEXT NOT NULL, -- the occurrence: the date it was due
  ran_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (job, scope, key)
);

-- Failures in a row, per job; three of them alert the system admins.
CREATE TABLE job_failures (
  job      TEXT NOT NULL,
  scope    TEXT NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (job, scope)
);
