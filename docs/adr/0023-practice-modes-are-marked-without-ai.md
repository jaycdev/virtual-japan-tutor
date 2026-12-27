# Practice Modes are marked without an AI Provider

Practice has several Practice Modes besides the usual session: the Speed-Run, Kanji Detective, Synonym Showdown, Listening Dictation, Mined Sentence Recall, Particle Sprint and Meanwhile. In every one the server decides right or wrong by comparing with an answer it already holds. No AI Provider marks an answer.

**Why:** a wrong verdict reaches the Practice Record, and through it Mastery. A model can accept unnatural Japanese or "correct" a good sentence, and the Learner can't tell. Modes that need open answers, such as writing excuses or changing register, are left out until marking them can be trusted.

**Where answers come from:**
- Curated files in the repo for the Speed-Run, Synonym Showdown, Particle Sprint and Meanwhile, as in [ADR 0022](0022-speed-run-scenes-are-curated-not-generated.md). A person fluent in Japanese checks them before release.
- The dictionary and the Learner's Known Items for Kanji Detective.
- The Learner's own Story sentences for Listening Dictation, and Mined Sentences for Mined Sentence Recall.

**Shared rules:**
- A typed answer the server doesn't recognise gets one free retry, so a typo doesn't lower Mastery. Showing the answer counts as incorrect.
- An answer that is right Japanese but not the one wanted is never a miss. Particle Sprint asks again without using the retry.
- One finished Exercise writes one Practice Record. Nothing is scheduled ([ADR 0004](0004-own-practice-record-no-competing-srs.md)). An Item appears at most once in a run, so one run can't count twice against it.
  - Particle Sprint and Meanwhile are the exceptions: their sentences repeat Grammar Points. A run writes one Practice Record per Grammar Point, when the last of that point's sentences is finished, and it is correct only if all of them were.
- A word that isn't a Known Item can be practised, as Stretch Items are. Its results are recorded but don't make it known.
- Curated choices offer at least three options, because a right guess between two would raise Mastery half the time.

## Consequences

- Listening Dictation uses speech from an AI Provider (ADR 0017), but only as the prompt. Hearing a Story in Read Aloud still never changes Mastery; answering a Dictation Exercise does.
- Curated Grammar Points are addressed by JLPT Level, normalised pattern and ordinal, and resolved to an id at run time, because ids differ between databases.
