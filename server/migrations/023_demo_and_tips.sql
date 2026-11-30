-- Demo homes: a visitor tries the app without an account. A demo home is an ordinary home
-- with sample data, marked here, and deleted when demo_expires_at has passed. It never
-- counts as a real home.
ALTER TABLE homes ADD COLUMN demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1));
ALTER TABLE homes ADD COLUMN demo_expires_at TEXT;
CREATE INDEX homes_demo ON homes (demo, demo_expires_at);

-- The partner in a demo home is not a person: nobody signs in as them.
ALTER TABLE members ADD COLUMN simulated INTEGER NOT NULL DEFAULT 0 CHECK (simulated IN (0, 1));

-- First-open info cards: which ones this member has seen (a JSON array of
-- 'home', 'meals', 'shopping', 'exercise', 'events'). Stored here, not on the phone, so a
-- new phone does not show them again.
ALTER TABLE members ADD COLUMN tips_seen TEXT NOT NULL DEFAULT '[]';
-- Everyone who was here before the cards existed knows the app: for them only the info
-- button opens a card.
UPDATE members SET tips_seen = '["home","meals","shopping","exercise","events"]';
