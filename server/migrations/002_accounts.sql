-- Members are identified by their initial; the free-text name from 001 is not used.
ALTER TABLE members DROP COLUMN name;
ALTER TABLE members ADD COLUMN role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member'));
ALTER TABLE members ADD COLUMN initial TEXT NOT NULL DEFAULT '';
ALTER TABLE members ADD COLUMN birthday TEXT; -- YYYY-MM-DD
ALTER TABLE members ADD COLUMN weekly_target INTEGER;
ALTER TABLE members ADD COLUMN user_handle TEXT; -- WebAuthn user.id, base64url
ALTER TABLE members ADD COLUMN recovery_hash TEXT; -- SHA-256 of the 12-word recovery code

CREATE UNIQUE INDEX members_user_handle ON members (user_handle);
CREATE UNIQUE INDEX members_recovery_hash ON members (recovery_hash);

CREATE TABLE passkeys (
  id            INTEGER PRIMARY KEY,
  member_id     INTEGER NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE, -- base64url
  public_key    BLOB NOT NULL,
  counter       INTEGER NOT NULL DEFAULT 0,
  transports    TEXT, -- JSON array
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX passkeys_member_id ON passkeys (member_id);

-- The invite token itself is never stored, only its SHA-256 hash.
CREATE TABLE invites (
  id         INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  kind       TEXT NOT NULL CHECK (kind IN ('new_home', 'join_home')),
  home_id    INTEGER REFERENCES homes (id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES members (id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((kind = 'join_home') = (home_id IS NOT NULL))
);

-- Likewise only the hash of the session cookie value is stored.
CREATE TABLE sessions (
  id         INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  member_id  INTEGER NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
