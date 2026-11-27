-- A staple (bought every week) gets a third state: 'unknown', for "we have not looked".
--   unknown: no information (a grey empty ring)   needed: out at home, needs buying
--   home   : we have it
-- New staples start as unknown. Existing ones keep what they say: 'needed' stays needed
-- ("out"), 'home' stays home. The states are checked by the table, so it is rebuilt.
CREATE TABLE items_new (
  id           TEXT PRIMARY KEY,
  home_id      TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('staple', 'oneoff')),
  -- staple: 'unknown', 'needed' (out) or 'home'; oneoff: 'needed' or 'bought'
  state        TEXT NOT NULL CHECK (state IN ('unknown', 'home', 'needed', 'bought')),
  for_meal     INTEGER NOT NULL DEFAULT 0 CHECK (for_meal IN (0, 1)), -- needed for this week's meals
  from_food_id TEXT, -- the food whose recipe added it
  added_by     TEXT REFERENCES members (id) ON DELETE SET NULL,
  bought_by    TEXT REFERENCES members (id) ON DELETE SET NULL,
  bought_at    TEXT, -- "bought this week" = bought_at since Monday 00:00 in the home's time zone
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((kind = 'staple' AND state IN ('unknown', 'home', 'needed')) OR (kind = 'oneoff' AND state IN ('needed', 'bought')))
);
INSERT INTO items_new (id, home_id, name, kind, state, for_meal, from_food_id, added_by, bought_by, bought_at, created_at)
SELECT id, home_id, name, kind, state, for_meal, from_food_id, added_by, bought_by, bought_at, created_at FROM items ORDER BY rowid;
DROP TABLE items;
ALTER TABLE items_new RENAME TO items;
CREATE INDEX items_home_id ON items (home_id);
