# Virtual Japan Tutor

A tutor that takes what a learner already knows on MaruMori and turns it into practice and short AI-written stories, focusing on what they know least well.

Terms marked _Japanese_ have one fixed name that the interface uses when the Interface Language is Japanese.

## App

**Today**:
The Learner's starting page. It brings together Today's Story, the Focus Set at a glance, a way into a Practice Session and the state of the last Sync.
_Japanese_: 今日
_Avoid_: Home, dashboard

**Interface Language**:
The language of the app's own interface text: titles, navigation, buttons, messages and Exercise instructions. It is English, Japanese, or Japanese with furigana, chosen per device. It never changes learning content such as meanings, Sentence Translations or a Story Title's translation.
_Avoid_: Locale, app language, display language

## Learner and knowledge

**Learner**:
The person studying Japanese with the app. The MVP has exactly one.
_Avoid_: Student, account, user (in domain discussion)

**Item**:
A single unit of Japanese knowledge: a Kanji, a Vocabulary word or a Grammar Point.
_Avoid_: Card, entry, subject

**Grammar Point**:
A grammar pattern at a specific JLPT Level. The same pattern at two levels with different meanings is two Grammar Points (e.g. だけ at N5 and N4).
_Avoid_: Grammar rule, grammar item

**Known Item**:
An Item the Learner is considered to have learned, whether synced from MaruMori, seeded from their Starting Level, or observed in their grammar reviews.
_Japanese_: 既習項目
_Avoid_: Learned item, studied item

**Grammar Catalogue**:
The app's own list of Grammar Points, organised by JLPT Level.
_Avoid_: Grammar list, grammar database

**Starting Level**:
The JLPT Level the Learner declares when they first set up the app. Grammar Points at or below it are treated as Known Items.
_Avoid_: Current level, base level

**Seeded Grammar**:
Known Grammar Points that come from the Starting Level and haven't been confirmed by MaruMori activity.

**Observed Grammar**:
Known Grammar Points discovered by seeing them in the Learner's MaruMori grammar activity.

## Levels and mastery

**JLPT Level**:
How advanced an Item is, from N5 (easiest) to N1.
_Avoid_: Level (unqualified), difficulty

**SRS Level**:
MaruMori's 1–9 stage for an Item in its spaced-repetition system. The app reads it but never changes it. When several MaruMori items match one Item, the Item's SRS Level is the highest of theirs. Seeded Grammar has none.
_Avoid_: Stage, level (unqualified), mastery level

**Mastery**:
How well the Learner knows a specific Item, on a 0–1 scale, combining its SRS Level, Level Trend, Practice Record and Weak Signals. Recomputed on every read; never stored.
_Avoid_: Strength, proficiency, level

**Level Trend**:
How an Item's SRS Level last moved between MaruMori Syncs. A drop is a strong weak sign.
_Avoid_: Regression, progress

**Newly Observed Grammar**:
Observed Grammar the Learner came across within the new-grammar window; the Focus Set targets it straight away.
_Avoid_: Fresh grammar, recent grammar

## Practice

**Focus Set**:
The group of low-Mastery Known Items that Practice Sessions and Stories currently target.
_Japanese_: 重点項目
_Avoid_: Review plan, weak list

**Practice Session**:
One sitting of Exercises. It is drawn mainly from the Focus Set, except in a Practice Mode, which has its own rules.
_Japanese_: 練習
_Avoid_: Review (that's MaruMori's term), quiz, lesson

**Exercise**:
A single prompt the Learner answers, such as a recognition prompt, a grammar cloze, or a comprehension question about a Story.
_Japanese_: 問題
_Avoid_: Question (unqualified), drill

**Verb Pair**:
An intransitive and a transitive verb that share a root, such as 開く and 開ける. Each verb is its own Item.
_Japanese_: 自他動詞ペア
_Avoid_: Transitivity pair, verb set

