-- Calendar bridges. A link is a public iCloud calendar (ICS) that the server polls:
--   kind 'sport': one per person; events that name one of their sports become booked workouts
--   kind 'us'   : one per home (member_id is NULL); every event becomes an event "together"
-- The URL is a secret (anyone who has it can read the calendar), so it is stored encrypted.
CREATE TABLE calendar_links (
  id            TEXT PRIMARY KEY,
  home_id       TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  member_id     TEXT REFERENCES members (id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('sport', 'us')),
  url_encrypted TEXT NOT NULL, -- AES-256-GCM, key from the server's environment
  etag          TEXT,
  last_modified TEXT,
  last_checked  TEXT,
  failures      INTEGER NOT NULL DEFAULT 0, -- failed reads in a row
  last_error    TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((kind = 'sport') = (member_id IS NOT NULL))
);
CREATE UNIQUE INDEX calendar_links_sport ON calendar_links (member_id) WHERE kind = 'sport';
CREATE UNIQUE INDEX calendar_links_us ON calendar_links (home_id) WHERE kind = 'us';

-- Our own feed, GET /api/ics/<secret>.ics. The hash finds the home; the encrypted copy lets
-- the home see its link again. Regenerating replaces both, which cuts off the old link.
ALTER TABLE homes ADD COLUMN ics_secret_hash TEXT;
ALTER TABLE homes ADD COLUMN ics_secret_encrypted TEXT;
CREATE UNIQUE INDEX homes_ics_secret_hash ON homes (ics_secret_hash);

-- Rows imported from a calendar are matched by the calendar's own id for the event.
CREATE INDEX workouts_external_uid ON workouts (member_id, external_uid);
CREATE INDEX events_external_uid ON events (home_id, external_uid);
