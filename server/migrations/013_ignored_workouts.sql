-- "Not a workout": a calendar event that was taken for a workout by mistake (its title
-- happens to contain a sport name). The row stays, so that the next reading of the
-- calendar does not bring it back, but it is counted and shown nowhere.
ALTER TABLE workouts ADD COLUMN ignored INTEGER NOT NULL DEFAULT 0 CHECK (ignored IN (0, 1));

-- Events with exactly this title (lower case) are never workouts in this home.
CREATE TABLE ignored_titles (
  home_id TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  title   TEXT NOT NULL,
  PRIMARY KEY (home_id, title)
);
