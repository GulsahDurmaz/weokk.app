-- One calendar per home. We use a single shared calendar for everything, so the separate
-- "Sport calendar" (one per person) and "Us calendar" (one per home) links become one
-- link that either person can set and both use. Workouts, the pool and date night are
-- all read from it.
--
-- Of a home's existing links one is kept: the one most recently read successfully
-- (otherwise the most recently read, otherwise the oldest). The others are dropped.
CREATE TEMP TABLE kept_links AS
SELECT h.home_id,
       (SELECT l.id FROM calendar_links l
        WHERE l.home_id = h.home_id
        ORDER BY (l.failures = 0 AND l.last_checked IS NOT NULL) DESC, l.last_checked DESC, l.rowid
        LIMIT 1) AS id
FROM (SELECT DISTINCT home_id FROM calendar_links) h;

-- What the dropped links brought in is handed to the kept one, which keeps or removes it
-- at its next reading, depending on whether its calendar has it.
UPDATE workouts SET link_id = (SELECT k.id FROM kept_links k WHERE k.home_id = workouts.home_id) WHERE link_id IS NOT NULL;
UPDATE events SET link_id = (SELECT k.id FROM kept_links k WHERE k.home_id = events.home_id) WHERE link_id IS NOT NULL;
DELETE FROM calendar_links WHERE id NOT IN (SELECT id FROM kept_links);
DROP TABLE kept_links;

-- The home's link is stored as kind 'us' with no member (the table's existing shape for a
-- link that belongs to the home); kind 'sport' is no longer used. It is read again in full.
DROP INDEX calendar_links_sport;
UPDATE calendar_links SET kind = 'us', member_id = NULL, etag = NULL, last_modified = NULL, last_checked = NULL;
