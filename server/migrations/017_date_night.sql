-- The heart section is now "date night" only: events from the linked calendars whose title
-- contains "date night". They can come from any linked calendar (the Us calendar or a
-- sport calendar the home shares), so an imported event remembers the link that brought it
-- in, as workouts do. Until now only the Us link imported events.
ALTER TABLE events ADD COLUMN link_id TEXT REFERENCES calendar_links (id) ON DELETE SET NULL;
UPDATE events
SET link_id = (SELECT l.id FROM calendar_links l WHERE l.home_id = events.home_id AND l.kind = 'us')
WHERE source = 'calendar';
CREATE INDEX events_link ON events (link_id);

-- Read every calendar again in full, so that date nights in a sport calendar come in.
UPDATE calendar_links SET etag = NULL, last_modified = NULL, last_checked = NULL;
