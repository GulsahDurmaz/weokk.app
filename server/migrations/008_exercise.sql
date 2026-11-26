-- Exercise: each person's own sports and workouts. Both belong to a person; home_id is
-- stored as well so that every query can be scoped to the home like everything else.
CREATE TABLE sports (
  id         TEXT PRIMARY KEY,
  home_id    TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  member_id  TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX sports_member_id ON sports (member_id);

CREATE TABLE workouts (
  id           TEXT PRIMARY KEY,
  home_id      TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  member_id    TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  sport_id     TEXT REFERENCES sports (id) ON DELETE SET NULL,
  date         TEXT NOT NULL, -- YYYY-MM-DD in the home's time zone; no time, no duration
  state        TEXT NOT NULL CHECK (state IN ('booked', 'done')),
  source       TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'calendar')),
  external_uid TEXT, -- the calendar event it came from
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX workouts_member_date ON workouts (member_id, date);
CREATE INDEX workouts_home_date ON workouts (home_id, date);
