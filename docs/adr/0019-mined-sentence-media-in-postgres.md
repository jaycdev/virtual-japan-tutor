# Mined Sentence media is kept in Postgres, with size caps

Each Mined Sentence's Snapshot and Voice Clip are stored in Postgres as `bytea`, beside the sentence, and are deleted with it. The server enforces the format and size of what it accepts:

| Media | Format | Limit |
| --- | --- | --- |
| Snapshot | WebP, at most 1280 px wide | 1 MB |
| Voice Clip | Opus, at most 15 s | 300 KB |
| Sentence text | | 200 characters |

The Scanner downscales and encodes before uploading, so the server only checks and refuses; it never re-encodes.

**Why Postgres:** the same reasons as Read Aloud clips ([ADR 0017](0017-read-aloud-through-an-ai-provider-cached-in-postgres.md)). It needs no new infrastructure, backups already include it, and a cascade cleans up. A typical Mined Sentence is about 150–300 KB, so a thousand of them is roughly 250 MB. That is ten times more per item than a Read Aloud clip, but still small for a single-Learner database.

**Why caps:** without them, one unscaled 4K PNG or a long recording would be most of a database's growth. The caps are set so a full-window Snapshot is still readable and a long voiced line fits.

## Considered Options

- **Files on a Docker volume.** Rejected for now: the database stays smaller, but backups and restores need a second step that self-hosters will forget. It is the move to make if mining libraries grow into the gigabytes.
- **S3-compatible storage.** Rejected: new infrastructure for a self-hosted app with one Learner.
- **Video clips instead of a Snapshot and a Voice Clip.** Rejected: far larger and costly to keep buffering on the Learner's PC, for little learning value over a picture and the line's audio.

## Consequences

- Media is served by its own authenticated routes, never inlined in JSON listings, so the Mining Library and the MaruMori Companion load pictures only as they are shown.
- `pg_dump` backups grow with the Mining Library. The README should say so.
- Merging a duplicate Mined Sentence keeps one Snapshot and one Voice Clip, the ones the Learner chose, and drops the others.
