-- Meals settings that were constants: how many meals make a full week (it drives the
-- home screen's meals circle and the red empty slots), and how many portions a newly
-- planned meal has. Both belong to the home; the defaults are what they were.
ALTER TABLE homes ADD COLUMN meals_target INTEGER NOT NULL DEFAULT 3 CHECK (meals_target BETWEEN 1 AND 4);
ALTER TABLE homes ADD COLUMN default_portions INTEGER NOT NULL DEFAULT 4 CHECK (default_portions BETWEEN 1 AND 12);
