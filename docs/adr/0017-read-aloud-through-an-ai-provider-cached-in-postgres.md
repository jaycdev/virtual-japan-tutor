# Read Aloud goes through an AI Provider and its clips are kept in Postgres

Read Aloud speech comes from a new `speech` AI Provider Task, which the server calls through the OpenAI-compatible `POST /v1/audio/speech`. It never comes from the device's own TTS. The server makes a clip for one sentence the first time it is asked for, and keeps it in a Postgres table (`bytea`) keyed by a hash of exactly what was sent: provider, model, voice and the text. Clips are deleted with their Story.

**Why a server provider:** it fits the AI Provider model the app already has (ADR 0001 keeps keys and AI calls on the server), it works with OpenAI and with free self-hosted servers such as Kokoro-FastAPI, and the server can tell the engine which reading to use. The server knows each token's linked reading, so a kanji spelling with more than one reading in the dictionary is sent as that reading in kana. The rest of the sentence is sent as written, so the engine keeps its phrasing. That way the audio never contradicts the furigana.

**Why Postgres:** a sentence of MP3 is roughly 10–40 KB, so hundreds of Stories add a few MB. Postgres needs no new infrastructure, backups already include it, and a cascade cleans up when a Story is deleted.

**Why a hash key:** readings can change after a Story is saved (relinking), and the Learner can change voice, model or provider. A key over the exact input can never serve a stale clip, and needs no invalidation code. Old clips stay until their Story is deleted, which is fine at this size.

## Going back and forth

The Postgres clips mean a sentence is made only once, but each play still costs a round trip to the server. So the reader also keeps what it fetched and fetches ahead:

- **Memory cache.** The reader keeps every clip it has fetched for as long as the Story is open, and drops them when the reader closes. A Story's clips are 1–2 MB, so there is no size cap. Failed fetches are never kept, so Retry always asks the server. Changing the voice means leaving the reader, so the cache can't serve an old voice.
- **Prefetch around the selection.** Once the Learner has played anything in the open Story, each selection fetches the sentences before and after it, if they aren't cached. Whole-Story playback uses the same path, because the selection follows playback. The title, which selects nothing, fetches sentence 0. A Story that is only read, never heard, makes no clips.
- **Outdated prefetches are cancelled.** When the selection moves on, prefetches that are no longer for a neighbour are aborted, so they don't hold the Learner's two slots ahead of the clip they want to hear. A failed prefetch is silent; playing that sentence fetches it again and shows any error there.
- **A clip that has started is finished.** Once a request holds a slot, the provider call and the save ignore the request being cancelled (`context.WithoutCancel`), within the llm client's own timeout. Cancelling, or leaving the reader, never throws away a clip that is being made. A request still waiting for a slot is dropped.

## Considered Options

- **Device TTS (Web Speech API, `expo-speech`).** Rejected. Japanese voices are poor and differ between devices, and the client can't be told which reading to use.
- **A dedicated Japanese engine (VOICEVOX, Azure, Google).** Not now. Better pitch accent, but a new kind of integration outside the AI Provider model. It can come later as another provider if quality isn't good enough.
- **Making every clip when a Story is saved.** Rejected. It pays for Stories nobody listens to. Prefetching around the selection hides the first-play delay.
- **HTTP caching of the audio routes.** Rejected. React Native's `fetch` has no reliable HTTP cache, and the routes are addressed by sentence index, not by clip, so the same URL changes when the voice does.
- **A cache across Stories, or kept for a set time.** Rejected. Going back and forth happens inside one open Story; anything longer is what the Postgres clips are for.
- **Files on a volume, or S3-compatible storage.** Rejected for now. Extra infrastructure for a few MB. Reconsider if clips ever grow large.
- **The `speed` parameter on the server.** Rejected. It would need a clip per speed. The client sets the playback rate instead.

## Consequences

- `speech` is never assigned by `CreateDefaultIfNone`: the default provider is usually a chat-only endpoint. Until it is assigned, the reader hides the Read Aloud controls.
- `/audio/speech` returns no timings, so the reader can follow whole sentences only, not single words.
- The voice is a server Reading Setting; a new voice misses the saved clips and makes new ones.
- Listening is not a Weak Signal.