**Scene**:
One or two short Japanese sentences with a blank that only one verb of a Verb Pair fits. It is the prompt of a Speed-Run Exercise.
_Avoid_: Question (unqualified), drill, example sentence

**Speed-Run**:
A Practice Session made only of Scenes, where the Learner types the missing verb. Its Scenes are curated, never AI-written while the Learner plays (see [ADR 0022](docs/adr/0022-speed-run-scenes-are-curated-not-generated.md)).
_Japanese_: スピードラン
_Avoid_: Game, quiz

**Practice Mode**:
A special kind of Practice Session with its own prompts and rules: the Speed-Run, Kanji Detective, Synonym Showdown, Listening Dictation, Mined Sentence Recall, Particle Sprint and Meanwhile. None of them is marked by an AI Provider (see [ADR 0023](docs/adr/0023-practice-modes-are-marked-without-ai.md)).
_Japanese_: 練習モード
_Avoid_: Game, mini-game, quiz

**Kanji Detective**:
A Practice Mode where the Learner works out the reading and then the meaning of N3 words they don't know yet, made only of kanji they know. A short run is filled with words that also use N5 and N4 kanji, which they may not know.
_Japanese_: 漢字探偵
_Avoid_: Kanji quiz

**Confusable Set**:
Three expressions that learners mix up, such as せいで, おかげで and くせに. Each is its own Item.
_Japanese_: 紛らわしい表現
_Avoid_: Synonyms (they don't mean the same), synonym pair

**Synonym Showdown**:
A Practice Mode where the Learner picks which expression of a Confusable Set fits a sentence.
_Japanese_: 類義語対決
_Avoid_: Synonym quiz

**Listening Dictation**:
A Practice Mode where the Learner hears a sentence from one of their Stories and types the word missing from its text.
_Japanese_: 聞き取り
_Avoid_: Listening test, transcription

**Mined Sentence Recall**:
A Practice Mode where the Learner types the Target Word missing from one of their own Mined Sentences.
_Japanese_: 採集文の穴埋め
_Avoid_: Sentence review (review is MaruMori's term)

**Particle Sprint**:
A Practice Mode where the Learner types the particle missing from a short sentence.
_Japanese_: 助詞スプリント
_Avoid_: Particle quiz

**Meanwhile**:
A Practice Mode where the Learner picks which way of saying "while" fits a sentence: 間, 間に, ながら, うちに, 中 or 最中に.
_Japanese_: その間に
_Avoid_: While quiz

**Practice Record**:
The history of the Learner's Exercise results in this app.
_Avoid_: Review history, stats

## Stories

**Story**:
A short, AI-written Japanese text built mostly from Known Items, with Focus Set items deliberately included.
_Japanese_: 物語
_Avoid_: Passage, text, reading

**Story Title**:
The Japanese title every Story carries. Its English translation is hidden until the Learner reveals it.
_Avoid_: Name, heading

**Genre**:
The kind of Story, such as mystery, travel or slice of life. Every Story has one.
_Japanese_: ジャンル
_Avoid_: Category, type

**Theme**:
What a Story is about, in free text, such as "a robot running a ramen shop". Every new Story has one.
_Japanese_: テーマ
_Avoid_: Topic, prompt, subject

**Preferred Genre** / **Preferred Theme**:
The Genre and Theme the Learner wants most of their Stories to lean towards. Automatic Stories use them most of the time, but not always.
_Avoid_: Default genre, fixed genre

**Story Origin**:
Whether a Story is Automatic or On-demand. Both kinds are AI-written.
_Avoid_: Generated vs manual, source

**Automatic Story**:
A Story the app makes in the background, at most one per day in the Learner's Timezone and only when the Learner has no unread Automatic Story.
_Avoid_: Daily story, generated story, background story

**Today's Story**:
The Learner's newest Automatic Story, which the Stories page opens on. It can be from an earlier day if that one is still unread. An On-demand Story is never Today's Story.
_Japanese_: 今日の物語
_Avoid_: Ready story, current story, daily story

**Learner's Timezone**:
The timezone that decides when the Learner's day starts. If the Learner hasn't chosen one, the server's timezone is used.
_Avoid_: Locale, region

**On-demand Story**:
A Story the Learner asks for, optionally choosing its Genre and Theme.
_Avoid_: Manual story, custom story

**Read**:
The Learner's own mark that they have finished a Story. They can undo it. It is separate from a Story having written Practice Records.
_Avoid_: Opened, seen, completed, practiced

**Story Library**:
All of the Learner's Stories, which they can browse, mark Read or delete.
_Japanese_: ライブラリ
_Avoid_: Story list, history, archive

**Furigana Threshold**:
The SRS Level, set by the Learner (default 3), at or above which vocabulary in a Story is shown without furigana.

**Reading Panel**:
The area fixed above a Story while reading. It shows the Sentence Translation of the selected sentence and the details of the word being looked up.
_Japanese_: 読解パネル
_Avoid_: Info box, sidebar, tooltip, gloss

**Lookup**:
Briefly showing a word or Grammar Span's details in the Reading Panel, by hovering over it on web or tapping it on Android. A tapped Lookup stays until the Learner taps something else; tapping again narrows from the Phrase or Grammar Span to the word, then to the sentence. A word shows its meaning, forms and JLPT Level, and a Grammar Span shows its Grammar Point and what it does. Both also show the Item's current SRS Level when it has one. A particle (は, の, に, …) with a Grammar Catalogue point shows that point, with no menu (see [ADR 0011](docs/adr/0011-particles-look-up-the-grammar-catalogue.md)). Only Story text can be looked up, never interface text.
_Avoid_: Gloss tap, hover

**Grammar Span**:
The part of a Story sentence that expresses a Grammar Point (e.g. てしまった in 食べてしまった). It is a Lookup target in its own right, separate from the words around it.
_Avoid_: Grammar highlight, grammar token

**Phrase**:
A run of two to four adjacent linked tokens of a Story sentence that together form one JMdict entry, such as この頃 or 一杯. It is detected when the Story loads, and it is a Lookup target in its own right: hovering over any of its tokens on web, or tapping one on Android, shows the phrase's entry. The parts stay reachable: from their own menus on web, by tapping again on Android.
_Avoid_: compound, multi-word token

**Sentence Translation**:
The English translation of one sentence in a Story, shown in the Reading Panel when that sentence is selected. It can be blurred or unblurred.
_Japanese_: 文の訳
_Avoid_: Translation toggle

**Dictionary Entry**:
The full dictionary view of a word, opened from a word's context menu on web and from the Reading Panel on Android. It shows the word's current SRS Level when it has one.
_Japanese_: 辞書
_Avoid_: Definition popup

**Part of Speech**:
What kind of word a dictionary sense is: noun, pronoun, verb, i-adjective, na-adjective, adverb, particle and so on. For a verb it says whether the verb is transitive or intransitive; the Dictionary Entry also names the verb's group (godan, ichidan, irregular). Some words also carry a flag such as takes する. The Lookup shows the first sense's Part of Speech; the Dictionary Entry shows each sense's. Both are read from JMdict's codes.
_Japanese_: 品詞
_Avoid_: Word type, word class

**Item List**:
A named collection of words and Grammar Points the Learner has saved while reading Stories, or that Mining added. The Learner can create as many as they like.
_Japanese_: リスト
_Avoid_: Word list, saved words, favourites, study list (that's MaruMori's term)

**Boosting List**:
An Item List marked so that saving something to it raises its priority for the Focus Set, or makes it appear more often as a stretch item if it isn't a Known Item yet.
_Japanese_: 優先リスト
_Avoid_: Priority list

**Weak Signal**:
An implicit sign from reading behaviour that the Learner doesn't know a Known Item well, such as a deliberate Lookup, unblurring a Sentence Translation, or saving it to a Boosting List.
_Avoid_: Penalty, miss

**Read Aloud**:
Hearing a Story spoken, one sentence at a time or the whole Story from the Story Title on, with the selected sentence following the voice. The speech comes from an AI Provider, and listening never changes Mastery: it is not a Weak Signal (see [ADR 0017](docs/adr/0017-read-aloud-through-an-ai-provider-cached-in-postgres.md)).
_Japanese_: 読み上げ
_Avoid_: TTS, narration, audio

## Mining

**Mining**:
Saving a Japanese sentence the Learner met outside the app, in a game, video or anything else on their Windows screen, together with the words they want to learn from it.
_Japanese_: 文の採集
_Avoid_: Sentence mining (in interface text), capture, clipping

**Mined Sentence**:
One sentence the Learner has mined. It has its text, a Snapshot when it was captured from the screen, an optional Voice Clip, a Source, an English translation hidden until revealed, and one or more Target Words. A Mined Sentence never exists without a Target Word.
_Japanese_: 採集した文
_Avoid_: Card, example sentence, capture

**Target Word**:
A word in a Mined Sentence that the Learner picked to learn from it. It is always a dictionary word, whether or not it is a Known Item yet.
_Japanese_: 対象語
_Avoid_: Mined word, highlight

**Snapshot**:
The picture of the window the Mined Sentence was shown in, kept as its context.
_Japanese_: スクリーンショット
_Avoid_: Screenshot (in domain discussion), image, frame

**Voice Clip**:
The few seconds of the sentence being spoken, cut from what was playing when it was mined. Lines without voice acting have none.
_Japanese_: 音声
_Avoid_: Audio, recording, Read Aloud (that's the app's own speech)

**Source**:
The game, show or other work a Mined Sentence came from, such as a game's title. The Learner can name it; it defaults to the name they last gave the same program, or else to the window's title.
_Japanese_: 出典
_Avoid_: Origin (that's Story Origin), media, title

**Mined List**:
A built-in Boosting List that Mining adds every Target Word to, so mined words reach the Focus Set or appear as stretch items. The Learner can rename it or turn its boosting off.
_Japanese_: 採集リスト
_Avoid_: Mining deck

**Mining Library**:
All of the Learner's Mined Sentences, which they can browse by Source, edit, re-target or delete.
_Japanese_: 採集ライブラリ
_Avoid_: Sentence bank, mined list (that's the Item List)

**Scanner**:
The Windows app the Learner mines with: it captures the screen and the sound, reads the sentence, and lets them pick Target Words.
_Japanese_: スキャナー
_Avoid_: OCR tool, capture app, desktop app

**MaruMori Companion**:
The add-on for MaruMori's own website that shows a word's Mined Sentences on MaruMori's pages for that word, including during MaruMori reviews.
_Japanese_: MaruMoriコンパニオン
_Avoid_: Userscript, extension, plugin (in domain discussion)

## Integrations

**Sync**:
Pulling the Learner's Known Items and SRS Levels from MaruMori into the app.
_Japanese_: 同期
_Avoid_: Import, refresh

**Study List**:
A list of items to learn in the Learner's MaruMori account. The app adds a Target Word to one only when the Learner asks it to while Mining, and never changes Study Lists otherwise (see [ADR 0018](docs/adr/0018-add-mined-words-to-a-marumori-study-list-on-request.md)).
_Avoid_: Item List (that's the app's own)

**Connected Device**:
A Scanner or MaruMori Companion the Learner has let into their account. Each has its own token, can only do Mining, and can be cut off without changing the password.
_Japanese_: 接続済みデバイス
_Avoid_: API key, app password, session

**AI Provider**:
A saved OpenAI-compatible endpoint (base URL, key and model) the app can use to generate Stories, to Read Aloud, or to read a sentence off the screen while Mining.
_Japanese_: AIプロバイダー
_Avoid_: LLM, model, backend
