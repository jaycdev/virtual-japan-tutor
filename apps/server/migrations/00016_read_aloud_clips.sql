-- +goose Up
-- Read Aloud (GLOSSARY.md, ADR 0017): the speech the server has already made for a
-- Story, one MP3 clip per sentence and one for the title. A clip is made the first time
-- it is asked for and kept here, so a second play never calls the AI Provider again.
-- User-scoped like every table (README "Data conventions"), and deleted with its Story.
--
-- input_hash is the SHA-256 of exactly what was sent: provider id, model, voice and the
-- text. A relink, a new voice, model or provider changes the hash and simply misses the
-- old clip, so a stale clip can never be served and nothing needs invalidating. Old clips
-- stay until their Story is deleted (about 10-40 KB each).
CREATE TABLE read_aloud_clips (
    story_id   UUID        NOT NULL REFERENCES stories (id) ON DELETE CASCADE,
    user_id    UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    input_hash BYTEA       NOT NULL CHECK (octet_length(input_hash) = 32),
    audio      BYTEA       NOT NULL CHECK (octet_length(audio) > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (story_id, input_hash)
);

CREATE INDEX read_aloud_clips_user_idx ON read_aloud_clips (user_id);

-- +goose Down
DROP TABLE read_aloud_clips;
