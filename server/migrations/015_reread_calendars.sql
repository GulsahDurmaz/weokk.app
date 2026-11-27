-- The import window has changed more than once (60 days, then from the home's creation,
-- now a rolling 30 days), and for a while a reading removed what was older than its
-- window. A calendar that has not changed since answers "not modified", so what was
-- removed or never imported would stay missing. Forget what we know about every link's
-- last answer: the next reading is a full one.
UPDATE calendar_links SET etag = NULL, last_modified = NULL, last_checked = NULL;
