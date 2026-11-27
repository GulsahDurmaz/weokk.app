-- Adding events in the app no longer exists, and the ones that were added by hand are
-- shown nowhere. They go, for good. What stays in `events` are date nights read from the
-- linked calendar.
DELETE FROM events WHERE source = 'manual';
