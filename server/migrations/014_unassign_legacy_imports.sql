-- Before migration 012 a sport calendar belonged to one person, and everything it brought
-- in was given to that person. Those workouts kept their owner in 012, so on a calendar
-- the home shares they still count as the link owner's although nobody ever said whose
-- they are. They go back into the pool: unassigned workouts count for no person.
--
-- Left alone: anything imported since 012 (it started in the pool), and old workouts
-- whose exact title the home has since given to that same person.
UPDATE workouts
SET member_id = NULL
WHERE source = 'calendar'
  AND member_id IS NOT NULL
  AND created_at < (SELECT applied_at FROM schema_migrations WHERE version = 12)
  AND (
    title IS NULL
    OR lower(title) NOT IN (
      SELECT t.title FROM workout_titles t WHERE t.home_id = workouts.home_id AND t.member_id = workouts.member_id
    )
  );

-- Read every sport calendar again in full: that fills in missing titles and hands out
-- what is certain (learned titles; the same title at the same time, one each).
UPDATE calendar_links SET etag = NULL, last_modified = NULL, last_checked = NULL WHERE kind = 'sport';
