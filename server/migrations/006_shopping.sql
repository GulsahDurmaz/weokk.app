-- Shopping: staples (bought every week) and one-off items, all owned by a home.
CREATE TABLE items (
  id           TEXT PRIMARY KEY,
  home_id      TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('staple', 'oneoff')),
  -- staple: 'home' (we have it) or 'needed'; oneoff: 'needed' or 'bought'
  state        TEXT NOT NULL CHECK (state IN ('home', 'needed', 'bought')),
  for_meal     INTEGER NOT NULL DEFAULT 0 CHECK (for_meal IN (0, 1)), -- needed for this week's meals
  from_food_id TEXT, -- the food whose recipe added it; references foods once meals exist
  added_by     TEXT REFERENCES members (id) ON DELETE SET NULL,
  bought_by    TEXT REFERENCES members (id) ON DELETE SET NULL,
  bought_at    TEXT, -- "bought this week" = bought_at since Monday 00:00 in the home's time zone
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((kind = 'staple' AND state IN ('home', 'needed')) OR (kind = 'oneoff' AND state IN ('needed', 'bought')))
);
CREATE INDEX items_home_id ON items (home_id);

-- When the home goes shopping: ISO weekday (1 = Monday … 7 = Sunday) and local time, 'D HH:MM'.
ALTER TABLE homes ADD COLUMN shopping_time TEXT DEFAULT '6 10:00';
