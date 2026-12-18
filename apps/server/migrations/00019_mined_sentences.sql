-- +goose Up
-- Mining (GLOSSARY.md "Mined Sentence", ADR 0019): the sentences the Learner mined, their
-- Target Words, and their Snapshot and Voice Clip. User-scoped like every table (README
-- "Data conventions"); the children carry user_id too and are tied to their sentence by a
-- composite key, so a child can never belong to another user than its sentence.
--
-- A sentence is a duplicate of another when the same user, the same normalised text and
-- the same Source match. normalised_text is the text in Unicode NFKC form with all
-- whitespace removed, written by the server (SQL cannot normalise); source is '' when the
-- Learner named none, so the unique key needs no NULL handling.
CREATE TABLE mined_sentences (
    id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    text            text        NOT NULL CHECK (char_length(text) BETWEEN 1 AND 200),
    normalised_text text        NOT NULL CHECK (normalised_text <> ''),
    source          text        NOT NULL DEFAULT '' CHECK (char_length(source) <= 100),
    -- The English translation the story AI Provider made; NULL until it has, and again
    -- when the text is edited.
    translation     text        CHECK (translation <> ''),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, user_id),
    UNIQUE (user_id, normalised_text, source)
);

CREATE INDEX mined_sentences_user_created_idx ON mined_sentences (user_id, created_at DESC, id DESC);
CREATE INDEX mined_sentences_user_source_idx ON mined_sentences (user_id, source);

-- Target Words: a JMdict entry plus the spelling the Learner mined. No foreign key to
-- jmdict_entries: the reference data is re-imported, and the server checks the entry exists
-- when the Target Word is added.
CREATE TABLE mined_sentence_targets (
    sentence_id uuid   NOT NULL,
    user_id     uuid   NOT NULL,
    ent_seq     bigint NOT NULL,
    spelling    text   NOT NULL CHECK (char_length(spelling) BETWEEN 1 AND 100),
    -- The order the Learner picked them in, from 0.
    position    integer NOT NULL CHECK (position >= 0),
    PRIMARY KEY (sentence_id, ent_seq),
    FOREIGN KEY (sentence_id, user_id) REFERENCES mined_sentences (id, user_id) ON DELETE CASCADE
);

CREATE INDEX mined_sentence_targets_word_idx ON mined_sentence_targets (user_id, ent_seq);

-- A Mined Sentence never exists without a Target Word. The server deletes a sentence whose
-- last Target Word is removed; these checks, deferred to the end of the transaction so a
-- sentence and its first Target Word can be inserted together, refuse anything else.
-- +goose StatementBegin
CREATE FUNCTION mined_sentence_needs_target() RETURNS trigger AS $$
DECLARE
    sid uuid;
BEGIN
    IF TG_TABLE_NAME = 'mined_sentences' THEN
        sid := NEW.id;
    ELSE
        sid := OLD.sentence_id;
    END IF;
    IF EXISTS (SELECT 1 FROM mined_sentences WHERE id = sid)
       AND NOT EXISTS (SELECT 1 FROM mined_sentence_targets WHERE sentence_id = sid) THEN
        RAISE EXCEPTION 'a Mined Sentence needs at least one Target Word' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
-- +goose StatementEnd

CREATE CONSTRAINT TRIGGER mined_sentences_need_target
    AFTER INSERT ON mined_sentences
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION mined_sentence_needs_target();

CREATE CONSTRAINT TRIGGER mined_sentence_targets_keep_one
    AFTER DELETE ON mined_sentence_targets
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION mined_sentence_needs_target();

-- Moving a Target Word to another sentence takes it from the first just as a delete does.
CREATE CONSTRAINT TRIGGER mined_sentence_targets_keep_one_on_move
    AFTER UPDATE OF sentence_id ON mined_sentence_targets
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION mined_sentence_needs_target();

-- The media, one row each and only when there is one: a Snapshot (WebP) and a Voice Clip
-- (Opus in Ogg), kept as the server received them (ADR 0019). Deleted with the sentence.
CREATE TABLE mined_sentence_snapshots (
    sentence_id uuid  PRIMARY KEY,
    user_id     uuid  NOT NULL,
    image       bytea NOT NULL CHECK (octet_length(image) > 0),
    FOREIGN KEY (sentence_id, user_id) REFERENCES mined_sentences (id, user_id) ON DELETE CASCADE
);

CREATE TABLE mined_sentence_voice_clips (
    sentence_id uuid  PRIMARY KEY,
    user_id     uuid  NOT NULL,
    audio       bytea NOT NULL CHECK (octet_length(audio) > 0),
    FOREIGN KEY (sentence_id, user_id) REFERENCES mined_sentences (id, user_id) ON DELETE CASCADE
);

-- The Mined List (GLOSSARY.md): a built-in Boosting List. It is found by this marker, not
-- by its name, because the Learner can rename it. At most one per Learner; if the Learner
-- deletes it, mining makes a new one.
ALTER TABLE item_lists ADD COLUMN built_in text CHECK (built_in IN ('mined'));

CREATE UNIQUE INDEX item_lists_built_in_uidx ON item_lists (user_id, built_in) WHERE built_in IS NOT NULL;

-- +goose Down
ALTER TABLE item_lists DROP COLUMN built_in;
DROP TABLE mined_sentence_voice_clips;
DROP TABLE mined_sentence_snapshots;
DROP TABLE mined_sentence_targets;
DROP TABLE mined_sentences;
DROP FUNCTION mined_sentence_needs_target();
