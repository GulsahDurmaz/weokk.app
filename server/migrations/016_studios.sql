-- Studios replace the sports each person typed in. A studio belongs to the home and is
-- detected from the calendar event itself (see server/src/studios.ts); people correct the
-- list by renaming, merging or changing one event's studio, and that is remembered:
--   studio_aliases: "an event detected as <alias> belongs to this studio" (renames, merges)
--   studio_titles : "events with exactly this title belong to this studio" (per-event corrections)
CREATE TABLE studios (
  id         TEXT PRIMARY KEY,
  home_id    TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  name       TEXT NOT NULL, -- as shown
  key        TEXT NOT NULL, -- the name in lower case: studios are compared ignoring case
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (home_id, key)
);

CREATE TABLE studio_aliases (
  home_id   TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  alias     TEXT NOT NULL, -- a detected name, lower case
  studio_id TEXT NOT NULL REFERENCES studios (id) ON DELETE CASCADE,
  PRIMARY KEY (home_id, alias)
);

CREATE TABLE studio_titles (
  home_id   TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  title     TEXT NOT NULL, -- an event title, lower case
  studio_id TEXT NOT NULL REFERENCES studios (id) ON DELETE CASCADE,
  PRIMARY KEY (home_id, title)
);

-- What the home already has becomes its first studios: every sport anyone typed in (so
-- that events naming it are still recognised), and every name a workout carries. A name
-- written all in lower case gets a capital letter.
INSERT INTO studios (id, home_id, name, key)
SELECT lower(hex(randomblob(16))), home_id,
       CASE WHEN min(name) = lower(min(name)) THEN upper(substr(min(name), 1, 1)) || substr(min(name), 2) ELSE min(name) END,
       lower(name)
FROM (SELECT home_id, name FROM sports UNION ALL SELECT home_id, label FROM workouts)
GROUP BY home_id, lower(name);

INSERT INTO studio_aliases (home_id, alias, studio_id) SELECT home_id, key, id FROM studios;

ALTER TABLE workouts ADD COLUMN studio_id TEXT REFERENCES studios (id) ON DELETE SET NULL;
UPDATE workouts
SET studio_id = (SELECT s.id FROM studios s WHERE s.home_id = workouts.home_id AND s.key = lower(workouts.label)),
    label = (SELECT s.name FROM studios s WHERE s.home_id = workouts.home_id AND s.key = lower(workouts.label));
CREATE INDEX workouts_studio ON workouts (studio_id);

-- "Every week" now names a studio instead of a personal sport.
CREATE TABLE recurring_new (
  id         TEXT PRIMARY KEY,
  home_id    TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  member_id  TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  studio_id  TEXT NOT NULL REFERENCES studios (id) ON DELETE CASCADE,
  weekday    INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7), -- 1 = Monday
  time       TEXT, -- HH:MM, optional
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
INSERT INTO recurring_new (id, home_id, member_id, studio_id, weekday, time, created_at)
SELECT r.id, r.home_id, r.member_id, st.id, r.weekday, r.time, r.created_at
FROM recurring_sports r
JOIN sports sp ON sp.id = r.sport_id
JOIN studios st ON st.home_id = r.home_id AND st.key = lower(sp.name);
DROP TABLE recurring_sports;
ALTER TABLE recurring_new RENAME TO recurring_sports;
CREATE INDEX recurring_sports_home ON recurring_sports (home_id);

DROP TABLE sports;

-- Read every sport calendar again in full, so that each workout gets its studio.
UPDATE calendar_links SET etag = NULL, last_modified = NULL, last_checked = NULL WHERE kind = 'sport';
