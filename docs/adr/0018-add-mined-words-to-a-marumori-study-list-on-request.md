# Add mined words to a MaruMori Study List on request, found through MaruMori's dictionary search

This partly replaces [ADR 0002](0002-marumori-for-knowledge-state-only.md). MaruMori stays a source of knowledge state, with one exception: when the Learner ticks "Add to MaruMori Study List" while Mining, the server adds that Mined Sentence's Target Words to the Study List they chose. Nothing else ever writes to MaruMori, and nothing is written without that tick.

**Finding the item.** The public API adds items by form ID (`POST /studylists/items/add {_key, items: ["VocabularyForms/<key>"]}`) and has no way to look a word up by its text. `/known/vocabulary` only covers words the Learner has already studied, which misses most mined words. MaruMori's own website has a public dictionary search that needs no login or key: `GET https://marumori.io/dictionary/search/__data.json?q=<spelling>`. Each vocabulary result carries `id`, which is the JMdict `ent_seq`, and `forms[]` with each written form's `VocabularyForms/<key>`. So the server:

1. searches for the Target Word's spelling;
2. keeps the result whose `id` equals the Target Word's `ent_seq`. This is an exact match, never a guess from the text;
3. keeps the form whose spelling is the one the Learner mined, or the main form when none matches;
4. adds that form to the chosen Study List through the public API with the Learner's MaruMori key.

The search lives in the existing `internal/marumori` adapter, next to Sync's calls. The adapter decodes only IDs and spellings. Results carry definitions and other content, which are dropped at decode time as ADR 0002 requires.

**Fallback.** When the search fails, changes shape or finds no matching `id`, the Scanner shows an "Open on MaruMori" link to the word's search page instead, and the Learner adds it with MaruMori's own button. Mining itself never fails because of MaruMori.

## Considered Options

- **Keep MaruMori read-only and only link to it.** This is the fallback, but on its own it leaves a manual step on every mined word, and the Learner asked for the add.
- **Only add words whose ID Sync already has.** Rejected as the main path: mined words are mostly ones the Learner hasn't studied yet, which Sync never sees.
- **Let the MaruMori Companion learn IDs as the Learner browses MaruMori, and queue adds until one turns up.** Rejected: indirect, and a mined word could wait indefinitely.

## Consequences

- `__data.json` is an internal SvelteKit route of MaruMori's website, not part of the public API. Its payload is devalue-packed and any MaruMori deploy can change it. MaruMori's terms say nothing about calling it. The fallback keeps Mining working when it breaks, and an adapter test with a recorded payload shows the break quickly.
- The add uses the unofficial public API's write endpoint, which the community reference documents but nobody here has tested yet. It is tried against a throwaway Study List before it ships.
- The Learner's MaruMori key, already stored for Sync, is now also used to write. The Study List picker lists only the Learner's own lists (`GET /studylists`).
- MaruMori's word pages (`/dictionary/vocabulary/<key>`) carry the same JMdict `id` in their own `__data.json`, which is how the MaruMori Companion knows which word a page shows.
- Review pages show no ids. The Companion reads the review queue the page itself uses (`GET api.marumori.io/session/reviews`, sent from the page with the Learner's own MaruMori cookie). Each item there also carries the JMdict `id`, and the Companion matches the word on screen against the queue's Vocabulary items. It decodes only ids and spellings, never writes, and never sends any of it to the app's server beyond the `ent_seq` it asks about.
