-- Every table's id becomes a UUID (TEXT), as the system design specifies, so ids can be
-- created anywhere (server, offline client, a future native app) and say nothing about
-- how many homes exist. Existing rows are kept: each gets a fresh UUID and every
-- reference is rewritten. New rows get their id from crypto.randomUUID() in the server.

CREATE TEMP TABLE old_homes AS
SELECT *, lower(printf('%s-%s-4%s-%s%s-%s', hex(randomblob(4)), hex(randomblob(2)), substr(hex(randomblob(2)), 2),
  substr('89ab', 1 + (abs(random()) % 4), 1), substr(hex(randomblob(2)), 2), hex(randomblob(6)))) AS new_id
FROM homes;

CREATE TEMP TABLE old_members AS
SELECT *, lower(printf('%s-%s-4%s-%s%s-%s', hex(randomblob(4)), hex(randomblob(2)), substr(hex(randomblob(2)), 2),
  substr('89ab', 1 + (abs(random()) % 4), 1), substr(hex(randomblob(2)), 2), hex(randomblob(6)))) AS new_id
FROM members;

CREATE TEMP TABLE old_passkeys AS SELECT * FROM passkeys;
CREATE TEMP TABLE old_invites AS SELECT * FROM invites;
CREATE TEMP TABLE old_sessions AS SELECT * FROM sessions;

DROP TABLE sessions;
DROP TABLE invites;
DROP TABLE passkeys;
DROP TABLE members;
DROP TABLE homes;

CREATE TABLE homes (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL DEFAULT '',
  timezone   TEXT NOT NULL DEFAULT 'Europe/Berlin',
  met_on     TEXT, -- YYYY-MM-DD
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE members (
  id              TEXT PRIMARY KEY,
  home_id         TEXT NOT NULL REFERENCES homes (id) ON DELETE CASCADE,
  role            TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  is_system_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_system_admin IN (0, 1)),
  initial         TEXT NOT NULL DEFAULT '',
  birthday        TEXT, -- YYYY-MM-DD
  weekly_target   INTEGER,
  user_handle     TEXT UNIQUE, -- WebAuthn user.id, base64url
  recovery_hash   TEXT UNIQUE, -- SHA-256 of the 12-word recovery code
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX members_home_id ON members (home_id);

CREATE TABLE passkeys (
  id            TEXT PRIMARY KEY,
  member_id     TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE, -- base64url
  public_key    BLOB NOT NULL,
  counter       INTEGER NOT NULL DEFAULT 0,
  transports    TEXT, -- JSON array
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX passkeys_member_id ON passkeys (member_id);

CREATE TABLE invites (
  id         TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  kind       TEXT NOT NULL CHECK (kind IN ('new_home', 'join_home')),
  home_id    TEXT REFERENCES homes (id) ON DELETE CASCADE,
  created_by TEXT REFERENCES members (id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((kind = 'join_home') = (home_id IS NOT NULL))
);

CREATE TABLE sessions (
  id         TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  member_id  TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX sessions_member_id ON sessions (member_id);

-- Copy back in the old order, so insertion order (rowid) still means "oldest first".
INSERT INTO homes (id, name, timezone, met_on, created_at)
SELECT new_id, name, timezone, met_on, created_at FROM old_homes ORDER BY id;

INSERT INTO members (id, home_id, role, is_system_admin, initial, birthday, weekly_target, user_handle, recovery_hash, created_at)
SELECT m.new_id, h.new_id, m.role, m.is_system_admin, m.initial, m.birthday, m.weekly_target, m.user_handle, m.recovery_hash, m.created_at
FROM old_members m JOIN old_homes h ON h.id = m.home_id ORDER BY m.id;

INSERT INTO passkeys (id, member_id, credential_id, public_key, counter, transports, created_at)
SELECT lower(printf('%s-%s-4%s-%s%s-%s', hex(randomblob(4)), hex(randomblob(2)), substr(hex(randomblob(2)), 2),
    substr('89ab', 1 + (abs(random()) % 4), 1), substr(hex(randomblob(2)), 2), hex(randomblob(6)))),
  m.new_id, p.credential_id, p.public_key, p.counter, p.transports, p.created_at
FROM old_passkeys p JOIN old_members m ON m.id = p.member_id ORDER BY p.id;

INSERT INTO invites (id, token_hash, kind, home_id, created_by, expires_at, used_at, created_at)
SELECT lower(printf('%s-%s-4%s-%s%s-%s', hex(randomblob(4)), hex(randomblob(2)), substr(hex(randomblob(2)), 2),
    substr('89ab', 1 + (abs(random()) % 4), 1), substr(hex(randomblob(2)), 2), hex(randomblob(6)))),
  i.token_hash, i.kind, h.new_id, m.new_id, i.expires_at, i.used_at, i.created_at
FROM old_invites i
LEFT JOIN old_homes h ON h.id = i.home_id
LEFT JOIN old_members m ON m.id = i.created_by
ORDER BY i.id;

INSERT INTO sessions (id, token_hash, member_id, expires_at, created_at)
SELECT lower(printf('%s-%s-4%s-%s%s-%s', hex(randomblob(4)), hex(randomblob(2)), substr(hex(randomblob(2)), 2),
    substr('89ab', 1 + (abs(random()) % 4), 1), substr(hex(randomblob(2)), 2), hex(randomblob(6)))),
  s.token_hash, m.new_id, s.expires_at, s.created_at
FROM old_sessions s JOIN old_members m ON m.id = s.member_id ORDER BY s.id;

DROP TABLE old_sessions;
DROP TABLE old_invites;
DROP TABLE old_passkeys;
DROP TABLE old_members;
DROP TABLE old_homes;
