-- Meals: the home's food collection and what is planned for each week.
CREATE TABLE foods (
  id          TEXT PRIMARY KEY,
  home_id     TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  favorite    INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  recipe_note TEXT NOT NULL DEFAULT '', -- the recipe is optional
  ingredients TEXT NOT NULL DEFAULT '[]', -- JSON array of names
  created_by  TEXT REFERENCES members (id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX foods_home_id ON foods (home_id);

CREATE TABLE planned_meals (
  id             TEXT PRIMARY KEY,
  home_id        TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  week_start     TEXT NOT NULL, -- the Monday of the week, YYYY-MM-DD (home time)
  food_id        TEXT NOT NULL REFERENCES foods (id) ON DELETE CASCADE,
  portions_total INTEGER NOT NULL CHECK (portions_total > 0),
  portions_left  INTEGER NOT NULL CHECK (portions_left >= 0 AND portions_left <= portions_total),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (home_id, week_start, food_id)
);
CREATE INDEX planned_meals_week ON planned_meals (home_id, week_start);

-- When the home cooks for the week: 'D HH:MM', D = ISO weekday. Sunday 15:00 by default.
ALTER TABLE homes ADD COLUMN cooking_time TEXT DEFAULT '7 15:00';
