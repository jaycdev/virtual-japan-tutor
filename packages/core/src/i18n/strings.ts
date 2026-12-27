/**
 * The one typed string table behind every sentence @vjt/core shows a Learner
 * (issue #125). `en` is the copy the apps show today, byte for byte — the
 * existing tests pin it. `ja` carries its furigana inline in the Aozora
 * style, 今日《きょう》, so one column serves both Japanese options; the
 * i18n tests check every kanji in it is covered and every {placeholder}
 * appears in both columns. `{name}` values are substituted as plain data:
 * they are never parsed for furigana.
 *
 * The `exercise.*` and `errors.*` English text is only shown as a fallback
 * (the server answers in English, and exercises ask in Japanese); the columns
 * exist so the tests can pin the mapping and the client has something to
 * show when the server's own line is missing.
 *
 * Keys are dotted by area, but the object stays FLAT: `keyof typeof strings`
 * is the key union, and TS checks every call site against it.
 */

export const strings = {
  // — Failures the hooks show —
  "errors.unreachable": { en: "Cannot reach the server", ja: "サーバーに接続《せつぞく》できません" },
  "errors.failed": { en: "Request failed", ja: "リクエストに失敗《しっぱい》しました" },
  "errors.failedStatus": {
    en: "Request failed ({status})",
    ja: "リクエストに失敗《しっぱい》しました（{status}）",
  },
  // One line per server error code (the Go API's own English stays for en
  // via the fallback; the en column records what the server says).
  "errors.bad_request": { en: "Malformed request", ja: "リクエストの内容《ないよう》が正《ただ》しくありません" },
  "errors.internal": { en: "Internal server error", ja: "サーバー側《がわ》で問題《もんだい》が起《お》きました" },
  "errors.unauthorized": {
    en: "Missing, invalid or expired session token",
    ja: "セッションがないか、不正《ふせい》または期限《きげん》切《ぎ》れです",
  },
  "errors.invalid_credentials": {
    en: "Invalid username or password",
    ja: "ユーザー名《めい》またはパスワードが正《ただ》しくありません",
  },
  "errors.too_many_attempts": {
    en: "Too many login attempts",
    ja: "試行回数《しこうかいすう》が多《おお》すぎます。もう一度《いちど》お試《ため》しください",
  },
  "errors.payload_too_large": { en: "Request body too large", ja: "リクエストのデータが大《おお》きすぎます" },
  "errors.not_found": { en: "Not found", ja: "見《み》つかりませんでした" },
  "errors.invalid_settings": { en: "Invalid settings", ja: "設定《せってい》が正《ただ》しくありません" },
  "errors.invalid_rating": { en: "Invalid rating", ja: "評価《ひょうか》が正《ただ》しくありません" },
  "errors.story_not_ready": {
    en: "Story is not ready",
    ja: "物語《ものがたり》はまだ読《よ》める状態《じょうたい》にありません",
  },
  "errors.invalid_question": { en: "Invalid question", ja: "問題《もんだい》が正《ただ》しくありません" },
  "errors.invalid_answer": { en: "Invalid answer", ja: "回答《かいとう》が正《ただ》しくありません" },
  "errors.invalid_input": { en: "Invalid input", ja: "入力《にゅうりょく》が正《ただ》しくありません" },
  "errors.invalid_threshold": { en: "Invalid threshold", ja: "しきい値《ち》が正《ただ》しくありません" },
  "errors.invalid_preference": { en: "Invalid preference", ja: "優先《ゆうせん》設定《せってい》が正《ただ》しくありません" },
  "errors.invalid_timezone": { en: "Invalid timezone", ja: "タイムゾーンが正《ただ》しくありません" },
  "errors.generation_running": {
    en: "A story is already being generated",
    ja: "すでに物語《ものがたり》を作成中《さくせいちゅう》です",
  },
  "errors.no_story": { en: "No story", ja: "物語《ものがたり》がありません" },
  "errors.practice_no_items": { en: "No items to practice", ja: "練習《れんしゅう》できる項目《こうもく》がありません" },
  "errors.kanji_detective_no_items": {
    en: "No new N3 words are made only of kanji you know or N5 and N4 kanji",
    ja: "知《し》っている漢字《かんじ》かN5・N4の漢字《かんじ》だけでできた新《あたら》しいN3の言葉《ことば》はありません",
  },
  "errors.synonym_showdown_no_items": {
    en: "Synonym Showdown needs the Grammar Catalogue, which isn't imported yet",
    ja: "類義語《るいぎご》対決《たいけつ》には文法《ぶんぽう》カタログが必要《ひつよう》ですが、まだ取《と》り込《こ》まれていません",
  },
  "errors.listening_dictation_no_items": {
    en: "Listening Dictation needs a Story you have read. Read one and mark it Read, then try again",
    ja: "聞《き》き取《と》りには読《よ》んだ物語《ものがたり》が必要《ひつよう》です。物語《ものがたり》を読《よ》んで既読《きどく》にしてから、もう一度《いちど》試《ため》してください",
  },
  "errors.mined_recall_no_items": {
    en: "Mined Sentence Recall needs a Mined Sentence with a word it can blank. Mine a sentence, then try again",
    ja: "採集文《さいしゅうぶん》の穴埋《あなう》めには、言葉《ことば》を抜《ぬ》ける採集《さいしゅう》した文《ぶん》が必要《ひつよう》です。文《ぶん》を採集《さいしゅう》してから、もう一度《いちど》試《ため》してください",
  },
  "errors.particle_sprint_no_items": {
    en: "Particle Sprint needs the Grammar Catalogue, which isn't imported yet",
    ja: "助詞《じょし》スプリントには文法《ぶんぽう》カタログが必要《ひつよう》ですが、まだ取《と》り込《こ》まれていません",
  },
  "errors.meanwhile_no_items": {
    en: "Meanwhile needs the Grammar Catalogue, which isn't imported yet",
    ja: "「その間《あいだ》に」には文法《ぶんぽう》カタログが必要《ひつよう》ですが、まだ取《と》り込《こ》まれていません",
  },
  "errors.already_answered": { en: "Already answered", ja: "すでに回答《かいとう》しました" },
  "errors.duplicate_name": { en: "Duplicate name", ja: "同《おな》じ名前《なまえ》がすでに使《つか》われています" },
  "errors.reserved_list": { en: "Reserved list name", ja: "この名前《なまえ》は使《つか》えません" },
  "errors.invalid_key": { en: "Invalid key", ja: "APIキーが無効《むこう》です" },
  "errors.no_key": { en: "No key", ja: "APIキーがありません" },
  "errors.sync_running": {
    en: "A sync is already running",
    ja: "すでに同期《どうき》が実行中《じっこうちゅう》です",
  },
  "errors.invalid_level": { en: "Invalid level", ja: "レベルが正《ただ》しくありません" },
  "errors.name_taken": { en: "Name taken", ja: "この名前《なまえ》はすでに使《つか》われています" },
  "errors.invalid_provider": { en: "Invalid provider", ja: "AIプロバイダーが無効《むこう》です" },
  "errors.provider_in_use": { en: "Provider is in use", ja: "このAIプロバイダーはまだ使《つか》われています" },
  "errors.no_ai_provider": { en: "No AI provider", ja: "AIプロバイダーがありません" },
  // Read Aloud: the speech provider's failures, one line per code.
  "errors.speech_not_assigned": {
    en: "No speech provider is assigned; choose one in Settings",
    ja: "音声《おんせい》のAIプロバイダーがありません。設定《せってい》で選《えら》んでください",
  },
  "errors.speech_auth": {
    en: "The speech provider rejected the API key",
    ja: "音声《おんせい》のAIプロバイダーがAPIキーを受《う》け付《つ》けませんでした",
  },
  "errors.speech_unsupported": {
    en: "The speech provider does not support speech",
    ja: "音声《おんせい》のAIプロバイダーは読《よ》み上《あ》げに対応《たいおう》していません",
  },
  "errors.speech_rate_limited": {
    en: "The speech provider is rate limited; try again shortly",
    ja: "音声《おんせい》のAIプロバイダーが混《こ》み合《あ》っています。少《すこ》し待《ま》ってからもう一度《いちど》お試《ため》しください",
  },
  "errors.speech_timeout": {
    en: "The speech provider took too long",
    ja: "音声《おんせい》のAIプロバイダーの応答《おうとう》が遅《おそ》すぎます",
  },
  "errors.speech_unreachable": {
    en: "Cannot reach the speech provider",
    ja: "音声《おんせい》のAIプロバイダーに接続《せつぞく》できません",
  },
  "errors.speech_rejected": {
    en: "The speech provider rejected the request; check the model and voice",
    ja: "音声《おんせい》のAIプロバイダーが依頼《いらい》を受《う》け付《つ》けませんでした。モデルと声《こえ》を確《たし》かめてください",
  },
  "errors.speech_failed": {
    en: "The speech provider failed",
    ja: "音声《おんせい》のAIプロバイダーで問題《もんだい》が起《お》きました",
  },
  // Mining: the lines for the codes the Mined Sentence routes answer with.
  "errors.duplicate_mined_sentence": {
    en: "You already have this sentence from this Source",
    ja: "この出典《しゅってん》の同《おな》じ文《ぶん》がすでにあります",
  },
  "errors.invalid_text": {
    en: "The sentence must be 1 to 200 characters",
    ja: "文《ぶん》は1〜200文字《もじ》にしてください",
  },
  "errors.invalid_source": {
    en: "The Source must be at most 100 characters",
    ja: "出典《しゅってん》は100文字《もじ》までにしてください",
  },
  "errors.invalid_targets": {
    en: "Pick 1 to 50 Target Words",
    ja: "対象語《たいしょうご》は1〜50語《ご》選《えら》んでください",
  },
  "errors.too_many_targets": {
    en: "A Mined Sentence can have at most 50 Target Words",
    ja: "1つの文《ぶん》の対象語《たいしょうご》は50語《ご》までです",
  },
  "errors.unknown_entry": {
    en: "A Target Word is not in the dictionary",
    ja: "辞書《じしょ》にない対象語《たいしょうご》があります",
  },
  "errors.snapshot_not_webp": {
    en: "The Snapshot must be a WebP picture",
    ja: "スクリーンショットはWebP画像《がぞう》にしてください",
  },
  "errors.snapshot_too_wide": {
    en: "The Snapshot is wider than 1280 pixels",
    ja: "スクリーンショットの幅《はば》が1280ピクセルを超《こ》えています",
  },
  "errors.snapshot_too_large": {
    en: "The Snapshot is over 1 MB",
    ja: "スクリーンショットが1MBを超《こ》えています",
  },
  "errors.voice_clip_not_opus": {
    en: "The Voice Clip must be Opus in Ogg",
    ja: "音声《おんせい》はOgg形式《けいしき》のOpusにしてください",
  },
  "errors.voice_clip_too_long": {
    en: "The Voice Clip is over 15 seconds",
    ja: "音声《おんせい》が15秒《びょう》を超《こ》えています",
  },
  "errors.voice_clip_too_large": {
    en: "The Voice Clip is over 300 KB",
    ja: "音声《おんせい》が300KBを超《こ》えています",
  },
  "errors.translation_not_assigned": {
    en: "No translation provider is assigned",
    ja: "訳《やく》のAIプロバイダーが設定《せってい》されていません",
  },
  "errors.translation_auth": {
    en: "The translation provider rejected the API key",
    ja: "訳《やく》のAIプロバイダーがAPIキーを受《う》け付《つ》けませんでした",
  },
  "errors.translation_unsupported": {
    en: "The translation provider does not support this request",
    ja: "訳《やく》のAIプロバイダーはこの依頼《いらい》に対応《たいおう》していません",
  },
  "errors.translation_rate_limited": {
    en: "The translation provider is rate limited; try again shortly",
    ja: "訳《やく》のAIプロバイダーが混《こ》み合《あ》っています。少《すこ》し待《ま》ってからもう一度《いちど》お試《ため》しください",
  },
  "errors.translation_timeout": {
    en: "The translation provider took too long",
    ja: "訳《やく》のAIプロバイダーの応答《おうとう》が遅《おそ》すぎます",
  },
  "errors.translation_unreachable": {
    en: "Cannot reach the translation provider",
    ja: "訳《やく》のAIプロバイダーに接続《せつぞく》できません",
  },
  "errors.translation_rejected": {
    en: "The translation provider rejected the request; check the model",
    ja: "訳《やく》のAIプロバイダーが依頼《いらい》を受《う》け付《つ》けませんでした。モデルを確《たし》かめてください",
  },
  "errors.translation_failed": {
    en: "The translation provider failed",
    ja: "訳《やく》のAIプロバイダーで問題《もんだい》が起《お》きました",
  },
  // Mining OCR: the `ocr` provider's failures, one line per code.
  "errors.ocr_not_assigned": {
    en: "No text-reading provider is assigned",
    ja: "文字《もじ》読《よ》み取《と》りのAIプロバイダーが設定《せってい》されていません",
  },
  "errors.ocr_auth": {
    en: "The text-reading provider rejected the API key",
    ja: "文字《もじ》読《よ》み取《と》りのAIプロバイダーがAPIキーを受《う》け付《つ》けませんでした",
  },
  "errors.ocr_unsupported": {
    en: "The text-reading provider does not support this request",
    ja: "文字《もじ》読《よ》み取《と》りのAIプロバイダーはこの依頼《いらい》に対応《たいおう》していません",
  },
  "errors.ocr_rate_limited": {
    en: "The text-reading provider is rate limited; try again shortly",
    ja: "文字《もじ》読《よ》み取《と》りのAIプロバイダーが混《こ》み合《あ》っています。少《すこ》し待《ま》ってからもう一度《いちど》お試《ため》しください",
  },
  "errors.ocr_timeout": {
    en: "The text-reading provider took too long",
    ja: "文字《もじ》読《よ》み取《と》りのAIプロバイダーの応答《おうとう》が遅《おそ》すぎます",
  },
  "errors.ocr_unreachable": {
    en: "Cannot reach the text-reading provider",
    ja: "文字《もじ》読《よ》み取《と》りのAIプロバイダーに接続《せつぞく》できません",
  },
  "errors.ocr_rejected": {
    en: "The text-reading provider rejected the request; check that the model accepts images",
    ja: "文字《もじ》読《よ》み取《と》りのAIプロバイダーが依頼《いらい》を受《う》け付《つ》けませんでした。モデルが画像《がぞう》に対応《たいおう》しているか確《たし》かめてください",
  },
  "errors.ocr_failed": {
    en: "The text-reading provider failed",
    ja: "文字《もじ》読《よ》み取《と》りのAIプロバイダーで問題《もんだい》が起《お》きました",
  },
  // Connected devices: a Device Token the server refused to make, or a route its scopes do not cover.
  "errors.invalid_device_token": {
    en: "Give the device a name of 1 to 60 characters",
    ja: "デバイスの名前《なまえ》は1〜60文字《もじ》にしてください",
  },
  "errors.insufficient_scope": {
    en: "This Device Token is not allowed to use this route",
    ja: "このデバイストークンではこの操作《そうさ》はできません",
  },
  "errors.emptyResponse": { en: "Empty response", ja: "空《から》の応答《おうとう》でした" },

  // — Sign-in (the app owns the form; these are core's failure lines) —
  "auth.loginFailed": { en: "Login failed", ja: "ログインに失敗《しっぱい》しました" },
  "auth.tryAgainLater": {
    en: "Too many attempts. Try again later.",
    ja: "試行回数《しこうかいすう》が多《おお》すぎます。もう一度《いちど》お試《ため》しください",
  },
  "auth.tryAgainIn": {
    en: "Too many attempts. Try again in {secs} seconds.",
    ja: "試行回数《しこうかいすう》が多《おお》すぎます。{secs}秒後《びょうご》にもう一度《いちど》お試《ため》しください",
  },
  "auth.sessionSaveFailed": {
    en: "Could not save the session on this device",
    ja: "この端末《たんまつ》にセッションを保存《ほぞん》できませんでした",
  },
  "auth.serverAnswered": { en: "Server answered {status}", ja: "サーバーが {status} と応答《おうとう》しました" },

  // — Story writing —
  "story.startFailed": { en: "Couldn't start writing a Story.", ja: "物語《ものがたり》の作成《さくせい》を開始《かいし》できませんでした。" },
  "story.runFailed": { en: "Couldn’t write a Story for you.", ja: "物語《ものがたり》を作成《さくせい》できませんでした。" },
  "story.originOnDemand": { en: "On demand", ja: "オンデマンド" },
  "story.originAutomatic": { en: "Automatic", ja: "自動生成《じどうせいせい》" },
  "story.noGenre": { en: "Story", ja: "物語《ものがたり》" },

  // — Genres (display only; stored values stay English). English maps only
  // diary/travel/mystery today; Japanese also covers the server's presets. —
  "genre.diary": { en: "Diary", ja: "日記《にっき》" },
  "genre.travel": { en: "Travel", ja: "旅行《りょこう》" },
  "genre.mystery": { en: "Mystery", ja: "ミステリー" },
  "genre.sliceOfLife": { en: "Slice of life", ja: "日常《にちじょう》" },
  "genre.folktale": { en: "Folktale", ja: "昔話《むかしばなし》" },
  "genre.food": { en: "Food", ja: "食《た》べ物《もの》" },
  "genre.schoolLife": { en: "School life", ja: "学校生活《がっこうせいかつ》" },
  "genre.cityLife": { en: "City life", ja: "都会《とかい》" },
  "genre.nature": { en: "Nature", ja: "自然《しぜん》" },

  // — The generation run's stages —
  "stage.preparing": { en: "Preparing…", ja: "準備中《じゅんびちゅう》…" },
  "stage.writing": { en: "Writing…", ja: "作成中《さくせいちゅう》…" },
  "stage.writingAttempt": {
    en: "Writing… attempt {attempt} of {max}",
    ja: "作成中《さくせいちゅう》… {attempt}回目《かいめ》（全《ぜん》{max}回《かい》）",
  },
  "stage.checking": { en: "Checking it fits your vocabulary…", ja: "語彙《ごい》に合《あ》うかどうか確認《かくにん》しています…" },
  "stage.saving": { en: "Saving…", ja: "保存中《ほぞんちゅう》…" },

  // — Today's greeting —
  "greeting.hello": { en: "Hello", ja: "こんにちは" },
  "greeting.morning": { en: "Good morning", ja: "おはようございます" },
  "greeting.afternoon": { en: "Good afternoon", ja: "こんにちは" },
  "greeting.evening": { en: "Good evening", ja: "こんばんは" },
  "greeting.lateNight": { en: "Still studying", ja: "遅《おそ》くまで勉強中《べんきょうちゅう》ですね" },

  // — Settings sections (titles and blurbs; ids stay route segments) —
  "section.appearanceTitle": { en: "Appearance", ja: "表示《ひょうじ》" },
  "section.appearanceBlurb": { en: "Colour theme and Story text size", ja: "配色《はいしょく》と物語《ものがたり》の文字《もじ》の大《おお》きさ" },
  "section.readingTitle": { en: "Reading", ja: "読解《どっかい》" },
  "section.readingBlurb": { en: "Translation blur and Read Aloud voice", ja: "文《ぶん》の訳《やく》のぼかしと読《よ》み上《あ》げの声《こえ》" },
  "section.storiesTitle": { en: "Stories", ja: "物語《ものがたり》" },
  "section.storiesBlurb": {
    en: "Furigana threshold and future story tastes",
    ja: "ふりがな表示《ひょうじ》レベルとこれからの物語《ものがたり》の趣向《しゅこう》",
  },
  "section.listsTitle": { en: "Item Lists", ja: "リスト" },
  "section.listsBlurb": { en: "Lists, boosting and saved items", ja: "リスト、優先《ゆうせん》と保存《ほぞん》項目《こうもく》" },
  "section.levelTitle": { en: "Starting Level", ja: "開始《かいし》レベル" },
  "section.levelBlurb": { en: "N5–N1 known grammar baseline", ja: "N5～N1 の既習《きしゅう》文法《ぶんぽう》基準《きじゅん》" },
  "section.marumoriTitle": { en: "MaruMori", ja: "MaruMori" },
  "section.marumoriBlurb": { en: "Connect your Junji profile and Sync", ja: "Junji プロフィールの接続《せつぞく》と同期《どうき》" },
  "section.aiTitle": { en: "AI Providers", ja: "AIプロバイダー" },
  "section.aiBlurb": { en: "Endpoints, keys and task assignments", ja: "エンドポイント、キー、タスク割当《わりあて》" },
  "section.devicesTitle": { en: "Connected devices", ja: "接続済《せつぞくず》みデバイス" },
  "section.devicesBlurb": {
    en: "Scanners and other devices that can mine for you",
    ja: "採集《さいしゅう》を手伝《てつだ》うスキャナーなどのデバイス",
  },
  "section.serverTitle": { en: "Server", ja: "サーバー" },
  "section.serverBlurb": { en: "Connection health and server address", ja: "接続《せつぞく》状態《じょうたい》とサーバーアドレス" },

  // — The mobile Server settings reachability probe —
  "serverHealth.answered": {
    en: "That address answered {status} instead of a healthy /health. It does not look like a Virtual Japan Tutor server — the current address is still in use.",
    ja: "そのアドレスは正常《せいじょう》な /health の代《かわ》りに {status} と応答《おうとう》しました。Virtual Japan Tutor のサーバーではないようです — 現在《げんざい》のアドレスが使《つか》われ続《つづ》けます",
  },
  "serverHealth.noAnswer": {
    en: "That address did not answer. Check the host and port — the current address is still in use.",
    ja: "そのアドレスから応答《おうとう》がありませんでした。ホストとポートを確認《かくにん》してください — 現在《げんざい》のアドレスが使《つか》われ続《つづ》けます",
  },

  // — Item kinds and the list rows —
  "item.kanji": { en: "Kanji", ja: "漢字《かんじ》" },
  "item.vocabulary": { en: "Word", ja: "単語《たんご》" },
  "item.grammar": { en: "Grammar", ja: "文法《ぶんぽう》" },
  "itemList.defaultWord": { en: "default", ja: "既定《きてい》" },
  "itemList.oneItem": { en: "{count} item", ja: "{count}項目《こうもく》" },
  "itemList.manyItems": { en: "{count} items", ja: "{count}項目《こうもく》" },
  "itemList.boostingWord": { en: "boosting", ja: "優先《ゆうせん》" },

  // — AI Provider rows —
  "aiTask.story": { en: "Story generation", ja: "物語《ものがたり》生成《せいせい》" },
  "aiTask.grammarContent": { en: "Grammar content", ja: "文法《ぶんぽう》コンテンツ" },
  "aiTask.speech": { en: "Read Aloud speech", ja: "読《よ》み上《あ》げの音声《おんせい》" },
  "aiTask.ocr": { en: "Text reading (OCR)", ja: "文字《もじ》読《よ》み取《と》り（OCR）" },
  "settings.ai.usedFor": { en: "used for {tasks}", ja: "{tasks}に使用《しよう》" },
  "settings.ai.keySaved": { en: "Key saved", ja: "キー保存済《ほぞんず》み" },
  "settings.ai.noKey": { en: "No key", ja: "キーなし" },

  // — Focus Set chips —
  "focus.grammarPoint": { en: "Grammar point", ja: "文法《ぶんぽう》ポイント" },
  "focus.word": { en: "Word", ja: "単語《たんご》" },

  // — MaruMori Sync rows —
  "sync.failed": { en: "Sync failed: {error}", ja: "同期《どうき》に失敗《しっぱい》しました: {error}" },
  "sync.unknownError": { en: "unknown error", ja: "原因《げんいん》不明《ふめい》" },
  "sync.complete": { en: "Sync complete", ja: "同期《どうき》完了《かんりょう》" },
  "sync.counts": {
    en: "Sync complete — {new} new Known Items, {levelChanges} level changes, {disappeared} disappeared",
    ja: "同期《どうき》完了《かんりょう》 — 新《あら》たな既習項目《きしゅうこうもく》 {new}件《けん》、レベル変化《へんか》 {levelChanges}件《けん》、消《き》えた項目《こうもく》 {disappeared}件《けん》",
  },
  "sync.runCounts": {
    en: "{kanji} kanji, {vocabulary} vocabulary",
    ja: "漢字《かんじ》 {kanji}件《けん》、語彙《ごい》 {vocabulary}件《けん》",
  },

  // — Grammar Catalogue Matching rows —
  "grammarReview.level": { en: "(MaruMori level {level})", ja: "（MaruMori レベル {level}）" },
  "grammarReview.matched": {
    en: "— matched point {point}, level was ambiguous",
    ja: "— 一致《いち》したポイント {point}、レベルが曖昧《あいまい》でした",
  },
  "grammarReview.noMatch": { en: "— no Grammar Catalogue match", ja: "— 文法《ぶんぽう》カタログの一致《いち》なし" },
  "grammar.updated": {
    en: "Grammar updated: {added} added, {removed} removed.",
    ja: "文法《ぶんぽう》を更新《こうしん》しました: {added}件《けん》追加《ついか》、{removed}件《けん》削除《さくじょ》しました。",
  },

  // — The Lookup Menu (issue #14) —
  "reader.menu.dictionary": { en: "Dictionary", ja: "辞書《じしょ》" },
  "reader.menu.phraseDictionary": { en: "Phrase Dictionary", ja: "フレーズの辞書《じしょ》" },
  "reader.menu.grammar": { en: "Grammar", ja: "文法《ぶんぽう》" },
  "reader.menu.save": { en: "Save", ja: "保存《ほぞん》" },
  "reader.menu.saveTo": { en: "Save to…", ja: "保存《ほぞん》…" },
  "reader.menu.unlinked": {
    en: "This word did not match a dictionary entry",
    ja: "この語《ことば》は辞書《じしょ》に見《み》つかりませんでした",
  },
  "reader.menu.lookupFailed": {
    en: "The dictionary did not answer — hold again to try once more",
    ja: "辞書《じしょ》が応答《おうとう》しませんでした — もう一度《いちど》長押《ながお》しすると再試行《さいしこう》できます",
  },
  "reader.menu.listsLoading": {
    en: "Your Item Lists are still loading",
    ja: "リストの読《よ》み込《こ》み中《ちゅう》です",
  },
  "reader.menu.saveToTarget": { en: "Save to {list}", ja: "{list}に保存《ほぞん》" },
  "reader.menu.saveToDefault": { en: "Save to the default list", ja: "既定《きてい》のリストに保存《ほぞん》" },
  "reader.menu.saveToOther": { en: "Save into another Item List", ja: "他《ほか》のリストに保存《ほぞん》" },

  // — Practice exercises (the server's English stays for en) —
  "exercise.recognition": { en: "What does this mean?", ja: "意味《いみ》はどれですか？" },
  "exercise.grammar_cloze": {
    en: "Which pattern completes the sentence?",
    ja: "文《ぶん》を完成《かんせい》させるのはどのパターンですか？",
  },
  "exercise.verb_pair": {
    en: "Type the missing verb.",
    ja: "抜《ぬ》けている動詞《どうし》を入力《にゅうりょく》してください。",
  },
  "exercise.confusable": {
    en: "Pick the expression that fits.",
    ja: "合《あ》う表現《ひょうげん》を選《えら》んでください。",
  },
  "exercise.dictation": {
    en: "Type the missing word.",
    ja: "抜《ぬ》けている言葉《ことば》を入力《にゅうりょく》してください。",
  },
  "exercise.mined_word": {
    en: "Type the missing word.",
    ja: "抜《ぬ》けている言葉《ことば》を入力《にゅうりょく》してください。",
  },
  "exercise.particle": {
    en: "Type the missing particle.",
    ja: "抜《ぬ》けている助詞《じょし》を入力《にゅうりょく》してください。",
  },
  "exercise.kanji_word": { en: "Type the reading.", ja: "読《よ》みを入力《にゅうりょく》してください。" },
  "exercise.kanji_word_meaning": { en: "Pick the meaning.", ja: "意味《いみ》を選《えら》んでください。" },

  // — Nav, page titles, and shell chrome (issue #125 Part 2) —
  // The brand is the product name: same text in both columns on purpose.
  "brand.app": { en: "Virtual Japan Tutor", ja: "Virtual Japan Tutor" },
  "nav.today": { en: "Today", ja: "今日《きょう》" },
  "nav.stories": { en: "Stories", ja: "物語《ものがたり》" },
  "nav.mining": { en: "Mining Library", ja: "採集《さいしゅう》ライブラリ" },
  "nav.practice": { en: "Practice", ja: "練習《れんしゅう》" },
  "nav.grammar": { en: "Grammar", ja: "文法《ぶんぽう》" },
  "nav.settings": { en: "Settings", ja: "設定《せってい》" },
  "settings.notFound": { en: "That settings section doesn’t exist.", ja: "その設定《せってい》セクションはありません。" },
  "settings.back": { en: "Back to Settings", ja: "設定《せってい》へ戻《もど》る" },
  "settings.backShort": { en: "← Settings", ja: "← 設定《せってい》" },
  "settings.sectionsAria": { en: "Settings sections", ja: "設定《せってい》セクション" },
  "settings.focusTitle": { en: "Today’s Focus Set", ja: "本日《ほんじつ》の重点項目《じゅうてんこうもく》" },
  // Whole-sentence keys (issue #125): the load-failure line
  // is one table entry, so its furigana survives — a {what} param fed from
  // tp() would be inserted as plain text.
  "settings.readingLoadFailed": {
    en: "Cannot load your reading settings: {message}",
    ja: "あなたの読解《どっかい》設定《せってい》を読《よ》み込《こ》めません: {message}",
  },
  "settings.blurLabel": {
    en: "Blur the translation behind Weak Signals",
    ja: "Weak Signalの語《ご》の訳《やく》をぼかす",
  },
  "settings.blurHint": {
    en: "A word you have not practised enough shows its meaning only after you ask.",
    ja: "十分《じゅうぶん》に練習《れんしゅう》していない語《ご》は、あなたが求《もと》めたときだけ意味《いみ》を表示《ひょうじ》します。",
  },
  "settings.voiceLabel": { en: "Read Aloud voice", ja: "読《よ》み上《あ》げの声《こえ》" },
  "settings.voiceHint": {
    en: "The voice name your speech provider knows, such as alloy or jf_alpha. A new voice is used the first time a sentence is read aloud.",
    ja: "音声《おんせい》プロバイダーが知《し》っている声《こえ》の名前《なまえ》です（alloyやjf_alphaなど）。声《こえ》を変《か》えると、最初《さいしょ》に再生《さいせい》するときに新《あたら》しい声《こえ》で読《よ》み上《あ》げられます。",
  },
  "settings.saveVoice": { en: "Save voice", ja: "声《こえ》を保存《ほぞん》" },

  // The Server section: a health read only (ui-plan 4.7).
  "server.addressLabel": { en: "Server address", ja: "サーバーアドレス" },
  "server.addressNote": {
    en: "The app talks to the server it was loaded from, so there is no address to change here.",
    ja: "このアプリは読《よ》み込《こ》んだサーバーと通信《つうしん》するので、ここで変《か》えられるアドレスはありません。",
  },
  "server.unreachable": { en: "Cannot reach the server: {message}", ja: "サーバーに接続《せつぞく》できません: {message}" },
  "server.healthy": {
    en: "The server is reachable and its database is connected.",
    ja: "サーバーは接続《せつぞく》可能《かのう》で、データベースもつながっています。",
  },
  "server.answeredButDbUnreachable": {
    en: "The server answered, but cannot reach its database.",
    ja: "サーバーは応答《おうとう》しましたが、データベースに接続《せつぞく》できません。",
  },
  "server.answeredButDegraded": {
    en: "The server answered, but reports a degraded part.",
    ja: "サーバーは応答《おうとう》しましたが、一部《いちぶ》の機能《きのう》に問題《もんだい》があります。",
  },
  "server.checkAgain": { en: "Check again", ja: "もう一度《いちど》確認《かくにん》" },

  // The full Focus Set behind Today's "See all".
  "settings.focusLoadFailed": {
    en: "Cannot load your Focus Set: {message}",
    ja: "重点項目《じゅうてんこうもく》を読《よ》み込《こ》めません: {message}",
  },
  "settings.focusNote": {
    en: "These are the items your Stories and Practice are built around.",
    ja: "これらは物語《ものがたり》と練習《れんしゅう》が作《つく》られる基《もと》の項目《こうもく》です。",
  },
  "settings.focusNoteLimit": {
    en: "These are the items your Stories and Practice are built around, up to {size} at a time.",
    ja: "これらは物語《ものがたり》と練習《れんしゅう》が作《つく》られる基《もと》の項目《こうもく》で、同時《どうじ》に最大《さいだい》{size}件《けん》です。",
  },
  "settings.focusEmpty": {
    en: "Nothing chosen yet — a Sync, a Story or a Practice session fills it in.",
    ja: "まだ何《なに》も選《えら》ばれていません — 同期《どうき》、物語《ものがたり》、練習《れんしゅう》セッションが埋《う》めます。",
  },
  "settings.focusAria": { en: "Focus Set", ja: "重点項目《じゅうてんこうもく》" },

  // The Starting Level section (issue #6): the N5–N1 baseline and the read-only
  // grammar-match review list. The level codes themselves are data.
  "settings.levelLoadFailed": {
    en: "Cannot load your Starting Level: {message}",
    ja: "開始《かいし》レベルを読《よ》み込《こ》めません: {message}",
  },
  "settings.levelCurrent": { en: "Starting level: {level}", ja: "開始《かいし》レベル: {level}" },
  "settings.levelUnset": {
    en: "Not chosen yet. Pick one to mark everything at or below it as known.",
    ja: "まだ決《き》められていません。レベルを選《えら》ぶと、それ以下《いかに》の文法《ぶんぽう》はすべて知《し》っている扱《あつか》いになります。",
  },
  "settings.levelLegend": { en: "Choose your level", ja: "レベルを選《えら》ぶ" },
  "settings.levelSave": { en: "Save level", ja: "レベルを保存《ほぞん》" },
  "settings.levelReviewHeading": { en: "Review these grammar matches", ja: "文法《ぶんぽう》の照合《しょうごう》結果《けっか》の確認《かくにん》" },
  "settings.reviewLoadFailed": {
    en: "Cannot load the review list: {message}",
    ja: "見直《みなお》しリストを読《よ》み込《こ》めません: {message}",
  },
  "settings.reviewEmpty": { en: "Nothing needs a second look.", ja: "見直《みなお》しは不要《ふよう》です。" },
  "settings.reviewNote": {
    en: "These MaruMori grammar points did not match the Catalogue cleanly. They re-check themselves on later Syncs.",
    ja: "MaruMoriのこれらの文法《ぶんぽう》ポイントはカタログと明確《めいかく》に一致《いっち》しませんでした。以降《いこう》の同期《どうき》で自動的《じどうてき》に再確認《さいかくにん》されます。",
  },
  "nav.main": { en: "Main", ja: "メイン" },
  "title.logIn": { en: "Log in", ja: "ログイン" },
  "title.setUp": { en: "Set up", ja: "セットアップ" },
  "title.notFound": { en: "Not found", ja: "ページが見《み》つかりません" },
  "title.story": { en: "Story", ja: "物語《ものがたり》" },
  "shell.skipToContent": { en: "Skip to content", ja: "本文《ほんぶん》へ" },
  "shell.openNavigation": { en: "Open navigation", ja: "ナビゲーションを開《ひら》く" },
  "shell.navTitle": { en: "Navigation", ja: "ナビゲーション" },
  "shell.navDescription": {
    en: "Move between Today, Stories, Mining Library, Practice, Grammar and Settings.",
    ja: "今日《きょう》、物語《ものがたり》、採集《さいしゅう》ライブラリ、練習《れんしゅう》、文法《ぶんぽう》、設定《せってい》を移動《いどう》します。",
  },
  "shell.signedInAs": { en: "Signed in as", ja: "ログイン中《ちゅう》" },
  "shell.logOut": { en: "Log out", ja: "ログアウト" },
  "common.retry": { en: "Retry", ja: "もう一度《いちど》" },
  "common.previous": { en: "Previous", ja: "前《まえ》へ" },
  "common.next": { en: "Next", ja: "次《つぎ》へ" },

  // — Stories page (issue #125) —
  "stories.writing": { en: "Writing…", ja: "書《か》いています…" },
  "stories.libraryHeading": { en: "Story Library", ja: "ライブラリ" },
  "stories.ariaLayout": { en: "Library layout", ja: "ライブラリの表示《ひょうじ》形式《けいしき》" },
  "stories.gridLayout": { en: "Grid layout", ja: "グリッド表示《ひょうじ》" },
  "stories.listLayout": { en: "List layout", ja: "リスト表示《ひょうじ》" },
  "stories.filterUnread": { en: "Unread", ja: "未読《みどく》" },
  "stories.filterAll": { en: "All", ja: "すべて" },
  "stories.genre": { en: "Genre", ja: "ジャンル" },
  "stories.allGenres": { en: "All genres", ja: "すべてのジャンル" },
  "stories.noneMatch": {
    en: "No Stories match these filters.",
    ja: "このフィルタに合《あ》う物語《ものがたり》はありません。",
  },
  "stories.clearFilters": { en: "Clear filters", ja: "フィルタをクリア" },
  "stories.noneFiltered": {
    en: "No Stories yet — and nothing to filter.",
    ja: "物語《ものがたり》はまだありません。フィルタも適用《てきよう》できません。",
  },
  "stories.noneAny": {
    en: "No Stories yet. The tutor writes one for you every day, or Generate writes one now.",
    ja: "物語《ものがたり》はまだありません。チューターは毎日《まいにち》書《か》きます。「物語《ものがたり》を作《つく》る」で今《いま》書《か》くこともできます。",
  },
  "stories.hiddenByFilter": {
    en: "{hidden} of the {total} Stories on this page are hidden by your filters.",
    ja: "このページ{total}編《ぺん》の物語《ものがたり》のうち{hidden}編《ぺん》がフィルタで隠《かく》れています。",
  },
  "stories.newer": { en: "Newer stories", ja: "新《あたら》しい物語《ものがたり》" },
  "stories.older": { en: "Older stories", ja: "以前《いぜん》の物語《ものがたり》" },
  "stories.pageRange": { en: "{from}-{to} of {total}", ja: "{total}編《ぺん》中《ちゅう》{from}〜{to}編《ぺん》" },
  "stories.generateBody": {
    en: "One new Story now. Genre and Theme are optional — leave them on Any and the tutor chooses.",
    ja: "今《いま》、新《あら》たな物語《ものがたり》を一編《いっぺん》。ジャンルとテーマは任意《にんい》です。選《えら》ばないままにするとチューターが選《えら》びます。",
  },
  "stories.theme": { en: "Theme", ja: "テーマ" },
  "stories.anyGenre": { en: "Any genre", ja: "どのジャンルでも" },
  "stories.anyTheme": { en: "Any theme", ja: "どのテーマでも" },
  "stories.keepWriting": {
    en: "It keeps writing if you close this dialog.",
    ja: "このダイアログを閉《と》じても書《か》き続《つづ》けます。",
  },
  "stories.generateConfirm": { en: "Generate", ja: "作《つく》る" },
  "stories.deleteTitle": {
    en: "Delete this Story?",
    ja: "この物語《ものがたり》を削除《さくじょ》しますか？",
  },
  "stories.deleteBody": {
    en: "“{title}” goes away for good, along with its rating. Your Practice Records stay.",
    ja: "「{title}」は評価《ひょうか》とともに削除《さくじょ》されます。練習《れんしゅう》記録《きろく》は残《のこ》ります。",
  },
  "stories.deleteKeep": { en: "Keep", ja: "残《のこ》す" },
  "stories.delete": { en: "Delete", ja: "削除《さくじょ》" },
  "stories.readBadge": { en: "Read", ja: "読《よ》み終《お》わり" },
  "stories.ariaOpen": { en: "Open story: {title}", ja: "物語《ものがたり》を開《ひら》く: {title}" },
  "stories.ariaActions": { en: "Actions for {title}", ja: "{title}の操作《そうさ》" },
  "stories.markRead": { en: "Mark read", ja: "読《よ》んだことにする" },
  "stories.markUnread": { en: "Mark unread", ja: "未読《みどく》にする" },
  "stories.ariaShowTranslation": {
    en: "Show title translation",
    ja: "タイトル訳《やく》を表示《ひょうじ》",
  },
  "stories.translationHidden": {
    en: "Title translation hidden — click to show",
    ja: "タイトル訳《やく》は隠《かく》れています — クリックで表示《ひょうじ》",
  },
  "common.cancel": { en: "Cancel", ja: "キャンセル" },
  "notFound.message": { en: "There is nothing at this address.", ja: "このアドレスにページはありません。" },
  "notFound.goToToday": { en: "Go to Today", ja: "今日《きょう》へ" },

  // — Login, first-run setup, and placeholder pages (issue #125 Part 2) —
  "login.username": { en: "Username", ja: "ユーザー名《めい》" },
  "login.password": { en: "Password", ja: "パスワード" },
  "login.logIn": { en: "Log in", ja: "ログイン" },
  "login.loggingIn": { en: "Logging in…", ja: "ログイン中《ちゅう》…" },
  "comingSoon.soon": { en: "Coming soon in #{issue}.", ja: "#{issue} で公開《こうかい》予定《よてい》です。" },
  "comingSoon.backToToday": { en: "Back to Today", ja: "今日《きょう》に戻《もど》る" },
  "setup.intro": {
    en: "Three short steps to set you up. You can skip any of them and change everything later under Settings.",
    ja: "短《みじか》い3つのステップで設定《せってい》します。どのステップもスキップでき、全《すべ》ての設定《せってい》は後《あと》で変《か》えられます。",
  },
  "setup.stepsLabel": { en: "Setup steps", ja: "設定《せってい》のステップ" },
  "setup.stepOf": { en: "Step {step} of {total}", ja: "ステップ{step}/{total}" },
  "setup.levelBody": {
    en: "We will build your First Story around this.",
    ja: "初《はじ》めの物語《ものがたり》はこのレベルをもとに作《つく》ります。",
  },
  "setup.marumoriBody": {
    en: "Add your key to keep your kanji study in sync.",
    ja: "漢字《かんじ》の学習《がくしゅう》を同期《どうき》するには、キーを追加《ついか》してください。",
  },
  "setup.aiBody": {
    en: "Tell us which model writes your Stories.",
    ja: "物語《ものがたり》を書《か》くモデルを選《えら》んでください。",
  },
  "setup.blockedNote": {
    en: "The step could not be saved. Fix it and try again, or skip this step.",
    ja: "ステップを保存《ほぞん》できませんでした。修正《しゅうせい》してもう一度《いちど》試《ため》すか、このステップをスキップしてください。",
  },
  "setup.back": { en: "Back", ja: "前《まえ》へ" },
  "setup.skipAll": { en: "Skip setup", ja: "設定《せってい》をスキップ" },
  "setup.skipStep": { en: "Skip this step", ja: "このステップをスキップ" },
  "setup.next": { en: "Next", ja: "次《つぎ》へ" },
  "setup.finish": { en: "Finish", ja: "完了《かんりょう》" },
  "today.timezoneUnavailable": {
    en: "Timezone unavailable — showing your browser’s time.",
    ja: "タイムゾーンを取得《しゅとく》できません。ブラウザの時《とき》を表示《ひょうじ》しています。",
  },
  "today.storyHeading": { en: "Today’s Story", ja: "今日《きょう》の物語《ものがたり》" },
  "today.storyEmptyToday": {
    en: "No Story yet — the tutor writes one for you every day.",
    ja: "物語《ものがたり》はまだありません。チューターは毎日《まいにち》書《か》きます。",
  },
  "today.storyEmptyStories": {
    en: "No Story for today yet — the tutor writes one for you every day.",
    ja: "今日《きょう》の物語《ものがたり》はまだありません。チューターは毎日《まいにち》書《か》きます。",
  },
  "today.storyGenerating": {
    en: "A new Story is on its way — you can leave and come back.",
    ja: "新《あら》たな物語《ものがたり》を作《つく》っています。離《はな》れても戻《もど》って見《み》られます。",
  },
  "today.storyError": {
    en: "Cannot load today’s Story: {message}",
    ja: "今日《きょう》の物語《ものがたり》を読《よ》み込《こ》めません: {message}",
  },
  "today.storyGenerate": { en: "Generate a Story", ja: "物語《ものがたり》を作《つく》る" },
  "today.storyRetry": { en: "Try again", ja: "もう一度《いちど》試《ため》す" },
  "today.storyCheckAgain": { en: "Check again", ja: "もう一度《いちど》確《たし》かめる" },
  "today.storyStillUnread": {
    en: "Still unread from {date}.",
    ja: "{date}の読《よ》んでいない物語《ものがたり》があります。",
  },
  "today.storyReadAgain": { en: "Read again", ja: "もう一度《いちど》読《よ》む" },
  "today.storyOpen": { en: "Open", ja: "開《ひら》く" },
  "today.storyAriaReadAgain": {
    en: "Read again today’s Story: {title}",
    ja: "今日《きょう》の物語《ものがたり》をもう一度《いちど》読《よ》む: {title}",
  },
  "today.storyAriaOpen": {
    en: "Open today’s Story: {title}",
    ja: "今日《きょう》の物語《ものがたり》を開《ひら》く: {title}",
  },
  "today.storyReadyNow": { en: "Ready, read now", ja: "読《よ》み始《はじ》められます" },
  "today.storyNewerWriting": {
    en: "A newer Story is being written.",
    ja: "新《あら》たな物語《ものがたり》を書《か》いています。",
  },
  "today.syncNow": { en: "Sync now", ja: "今《いま》すぐ同期《どうき》" },
  "today.syncSyncing": { en: "Syncing…", ja: "同期中《どうきちゅう》…" },
  "today.moreCount": { en: "+{count} more", ja: "他《ほか》{count}件《けん》" },
  "today.focusSetHeading": { en: "Focus Set", ja: "重点項目《じゅうてんこうもく》" },
  "today.seeAll": { en: "See all", ja: "すべて見《み》る" },
  "today.focusReadError": {
    en: "Your Focus Set could not be read.",
    ja: "重点項目《じゅうてんこうもく》を読《よ》み込《こ》めませんでした。",
  },
  "today.focusNothingChosen": {
    en: "Nothing chosen yet — a Sync, a Story or a Practice session fills it in.",
    ja: "まだ選《えら》ばれていません。同期《どうき》・物語《ものがたり》・練習《れんしゅう》で自動的《じどうてき》に決《き》まります。",
  },
  "today.focusAriaGlance": { en: "Focus Set at a glance", ja: "重点項目《じゅうてんこうもく》の一覧《いちらん》" },
  "today.lastSyncHeading": { en: "Last sync", ja: "最終《さいしゅう》同期《どうき》" },
  "today.syncFailedFallback": { en: "Sync failed.", ja: "同期《どうき》に失敗《しっぱい》しました。" },
  "today.syncSucceededNote": { en: "Sync succeeded.", ja: "同期《どうき》が完了《かんりょう》しました。" },
  "today.syncNotLinked": {
    en: "No MaruMori account linked yet, so nothing has been synced.",
    ja: "MaruMoriアカウントが接続《せつぞく》されていないため、同期《どうき》されていません。",
  },
  "today.syncLinkMaruMori": { en: "Link MaruMori", ja: "MaruMoriを接続《せつぞく》" },
  "today.syncFailedLine": {
    en: "Last sync failed {time}.",
    ja: "最終《さいしゅう》同期《どうき》は{time}に失敗《しっぱい》しました。",
  },
  "today.syncNoneYet": {
    en: "No sync has finished yet. Press Sync now to pull your knowledge across.",
    ja: "まだ同期《どうき》が完了《かんりょう》していません。「今《いま》すぐ同期《どうき》」を押《お》して学習《がくしゅう》状況《じょうきょう》を取《と》り込《こ》んでください。",
  },
  "today.syncSucceededLine": {
    en: "Last sync succeeded {time}.",
    ja: "最終《さいしゅう》同期《どうき》は{time}に完了《かんりょう》しました。",
  },
  "today.syncNoCounts": {
    en: "The sync finished with no counts to report.",
    ja: "同期《どうき》は報告《ほうこく》できる件数《けんすう》なく終《お》わりました。",
  },
  "today.syncResultCounts": {
    en: "{new} new item{newPlural}, {levelChanges} level change{levelPlural}, {linked} linked to reference data.",
    ja: "新《あら》たな項目《こうもく》{new}件《けん》{newPlural}、レベル変化《へんか》{levelChanges}件《けん》{levelPlural}、参照《さんしょう》データにリンク済《ず》み{linked}件《けん》。",
  },
  "today.practiceHeading": { en: "Practice", ja: "練習《れんしゅう》" },
  "today.practiceWaitingNone": {
    en: "Nothing is waiting in your Focus Set yet.",
    ja: "重点項目《じゅうてんこうもく》に練習《れんしゅう》待《ま》ちの項目《こうもく》はありません。",
  },
  "today.practiceWaitingCount": {
    en: "{count} Focus Set item{plural} waiting.",
    ja: "練習《れんしゅう》待《ま》ちの重点項目《じゅうてんこうもく》が{count}件《けん》{plural}あります。",
  },
  "today.practiceSessionNote": {
    en: "A session is built from your Focus Set, so there is nothing to practise until a Sync or a Story adds items.",
    ja: "練習《れんしゅう》は重点項目《じゅうてんこうもく》で作《つく》ります。同期《どうき》や物語《ものがたり》で項目《こうもく》が増《ふ》えるまで練習《れんしゅう》できません。",
  },
  "today.practiceStart": { en: "Start", ja: "始《はじ》める" },
  "today.practiceStartAria": { en: "Start practice", ja: "練習《れんしゅう》を始《はじ》める" },
  "today.practiceSession": { en: "{done} of {total} done · {kind}", ja: "{done}/{total}完了《かんりょう》 · {kind}" },
  "language.legend": { en: "Interface language", ja: "表示《ひょうじ》言語《げんご》" },
  "language.hint": {
    en: "Saved on this device. Stories, exercises and dictionary lookups stay Japanese whatever you choose.",
    ja: "この端末《たんまつ》に保存《ほぞん》されます。物語《ものがたり》・練習《れんしゅう》・辞書《じしょ》の検索結果《けんさくけっか》はどの設定《せってい》でも日本語《にほんご》のままです。",
  },
  "settings.themeLegend": { en: "Theme", ja: "配色《はいしょく》" },
  "settings.themeLight": { en: "Light", ja: "ライト" },
  "settings.themeDark": { en: "Dark", ja: "ダーク" },
  "settings.themeSystem": { en: "System", ja: "システム" },
  "settings.storyLoadFailed": {
    en: "Cannot load your story settings: {message}",
    ja: "あなたの物語《ものがたり》設定《せってい》を読《よ》み込《こ》めません: {message}",
  },
  "settings.storySaved": {
    en: "Saved. The next Story written for you uses this.",
    ja: "保存《ほぞん》しました。次《つぎ》にあなた用《よう》に書《か》かれる物語《ものがたり》に使《つか》われます。",
  },
  "settings.furiganaLegend": { en: "Furigana Threshold", ja: "ふりがな基準《きじゅん》" },
  "settings.furiganaNote": {
    en: "Words you have practised below this SRS level show reading help.",
    ja: "このSRSレベル未満《みまん》で練習《れんしゅう》した語《ことば》には、読《よ》み助《たす》けを表示《ひょうじ》します。",
  },
  "settings.genreLabel": { en: "Preferred genre", ja: "好《す》きなジャンル" },
  "settings.genrePlaceholder": { en: "travel, mystery… empty = surprise me", ja: "旅行《りょこう》、ミステリー… 空《から》ならお任《まか》せ" },
  "settings.themeLabel": { en: "Preferred theme", ja: "好《す》きなテーマ" },
  "settings.themePlaceholder": {
    en: "a robot running a ramen shop — empty = none",
    ja: "ラーメン店《てん》を営《いとな》むロボット — 空《から》ならなし",
  },
  "settings.timezoneNote": {
    en: "This decides which local day each Automatic Story belongs to.",
    ja: "自動生成《じどうせいせい》の物語《ものがたり》が現地《げんち》のどの日《ひ》に属《ぞく》するかを決《き》めます。",
  },
  "settings.timezoneLabel": { en: "Your timezone", ja: "あなたのタイムゾーン" },
  "settings.timezonePlaceholder": {
    en: "Asia/Tokyo — empty = the server’s day",
    ja: "Asia/Tokyo — 空《から》ならサーバーの日《ひ》",
  },
  "settings.timezoneDevice": {
    en: "Use my device’s timezone ({tz})",
    ja: "端末《たんまつ》のタイムゾーンを使《つか》う（{tz}）",
  },
  "settings.suggestionsAria": { en: "{label} suggestions", ja: "{label}の候補《こうほ》" },
  "settings.saveStories": { en: "Save story settings", ja: "物語《ものがたり》設定《せってい》を保存《ほぞん》" },

  // The MaruMori section: connect with an API key, Sync now, recent Syncs.
  "marumori.loadFailed": {
    en: "Cannot load MaruMori status: {message}",
    ja: "MaruMoriの状態《じょうたい》を読《よ》み込《こ》めません: {message}",
  },
  "marumori.connected": { en: "Connected to MaruMori.", ja: "MaruMoriと接続《せつぞく》しました。" },
  "marumori.keyRemoved": { en: "The MaruMori key was removed.", ja: "MaruMoriのキーを削除《さくじょ》しました。" },
  "marumori.notConnected": { en: "Not connected.", ja: "接続《せつぞく》していません。" },
  "marumori.counts": {
    en: "Known kanji: {kanji} · Known vocabulary: {vocabulary} · Vocabulary linked: {rate}%",
    ja: "既習項目《きしゅうこうもく》の漢字《かんじ》: {kanji} · 既習項目《きしゅうこうもく》の語彙《ごい》: {vocabulary} · 語彙《ごい》リンク: {rate}%",
  },
  "marumori.lastSync": { en: "Last Sync {when}", ja: "最終《さいしゅう》同期《どうき》 {when}" },
  "marumori.syncFailed": { en: "Last Sync failed: {error}", ja: "最終《さいしゅう》同期《どうき》は失敗《しっぱい》: {error}" },
  "marumori.syncFailedUnknown": {
    en: "Last Sync failed: unknown error",
    ja: "最終《さいしゅう》同期《どうき》は失敗《しっぱい》: 原因《げんいん》不明《ふめい》",
  },
  "marumori.apiKeyHeading": { en: "API key", ja: "APIキー" },
  "marumori.savedKey": { en: "Saved key", ja: "保存済《ほぞんず》みのキー" },
  "marumori.keySet": { en: "set", ja: "設定済《せっていず》み" },
  "marumori.replace": { en: "Replace", ja: "置《お》き換《か》える" },
  "marumori.keyLabel": { en: "MaruMori API key", ja: "MaruMoriのAPIキー" },
  "marumori.keyHint": {
    en: "Paste a new key to replace the saved one. The saved key is never shown.",
    ja: "新《あたら》しいキーを貼《は》ると保存済《ほぞんず》みのキーを置《お》き換《か》えます。保存済《ほぞんず》みのキーは表示《ひょうじ》されません。",
  },
  "marumori.saveKey": { en: "Save key", ja: "キーを保存《ほぞん》" },
  "marumori.keepKey": { en: "Keep the saved key", ja: "保存済《ほぞんず》みのキーを残《のこ》す" },
  "marumori.confirmRemove": { en: "Confirm remove", ja: "削除《さくじょ》を確定《かくてい》" },
  "marumori.removeKey": { en: "Remove key", ja: "キーを削除《さくじょ》" },
  "marumori.syncHeading": { en: "Sync", ja: "同期《どうき》" },
  "marumori.syncNow": { en: "Sync now", ja: "今《いま》すぐ同期《どうき》" },
  "marumori.hideRuns": { en: "Hide recent Syncs", ja: "最近《さいきん》の同期《どうき》を隠《かく》す" },
  "marumori.showRuns": { en: "Show recent Syncs", ja: "最近《さいきん》の同期《どうき》を表示《ひょうじ》" },
  "marumori.runsLoadFailed": {
    en: "Cannot load Sync history: {message}",
    ja: "同期《どうき》履歴《りれき》を読《よ》み込《こ》めません: {message}",
  },
  "marumori.noRuns": { en: "No Syncs yet.", ja: "まだ同期《どうき》はありません。" },
  "settings.savedTheme": {
    en: "Saved on this device. System follows your computer.",
    ja: "この端末《たんまつ》に保存《ほぞん》されます。システムはコンピュータの設定《せってい》に従《したが》います。",
  },
  "settings.japaneseFontLegend": { en: "Japanese font", ja: "日本語《にほんご》フォント" },
  "settings.fontSerif": { en: "Serif", ja: "明朝《みんちょう》" },
  "settings.fontSans": { en: "Sans", ja: "ゴシック" },
  "settings.savedFont": {
    en: "Saved on this device. Sans is plainer, with simpler strokes; it applies to all Japanese text.",
    ja: "この端末《たんまつ》に保存《ほぞん》されます。ゴシックは線《せん》が単純《たんじゅん》で、すべての日本語《にほんご》の文字《もじ》に適用《てきよう》されます。",
  },
  "settings.storySizeLegend": { en: "Story text size", ja: "物語《ものがたり》の文字《もじ》の大《おお》きさ" },
  "settings.saving": { en: "Saving…", ja: "保存中《ほぞんちゅう》…" },
  "settings.saved": { en: "Saved.", ja: "保存《ほぞん》しました。" },
  "settings.savedSize": {
    en: "Saved on this device. The size applies to Story text and the Reading Panel.",
    ja: "この端末《たんまつ》に保存《ほぞん》されます。大《おお》きさは物語《ものがたり》の本文《ほんぶん》と読解《どっかい》パネルに適用《てきよう》されます。",
  },

  // — The web Story reader chrome (issue #125 Part 2) —
  // Read Aloud (issue #143): the reader's bar and the Reading Panel's replay.
  "readAloud.title": { en: "Read Aloud", ja: "読《よ》み上《あ》げ" },
  "readAloud.play": { en: "Play", ja: "再生《さいせい》" },
  "readAloud.pause": { en: "Pause", ja: "一時停止《いちじていし》" },
  "readAloud.prevSentence": { en: "Previous sentence", ja: "前《まえ》の文《ぶん》" },
  "readAloud.nextSentence": { en: "Next sentence", ja: "次《つぎ》の文《ぶん》" },
  "readAloud.replaySentence": { en: "Replay this sentence", ja: "この文《ぶん》をもう一度《いちど》聞《き》く" },
  "readAloud.loading": { en: "Loading…", ja: "読《よ》み込《こ》み中《ちゅう》…" },
  "readAloud.speed": { en: "Playback speed {speed}×", ja: "再生《さいせい》速度《そくど》 {speed}×" },
  "readAloud.speedLabel": { en: "{speed}×", ja: "{speed}×" },
  "readAloud.playFailed": { en: "Read Aloud could not play this sentence", ja: "この文《ぶん》を読《よ》み上《あ》げられませんでした" },
  "readAloud.noProviderHint": {
    en: "Assign a provider to Read Aloud speech below to hear Stories read aloud.",
    ja: "下《した》の「読《よ》み上《あ》げの音声《おんせい》」にAIプロバイダーを設定《せってい》すると、物語《ものがたり》を聞《き》けます。",
  },
  "reader.backToStories": { en: "Back to stories", ja: "物語《ものがたり》へ戻《もど》る" },
  "reader.hideTranslation": { en: "Hide translation", ja: "文《ぶん》の訳《やく》を隠《かく》す" },
  "reader.showTranslation": { en: "Show translation", ja: "文《ぶん》の訳《やく》を表示《ひょうじ》" },
  "reader.panelAria": { en: "Reading Panel", ja: "読解《どっかい》パネル" },
  "reader.wordMeaning": { en: "Word meaning", ja: "単語《たんご》の意味《いみ》" },
  "reader.panelHint": {
    en: "Select a sentence to read its translation. Hover or focus a word to see its meaning.",
    ja: "文《ぶん》を選《えら》ぶと訳《やく》が読《よ》めます。語《ことば》にホバーまたはフォーカスすると意味《いみ》が分《わか》ります。",
  },
  "reader.sentenceAria": { en: "Sentence {n}", ja: "文《ぶん》{n}" },
  "reader.sentenceTranslationAria": { en: "Sentence Translation", ja: "文《ぶん》の訳《やく》" },
  "reader.translationHiddenNote": {
    en: "Translation hidden — click or press Enter to show",
    ja: "文《ぶん》の訳《やく》は隠《かく》れています — クリックまたは Enter で表示《ひょうじ》",
  },
  "reader.blurSaveFailed": { en: "Could not save that — {message}", ja: "保存《ほぞん》できませんでした — {message}" },
  "reader.saveFailed": { en: "Could not save — {message}", ja: "保存《ほぞん》できません — {message}" },
  "reader.saveFailedListVanished": {
    en: "Could not save — the new list vanished",
    ja: "保存《ほぞん》できません — 新《あたら》しいリストが消《き》えました",
  },
  "reader.saveListsLoading": {
    en: "Could not save — Your Item Lists are still loading",
    ja: "保存《ほぞん》できません — リストの読《よ》み込《こ》み中《ちゅう》です",
  },
  "reader.savedToList": { en: "Saved to {list}.", ja: "{list}に保存《ほぞん》しました。" },
  "reader.savedToListYours": { en: "Saved to your list.", ja: "あなたのリストに保存《ほぞん》しました。" },
  "reader.wordMenuAria": { en: "Word menu", ja: "語《ことば》のメニュー" },
  "reader.dictionaryEntry": { en: "Dictionary Entry", ja: "辞書《じしょ》" },
  "reader.dictNoAnswer": {
    en: "The dictionary did not answer.",
    ja: "辞書《じしょ》が応答《おうとう》しませんでした",
  },
  "reader.grammarPoint": { en: "Grammar Point", ja: "文法《ぶんぽう》ポイント" },
  "reader.saveToDescription": {
    en: "Save the word or pattern to one of your lists.",
    ja: "この語《ことば》またはパターンをリストのどれかに保存《ほぞん》します。",
  },
  "reader.comprehension": { en: "Comprehension", ja: "理解《りかい》" },
  "reader.answerOption": { en: "Answer {n}: {option}", ja: "答《こた》え {n}: {option}" },
  "reader.correct": { en: "Correct.", ja: "正《ただ》しいです。" },
  "reader.notQuite": {
    en: "Not quite — the answer is above your selection.",
    ja: "惜《お》しい！答《こた》えは選《えら》んだ項目《こうもく》の上《うえ》にあります。",
  },
  "reader.prevStoryAria": { en: "Previous story", ja: "前《まえ》の物語《ものがたり》" },
  "reader.nextStoryAria": { en: "Next story", ja: "次《つぎ》の物語《ものがたり》" },
  "reader.unmarkReadAria": { en: "Unmark read", ja: "未読《みどく》に戻《もど》す" },
  "reader.read": { en: "Read", ja: "読《よ》んだ" },
  "reader.rateUpAria": { en: "Rate up", ja: "良《よ》い評価《ひょうか》" },
  "reader.rateDownAria": { en: "Rate down", ja: "悪《わる》い評価《ひょうか》" },
  "reader.practiceThis": { en: "Practice this Story", ja: "この物語《ものがたり》を練習《れんしゅう》" },
  "reader.newListName": { en: "New list name", ja: "新《あたら》しいリストの名前《なまえ》" },
  "reader.createAndSaveAria": { en: "Create a new list and save", ja: "新《あたら》しいリストを作《つく》って保存《ほぞん》" },
  "reader.create": { en: "Create", ja: "作《つく》る" },
  "reader.srs": { en: "SRS {level}", ja: "SRS {level}" },
  "reader.pitchHeiban": { en: "heiban (flat)", ja: "平板《へいばん》（フラット）" },
  "reader.pitchDownstep": { en: "downstep after mora {n}", ja: "モーラ{n}の落《お》ち目《め》" },
  "reader.pitchAriaHeiban": { en: "Pitch: heiban", ja: "ピッチ：平板《へいばん》" },
  "reader.pitchAriaAccent": { en: "Pitch: accent {n}", ja: "ピッチ：アクセント{n}" },

  // — Part of Speech (issue #132): the Lookup row and the Dictionary Entry —
  "pos.listSep": { en: ", ", ja: "、" },
  "pos.partSep": { en: " · ", ja: "・" },
  "pos.noun": { en: "Noun", ja: "名詞《めいし》" },
  "pos.pronoun": { en: "Pronoun", ja: "代名詞《だいめいし》" },
  "pos.verb": { en: "Verb", ja: "動詞《どうし》" },
  "pos.iAdjective": { en: "i-adjective", ja: "い形容詞《けいようし》" },
  "pos.naAdjective": { en: "na-adjective", ja: "な形容詞《けいようし》" },
  "pos.adverb": { en: "Adverb", ja: "副詞《ふくし》" },
  "pos.particle": { en: "Particle", ja: "助詞《じょし》" },
  "pos.conjunction": { en: "Conjunction", ja: "接続詞《せつぞくし》" },
  "pos.interjection": { en: "Interjection", ja: "感動詞《かんどうし》" },
  "pos.auxiliary": { en: "Auxiliary", ja: "助動詞《じょどうし》" },
  "pos.counter": { en: "Counter", ja: "助数詞《じょすうし》" },
  "pos.prefix": { en: "Prefix", ja: "接頭辞《せっとうじ》" },
  "pos.suffix": { en: "Suffix", ja: "接尾辞《せつびじ》" },
  "pos.expression": { en: "Expression", ja: "表現《ひょうげん》" },
  "pos.numeric": { en: "Numeric", ja: "数詞《すうし》" },
  "pos.godanVerb": { en: "Godan verb", ja: "五段動詞《ごだんどうし》" },
  "pos.ichidanVerb": { en: "Ichidan verb", ja: "一段動詞《いちだんどうし》" },
  "pos.irregularVerb": { en: "Irregular verb", ja: "不規則動詞《ふきそくどうし》" },
  "pos.transitive": { en: "transitive", ja: "他動詞《たどうし》" },
  "pos.intransitive": { en: "intransitive", ja: "自動詞《じどうし》" },
  "pos.bothTransitivities": { en: "transitive & intransitive", ja: "他動詞《たどうし》・自動詞《じどうし》" },
  "pos.takesSuru": { en: "takes する", ja: "「する」を伴《ともな》う" },
  "pos.takesNo": { en: "takes の", ja: "「の」を伴《ともな》う" },
  "pos.takesTo": { en: "takes と", ja: "「と」を伴《ともな》う" },
  "pos.adverbial": { en: "can be used as an adverb", ja: "副詞《ふくし》としても使《つか》う" },

  // — The web Practice screen (issue #125 Part 2) —
  "practice.heading": { en: "Practice", ja: "練習《れんしゅう》" },
  "practice.building": {
    en: "Building your session from the Focus Set…",
    ja: "重点項目《じゅうてんこうもく》から練習《れんしゅう》を作《つく》っています…",
  },
  "practice.next": {
    en: "The next exercise is on its way…",
    ja: "次《つぎ》の問題《もんだい》を準備中《じゅんびちゅう》です…",
  },
  "practice.intro": {
    en: "A session is about twenty exercises drawn from your Focus Set, recognition and grammar cloze. Every answer feeds your mastery record.",
    ja: "1回《かい》の練習《れんしゅう》は重点項目《じゅうてんこうもく》から作《つく》る約《やく》20問《もん》。意味《いみ》を問《と》う問題《もんだい》と文法《ぶんぽう》の穴埋《あなう》め問題《もんだい》です。答《こた》えはすべて習熟《しゅうじゅく》記録《きろく》に反映《はんえい》します。",
  },
  "practice.start": { en: "Start a practice session", ja: "練習《れんしゅう》を始《はじ》める" },
  "practice.empty": {
    en: "Nothing in your Focus Set to practise yet",
    ja: "練習《れんしゅう》できる重点項目《じゅうてんこうもく》はまだありません。",
  },
  "practice.openLists": { en: "Open your Item Lists", ja: "リストを開《ひら》く" },
  "practice.exerciseOf": { en: "Exercise {n} of {total}", ja: "{total}問《もん》中《ちゅう》{n}問目《もんめ》" },
  "practice.skipped": {
    en: "({count} Focus Set item{plural} without content, skipped)",
    ja: "（内容《ないよう》のない重点項目《じゅうてんこうもく》{count}件《けん》{plural}はスキップしました）",
  },
  "practice.progressAria": { en: "Practice Session progress", ja: "練習《れんしゅう》セッションの進《すす》み" },
  "practice.continue": { en: "Continue", ja: "続行《ぞくこう》" },
  "practice.correct": { en: "Correct", ja: "正《ただ》しい" },
  "practice.notQuite": { en: "Not quite", ja: "惜《お》しいです" },
  "practice.notQuiteAnswer": {
    en: "Not quite. Correct answer: {answer}",
    ja: "惜《お》しいです。正解《せいかい》: {answer}",
  },
  "practice.destinationGrammar": { en: "Open Grammar Point", ja: "文法《ぶんぽう》ポイントを開《ひら》く" },
  "practice.destinationLists": { en: "Open Item Lists", ja: "リストを開《ひら》く" },
  "practice.sessionComplete": { en: "Session complete", ja: "セッション完了《かんりょう》" },
  "practice.scoreLine": {
    en: "{correct} of {total} correct - {count} exercise{plural} from your Focus Set.",
    ja: "{total}問《もん》中《ちゅう》{correct}問《もん》正解《せいかい》です（重点項目《じゅうてんこうもく》から{count}問《もん》{plural}）。",
  },
  "practice.needsLook": { en: "Needs another look", ja: "見直《みなお》す" },
  "practice.correctAnswer": { en: "Correct answer: {answer}", ja: "正解《せいかい》: {answer}" },
  "practice.nothingToRevisit": {
    en: "Nothing to revisit this time.",
    ja: "今回《こんかい》、見直《みなお》す項目《こうもく》はありません。",
  },
  "practice.again": { en: "Practice again", ja: "もう一度《いちど》練習《れんしゅう》" },

  // — The Speed-Run, web and mobile —
  "practice.speedRun": { en: "Speed-Run", ja: "スピードラン" },
  "practice.speedRunIntro": {
    en: "Type the right verb of a transitive and intransitive pair, one short scene at a time.",
    ja: "短《みじか》い場面《ばめん》を読《よ》んで、自他動詞《じたどうし》ペアの正《ただ》しい動詞《どうし》を入力《にゅうりょく》します。",
  },
  "practice.speedRunBuilding": {
    en: "Building your Speed-Run…",
    ja: "スピードランを作《つく》っています…",
  },
  "practice.formPlainPast": { en: "plain past", ja: "普通形《ふつうけい》・過去《かこ》" },
  "practice.formPlainPresent": { en: "plain present", ja: "普通形《ふつうけい》・現在《げんざい》" },
  "practice.includeParticle": { en: "include the particle", ja: "助詞《じょし》も入《い》れる" },
  "practice.answerLabel": { en: "Your answer", ja: "答《こた》え" },
  "practice.submit": { en: "Submit", ja: "送信《そうしん》" },
  "practice.showAnswer": { en: "Show answer", ja: "答《こた》えを見《み》る" },
  "practice.checkSpelling": {
    en: "Check the form or spelling",
    ja: "形《かたち》か表記《ひょうき》を確《たし》かめてください",
  },
  "practice.partnerVerb": {
    en: "That is the other verb of the pair",
    ja: "それはペアのもう一方《いっぽう》の動詞《どうし》です",
  },
  "practice.bothForms": {
    en: "Right verb: {answer} · Other verb: {partner}",
    ja: "正《ただ》しい動詞《どうし》: {answer} · もう一方《いっぽう》: {partner}",
  },
  "practice.speedRunComplete": { en: "Speed-Run complete", ja: "スピードラン完了《かんりょう》" },
  "practice.runScore": {
    en: "{correct} of {total} correct",
    ja: "{total}問《もん》中《ちゅう》{correct}問《もん》正解《せいかい》",
  },
  "practice.runTime": { en: "Time: {time}", ja: "時間《じかん》: {time}" },
  "practice.runStreak": { en: "Longest streak: {count}", ja: "最長《さいちょう》連続《れんぞく》正解《せいかい》: {count}" },
  "practice.speedRunMissed": { en: "Missed Verb Pairs", ja: "間違《まちが》えた自他動詞《じたどうし》ペア" },
  "practice.goAgain": { en: "Go again", ja: "もう一回《いっかい》" },

  // — Practice Modes, web and mobile —
  "practice.modesHeading": { en: "Practice Modes", ja: "練習《れんしゅう》モード" },
  "practice.kanjiDetective": { en: "Kanji Detective", ja: "漢字《かんじ》探偵《たんてい》" },
  "practice.kanjiDetectiveIntro": {
    en: "Work out the reading and meaning of new N3 words made of kanji you know, or N5 and N4 kanji.",
    ja: "知《し》っている漢字《かんじ》やN5・N4の漢字《かんじ》でできた新《あたら》しいN3の言葉《ことば》の読《よ》みと意味《いみ》を考《かんが》えます。",
  },
  "practice.kanjiDetectiveBuilding": {
    en: "Finding words for Kanji Detective…",
    ja: "漢字《かんじ》探偵《たんてい》の言葉《ことば》を探《さが》しています…",
  },
  "practice.kanjiDetectiveComplete": {
    en: "Kanji Detective complete",
    ja: "漢字《かんじ》探偵《たんてい》完了《かんりょう》",
  },
  "practice.kanjiDetectiveMissed": { en: "Missed words", ja: "間違《まちが》えた言葉《ことば》" },
  "practice.readingRight": { en: "Reading correct: {reading}", ja: "読《よ》みは正解《せいかい》です: {reading}" },
  "practice.readingWrong": {
    en: "Not quite. Correct reading: {reading}",
    ja: "惜《お》しいです。正《ただ》しい読《よ》み: {reading}",
  },
  "practice.reading": { en: "Reading: {reading}", ja: "読《よ》み: {reading}" },
  "practice.meaning": { en: "Meaning: {meaning}", ja: "意味《いみ》: {meaning}" },
  "practice.synonymShowdown": { en: "Synonym Showdown", ja: "類義語《るいぎご》対決《たいけつ》" },
  "practice.synonymShowdownIntro": {
    en: "Pick the expression that fits, from three that are easy to confuse.",
    ja: "紛《まぎ》らわしい三《みっ》つの表現《ひょうげん》から、文《ぶん》に合《あ》うものを選《えら》びます。",
  },
  "practice.synonymShowdownBuilding": {
    en: "Building your Synonym Showdown…",
    ja: "類義語《るいぎご》対決《たいけつ》を作《つく》っています…",
  },
  "practice.synonymShowdownComplete": {
    en: "Synonym Showdown complete",
    ja: "類義語《るいぎご》対決《たいけつ》完了《かんりょう》",
  },
  "practice.synonymShowdownMissed": { en: "Missed expressions", ja: "間違《まちが》えた表現《ひょうげん》" },
  "practice.listeningDictation": { en: "Listening Dictation", ja: "聞《き》き取《と》り" },
  "practice.listeningDictationIntro": {
    en: "Hear a sentence from your Stories and type the missing word.",
    ja: "物語《ものがたり》の文《ぶん》を聞《き》いて、抜《ぬ》けている言葉《ことば》を入力《にゅうりょく》します。",
  },
  "practice.listeningDictationBuilding": {
    en: "Building your Listening Dictation…",
    ja: "聞《き》き取《と》りを作《つく》っています…",
  },
  "practice.listeningDictationComplete": { en: "Listening Dictation complete", ja: "聞《き》き取《と》り完了《かんりょう》" },
  "practice.listeningDictationMissed": { en: "Missed words", ja: "間違《まちが》えた言葉《ことば》" },
  "practice.minedRecall": { en: "Mined Sentence Recall", ja: "採集文《さいしゅうぶん》の穴埋《あなう》め" },
  "practice.minedRecallIntro": {
    en: "Type the word missing from a sentence you mined.",
    ja: "採集《さいしゅう》した文《ぶん》の抜《ぬ》けている言葉《ことば》を入力《にゅうりょく》します。",
  },
  "practice.minedRecallBuilding": {
    en: "Building your Mined Sentence Recall…",
    ja: "採集文《さいしゅうぶん》の穴埋《あなう》めを作《つく》っています…",
  },
  "practice.minedRecallComplete": {
    en: "Mined Sentence Recall complete",
    ja: "採集文《さいしゅうぶん》の穴埋《あなう》め完了《かんりょう》",
  },
  "practice.minedRecallMissed": { en: "Missed words", ja: "間違《まちが》えた言葉《ことば》" },
  "practice.minedSource": { en: "Source: {source}", ja: "出典《しゅってん》: {source}" },
  "practice.particleSprint": { en: "Particle Sprint", ja: "助詞《じょし》スプリント" },
  "practice.particleSprintIntro": {
    en: "Type the particle missing from a short sentence.",
    ja: "短《みじか》い文《ぶん》の抜《ぬ》けている助詞《じょし》を入力《にゅうりょく》します。",
  },
  "practice.particleSprintBuilding": {
    en: "Building your Particle Sprint…",
    ja: "助詞《じょし》スプリントを作《つく》っています…",
  },
  "practice.particleSprintComplete": { en: "Particle Sprint complete", ja: "助詞《じょし》スプリント完了《かんりょう》" },
  "practice.particleSprintMissed": { en: "Missed particles", ja: "間違《まちが》えた助詞《じょし》" },
  "practice.meanwhile": { en: "Meanwhile", ja: "その間《あいだ》に" },
  "practice.meanwhileIntro": {
    en: "Pick the right way to say “while”: 間, 間に, ながら, うちに, 中 or 最中に.",
    ja: "間《あいだ》、間《あいだ》に、ながら、うちに、中《ちゅう》、最中《さいちゅう》に。文《ぶん》に合《あ》うものを選《えら》びます。",
  },
  "practice.meanwhileBuilding": {
    en: "Building your Meanwhile run…",
    ja: "「その間《あいだ》に」を作《つく》っています…",
  },
  "practice.meanwhileComplete": { en: "Meanwhile complete", ja: "「その間《あいだ》に」完了《かんりょう》" },
  "practice.meanwhileMissed": { en: "Missed expressions", ja: "間違《まちが》えた表現《ひょうげん》" },
  "practice.particleAlsoFits": {
    en: "That can fit too, but another particle is wanted",
    ja: "それも使《つか》えますが、ここでは別《べつ》の助詞《じょし》です",
  },
  "practice.particleOthers": { en: "Also accepted: {particles}", ja: "ほかの正解《せいかい》: {particles}" },
  "practice.playAgain": { en: "Play again", ja: "もう一度《いちど》聞《き》く" },
  "practice.playSlower": { en: "Slower", ja: "ゆっくり" },
  "practice.audioLoading": { en: "Loading the audio…", ja: "音声《おんせい》を読《よ》み込《こ》んでいます…" },
  "practice.audioBlocked": {
    en: "The audio didn't start. Press Play again.",
    ja: "音声《おんせい》が再生《さいせい》されませんでした。「もう一度《いちど》聞《き》く」を押《お》してください。",
  },
  "practice.replayKeys": {
    en: "Alt+R plays again, Alt+S plays slower.",
    ja: "Alt+Rでもう一度《いちど》、Alt+Sでゆっくり再生《さいせい》します。",
  },
  "practice.skip": { en: "Skip", ja: "スキップ" },
  "practice.skippedVerdict": { en: "Skipped, not counted", ja: "スキップしました（採点《さいてん》しません）" },
  "practice.allSkipped": {
    en: "You skipped every sentence, so there is no score.",
    ja: "すべての文《ぶん》をスキップしたので、点数《てんすう》はありません。",
  },
  "item.kana": { en: "Kana", ja: "仮名《かな》" },
  "item.phrase": { en: "Phrase", ja: "フレーズ" },

  // The Grammar Catalogue (ui-plan 4.6, /grammar). JLPT levels (N5…N1) are data
  // and never translated; the level codes and MaruMori stay as-is in Japanese.
  "grammar.title": { en: "Grammar", ja: "文法《ぶんぽう》" },
  "grammar.loadFailed": {
    en: "Cannot load grammar points: {message}",
    ja: "文法《ぶんぽう》ポイントを読《よ》み込《こ》めません: {message}",
  },
  "grammar.noSearchMatch": {
    en: "Nothing matches “{query}” — try another word.",
    ja: "“{query}”に合《あ》う文法《ぶんぽう》ポイントはありません。他《ほか》のことばを試《ため》してみてください。",
  },
  "grammar.clearSearch": { en: "Clear search", ja: "検索《けんさく》をクリア" },
  "grammar.noLevelPoints": {
    en: "No {level} Grammar Points in the catalogue.",
    ja: "カタログに{level}の文法《ぶんぽう》ポイントはありません。",
  },
  "grammar.showAllLevels": { en: "Show all levels", ja: "すべてのレベルを表示《ひょうじ》" },
  "grammar.emptyCatalogue": {
    en: "No grammar points yet — a MaruMori sync fills this catalogue.",
    ja: "まだ文法《ぶんぽう》ポイントがありません。MaruMoriの同期《どうき》でカタログが埋《う》まります。",
  },
  "grammar.pointCount": {
    en: "{count} Grammar Point{plural}",
    ja: "文法《ぶんぽう》ポイント{count}件《けん》{plural}。",
  },
  "grammar.searchLabel": { en: "Search grammar", ja: "文法《ぶんぽう》を検索《けんさく》" },
  "grammar.searchPlaceholder": {
    en: "Search pattern or meaning",
    ja: "パターンまたは意味《いみ》を検索《けんさく》",
  },
  "grammar.clearSearchAria": { en: "Clear search term", ja: "検索《けんさく》ワードをクリア" },
  "grammar.levelsAria": { en: "JLPT Levels", ja: "JLPTレベル" },
  "grammar.allLevels": { en: "All levels", ja: "すべてのレベル" },
  "grammar.statusSeeded": { en: "Seeded", ja: "開始《かいし》レベルから推定《すいてい》" },
  "grammar.statusObserved": { en: "Observed", ja: "観察済《かんさつず》み" },
  "grammar.statusNotKnown": { en: "Not known", ja: "未知《みち》" },
  "grammar.pagesAria": { en: "Grammar pages", ja: "文法《ぶんぽう》ページ" },
  "grammar.pageRange": {
    en: "{from}–{to} of {total}",
    ja: "全《ぜん》{total}件《けん》の{from}〜{to}件目《けんめ》",
  },
  "grammar.exampleCount": { en: "{count} example{plural}", ja: "例文《れいぶん》{count}件《けん》{plural}" },
  "grammar.backAria": { en: "Back to grammar", ja: "文法《ぶんぽう》へ戻《もど》る" },
  "grammar.notCataloguePoint": {
    en: "This is not a grammar point from the catalogue.",
    ja: "これはカタログの文法《ぶんぽう》ポイントではありません。",
  },
  "grammar.detailLoadFailed": {
    en: "Cannot load this grammar point: {message}",
    ja: "この文法《ぶんぽう》ポイントを読《よ》み込《こ》めません: {message}",
  },
  "grammar.generating": {
    en: "Preparing this page — the tutor writes a Grammar Point’s explanation the first time it is opened.",
    ja: "このページは準備中《じゅんびちゅう》です — チューターは文法《ぶんぽう》ポイントの解説《せつめい》を、初《はじ》めて開《ひら》くときに書《か》きます。",
  },
  "grammar.explanation": { en: "Explanation", ja: "解説《せつめい》" },
  "grammar.explainFailed": {
    en: "The tutor could not generate this explanation. Check the AI Provider for grammar content in Settings, then reload this page.",
    ja: "チューターはこの解説《せつめい》を生成《せいせい》できませんでした。設定《せってい》で文法《ぶんぽう》コンテンツのAIプロバイダーを確認《かくにん》し、このページを読《よ》み直《なお》してください。",
  },
  "grammar.reload": { en: "Reload", ja: "読《よ》み直《なお》す" },
  "grammar.examples": { en: "Example sentences", ja: "例文《れいぶん》" },
  "grammar.noValidatedExamples": {
    en: "No validated examples yet.",
    ja: "検証済《けんしょうず》みの例文《れいぶん》はまだありません。",
  },
  // The Item Lists section (issue #12's management): master/detail, membership,
  // and the Default/Boosting choices. "Saved" and the level of the built-in list
  // follow the section's terminology (リスト, 優先, 重点項目).
  "settings.listsLoadFailed": {
    en: "Cannot load your Item Lists: {message}",
    ja: "あなたのリストを読《よ》み込《こ》めません: {message}",
  },
  "lists.introNote": {
    en: "Saving a word from a story adds it to the Default List. A Boosting List also pulls its not-yet-known items into your stories’ Focus Sets. Choose a list to manage its items.",
    ja: "物語《ものがたり》から単語《たんご》を保存《ほぞん》すると、既定《きてい》のリストに追加《ついか》されます。優先《ゆうせん》リストは、まだ知《し》らない項目《こうもく》を物語《ものがたり》の重点項目《じゅうてんこうもく》にも追加《ついか》します。リストを選《えら》んで項目《こうもく》を管理《かんり》してください。",
  },
  "lists.yourLists": { en: "Your lists", ja: "あなたのリスト" },
  "lists.empty": { en: "No lists yet.", ja: "まだリストがありません。" },
  "lists.manage": { en: "Manage", ja: "管理《かんり》" },
  "lists.addHeading": { en: "Add a list", ja: "リストを追加《ついか》" },
  "lists.nameLabel": { en: "List name", ja: "名前《なまえ》" },
  "lists.namePlaceholder": { en: "food, travel…", ja: "食《た》べ物《もの》、旅行《りょこう》…" },
  "lists.addSubmit": { en: "Add list", ja: "リストを追加《ついか》" },
  "lists.back": { en: "Back to all lists", ja: "すべてのリストへ" },
  "lists.renameLabel": { en: "New name", ja: "新《あたら》しい名前《なまえ》" },
  "lists.saveName": { en: "Save name", ja: "名前《なまえ》を保存《ほぞん》" },
  "lists.boostingLabel": { en: "Boosting", ja: "優先《ゆうせん》" },
  "lists.boostingHint": {
    en: "Push not-yet-known items into Focus Sets.",
    ja: "まだ知《し》らない項目《こうもく》を重点項目《じゅうてんこうもく》に追加《ついか》します。",
  },
  "lists.defaultNote": {
    en: "This is the Default List: a Save from a story goes here.",
    ja: "これは既定《きてい》のリストです: 物語《ものがたり》での保存《ほぞん》はここに収《おさ》まります。",
  },
  "lists.makeDefault": { en: "Make default", ja: "既定《きてい》に設定《せってい》" },
  "lists.deleteList": { en: "Delete list", ja: "リストを削除《さくじょ》" },
  "lists.savedNote": {
    en: "Saved is built in: it can be configured, not renamed or deleted.",
    ja: "保存《ほぞん》リストは組《く》み込《こ》みです。設定《せってい》はできますが、名前《なまえ》の変更《へんこう》や削除《さくじょ》はできません。",
  },
  "lists.itemsHeading": { en: "Items ({count})", ja: "項目《こうもく》 ({count})" },
  "lists.itemsEmpty": { en: "No items yet.", ja: "まだ項目《こうもく》がありません。" },
  "lists.removeAria": { en: "Remove {surface}", ja: "{surface}を削除《さくじょ》" },
  "lists.addItemHeading": { en: "Add an item", ja: "項目《こうもく》を追加《ついか》" },
  "lists.kindLegend": { en: "Kind", ja: "種類《しゅるい》" },
  "lists.refLabel": {
    en: "Reference (dictionary entry sequence or grammar point id)",
    ja: "参照《さんしょう》 (辞書《じしょ》エントリ番号《ばんごう》または文法《ぶんぽう》ポイント id)",
  },
  "lists.kanjiRefHint": {
    en: "For a Kanji, type the character itself.",
    ja: "漢字《かんじ》は字《じ》そのものを入力《にゅうりょく》してください。",
  },
  "lists.addToSubmit": { en: "Add to list", ja: "リストに追加《ついか》" },
  "lists.added": { en: "Added.", ja: "追加《ついか》しました。" },
  // The AI Providers section (issue #5): the provider list, the endpoint form
  // and the per-task assignment. Provider names, server messages and latencies
  // ride through as {placeholder} values.
  "ai.loadFailed": {
    en: "Cannot load settings: {message}",
    ja: "設定《せってい》を読《よ》み込《こ》めません: {message}",
  },
  "ai.saved": { en: "Provider saved.", ja: "AIプロバイダーを保存《ほぞん》しました。" },
  "ai.added": { en: "Provider added.", ja: "AIプロバイダーを追加《ついか》しました。" },
  "ai.deleted": { en: "Provider deleted.", ja: "AIプロバイダーを削除《さくじょ》しました。" },
  "ai.assignmentSaved": { en: "Assignment saved.", ja: "割当《わりあて》を保存《ほぞん》しました。" },
  "ai.formIncomplete": {
    en: "Fill in the name, base URL and model, or leave the step.",
    ja: "名前《なまえ》、ベースURL、モデルを入力《にゅうりょく》するか、このステップを空《から》にしてください。",
  },
  "ai.providersHeading": { en: "Providers", ja: "AIプロバイダー" },
  "ai.empty": {
    en: "No providers yet. Add an OpenAI-compatible endpoint below.",
    ja: "AIプロバイダーはまだありません。下《した》にOpenAI互換《ごかん》のエンドポイントを追加《ついか》してください。",
  },
  "ai.editButton": { en: "Edit {name}", ja: "{name}を編集《へんしゅう》" },
  "ai.testing": { en: "Testing…", ja: "テスト中《ちゅう》…" },
  "ai.testButton": { en: "Test connection to {name}", ja: "{name}との接続《せつぞく》をテスト" },
  "ai.testSpeechButton": { en: "Test speech with {name}", ja: "{name}の音声《おんせい》をテスト" },
  "ai.deleteButton": { en: "Delete {name}", ja: "{name}を削除《さくじょ》" },
  "ai.testResult": { en: "{message} ({latency} ms)", ja: "{message}（{latency} ms）" },
  "ai.editHeading": { en: "Edit {name}", ja: "{name}を編集《へんしゅう》" },
  "ai.addHeading": { en: "Add a provider", ja: "AIプロバイダーを追加《ついか》" },
  "ai.nameLabel": { en: "Name", ja: "名前《なまえ》" },
  "ai.baseUrlLabel": { en: "Base URL", ja: "ベースURL" },
  "ai.baseUrlPlaceholder": {
    en: "https://api.openai.com/v1 or http://localhost:11434",
    ja: "https://api.openai.com/v1 または http://localhost:11434",
  },
  "ai.modelLabel": { en: "Model", ja: "モデル" },
  "ai.keySet": { en: "API key set", ja: "APIキーを設定済《せっていず》み" },
  "ai.newKeyLabel": { en: "New API key", ja: "新《あたら》しいAPIキー" },
  "ai.keyHintKeep": {
    en: "Leave empty to keep the saved key.",
    ja: "空《から》にすると保存済《ほぞんず》みのキーが保《たも》たれます。",
  },
  "ai.keyHintNone": {
    en: "Leave empty if the endpoint needs none.",
    ja: "エンドポイントにキーが不要《ふよう》なら空《から》にしてください。",
  },
  "ai.removeKeyLabel": { en: "Remove the saved key", ja: "保存済《ほぞんず》みのキーを削除《さくじょ》" },
  "ai.removeKeyNote": {
    en: "The saved key will be removed when you save.",
    ja: "保存《ほぞん》すると、保存済《ほぞんず》みのキーは削除《さくじょ》されます。",
  },
  "ai.saveChanges": { en: "Save changes", ja: "変更《へんこう》を保存《ほぞん》" },
  "ai.addSubmit": { en: "Add provider", ja: "AIプロバイダーを追加《ついか》" },
  "ai.ocrNeedsImages": {
    en: "Reading sentences off the screen needs a model that accepts images, such as a GPT-4o-class model or Qwen2.5-VL.",
    ja: "画面《がめん》から文《ぶん》を読《よ》み取《と》るには、画像《がぞう》を受《う》け付《つ》けるモデルが必要《ひつよう》です（GPT-4o級《きゅう》やQwen2.5-VLなど）。",
  },
  "ai.assignmentHeading": { en: "Which provider to use", ja: "使《つか》うAIプロバイダー" },
  "common.none": { en: "None", ja: "なし" },
  "common.close": { en: "Close", ja: "閉《と》じる" },
  "common.rename": { en: "Rename", ja: "名前《なまえ》の変更《へんこう》" },
  "common.remove": { en: "Remove", ja: "削除《さくじょ》" },
  "common.confirmDelete": { en: "Confirm delete", ja: "削除《さくじょ》を確定《かくてい》" },

  "grammar.alsoWritten": {
    en: "Also written {variants}",
    ja: "他《ほか》には{variants}とも書《か》かれます",
  },

  // — Mobile-only chrome — the phone's own copy where it differs from the
  // web's, kept byte-identical to what the app renders today. Where the phone's
  // English is the web's word for word, the web key is used instead and no
  // entry lives here.
  "mobile.themeLegend": { en: "Colour theme", ja: "配色《はいしょく》" },
  "mobile.themeNote": {
    en: "System follows the device. The choice is saved on this device only.",
    ja: "システムは端末《たんまつ》の設定《せってい》に従《したが》います。この選択《せんたく》はこの端末《たんまつ》にだけ保存《ほぞん》されます。",
  },
  "mobile.readingBlurHint": {
    en: "A word you have not practised enough shows its meaning only after you ask",
    ja: "十分《じゅうぶん》に練習《れんしゅう》していない語《ご》は、あなたが求《もと》めたときだけ意味《いみ》を表示《ひょうじ》します。",
  },
  "mobile.serverLine": { en: "Server: {url}", ja: "サーバー：{url}" },
  "mobile.changeServer": { en: "Change server", ja: "サーバーを変《か》える" },
  "mobile.serverUrlShape": {
    en: "Enter the full address, like http://192.168.1.10:8080",
    ja: "完全《かんぜん》なアドレスを入力《にゅうりょく》してください（例《れい》：http://192.168.1.10:8080）",
  },
  "mobile.serverSaveFailed": { en: "Could not save the address", ja: "アドレスを保存《ほぞん》できませんでした" },
  "mobile.saveServer": { en: "Save server", ja: "サーバーを保存《ほぞん》" },
  "mobile.backToSettings": { en: "Back to settings", ja: "設定《せってい》へ戻《もど》る" },
  "mobile.signedIn": { en: "Signed in", ja: "ログイン中《ちゅう》" },
  "mobile.fontNote": {
    en: "Sans is plainer, with simpler strokes. Saved on this device only.",
    ja: "ゴシックは線《せん》が単純《たんじゅん》で、すっきりしています。この選択《せんたく》はこの端末《たんまつ》にだけ保存《ほぞん》されます。",
  },
  "mobile.serverIntro": {
    en: "The app talks to your Virtual Japan Tutor server at this address.",
    ja: "このアプリは Virtual Japan Tutor のサーバーとこのアドレスで通信《つうしん》します。",
  },
  "mobile.serverCurrent": { en: "Currently: {url}", ja: "現在《げんざい》：{url}" },
  "mobile.serverUrlPlaceholder": { en: "http://192.168.1.10:8080", ja: "http://192.168.1.10:8080" },
  "mobile.serverSignOutNote": {
    en: "Saving signs you out and reconnects the app to that server.",
    ja: "保存《ほぞん》するとログアウトし、アプリはそのサーバーにつながり直《なお》します。",
  },
  "mobile.emulatorDefault": {
    en: "Use the emulator default (http://10.0.2.2:8080)",
    ja: "エミュレーターの既定《きてい》を使《つか》う（http://10.0.2.2:8080）",
  },
  "mobile.appVersion": { en: "App version: {version}", ja: "アプリのバージョン：{version}" },
  "mobile.serverVersion": { en: "Server version: {version}", ja: "サーバーのバージョン：{version}" },
  "mobile.versionMismatch": {
    en: "This app is {app} and the server is {server}. They may not work together: update the app or the server to the same release.",
    ja: "このアプリは {app}、サーバーは {server}です。正《ただ》しく動《うご》かないかもしれません。アプリかサーバーを同《おな》じリリースに更新《こうしん》してください。",
  },
  "mobile.setupWelcome": { en: "Welcome to Virtual Japan Tutor", ja: "Virtual Japan Tutor へようこそ" },
  "mobile.setupIntro": {
    en: "Three short steps to set you up — you can skip any of them and change everything later under Settings.",
    ja: "短《みじか》い3つのステップで設定《せってい》します。どのステップもスキップでき、全《すべ》ての設定《せってい》は後《あと》で変《か》えられます。",
  },
  "mobile.setupStepOf": { en: "Step {step} of {total}: {title}", ja: "ステップ{step}/{total}：{title}" },

  // The MaruMori screen: the phone's copy trails the web's where punctuation
  // and wording drift (the web has "Connected to MaruMori." with the full stop).
  "mobile.marumoriConnected": { en: "Connected to MaruMori", ja: "MaruMoriと接続《せつぞく》しました" },
  "mobile.marumoriNotConnected": {
    en: "Not connected. Paste your MaruMori API key to connect.",
    ja: "接続《せつぞく》されていません。MaruMoriのAPIキーを貼《は》って接続《せつぞく》してください。",
  },
  "mobile.marumoriKeySavedPlaceholder": {
    en: "Key saved — paste a new one to replace it",
    ja: "キーは保存《ほぞん》済《ず》み — 新《あら》たなキーを貼《は》ると置《お》き換《か》わります",
  },
  "mobile.marumoriKeyPlaceholder": { en: "Your MaruMori API key", ja: "MaruMoriのAPIキー" },
  // The phone's counts line is terser than the web twin's, and names the items
  // 単語 where the web says 語彙.
  "mobile.marumoriCounts": {
    en: "Known kanji: {kanji} · Known vocabulary: {vocabulary} · Vocabulary linked: {linkRate}%",
    ja: "既習《きしゅう》の漢字《かんじ》：{kanji} · 既習《きしゅう》の単語《たんご》：{vocabulary} · 単語《たんご》リンク：{linkRate}%",
  },

  // Item Lists on the phone: the hub blurb and row hints trail the web's
  // where the phone's wording differs ("Tap" where web says "Choose").
  "mobile.listsIntro": {
    en: "Saving a word from a story adds it to the Default List. A Boosting List also pulls its not-yet-known items into your stories’ Focus Sets. Tap a list to manage its items.",
    ja: "物語《ものがたり》から単語《たんご》を保存《ほぞん》すると、既定《きてい》のリストに追加《ついか》されます。優先《ゆうせん》リストは、まだ知《し》らない項目《こうもく》を物語《ものがたり》の重点項目《じゅうてんこうもく》にも追加《ついか》します。リストをタップして項目《こうもく》を管理《かんり》してください。",
  },
  "mobile.closeItemLists": { en: "Close Item Lists", ja: "リストを閉《と》じる" },
  "mobile.defaultListLabel": { en: "Default list", ja: "既定《きてい》のリスト" },
  "mobile.defaultListHint": {
    en: "A Save from a story goes here",
    ja: "物語《ものがたり》での保存《ほぞん》はここに収《おさ》まります",
  },
  "mobile.makeDefaultHint": {
    en: "Where a one-tap Save goes",
    ja: "ワンタップの保存《ほぞん》が行《おこな》われます",
  },
  "mobile.boostingHint": {
    en: "Push not-yet-known items into Focus Sets",
    ja: "まだ知《し》らない項目《こうもく》を重点項目《じゅうてんこうもく》に追加《ついか》します。",
  },

  // AI Providers on the phone: the row actions and key-field placeholders
  // are terser than the web's (which name the provider on every button).
  "mobile.aiEdit": { en: "Edit", ja: "編集《へんしゅう》" },
  "mobile.aiTestConnection": { en: "Test connection", ja: "接続《せつぞく》をテスト" },
  "mobile.aiKeySavedPlaceholder": {
    en: "Key saved — leave empty to keep it",
    ja: "キーは保存《ほぞん》済《ず》み — 空《から》なら保《たも》たれます",
  },
  "mobile.aiKeyNonePlaceholder": {
    en: "Leave empty if the endpoint needs none",
    ja: "エンドポイントにキーが不要《ふよう》なら空《から》にしてください。",
  },

  // Story preferences on the phone.
  "mobile.timezoneFieldLabel": { en: "Timezone", ja: "タイムゾーン" },
  "mobile.futureStories": { en: "Future stories", ja: "これからの物語《ものがたり》" },
  "mobile.storySavedNote": {
    en: "Saved — the next story written for you uses this.",
    ja: "保存《ほぞん》しました。次《つぎ》にあなた用《よう》に書《か》かれる物語《ものがたり》に使《つか》われます。",
  },
  "mobile.deviceTimezone": { en: "Use my device’s timezone", ja: "端末《たんまつ》のタイムゾーンを使《つか》う" },

  // The Focus Set panel as Today shows it.
  "mobile.focusHeading": { en: "Your Focus Set", ja: "あなたの重点項目《じゅうてんこうもく》" },
  "mobile.focusNote": {
    en: "These are the items Practice builds a session from.",
    ja: "これらは練習《れんしゅう》セッションが作《つく》られる基《もと》の項目《こうもく》です。",
  },
  "mobile.focusEmpty": {
    en: "No items in your Focus Set yet",
    ja: "重点項目《じゅうてんこうもく》にはまだ項目《こうもく》がありません",
  },
  "mobile.focusShowFewerAria": {
    en: "Show fewer Focus Set items",
    ja: "重点項目《じゅうてんこうもく》の表示《ひょうじ》を減《へ》らす",
  },
  "mobile.focusShowAllAria": {
    en: "Show all {count} Focus Set items",
    ja: "重点項目《じゅうてんこうもく》{count}件《けん》をすべて表示《ひょうじ》",
  },
  "mobile.focusShowFewer": { en: "Show fewer", ja: "表示《ひょうじ》を減《へ》らす" },
  "mobile.focusShownCount": {
    en: "{shown} of {total} Focus Set items shown",
    ja: "重点項目《じゅうてんこうもく》 {shown}/{total}件《けん》を表示《ひょうじ》中《ちゅう》",
  },
  "mobile.focusShownAll": {
    en: "All {total} Focus Set items shown",
    ja: "重点項目《じゅうてんこうもく》 {total}件《けん》をすべて表示《ひょうじ》中《ちゅう》",
  },

  // The Stories library as the phone shows it.
  "mobile.storyOpensReader": { en: "Opens the Reader", ja: "読解《どっかい》画面《がめん》を開《ひら》きます" },
  "mobile.storyReadOn": { en: "Read on {date}", ja: "{date}に読《よ》みました" },
  "mobile.storyMenuHint": {
    en: "Mark read, or delete this story",
    ja: "読《よ》んだことにするか、この物語《ものがたり》を削除《さくじょ》します",
  },
  // The English keeps the non-breaking tie that stops “Your Practice Records
  // stay.” orphaning a word on a narrow card.
  "mobile.storyDeleteBody": {
    en: "“{title}” goes away for good, along with its rating.\u00A0Your Practice Records stay.",
    ja: "「{title}」は評価《ひょうか》とともに削除《さくじょ》されます。練習《れんしゅう》記録《きろく》は残《のこ》ります。",
  },
  "mobile.storyRunningHint": {
    en: "A Story is already being written",
    ja: "すでに物語《ものがたり》を書《か》いています",
  },
  "mobile.storyGenerateHint": {
    en: "Writes one new Story now",
    ja: "今《いま》、新《あら》たな物語《ものがたり》を一編《いっぺん》書《か》きます",
  },
  "mobile.genreForStory": { en: "Genre for this story", ja: "この物語《ものがたり》のジャンル" },
  "mobile.themeForStory": { en: "Theme for this story", ja: "この物語《ものがたり》のテーマ" },
  "mobile.storiesLoadFailed": {
    en: "Cannot load your library: {message}",
    ja: "ライブラリを読《よ》み込《こ》めません: {message}",
  },
  "mobile.storiesKeepWriting": {
    en: "It keeps writing if you leave this page.",
    ja: "このページを離《はな》れても書《か》き続《つづ》けます。",
  },

  // The Stories page chrome (the pinned Today card and the pager).
  "mobile.storiesGenerateHint": {
    en: "Writes one new Story now, with an optional Genre and Theme",
    ja: "ジャンルとテーマは任意《にんい》で、今《いま》新《あら》たな物語《ものがたり》を一編《いっぺん》書《か》きます",
  },
  "mobile.storyAriaOpenToday": { en: "Open today's story", ja: "今日《きょう》の物語《ものがたり》を開《ひら》く" },
  "mobile.storyAriaReadAgainToday": {
    en: "Read today's story again",
    ja: "今日《きょう》の物語《ものがたり》をもう一度《いちど》読《よ》む",
  },
  "mobile.storyReadyHint": {
    en: "Opens the Story that was just written",
    ja: "書《か》き上《あ》がったばかりの物語《ものがたり》を開《ひら》きます",
  },
  "mobile.storyOnTheWay": {
    en: "A new Story is on its way.",
    ja: "新《あたら》しい物語《ものがたり》を書《か》いています。",
  },
  "mobile.storyCheckHint": {
    en: "Asks the tutor whether today's Story has been written",
    ja: "チューターが今日《きょう》の物語《ものがたり》を書《か》いたかどうかを確認《かくにん》します",
  },
  "mobile.genreFilterAria": { en: "Genre filter", ja: "ジャンルのフィルター" },
  // The phone's page summary joins its numbers with an en dash, where the web
  // key uses a hyphen.
  "mobile.pageRange": {
    en: "{from}–{to} of {total}",
    ja: "{total}編《ぺん》中《ちゅう》{from}〜{to}編《ぺん》",
  },

  // The Today screen as the phone shows it.
  // The phone shows the device's own clock where the web key says "browser's".
  "mobile.todayTzUnavailable": {
    en: "Timezone unavailable — showing your device's time.",
    ja: "タイムゾーンを取得《しゅとく》できません。端末《たんまつ》の時間《じかん》を表示《ひょうじ》しています。",
  },
  "mobile.todayStoryLength": {
    en: "{count} sentence{plural}",
    ja: "{count}文《ぶん》{plural}",
  },
  // The web Start button leans on the waiting line through aria-describedby;
  // the phone spells the same promise out as a Screen-reader hint.
  "mobile.todayPracticeHint": {
    en: "Builds a session from {count} Focus Set item{plural}",
    ja: "重点項目《じゅうてんこうもく》{count}件《けん》{plural}からセッションを作《つく》ります",
  },

  // The phone Story reader: its header carries the title translation as a
  // tap-to-reveal line, and the reader is the whole screen — the web's
  // reader never needed these as strings.
  "mobile.readerScreenAria": { en: "Story reader", ja: "読解《どっかい》画面《がめん》" },
  "mobile.readerStoryTextAria": { en: "Story text", ja: "物語《ものがたり》の本文《ほんぶん》" },
  "mobile.readerTitleAria": { en: "Title translation", ja: "タイトル訳《やく》" },
  "mobile.readerTitleHiddenNote": {
    en: "Title translation hidden — tap to show",
    ja: "タイトル訳《やく》は隠《かく》れています — タップで表示《ひょうじ》",
  },
  // Sentence Translation is 文の訳 (GLOSSARY), not 翻訳.
  "mobile.readerTapToShowTranslation": {
    en: "Tap to show the translation",
    ja: "タップで文《ぶん》の訳《やく》を表示《ひょうじ》",
  },
  "mobile.readerTapToHideTranslation": {
    en: "Tap to hide the translation",
    ja: "タップで文《ぶん》の訳《やく》を隠《かく》す",
  },
  "mobile.practiceSessionAria": { en: "Practice Session", ja: "練習《れんしゅう》セッション" },
  // The phone opens lookups as bottom-sheet windows, which the web never had
  // to name.
  "mobile.readerDictWindowAria": { en: "Dictionary Entry window", ja: "辞書《じしょ》のウィンドウ" },
  "mobile.readerGrammarWindowAria": { en: "Grammar Point window", ja: "文法《ぶんぽう》ポイントのウィンドウ" },
  // The phone's Grammar list says a point's knowledge state was never recorded;
  // the web page says the same state is "not known".
  "mobile.grammarStatusNotRecorded": { en: "Not recorded", ja: "記録《きろく》なし" },
  // The Reading Panel as the phone shows it: its hints talk about tapping,
  // where the web's keys talk about hovering, clicking and Enter.
  "mobile.readerLookupRowAria": { en: "Lookup row", ja: "検索《けんさく》行《ぎょう》" },
  "mobile.readerPanelHint": {
    en: "Tap a word to look it up. Tap punctuation to select its sentence.",
    ja: "単語《たんご》をタップすると意味《いみ》を調《しら》べます。句読点《くとうてん》をタップすると、その文《ぶん》が選択《せんたく》されます。",
  },
  // The pinned word's button row, its Lookup states, and the Save bar.
  "mobile.readerPrevWordAria": { en: "Previous word", ja: "前《まえ》の語《ことば》" },
  "mobile.readerNextWordAria": { en: "Next word", ja: "次《つぎ》の語《ことば》" },
  "mobile.readerUnpinAria": { en: "Close lookup", ja: "検索《けんさく》を閉《と》じる" },
  "mobile.readerLookupLoading": { en: "Looking up…", ja: "調《しら》べています…" },
  "mobile.readerLookupFailed": { en: "Could not look that up.", ja: "調《しら》べられませんでした。" },
  "mobile.readerChangeList": { en: "Change list", ja: "リストを変更《へんこう》" },
  "mobile.readerChangeListDescription": {
    en: "Choose the list to move it to.",
    ja: "移《うつ》し先《さき》のリストを選《えら》んでください。",
  },
  "mobile.readerCreateAndMoveAria": {
    en: "Create a new list and move",
    ja: "新《あたら》しいリストを作《つく》って移《うつ》す",
  },
  "mobile.readerInBothLists": {
    en: "It is now in both {from} and {to}. Removing it from {from} failed — {message}",
    ja: "{from}と{to}の両方《りょうほう》に入《はい》っています。{from}から削除《さくじょ》できませんでした — {message}",
  },
  "mobile.readerSettingsUnavailable": {
    en: "(reading settings unavailable — {message})",
    ja: "（読解《どっかい》設定《せってい》は使《つか》えません — {message}）",
  },
  "mobile.readerHiddenTapToShow": {
    en: "Translation hidden — tap to show",
    ja: "文《ぶん》の訳《やく》は隠《かく》れています — タップで表示《ひょうじ》",
  },
  "mobile.readerBlurRetryAria": {
    en: "Retry saving the translation setting",
    ja: "文《ぶん》の訳《やく》の設定《せってい》の保存《ほぞん》を再試行《さいしこう》する",
  },
  // The phone's blurb keeps its em-dash phrasing; the web's own intro trails.
  "mobile.practiceIntro": {
    en: "A session is about twenty exercises drawn from your Focus Set — recognition and grammar cloze — and every answer feeds your mastery record.",
    ja: "1回《かい》の練習《れんしゅう》は重点項目《じゅうてんこうもく》から作《つく》る約《やく》20問《もん》。意味《いみ》を問《と》う問題《もんだい》と文法《ぶんぽう》の穴埋《あなう》め問題《もんだい》です。答《こた》えはすべて習熟《しゅうじゅく》記録《きろく》に反映《はんえい》します。",
  },

  // — Mined Sentences in the Dictionary Entry (issue #151) —
  "mining.sectionTitle": { en: "Mined Sentences", ja: "採集《さいしゅう》した文《ぶん》" },
  "mining.loadFailed": {
    en: "Could not load the Mined Sentences — {message}",
    ja: "採集《さいしゅう》した文《ぶん》を読《よ》み込《こ》めませんでした — {message}",
  },
  "mining.showMore": { en: "Show more ({count})", ja: "もっと見《み》る（{count}）" },
  "mining.seeAll": {
    en: "See all in the Mining Library",
    ja: "採集《さいしゅう》ライブラリですべて見《み》る",
  },
  "mining.snapshotAlt": {
    en: "Snapshot of the window this sentence was mined from",
    ja: "この文《ぶん》を採集《さいしゅう》したウィンドウのスクリーンショット",
  },
  "mining.snapshotEnlargeAria": { en: "Enlarge the Snapshot", ja: "スクリーンショットを拡大《かくだい》する" },
  "mining.snapshotCloseAria": { en: "Close the Snapshot", ja: "スクリーンショットを閉《と》じる" },
  "mining.snapshotFailed": {
    en: "The Snapshot could not be loaded",
    ja: "スクリーンショットを読《よ》み込《こ》めませんでした",
  },
  "mining.voiceClipPlay": { en: "Play the Voice Clip", ja: "音声《おんせい》を再生《さいせい》する" },
  "mining.voiceClipStop": { en: "Stop the Voice Clip", ja: "音声《おんせい》を止《と》める" },
  "mining.voiceClipFailed": {
    en: "The Voice Clip could not be played",
    ja: "音声《おんせい》を再生《さいせい》できませんでした",
  },
  "mining.source": { en: "Source: {source}", ja: "出典《しゅってん》：{source}" },
  "mining.translationAria": { en: "Translation", ja: "訳《やく》" },
  "mining.noTranslation": { en: "No translation yet", ja: "訳《やく》はまだありません" },

  // — The Mining Library (issue #151) —
  "mining.libraryIntro": {
    en: "Every sentence you have mined, with the words you picked from it.",
    ja: "採集《さいしゅう》した文《ぶん》と、そこから選《えら》んだ対象語《たいしょうご》の一覧《いちらん》です。",
  },
  "mining.add": { en: "Add sentence", ja: "文《ぶん》を追加《ついか》" },
  "mining.sourceFilterLabel": { en: "Source", ja: "出典《しゅってん》" },
  "mining.allSources": { en: "All Sources", ja: "すべての出典《しゅってん》" },
  "mining.noSource": { en: "No Source", ja: "出典《しゅってん》なし" },
  "mining.sourceOption": { en: "{source} ({count})", ja: "{source}（{count}）" },
  "mining.sourcesFailed": {
    en: "The Sources could not be loaded — {message}",
    ja: "出典《しゅってん》の一覧《いちらん》を読《よ》み込《こ》めませんでした — {message}",
  },
  "mining.wordFilter": { en: "Word: {word}", ja: "語《ご》：{word}" },
  "mining.wordFilterUnknown": { en: "the chosen word", ja: "選《えら》んだ語《ご》" },
  "mining.clearWordFilter": { en: "Show every word", ja: "すべての語《ご》を表示《ひょうじ》" },
  "mining.clearFilters": { en: "Clear filters", ja: "フィルタをクリア" },
  "mining.targetChipAria": {
    en: "Show only Mined Sentences with {word}",
    ja: "{word}を対象語《たいしょうご》にした文《ぶん》だけを表示《ひょうじ》",
  },
  "mining.emptyAny": {
    en: "No Mined Sentences yet. Mine one with the Scanner, or add one by hand.",
    ja: "採集《さいしゅう》した文《ぶん》はまだありません。スキャナーで採集《さいしゅう》するか、手《て》で追加《ついか》してください。",
  },
  "mining.emptyFiltered": {
    en: "No Mined Sentences match these filters.",
    ja: "このフィルタに合《あ》う文《ぶん》はありません。",
  },
  "mining.newer": { en: "Newer", ja: "新《あたら》しい文《ぶん》" },
  "mining.older": { en: "Older", ja: "以前《いぜん》の文《ぶん》" },
  "mining.pageRange": { en: "{from}-{to} of {total}", ja: "{total}文《ぶん》中《ちゅう》{from}〜{to}文《ぶん》" },
  "mining.actionsAria": { en: "Actions for {text}", ja: "{text}の操作《そうさ》" },
  "mining.edit": { en: "Edit", ja: "編集《へんしゅう》" },
  "mining.delete": { en: "Delete", ja: "削除《さくじょ》" },
  "mining.retranslate": { en: "Ask for a translation again", ja: "訳《やく》をもう一度《いちど》頼《たの》む" },
  "mining.retranslating": { en: "Asking for a translation…", ja: "訳《やく》を頼《たの》んでいます…" },
  "mining.translationNotAssigned": {
    en: "No AI Provider is assigned to translating sentences. Assign a story AI Provider in Settings, then ask again.",
    ja: "文《ぶん》の訳《やく》にAIプロバイダーが設定《せってい》されていません。設定《せってい》で物語《ものがたり》のAIプロバイダーを決《き》めてから、もう一度《いちど》頼《たの》んでください。",
  },
  "mining.openAiSettings": { en: "Open AI Provider settings", ja: "AIプロバイダーの設定《せってい》を開《ひら》く" },
  "mining.deleteTitle": {
    en: "Delete this Mined Sentence?",
    ja: "この採集《さいしゅう》した文《ぶん》を削除《さくじょ》しますか？",
  },
  "mining.deleteBody": {
    en: "“{text}” is deleted with its Snapshot and Voice Clip. Its words stay on your Mined List.",
    ja: "「{text}」をスクリーンショットと音声《おんせい》ごと削除《さくじょ》します。単語《たんご》は採集《さいしゅう》リストに残《のこ》ります。",
  },
  "mining.deleteKeep": { en: "Keep", ja: "残《のこ》す" },
  "mining.editTitle": { en: "Edit Mined Sentence", ja: "採集《さいしゅう》した文《ぶん》を編集《へんしゅう》" },
  "mining.editBody": {
    en: "Change the sentence, its Source or its Target Words. A changed sentence gets a new translation.",
    ja: "文《ぶん》、出典《しゅってん》、対象語《たいしょうご》を変更《へんこう》できます。文《ぶん》を変《か》えると訳《やく》も作《つく》り直《なお》されます。",
  },
  "mining.textLabel": { en: "Sentence", ja: "文《ぶん》" },
  "mining.sourceLabel": { en: "Source (optional)", ja: "出典《しゅってん》（任意《にんい》）" },
  "mining.targetsLabel": { en: "Target Words", ja: "対象語《たいしょうご》" },
  "mining.pickHint": {
    en: "Click the words you want to learn from this sentence.",
    ja: "この文《ぶん》から学《まな》びたい語《ご》をクリックして選《えら》びます。",
  },
  "mining.pickLoading": { en: "Splitting the sentence into words…", ja: "文《ぶん》を語《ご》に分《わ》けています…" },
  "mining.pickFailed": {
    en: "The sentence could not be split into words — {message}",
    ja: "文《ぶん》を語《ご》に分《わ》けられませんでした — {message}",
  },
  "mining.pickWordAria": { en: "Target Word: {word}", ja: "対象語《たいしょうご》：{word}" },
  "mining.noTargets": { en: "No Target Words picked yet.", ja: "対象語《たいしょうご》はまだ選《えら》ばれていません。" },
  "mining.removeTargetAria": { en: "Remove the Target Word {word}", ja: "対象語《たいしょうご》{word}を外《はず》す" },
  "mining.save": { en: "Save", ja: "保存《ほぞん》" },
  "mining.saving": { en: "Saving…", ja: "保存中《ほぞんちゅう》…" },
  "mining.editDuplicate": {
    en: "You already have a Mined Sentence with this text and Source, so nothing was changed:",
    ja: "同《おな》じ文《ぶん》と出典《しゅってん》の採集《さいしゅう》した文《ぶん》がすでにあるため、変更《へんこう》しませんでした：",
  },
  "mining.emptyTargetsTitle": {
    en: "Delete this Mined Sentence?",
    ja: "この採集《さいしゅう》した文《ぶん》を削除《さくじょ》しますか？",
  },
  "mining.emptyTargetsBody": {
    en: "A Mined Sentence always has a Target Word. With none picked, saving deletes it with its Snapshot and Voice Clip. Its words stay on your Mined List.",
    ja: "採集《さいしゅう》した文《ぶん》には対象語《たいしょうご》が必要《ひつよう》です。1つも選《えら》ばずに保存《ほぞん》すると、スクリーンショットと音声《おんせい》ごと削除《さくじょ》されます。単語《たんご》は採集《さいしゅう》リストに残《のこ》ります。",
  },
  "mining.emptyTargetsConfirm": { en: "Delete the sentence", ja: "文《ぶん》を削除《さくじょ》する" },
  "mining.addTitle": { en: "Add a sentence", ja: "文《ぶん》を追加《ついか》" },
  "mining.addBody": {
    en: "Type or paste a Japanese sentence, pick the words you want to learn from it, and add a picture if you like.",
    ja: "日本語《にほんご》の文《ぶん》を入力《にゅうりょく》するか貼《は》り付《つ》けて、学《まな》びたい語《ご》を選《えら》びます。画像《がぞう》も付《つ》けられます。",
  },
  "mining.addSave": { en: "Add sentence", ja: "文《ぶん》を追加《ついか》する" },
  "mining.needTarget": {
    en: "Pick at least one Target Word to add the sentence.",
    ja: "文《ぶん》を追加《ついか》するには、対象語《たいしょうご》を1つ以上《いじょう》選《えら》んでください。",
  },
  "mining.pictureLabel": { en: "Picture (optional)", ja: "画像《がぞう》（任意《にんい》）" },
  "mining.pictureHint": {
    en: "It becomes the Snapshot, shrunk to fit.",
    ja: "スクリーンショットになります。大《おお》きいときは縮小《しゅくしょう》します。",
  },
  "mining.pictureReady": { en: "{name} is ready ({size} KB).", ja: "{name}を使《つか》えます（{size}KB）。" },
  "mining.pictureRemove": { en: "Remove the picture", ja: "画像《がぞう》を外《はず》す" },
  "mining.pictureUnreadable": {
    en: "This picture could not be read. Try a PNG, JPEG or WebP.",
    ja: "この画像《がぞう》を読《よ》み込《こ》めませんでした。PNG、JPEG、WebPを試《ため》してください。",
  },
  "mining.pictureTooLarge": {
    en: "This picture is still over 1 MB after shrinking it. Try a smaller one.",
    ja: "縮小《しゅくしょう》しても1MBを超《こ》えます。もっと小《ちい》さい画像《がぞう》を試《ため》してください。",
  },
  "mining.pictureUnsupported": {
    en: "This browser cannot make a WebP picture, so the picture cannot be added.",
    ja: "このブラウザーではWebP画像《がぞう》を作《つく》れないため、画像《がぞう》を追加《ついか》できません。",
  },
  "mining.duplicateTitle": { en: "You already have this sentence", ja: "この文《ぶん》はすでにあります" },
  "mining.duplicateBody": {
    en: "A Mined Sentence with the same text and Source exists. Merge adds your Target Words to it.",
    ja: "同《おな》じ文《ぶん》と出典《しゅってん》の採集《さいしゅう》した文《ぶん》があります。統合《とうごう》すると、選《えら》んだ対象語《たいしょうご》がその文《ぶん》に加《くわ》わります。",
  },
  "mining.merge": { en: "Merge", ja: "統合《とうごう》する" },
  "mining.mergePictureQuestion": {
    en: "Both have a picture. Which one should the sentence keep?",
    ja: "どちらにも画像《がぞう》があります。どちらを残《のこ》しますか？",
  },
  "mining.keepExistingPicture": { en: "Keep the existing picture", ja: "いまの画像《がぞう》を残《のこ》す" },
  "mining.useNewPicture": { en: "Use the new picture", ja: "新《あたら》しい画像《がぞう》にする" },

  // — Connected devices (issue #151, ADR 0021) —
  "devices.loadFailed": {
    en: "Cannot load your devices: {message}",
    ja: "デバイスを読《よ》み込《こ》めません: {message}",
  },
  "devices.listHeading": { en: "Your devices", ja: "あなたのデバイス" },
  "devices.empty": {
    en: "No devices are connected yet. Add a Scanner below.",
    ja: "接続済《せつぞくず》みのデバイスはまだありません。下《した》でスキャナーを追加《ついか》してください。",
  },
  // The web app's version of the line above: only it can install the Companion.
  "devices.emptyWeb": {
    en: "No devices are connected yet. Add a Scanner or install the Companion below.",
    ja: "接続済《せつぞくず》みのデバイスはまだありません。下《した》でスキャナーを追加《ついか》するか、コンパニオンをインストールしてください。",
  },
  "devices.canDo": { en: "Can:", ja: "できること：" },
  "devices.scopeRead": { en: "see Mined Sentences", ja: "採集《さいしゅう》した文《ぶん》を見《み》る" },
  "devices.scopeWrite": {
    en: "read text and save Mined Sentences",
    ja: "文字《もじ》を読《よ》み取《と》り、採集《さいしゅう》した文《ぶん》を保存《ほぞん》する",
  },
  "devices.scopeDelete": { en: "delete Mined Sentences", ja: "採集《さいしゅう》した文《ぶん》を削除《さくじょ》する" },
  "devices.scopeSeparator": { en: ", ", ja: "、" },
  "devices.created": { en: "Created: {date}", ja: "作成日《さくせいび》：{date}" },
  "devices.lastUsed": { en: "Last used: {date}", ja: "最後《さいご》に使《つか》った日《ひ》：{date}" },
  "devices.lastUsedNever": { en: "Last used: never", ja: "最後《さいご》に使《つか》った日《ひ》：なし" },
  "devices.revoke": { en: "Revoke {name}", ja: "{name}を取《と》り消《け》す" },
  "devices.revokeConfirm": { en: "Confirm revoke", ja: "取《と》り消《け》しを確定《かくてい》" },
  "devices.revokeKeep": { en: "Keep", ja: "残《のこ》す" },
  "devices.revokeWarning": {
    en: "{name} will stop working at once. This cannot be undone.",
    ja: "{name}はすぐに使《つか》えなくなります。元《もと》に戻《もど》せません。",
  },
  "devices.revoked": { en: "{name} revoked.", ja: "{name}を取《と》り消《け》しました。" },
  "devices.addHeading": { en: "Add a device", ja: "デバイスを追加《ついか》" },
  "devices.scannerNote": {
    en: "The Scanner reads sentences off your screen and saves them as Mined Sentences.",
    ja: "スキャナーは画面《がめん》の文《ぶん》を読《よ》み取《と》り、採集《さいしゅう》した文《ぶん》として保存《ほぞん》します。",
  },
  "devices.nameLabel": { en: "Device name", ja: "デバイスの名前《なまえ》" },
  "devices.nameHint": {
    en: "Up to 60 characters, so you can tell your devices apart.",
    ja: "60文字《もじ》まで。デバイスを見分《みわ》けるための名前《なまえ》です。",
  },
  "devices.defaultScannerName": { en: "Scanner", ja: "スキャナー" },
  "devices.addScanner": { en: "Add Scanner", ja: "スキャナーを追加《ついか》" },
  "devices.adding": { en: "Adding…", ja: "追加中《ついかちゅう》…" },
  "devices.tokenHeading": { en: "Token for {name}", ja: "{name}のトークン" },
  "devices.tokenLabel": { en: "Token", ja: "トークン" },
  "devices.tokenOnce": {
    en: "Copy this token now. You won’t see it again.",
    ja: "このトークンを今《いま》コピーしてください。もう一度《いちど》は表示《ひょうじ》されません。",
  },
  "devices.tokenWhere": {
    en: "Paste it into the Scanner’s settings.",
    ja: "スキャナーの設定《せってい》に貼《は》り付《つ》けてください。",
  },
  "devices.copy": { en: "Copy token", ja: "トークンをコピー" },
  "devices.copied": { en: "Copied.", ja: "コピーしました。" },
  "devices.copyFailed": {
    en: "Could not copy. Select the token and copy it by hand.",
    ja: "コピーできませんでした。トークンを選択《せんたく》して手《て》でコピーしてください。",
  },
  "devices.tokenHide": { en: "Hide the token", ja: "トークンを隠《かく》す" },
  "devices.companionNote": {
    en: "The MaruMori Companion shows a word’s Mined Sentences on MaruMori’s own pages. It runs in your browser and needs the Tampermonkey extension.",
    ja: "MaruMoriコンパニオンは、MaruMoriのページに単語《たんご》の採集《さいしゅう》した文《ぶん》を表示《ひょうじ》します。ブラウザーで動《うご》き、拡張機能《かくちょうきのう》のTampermonkeyが必要《ひつよう》です。",
  },
  "devices.companionNameLabel": { en: "Companion name", ja: "コンパニオンの名前《なまえ》" },
  "devices.defaultCompanionName": { en: "MaruMori Companion", ja: "MaruMoriコンパニオン" },
  "devices.installCompanion": { en: "Install Companion", ja: "コンパニオンをインストール" },
  "devices.tokenWhereCompanion": {
    en: "Paste it into the Companion: install the script below, then open Tampermonkey’s menu on a MaruMori page, choose “Companion settings…” and paste it there.",
    ja: "コンパニオンに貼《は》り付《つ》けてください。下《した》のスクリプトをインストールし、MaruMoriのページでTampermonkeyのメニューから「コンパニオンの設定《せってい》…」を選《えら》んで貼《は》り付《つ》けます。",
  },
  "devices.companionInstallLink": { en: "Install the Companion script", ja: "コンパニオンのスクリプトをインストール" },
  "devices.companionInstallNote": {
    en: "Needs the Tampermonkey browser extension, which asks you to confirm the install.",
    ja: "ブラウザー拡張機能《かくちょうきのう》のTampermonkeyが必要《ひつよう》です。インストールの確認《かくにん》が表示《ひょうじ》されます。",
  },
  "devices.companionInsecureOrigin": {
    en: "This server would write {origin}, which is not https, into the script, and the Companion refuses to send your token over it. You are using the server over https, so a proxy in front of it is hiding that: set TRUST_PROXY_HEADERS=true on the server (see the README), restart it, then install the script.",
    ja: "このサーバーは https ではない {origin} をスクリプトに書《か》き込《こ》みます。コンパニオンはその接続《せつぞく》ではトークンを送《おく》りません。https で使《つか》っているのに、前《まえ》にあるプロキシがそれを隠《かく》しています。サーバーで TRUST_PROXY_HEADERS=true を設定《せってい》し（READMEを参照《さんしょう》）、再起動《さいきどう》してからスクリプトをインストールしてください。",
  },
  // — The MaruMori Companion (issue #153, ADR 0021) —
  // The Companion runs on MaruMori's own pages and reads this table through @vjt/core.
  "companion.setToken": { en: "Set Device Token", ja: "デバイストークンを設定《せってい》" },
  "companion.tokenPrompt": {
    en: "Paste the Device Token you made in Settings > Connected devices.",
    ja: "設定《せってい》の「接続済《せつぞくず》みデバイス」で作《つく》ったデバイストークンを貼《は》り付《つ》けてください。",
  },
  "companion.noMined": { en: "No mined sentences", ja: "採集《さいしゅう》した文《ぶん》はありません" },
  "companion.loading": { en: "Loading Mined Sentences…", ja: "採集《さいしゅう》した文《ぶん》を読《よ》み込《こ》んでいます…" },
  "companion.prevSentence": { en: "Previous sentence", ja: "前《まえ》の文《ぶん》" },
  "companion.nextSentence": { en: "Next sentence", ja: "次《つぎ》の文《ぶん》" },
  "companion.pageOf": { en: "{n} of {total}", ja: "{total}文《ぶん》中《ちゅう》{n}文目《ぶんめ》" },
  "companion.editInLibrary": {
    en: "Edit in Mining Library",
    ja: "採集《さいしゅう》ライブラリで編集《へんしゅう》",
  },
  "companion.deleteFailed": {
    en: "The sentence could not be deleted",
    ja: "文《ぶん》を削除《さくじょ》できませんでした",
  },
  "companion.menuSettings": { en: "Companion settings…", ja: "コンパニオンの設定《せってい》…" },
  "companion.settingsTitle": { en: "Companion settings", ja: "コンパニオンの設定《せってい》" },
  "companion.settingsToken": { en: "Device Token", ja: "デバイストークン" },
  "companion.tokenSaved": { en: "A Device Token is saved.", ja: "デバイストークンは保存《ほぞん》されています。" },
  "companion.tokenNone": { en: "No Device Token is saved.", ja: "デバイストークンは保存《ほぞん》されていません。" },
  "companion.tokenClear": { en: "Clear", ja: "削除《さくじょ》" },
  "companion.tokenNotSaved": {
    en: "The token could not be saved: your userscript manager did not give the script the permissions it asked for.",
    ja: "トークンを保存《ほぞん》できませんでした。ユーザースクリプトマネージャーがスクリプトの求《もと》める権限《けんげん》を与《あた》えていません。",
  },
  "companion.settingsLanguage": { en: "Interface Language", ja: "表示言語《ひょうじげんご》" },
  "companion.settingsReviews": { en: "Reviews", ja: "復習《ふくしゅう》" },
  "companion.showBeforeAnswer": { en: "Show the panel before answering", ja: "答《こた》える前《まえ》にパネルを表示《ひょうじ》する" },
  "companion.preload": { en: "Preload Mined Sentences", ja: "採集《さいしゅう》した文《ぶん》を先読《さきよ》みする" },
  "companion.preloadNote": {
    en: "Loads the word’s Mined Sentences while the question is on screen, so the panel appears as soon as you answer. It has no effect while the panel shows before answering.",
    ja: "問題《もんだい》が表示《ひょうじ》されている間《あいだ》にその単語《たんご》の採集《さいしゅう》した文《ぶん》を読《よ》み込《こ》み、答《こた》えるとすぐにパネルが出《で》ます。答《こた》える前《まえ》にパネルを表示《ひょうじ》する設定《せってい》のときは効果《こうか》がありません。",
  },
  "companion.noGrant": {
    en: "Companion: your userscript manager did not give the script the permissions it asked for. Reinstall it from your server’s Connected devices page and accept them.",
    ja: "コンパニオン：ユーザースクリプトマネージャーがスクリプトの求《もと》める権限《けんげん》を与《あた》えていません。サーバーの「接続済《せつぞくず》みデバイス」のページから入《い》れ直《なお》して、許可《きょか》してください。",
  },
  "companion.insecureOrigin": {
    en: "Companion: this script was installed from {origin}, which is not https, so your Device Token would travel unencrypted. Serve your server over https (see TRUST_PROXY_HEADERS in the README), then reinstall the script.",
    ja: "コンパニオン：このスクリプトは https ではない {origin} からインストールされており、デバイストークンが暗号化《あんごうか》されずに送《おく》られてしまいます。サーバーを https で提供《ていきょう》し（READMEの TRUST_PROXY_HEADERS を参照《さんしょう》）、スクリプトを入《い》れ直《なお》してください。",
  },
  "companion.needsToken": {
    en: "Companion: add your Device Token",
    ja: "コンパニオン：デバイストークンを追加《ついか》してください",
  },
  "companion.tokenRefused": {
    en: "Companion: your server refused the token. Set a new one.",
    ja: "コンパニオン：サーバーがトークンを受《う》け付《つ》けませんでした。新《あたら》しいトークンを設定《せってい》してください。",
  },
  "companion.unreachable": {
    en: "Companion: cannot reach your server",
    ja: "コンパニオン：サーバーに接続《せつぞく》できません",
  },
  "companion.failed": {
    en: "Companion: could not load Mined Sentences",
    ja: "コンパニオン：採集《さいしゅう》した文《ぶん》を読《よ》み込《こ》めませんでした",
  },
  "companion.notFromServer": {
    en: "Companion: install this script from your server’s Connected devices page",
    ja: "コンパニオン：このスクリプトは、サーバーの「接続済《せつぞくず》みデバイス」のページからインストールしてください",
  },
  // — The Windows Scanner (issue #152, ADR 0020) —
  // The Scanner has its own Interface Language choice and reads this table like the apps do.
  "scanner.settingsTitle": { en: "Scanner settings", ja: "スキャナーの設定《せってい》" },
  "scanner.settingsIntro": {
    en: "The Scanner reads a sentence off your screen and saves it to your server as a Mined Sentence.",
    ja: "スキャナーは画面《がめん》の文《ぶん》を読《よ》み取《と》り、サーバーに採集《さいしゅう》した文《ぶん》として保存《ほぞん》します。",
  },
  "scanner.firstRun": {
    en: "Enter the server address and paste a Device Token to start mining.",
    ja: "サーバーのアドレスを入力《にゅうりょく》し、デバイストークンを貼《は》り付《つ》けると、採集《さいしゅう》を始《はじ》められます。",
  },
  "scanner.serverLabel": { en: "Server address", ja: "サーバーのアドレス" },
  "scanner.serverHint": {
    en: "The address of your Virtual Japan Tutor server, for example http://192.168.1.20:8080.",
    ja: "Virtual Japan Tutorのサーバーのアドレスです。例《れい》：http://192.168.1.20:8080",
  },
  "scanner.serverNotHttp": {
    en: "Enter an address that starts with http:// or https://.",
    ja: "http://またはhttps://で始《はじ》まるアドレスを入力《にゅうりょく》してください。",
  },
  "scanner.serverNoHost": { en: "The address has no host name.", ja: "アドレスにホスト名《めい》がありません。" },
  "scanner.serverCredentials": {
    en: "Leave the user name and password out of the address. The Device Token goes in the field below.",
    ja: "アドレスにユーザー名《めい》とパスワードを含《ふく》めないでください。デバイストークンは下《した》の欄《らん》に入力《にゅうりょく》します。",
  },
  "scanner.serverExtra": {
    en: "Enter only the address, without a ? or # part.",
    ja: "?や#の付《つ》いた部分《ぶぶん》を除《のぞ》き、アドレスだけを入力《にゅうりょく》してください。",
  },
  "scanner.tokenLabel": { en: "Device Token", ja: "デバイストークン" },
  "scanner.tokenHint": {
    en: "In the web app, open Settings, then Connected devices, add a Scanner and paste its token here. It is kept in Windows Credential Manager, not in a file.",
    ja: "ウェブアプリの設定《せってい》の「接続済《せつぞくず》みデバイス」でスキャナーを追加《ついか》し、そのトークンをここに貼《は》り付《つ》けてください。トークンはファイルではなく、Windowsの資格情報《しかくじょうほう》マネージャーに保存《ほぞん》されます。",
  },
  "scanner.tokenSaved": {
    en: "A token is saved. Paste a new one to replace it.",
    ja: "トークンは保存《ほぞん》されています。置《お》き換《か》えるには、新《あたら》しいトークンを貼《は》り付《つ》けてください。",
  },
  "scanner.tokenNone": { en: "No token is saved yet.", ja: "トークンはまだ保存《ほぞん》されていません。" },
  "scanner.tokenNeeded": {
    en: "The server address changed, so paste its Device Token again. A saved token is only sent to the address it was saved with.",
    ja: "サーバーのアドレスを変《か》えたので、デバイストークンをもう一度《いちど》貼《は》り付《つ》けてください。保存《ほぞん》したトークンは、保存《ほぞん》したときのアドレスにだけ送《おく》られます。",
  },
  "scanner.tokenUnreadable": {
    en: "The saved Device Token could not be read from Windows Credential Manager ({message}). Paste it again in the settings and save.",
    ja: "保存《ほぞん》したデバイストークンをWindowsの資格情報《しかくじょうほう》マネージャーから読《よ》み込《こ》めませんでした（{message}）。設定《せってい》でもう一度《いちど》貼《は》り付《つ》けて保存《ほぞん》してください。",
  },
  "scanner.settingsUnreadable": {
    en: "The settings file could not be read ({message}). The Scanner has left it as it is and cannot save changes. Close any program that is using it, then start the Scanner again.",
    ja: "設定《せってい》ファイルを読《よ》み込《こ》めませんでした（{message}）。スキャナーはファイルをそのままにしており、変更《へんこう》を保存《ほぞん》できません。ファイルを使《つか》っているプログラムを閉《と》じてから、スキャナーを起動《きどう》し直《なお》してください。",
  },
  "scanner.tokenRemove": { en: "Remove the saved token", ja: "保存《ほぞん》したトークンを削除《さくじょ》する" },
  "scanner.tokenWillRemove": {
    en: "The saved token will be removed when you save.",
    ja: "保存《ほぞん》すると、トークンが削除《さくじょ》されます。",
  },
  "scanner.tokenKeep": { en: "Keep the saved token", ja: "保存《ほぞん》したトークンを残《のこ》す" },
  "scanner.testConnection": { en: "Test connection", ja: "接続《せつぞく》をテスト" },
  "scanner.testing": { en: "Testing…", ja: "テスト中《ちゅう》…" },
  "scanner.testOk": {
    en: "Connected. The Device Token works.",
    ja: "接続《せつぞく》できました。デバイストークンは使《つか》えます。",
  },
  "scanner.testNeedServer": {
    en: "Enter the server address first.",
    ja: "先《さき》にサーバーのアドレスを入力《にゅうりょく》してください。",
  },
  "scanner.testNeedToken": {
    en: "Paste a Device Token first.",
    ja: "先《さき》にデバイストークンを貼《は》り付《つ》けてください。",
  },
  "scanner.testUnauthorized": {
    en: "The server did not accept this token. It may have been revoked, or it is not a Device Token.",
    ja: "サーバーがこのトークンを受《う》け付《つ》けませんでした。取《と》り消《け》されたか、デバイストークンではない可能性《かのうせい》があります。",
  },
  "scanner.testForbidden": {
    en: "This token cannot be used for Mining. Add a Scanner in Connected devices and use its token.",
    ja: "このトークンは採集《さいしゅう》に使《つか》えません。接続済《せつぞくず》みデバイスでスキャナーを追加《ついか》し、そのトークンを使《つか》ってください。",
  },
  "scanner.testUnreachable": {
    en: "Cannot reach the server. Check the address, and that the server is running.",
    ja: "サーバーに接続《せつぞく》できません。アドレスと、サーバーが動《うご》いているかを確《たし》かめてください。",
  },
  "scanner.testNotServer": {
    en: "That address answered, but it does not look like a Virtual Japan Tutor server (status {status}).",
    ja: "そのアドレスから応答《おうとう》はありましたが、Virtual Japan Tutorのサーバーではないようです（状態《じょうたい》{status}）。",
  },
  "scanner.testFailed": {
    en: "The server answered with an error (status {status}).",
    ja: "サーバーがエラーを返《かえ》しました（状態《じょうたい》{status}）。",
  },
  "scanner.hotkeysHeading": { en: "Hotkeys", ja: "ホットキー" },
  "scanner.hotkeySelectLabel": { en: "Draw a box", ja: "枠《わく》を描《か》く" },
  "scanner.hotkeySelectHint": {
    en: "Dims the screen so you can drag a box around the sentence. Esc cancels.",
    ja: "画面《がめん》を暗《くら》くし、文《ぶん》の周《まわ》りをドラッグで囲《かこ》めるようにします。Escで取《と》り消《け》します。",
  },
  "scanner.hotkeyRepeatLabel": {
    en: "Capture the last box again",
    ja: "前回《ぜんかい》の枠《わく》をもう一度《いちど》読《よ》み取《と》る",
  },
  "scanner.hotkeyRepeatHint": {
    en: "Captures the same part of the screen again, with no overlay.",
    ja: "同《おな》じ場所《ばしょ》をもう一度《いちど》、画面《がめん》を暗《くら》くせずに読《よ》み取《と》ります。",
  },
  "scanner.hotkeyChange": { en: "Change", ja: "変更《へんこう》" },
  "scanner.hotkeyRecording": { en: "Press the new keys…", ja: "新《あたら》しいキーを押《お》してください…" },
  "scanner.hotkeyCancel": { en: "Cancel", ja: "やめる" },
  "scanner.hotkeyEmpty": { en: "Choose a hotkey.", ja: "ホットキーを選《えら》んでください。" },
  "scanner.hotkeyNeedsModifier": {
    en: "Use Ctrl, Alt or Win together with one key, for example Ctrl+Alt+S.",
    ja: "Ctrl・Alt・Winのどれかと、キーを1つ組《く》み合《あ》わせてください。例《れい》：Ctrl+Alt+S",
  },
  "scanner.hotkeyInvalid": {
    en: "The Scanner cannot use that combination of keys.",
    ja: "そのキーの組《く》み合《あ》わせはスキャナーでは使《つか》えません。",
  },
  "scanner.hotkeySame": {
    en: "The two hotkeys must be different.",
    ja: "2つのホットキーは別々《べつべつ》にしてください。",
  },
  "scanner.hotkeyRegisterFailed": {
    en: "{hotkey} could not be registered. Another program may already use it. Choose different keys.",
    ja: "{hotkey}を登録《とうろく》できませんでした。ほかのプログラムが使《つか》っている可能性《かのうせい》があります。別《べつ》のキーを選《えら》んでください。",
  },
  "scanner.hotkeyInactive": {
    en: "{hotkey} is not active: Windows would not register it. Another program may already use it. Choose different keys and save.",
    ja: "{hotkey}は無効《むこう》です。Windowsが登録《とうろく》できませんでした。ほかのプログラムが使《つか》っている可能性《かのうせい》があります。別《べつ》のキーを選《えら》んで保存《ほぞん》してください。",
  },
  "scanner.languageHint": {
    en: "This is the Scanner's own choice. The web app and the Android app each keep theirs.",
    ja: "スキャナーだけの設定《せってい》です。ウェブアプリとAndroidアプリには、それぞれ別《べつ》の設定《せってい》があります。",
  },
  "scanner.save": { en: "Save settings", ja: "設定《せってい》を保存《ほぞん》" },
  "scanner.saving": { en: "Saving…", ja: "保存中《ほぞんちゅう》…" },
  "scanner.saved": { en: "Settings saved.", ja: "設定《せってい》を保存《ほぞん》しました。" },
  "scanner.saveFailed": {
    en: "Could not save the settings: {message}",
    ja: "設定《せってい》を保存《ほぞん》できませんでした：{message}",
  },
  "scanner.close": { en: "Close", ja: "閉《と》じる" },
  "scanner.pickerTitle": { en: "Captured sentence", ja: "読《よ》み取《と》った文《ぶん》" },
  "scanner.pickerEmpty": {
    en: "Nothing has been captured yet. Press {hotkey} and drag a box around a sentence.",
    ja: "まだ何《なに》も読《よ》み取《と》っていません。{hotkey}を押《お》して、文《ぶん》の周《まわ》りをドラッグで囲《かこ》んでください。",
  },
  "scanner.pickerNoLastBox": {
    en: "There is no box to repeat yet. Press {hotkey} and draw one first.",
    ja: "繰《く》り返《かえ》す枠《わく》がまだありません。先《さき》に{hotkey}を押《お》して枠《わく》を描《か》いてください。",
  },
  "scanner.pickerCaptureFailed": {
    en: "The screen could not be captured.",
    ja: "画面《がめん》を取《と》り込《こ》めませんでした。",
  },
  "scanner.pickerDetail": { en: "Details: {detail}", ja: "詳《くわ》しい情報《じょうほう》：{detail}" },
  "scanner.pickerWindow": { en: "Window", ja: "ウィンドウ" },
  "scanner.pickerProgram": { en: "Program", ja: "プログラム" },
  "scanner.pickerNoWindow": {
    en: "No window was found under the box.",
    ja: "枠《わく》の下《した》にウィンドウが見《み》つかりませんでした。",
  },
  "scanner.pickerUntitled": { en: "(no title)", ja: "（タイトルなし）" },
  "scanner.pickerSnapshotAlt": { en: "Snapshot of {window}", ja: "{window}のスクリーンショット" },
  "scanner.pickerSnapshotLabel": { en: "Snapshot", ja: "スクリーンショット" },
  "scanner.pickerSnapshotFallback": {
    en: "The window could not be captured, so the Snapshot is only the box you drew. Games in exclusive full screen cannot be captured; try windowed or borderless mode.",
    ja: "ウィンドウを取《と》り込《こ》めなかったため、スクリーンショットは描《か》いた枠《わく》の部分《ぶぶん》だけです。排他的《はいたてき》フルスクリーンのゲームは取《と》り込《こ》めません。ウィンドウモードかボーダーレスモードをお試《ため》しください。",
  },
  "scanner.pickerBoxAlt": { en: "The box you drew", ja: "描《か》いた枠《わく》の中《なか》" },
  "scanner.pickerTextHint": {
    en: "Correct any mistakes in the text.",
    ja: "読《よ》み間違《まちが》いがあれば直《なお》してください。",
  },
  "scanner.pickerReading": { en: "Reading the text…", ja: "文字《もじ》を読《よ》み取《と》っています…" },
  "scanner.pickerNoText": {
    en: "No text was found in the box. Type the sentence yourself, or capture again.",
    ja: "枠《わく》の中《なか》に文字《もじ》が見《み》つかりませんでした。文《ぶん》を自分《じぶん》で入力《にゅうりょく》するか、もう一度《いちど》読《よ》み取《と》ってください。",
  },
  "scanner.pickerNotAssigned": {
    en: "No text-reading AI Provider is assigned, so type the sentence yourself. You can assign one in the web app under Settings, AI Providers.",
    ja: "文字《もじ》読《よ》み取《と》りのAIプロバイダーが設定《せってい》されていないため、文《ぶん》を自分《じぶん》で入力《にゅうりょく》してください。ウェブアプリの設定《せってい》の「AIプロバイダー」で設定《せってい》できます。",
  },
  "scanner.pickerReadFailed": {
    en: "The text could not be read: {message}. Type the sentence yourself, or try again.",
    ja: "文字《もじ》を読《よ》み取《と》れませんでした：{message}。文《ぶん》を自分《じぶん》で入力《にゅうりょく》するか、もう一度《いちど》お試《ため》しください。",
  },
  "scanner.pickerRetry": { en: "Read the text again", ja: "もう一度《いちど》読《よ》み取《と》る" },
  "scanner.pickerNeedsSetup": {
    en: "Set the server address and the Device Token in the settings to read the text. You can still type the sentence yourself.",
    ja: "文字《もじ》を読《よ》み取《と》るには、設定《せってい》でサーバーのアドレスとデバイストークンを入力《にゅうりょく》してください。文《ぶん》を自分《じぶん》で入力《にゅうりょく》することもできます。",
  },
  "scanner.pickerUnauthorized": {
    en: "The server did not accept the Device Token. Check it in the settings. You can still type the sentence yourself.",
    ja: "サーバーがデバイストークンを受《う》け付《つ》けませんでした。設定《せってい》で確《たし》かめてください。文《ぶん》を自分《じぶん》で入力《にゅうりょく》することもできます。",
  },
  "scanner.pickerOpenSettings": { en: "Open settings", ja: "設定《せってい》を開《ひら》く" },
  "scanner.overlayHint": {
    en: "Drag a box around the sentence. Esc cancels.",
    ja: "文《ぶん》の周《まわ》りをドラッグで囲《かこ》んでください。Escで取《と》り消《け》します。",
  },
  "scanner.trayTooltip": { en: "Scanner: recording audio", ja: "スキャナー：録音中《ろくおんちゅう》" },
  "scanner.trayTooltipPaused": { en: "Scanner: audio paused", ja: "スキャナー：一時停止中《いちじていしちゅう》" },
  "scanner.trayTooltipNoDevice": { en: "Scanner: no audio device", ja: "スキャナー：音声《おんせい》デバイスなし" },
  "scanner.traySettings": { en: "Settings…", ja: "設定《せってい》…" },
  "scanner.trayLastCapture": { en: "Show the last capture", ja: "前回《ぜんかい》の読《よ》み取《と》りを表示《ひょうじ》" },
  "scanner.trayPauseAudio": { en: "Pause the audio buffer", ja: "音声《おんせい》バッファを一時停止《いちじていし》" },
  "scanner.trayResumeAudio": { en: "Resume the audio buffer", ja: "音声《おんせい》バッファを再開《さいかい》" },
  "scanner.trayQuit": { en: "Quit", ja: "終了《しゅうりょう》" },
  "scanner.audioHeading": { en: "Audio", ja: "音声《おんせい》" },
  "scanner.audioStatusRecording": {
    en: "Recording: the last 30 seconds of sound are kept for the next capture.",
    ja: "録音中《ろくおんちゅう》：次《つぎ》の読《よ》み取《と》りのために、直前《ちょくぜん》の30秒間《びょうかん》の音《おと》を残《のこ》しています。",
  },
  "scanner.audioStatusPaused": {
    en: "Paused. No sound is kept until you resume.",
    ja: "一時停止中《いちじていしちゅう》です。再開《さいかい》するまで音《おと》は残《のこ》りません。",
  },
  "scanner.audioStatusNoDevice": {
    en: "No audio output device found. The Scanner keeps looking.",
    ja: "音声《おんせい》の出力《しゅつりょく》デバイスが見《み》つかりません。スキャナーは探《さが》し続《つづ》けます。",
  },
  "scanner.audioPause": { en: "Pause", ja: "一時停止《いちじていし》" },
  "scanner.audioResume": { en: "Resume", ja: "再開《さいかい》" },
  "scanner.audioDeviceLabel": { en: "Output device to record", ja: "録音《ろくおん》する出力《しゅつりょく》デバイス" },
  "scanner.audioDeviceHint": {
    en: "The Scanner records what this device plays. Choose the one your game or video sounds through.",
    ja: "このデバイスから出《で》る音《おと》を録音《ろくおん》します。ゲームや動画《どうが》の音《おと》が出《で》るデバイスを選《えら》んでください。",
  },
  "scanner.audioDeviceDefault": { en: "Default output device", ja: "既定《きてい》の出力《しゅつりょく》デバイス" },
  "scanner.audioDeviceMissing": {
    en: "Saved device (not connected)",
    ja: "保存《ほぞん》したデバイス（接続《せつぞく》されていません）",
  },
  "scanner.pickerVoiceHeading": { en: "Voice Clip", ja: "音声《おんせい》" },
  "scanner.pickerVoiceHint": {
    en: "The shaded part is the stretch of voice that was found. Drag the handles, or focus one and use the arrow keys (Shift for bigger steps), to change it.",
    ja: "色《いろ》の付《つ》いた部分《ぶぶん》が、見《み》つかった声《こえ》の区間《くかん》です。つまみをドラッグするか、つまみを選《えら》んで矢印《やじるし》キー（Shiftで大《おお》きく移動《いどう》）を押《お》して調整《ちょうせい》します。",
  },
  "scanner.pickerWaveformLabel": { en: "The sound just before the capture", ja: "取《と》り込《こ》む直前《ちょくぜん》の音《おと》" },
  "scanner.pickerClipStart": { en: "Start of the clip", ja: "クリップの開始位置《かいしいち》" },
  "scanner.pickerClipEnd": { en: "End of the clip", ja: "クリップの終了位置《しゅうりょういち》" },
  "scanner.pickerClipLength": {
    en: "{seconds} s selected (15 s at most)",
    ja: "{seconds}秒《びょう》を選択中《せんたくちゅう》（最大《さいだい》15秒《びょう》）",
  },
  "scanner.pickerWaveformStart": { en: "{seconds} s before", ja: "{seconds}秒《びょう》前《まえ》" },
  "scanner.pickerWaveformEnd": { en: "Capture", ja: "取《と》り込《こ》み" },
  "scanner.pickerPlay": { en: "Play the clip", ja: "クリップを再生《さいせい》" },
  "scanner.pickerStop": { en: "Stop", ja: "停止《ていし》" },
  "scanner.pickerNoAudio": { en: "No audio", ja: "音声《おんせい》なし" },
  "scanner.pickerNoAudioHint": {
    en: "Save the sentence without a Voice Clip.",
    ja: "音声《おんせい》なしで保存《ほぞん》します。",
  },
  "scanner.pickerAudioPaused": {
    en: "The audio buffer is paused, so no sound was kept. Resume it from the tray icon before the next capture.",
    ja: "音声《おんせい》バッファが一時停止《いちじていし》中《ちゅう》のため、音《おと》は残《のこ》っていません。次《つぎ》の読《よ》み取《と》りの前《まえ》に、トレイのアイコンから再開《さいかい》してください。",
  },
  "scanner.pickerAudioNoDevice": {
    en: "No audio output device was found, so no sound was recorded. Check the audio device in the settings.",
    ja: "音声《おんせい》の出力《しゅつりょく》デバイスが見《み》つからないため、音《おと》を録音《ろくおん》できませんでした。設定《せってい》で音声《おんせい》デバイスを確《たし》かめてください。",
  },
  "scanner.pickerAudioEmpty": {
    en: "Nothing has been recorded yet. Sound is kept from the moment the Scanner starts.",
    ja: "まだ何《なに》も録音《ろくおん》されていません。音《おと》はスキャナーを起動《きどう》した時点《じてん》から残《のこ》ります。",
  },
  "scanner.pickerNoVoiceFound": {
    en: "No voice was found in the last {seconds} seconds. Turn off \"No audio\" and drag the handles to choose a stretch by hand.",
    ja: "直前《ちょくぜん》の{seconds}秒間《びょうかん》に声《こえ》が見《み》つかりませんでした。「音声《おんせい》なし」を外《はず》し、つまみをドラッグして区間《くかん》を選《えら》んでください。",
  },
  "scanner.pickerClipEncoding": { en: "Preparing the clip…", ja: "クリップを準備中《じゅんびちゅう》…" },
  "scanner.pickerClipFailed": {
    en: "The clip could not be prepared: {message}",
    ja: "クリップを準備《じゅんび》できませんでした：{message}",
  },
  // The picker: Target Words, Source and saving (issue #152).
  "scanner.pickerTextTooLong": {
    en: "This sentence has {count} characters, and a Mined Sentence can have at most {max}. Shorten it to pick words and save.",
    ja: "この文《ぶん》は{count}文字《もじ》あります。採集《さいしゅう》できるのは{max}文字《もじ》までです。語《ご》を選《えら》んで保存《ほぞん》するには、短《みじか》くしてください。",
  },
  "scanner.pickerWordsIdle": {
    en: "The words of the sentence appear here once it has text.",
    ja: "文《ぶん》を入力《にゅうりょく》すると、ここに語《ご》が表示《ひょうじ》されます。",
  },
  "scanner.pickerNeedWord": {
    en: "Pick at least one Target Word to save.",
    ja: "保存《ほぞん》するには、対象語《たいしょうご》を1つ以上《いじょう》選《えら》んでください。",
  },
  "scanner.pickerSourceHint": {
    en: "Starts as the window's title. Change it and the Scanner remembers it for this program.",
    ja: "最初《さいしょ》はウィンドウのタイトルです。変更《へんこう》すると、このプログラムの出典《しゅってん》として記憶《きおく》されます。",
  },
  "scanner.pickerSourceRemembered": {
    en: "Remembered for {program}. It is the Source each time you capture from this program.",
    ja: "{program}の出典《しゅってん》として記憶《きおく》しています。このプログラムから取《と》り込《こ》むたびに使《つか》います。",
  },
  "scanner.pickerSourceWillRemember": {
    en: "Saving remembers this Source for {program}.",
    ja: "保存《ほぞん》すると、この出典《しゅってん》を{program}用《よう》に記憶《きおく》します。",
  },
  "scanner.pickerSourceForget": { en: "Forget it", ja: "記憶《きおく》を消《け》す" },
  "scanner.pickerSourceForgetAria": {
    en: "Forget the Source remembered for {program}",
    ja: "{program}の出典《しゅってん》の記憶《きおく》を消《け》す",
  },
  "scanner.pickerSaveHint": {
    en: "Ctrl+Enter saves. Esc closes.",
    ja: "Ctrl+Enterで保存《ほぞん》、Escで閉《と》じます。",
  },
  "scanner.pickerSaveWaitClip": {
    en: "Waiting for the Voice Clip…",
    ja: "音声《おんせい》の準備《じゅんび》を待《ま》っています…",
  },
  "scanner.pickerSaveVoiceFailed": {
    en: "Fix the Voice Clip above, or choose \"No audio\", to save.",
    ja: "保存《ほぞん》するには、上《うえ》の音声《おんせい》を直《なお》すか、「音声《おんせい》なし」を選《えら》んでください。",
  },
  "scanner.pickerSaved": { en: "Saved: {sentence}", ja: "保存《ほぞん》しました：{sentence}" },
  "scanner.pickerMerged": { en: "Merged into: {sentence}", ja: "統合《とうごう》しました：{sentence}" },
  "scanner.pickerSaveFailed": {
    en: "The sentence could not be saved: {message}",
    ja: "文《ぶん》を保存《ほぞん》できませんでした：{message}",
  },
  "scanner.pickerSaveNeedsSetup": {
    en: "Set the server address and the Device Token in the settings, then save again.",
    ja: "設定《せってい》でサーバーのアドレスとデバイストークンを入力《にゅうりょく》してから、もう一度《いちど》保存《ほぞん》してください。",
  },
  "scanner.pickerSaveUnauthorized": {
    en: "The server did not accept the Device Token. Check it in the settings, then save again.",
    ja: "サーバーがデバイストークンを受《う》け付《つ》けませんでした。設定《せってい》で確《たし》かめてから、もう一度《いちど》保存《ほぞん》してください。",
  },
  "scanner.pickerSaveUnreachable": {
    en: "Cannot reach the server, so nothing was saved. Check the address in the settings and that the server is running, then save again.",
    ja: "サーバーに接続《せつぞく》できないため、保存《ほぞん》されていません。設定《せってい》のアドレスと、サーバーが動《うご》いているかを確《たし》かめてから、もう一度《いちど》保存《ほぞん》してください。",
  },
  "scanner.pickerDuplicateTargets": { en: "Its Target Words: {words}", ja: "対象語《たいしょうご》：{words}" },
  "scanner.pickerMergeSnapshotQuestion": {
    en: "Both have a Snapshot. Which one should the sentence keep?",
    ja: "どちらにもスクリーンショットがあります。どちらを残《のこ》しますか？",
  },
  "scanner.pickerKeepSnapshot": { en: "Keep the existing Snapshot", ja: "いまのスクリーンショットを残《のこ》す" },
  "scanner.pickerUseNewSnapshot": { en: "Use the new Snapshot", ja: "新《あたら》しいスクリーンショットにする" },
  "scanner.pickerMergeVoiceQuestion": {
    en: "Both have a Voice Clip. Which one should the sentence keep?",
    ja: "どちらにも音声《おんせい》があります。どちらを残《のこ》しますか？",
  },
  "scanner.pickerKeepVoice": { en: "Keep the existing Voice Clip", ja: "いまの音声《おんせい》を残《のこ》す" },
  "scanner.pickerUseNewVoice": { en: "Use the new Voice Clip", ja: "新《あたら》しい音声《おんせい》にする" },
  // The picker: adding Target Words to a MaruMori Study List (issue #154, ADR 0018).
  "scanner.pickerStudyListLabel": {
    en: "Add to a MaruMori Study List",
    ja: "MaruMoriの学習《がくしゅう》リストに追加《ついか》する",
  },
  "scanner.pickerStudyListChoose": { en: "Study List", ja: "学習《がくしゅう》リスト" },
  "scanner.pickerStudyListPlaceholder": { en: "Choose a list", ja: "リストを選《えら》ぶ" },
  "scanner.pickerStudyListRefresh": { en: "Refresh the lists", ja: "リストを更新《こうしん》する" },
  "scanner.pickerStudyListNone": {
    en: "You have no Study Lists on MaruMori to add to.",
    ja: "MaruMoriに追加先《ついかさき》の学習《がくしゅう》リストがありません。",
  },
  "scanner.pickerStudyListFailed": {
    en: "Couldn't load your MaruMori Study Lists",
    ja: "MaruMoriの学習《がくしゅう》リストを読《よ》み込《こ》めませんでした",
  },
  "scanner.pickerStudyListRetry": { en: "Try again", ja: "もう一度《いちど》試《ため》す" },
  "scanner.pickerStudyListAdding": {
    en: "Adding the words to {list}…",
    ja: "{list}に語《ご》を追加《ついか》しています…",
  },
  "scanner.pickerStudyListAdded": {
    en: "Added {count} word{plural} to {list}",
    ja: "{list}に{count}語《ご》{plural}を追加《ついか》しました",
  },
  "scanner.pickerStudyListProblems": {
    en: "These words are not on {list} yet. Open them on MaruMori to add them yourself:",
    ja: "次《つぎ》の語《ご》は{list}にまだ追加《ついか》されていません。MaruMoriで開《ひら》いて、自分《じぶん》で追加《ついか》してください：",
  },
  "scanner.pickerStudyListCallFailed": {
    en: "The words could not be added to {list}. Open them on MaruMori to add them yourself:",
    ja: "{list}に語《ご》を追加《ついか》できませんでした。MaruMoriで開《ひら》いて、自分《じぶん》で追加《ついか》してください：",
  },
  "scanner.pickerStudyListKeyUnreadable": {
    en: "Your MaruMori key can't be read — enter it again in Settings",
    ja: "MaruMoriのキーを読《よ》み取《と》れません。設定《せってい》で入力《にゅうりょく》し直《なお》してください",
  },
  "scanner.pickerStudyListRefused": {
    en: "MaruMori refused your key — check it in Settings",
    ja: "MaruMoriがキーを受《う》け付《つ》けませんでした。設定《せってい》で確《たし》かめてください",
  },
  "scanner.pickerStudyListKeyUnreadableAdd": {
    en: "Your MaruMori key can't be read — enter it again in Settings. The words were not added; open them on MaruMori to add them yourself:",
    ja: "MaruMoriのキーを読《よ》み取《と》れません。設定《せってい》で入力《にゅうりょく》し直《なお》してください。語《ご》は追加《ついか》されていません。MaruMoriで開《ひら》いて、自分《じぶん》で追加《ついか》してください：",
  },
  "scanner.pickerStudyListRefusedAdd": {
    en: "MaruMori refused your key — check it in Settings. The words were not added; open them on MaruMori to add them yourself:",
    ja: "MaruMoriがキーを受《う》け付《つ》けませんでした。設定《せってい》で確《たし》かめてください。語《ご》は追加《ついか》されていません。MaruMoriで開《ひら》いて、自分《じぶん》で追加《ついか》してください：",
  },
  "scanner.pickerStudyListMaybeAdded": {
    en: "may already have been added — check on MaruMori",
    ja: "すでに追加《ついか》されているかもしれません。MaruMoriで確《たし》かめてください",
  },
  "scanner.pickerStudyListEarlier": {
    en: "Previous sentence: {sentence}",
    ja: "前《まえ》の文《ぶん》：{sentence}",
  },
  "scanner.pickerStudyListEarlierAdding": {
    en: "Still adding the previous sentence's words to {list}…",
    ja: "前《まえ》の文《ぶん》の語《ご》を{list}に追加《ついか》しています…",
  },
  "scanner.pickerStudyListDismiss": { en: "Dismiss", ja: "閉《と》じる" },
  "scanner.pickerStudyListOpen": { en: "Open on MaruMori", ja: "MaruMoriで開《ひら》く" },
  "scanner.pickerStudyListOpenAria": { en: "Open {word} on MaruMori", ja: "{word}をMaruMoriで開《ひら》く" },
  "scanner.pickerStudyListOpenFailed": {
    en: "The page could not be opened.",
    ja: "ページを開《ひら》けませんでした。",
  },
} as const satisfies Record<string, { en: string; ja: string }>;

/** Every table entry key — the type-checked union `keyof typeof strings`. */
export type StringKey = keyof typeof strings;
