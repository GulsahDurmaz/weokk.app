-- weokk keeps only its own things from the linked calendar: workouts and date nights.
-- Other calendar events (meetings, appointments, …) are no longer stored at all, so the
-- ones imported so far go. ("date night" is plain ASCII, so lower() is enough here.)
DELETE FROM events WHERE source = 'calendar' AND lower(title) NOT LIKE '%date night%';
