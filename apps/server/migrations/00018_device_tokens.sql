-- +goose Up
-- Device Tokens (GLOSSARY.md "Connected Device", ADR 0021): long-lived, scoped bearer
-- tokens for the Scanner and the MaruMori Companion. Like a session token, only the
-- SHA-256 of the token is stored, never the token. A token never expires on its own: the
-- Learner revokes it, which deletes the row. User-scoped like every table (README "Data
-- conventions").
--
-- scopes is what the server lets the token reach; the CHECKs keep the table honest even if
-- application code is wrong (at least one scope, and only the scopes ADR 0021 defines).
CREATE TABLE device_tokens (
    id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name         text        NOT NULL CHECK (name <> ''),
    scopes       text[]      NOT NULL CHECK (
        cardinality(scopes) > 0
        AND scopes <@ ARRAY['mining:read', 'mining:write', 'mining:delete']
    ),
    token_hash   bytea       NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    created_at   timestamptz NOT NULL,
    last_used_at timestamptz
);

CREATE INDEX device_tokens_user_idx ON device_tokens (user_id, created_at);

-- +goose Down
DROP TABLE device_tokens;
