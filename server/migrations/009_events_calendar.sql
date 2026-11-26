-- Events: things on the home's calendar. Dates and times are wall-clock in the home's zone.
CREATE TABLE events (
  id           TEXT PRIMARY KEY,
  home_id      TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  date         TEXT NOT NULL, -- YYYY-MM-DD
  time         TEXT, -- HH:MM, optional
  note         TEXT NOT NULL DEFAULT '',
  together     INTEGER NOT NULL DEFAULT 0 CHECK (together IN (0, 1)), -- time for the two of us
  source       TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'calendar')),
  external_uid TEXT, -- the calendar event it came from
  created_by   TEXT REFERENCES members (id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX events_home_date ON events (home_id, date);

-- A sport someone does every week at a fixed slot. It is an expectation, not a booking.
CREATE TABLE recurring_sports (
  id         TEXT PRIMARY KEY,
  home_id    TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  member_id  TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  sport_id   TEXT NOT NULL REFERENCES sports (id) ON DELETE CASCADE,
  weekday    INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7), -- 1 = Monday
  time       TEXT, -- HH:MM, optional
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX recurring_sports_home ON recurring_sports (home_id);

-- A booked workout can have a time of day.
ALTER TABLE workouts ADD COLUMN time TEXT;
