# Speed-Run Scenes are curated, not generated

A Speed-Run marks a typed verb as right, as the other verb of its Verb Pair, or as not recognised. Its Scenes, with every accepted answer, live in a file in the repo (`apps/server/internal/practice/verbpairs.json`) that is embedded in the server. No AI Provider writes or marks anything while the Learner plays.

**Why curated:** a Scene is only fair if exactly one verb fits it. A model can write a Scene where both verbs work, or explain a wrong answer convincingly, and a Learner at N4 can't tell. A wrong verdict also reaches the Practice Record, and through it Mastery. A fixed list can be checked once by someone fluent.

**Why strings and not a conjugator:** the server compares normalised text with a list. It never has to decide whether an unexpected form is acceptable, so an unlisted answer gets a second try instead of a wrong verdict.

An AI may draft Scenes. A person fluent in Japanese must check them before they are released: the tests catch broken data, not unnatural or ambiguous Japanese.

## Considered Options

- **Generate Scenes on demand through an AI Provider.** Rejected: the answer key can't be trusted, and the Speed-Run would need a provider.
- **Generate in the background and validate.** Rejected for now: code can check the form of a Scene, but not whether the other verb also fits.
- **Import Scenes into Postgres.** Rejected: the set is small and changes only with the code.

## Consequences

- The set is finite, so Scenes repeat. Adding more is a change to one file.
- The Speed-Run works with no AI Provider and needs no migration.
- Verbs are addressed by JMdict `ent_seq`, so a test against real JMdict data checks each id and its transitivity.
