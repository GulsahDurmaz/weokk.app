-- Home settings used by the home screen and the settings page.
-- timezone: every time-based rule (weekday, Sunday 18:00 …) is computed in the home's zone.
ALTER TABLE homes ADD COLUMN timezone TEXT NOT NULL DEFAULT 'Europe/Berlin';
ALTER TABLE homes ADD COLUMN met_on TEXT; -- YYYY-MM-DD, for "Weeks of my life"
