-- Workouts now come only from calendars, and a calendar cannot say whose booking it is.
-- So a workout may have no owner yet (member_id NULL: it is in the home's pool), carries
-- its own label (the sport name found in the title, otherwise the title) instead of a
-- reference to somebody's personal sport, and remembers which link brought it in.
-- "Done" is now simply "today or earlier", so the state column goes.
CREATE TABLE workouts_new (
  id           TEXT PRIMARY KEY,
  home_id      TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  member_id    TEXT REFERENCES members (id) ON DELETE CASCADE, -- NULL: in the pool
  label        TEXT NOT NULL, -- what the ball is called
  title        TEXT, -- the calendar event's title; NULL for workouts once logged by hand
  date         TEXT NOT NULL, -- YYYY-MM-DD in the home's time zone
  time         TEXT, -- HH:MM, optional
  source       TEXT NOT NULL DEFAULT 'calendar' CHECK (source IN ('manual', 'calendar')),
  external_uid TEXT, -- the calendar event it came from
  link_id      TEXT REFERENCES calendar_links (id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO workouts_new (id, home_id, member_id, label, title, date, time, source, external_uid, link_id, created_at)
SELECT w.id, w.home_id, w.member_id,
       coalesce((SELECT s.name FROM sports s WHERE s.id = w.sport_id), 'Workout'),
       NULL, w.date, w.time, w.source, w.external_uid,
       CASE WHEN w.source = 'calendar'
            THEN (SELECT l.id FROM calendar_links l WHERE l.kind = 'sport' AND l.member_id = w.member_id) END,
       w.created_at
FROM workouts w
ORDER BY w.rowid;

DROP TABLE workouts;
ALTER TABLE workouts_new RENAME TO workouts;

-- One calendar event is one workout in a home, however many people link that calendar.
DELETE FROM workouts
WHERE external_uid IS NOT NULL
  AND rowid NOT IN (SELECT min(rowid) FROM workouts WHERE external_uid IS NOT NULL GROUP BY home_id, external_uid);

CREATE INDEX workouts_member_date ON workouts (member_id, date);
CREATE INDEX workouts_home_date ON workouts (home_id, date);
CREATE UNIQUE INDEX workouts_home_uid ON workouts (home_id, external_uid) WHERE external_uid IS NOT NULL;

-- What the home has taught us: events with exactly this title (lower case) are this person's.
CREATE TABLE workout_titles (
  home_id   TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  title     TEXT NOT NULL,
  member_id TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  PRIMARY KEY (home_id, title)
);

-- Read every sport calendar again in full, so that the kept workouts get their titles.
UPDATE calendar_links SET etag = NULL, last_modified = NULL, last_checked = NULL WHERE kind = 'sport';
