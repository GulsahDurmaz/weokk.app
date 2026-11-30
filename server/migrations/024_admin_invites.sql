-- A new_home invite can make the owner of the new home a system admin. Only the server's
-- command line creates such an invite (`weokk invite --admin`): it is the way back when
-- the home of the only system admin has been deleted.
ALTER TABLE invites ADD COLUMN grants_admin INTEGER NOT NULL DEFAULT 0 CHECK (grants_admin IN (0, 1));
