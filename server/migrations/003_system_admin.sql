-- Two separate ideas that 002 mixed up:
--   role            : position inside a home, 'owner' (opened the new_home invite) or 'member'
--   is_system_admin : may create new_home invites and see system totals; set only by the
--                     CLI (npm run make-admin) or for the first home on an empty database

ALTER TABLE members RENAME COLUMN role TO old_role;
ALTER TABLE members ADD COLUMN role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member'));
UPDATE members SET role = 'owner' WHERE old_role = 'admin';
ALTER TABLE members DROP COLUMN old_role;

ALTER TABLE members ADD COLUMN is_system_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_system_admin IN (0, 1));

-- Databases that already have homes: the owner of the first home is the system admin.
UPDATE members SET is_system_admin = 1
WHERE role = 'owner' AND home_id = (SELECT min(id) FROM homes);
