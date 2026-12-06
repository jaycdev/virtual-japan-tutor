-- +goose Up
-- Read Aloud voice (ADR 0017): the voice the Learner wants the `speech` AI Provider to use,
-- named as that provider names it (free text: alloy on OpenAI, jf_alpha on Kokoro-FastAPI).
-- A plain column on users next to the other reading settings (00010, 00011). The default
-- is the alloy voice, which most OpenAI-compatible speech servers also accept; a new voice
-- never reuses clips made with the old one, because the voice is part of each clip's hash.
ALTER TABLE users
    ADD COLUMN speech_voice TEXT NOT NULL DEFAULT 'alloy';

-- +goose Down
ALTER TABLE users DROP COLUMN speech_voice;
