package story

import (
	"context"
	"errors"
	"testing"
)

// Read Aloud sends the engine the sentence as written, except that a kanji
// spelling with more than one reading in the dictionary is sent as its linked
// reading in kana, so the audio never contradicts the furigana (ADR 0017).

// tok builds a stored token over ja the way the Story store hands it back:
// rune offsets into the sentence, the surface's kana Reading, linked to an entry.
func tok(ja, surface, reading string) Token {
	r := []rune(ja)
	s := []rune(surface)
	for i := 0; i+len(s) <= len(r); i++ {
		if string(r[i:i+len(s)]) == surface {
			ent := int64(1)
			return Token{Surface: surface, Start: i, End: i + len(s), Reading: reading, EntSeq: &ent}
		}
	}
	panic("token not in sentence: " + surface)
}

func hit(entSeq int64, readings ...string) VocabHit {
	return VocabHit{EntSeq: entSeq, Readings: readings}
}

// ambiguous is a spelling shared by several entries, as in refdata's Alts.
func ambiguous(readingsByEntry ...[]string) VocabHit {
	h := VocabHit{EntSeq: 1}
	for i, rs := range readingsByEntry {
		h.Alts = append(h.Alts, hit(int64(i+1), rs...))
	}
	h.Readings = readingsByEntry[0]
	return h
}

func TestSpeechTextSubstitutesAmbiguousKanjiSpellingsOnly(t *testing.T) {
	cases := []struct {
		name   string
		ja     string
		tokens []Token
		lookup fakeLookup
		want   string
	}{
		{
			name:   "an ambiguous kanji spelling is sent as its linked reading",
			ja:     "今日はいい天気です。",
			tokens: []Token{tok("今日はいい天気です。", "今日", "きょう"), tok("今日はいい天気です。", "は", "は"), tok("今日はいい天気です。", "いい", "いい"), tok("今日はいい天気です。", "天気", "てんき"), tok("今日はいい天気です。", "です", "です"), tok("今日はいい天気です。", "。", "")},
			lookup: fakeLookup{
				"今日": ambiguous([]string{"きょう"}, []string{"こんにち"}),
				"天気": hit(2, "てんき"),
			},
			want: "きょうはいい天気です。",
		},
		{
			name:   "an unambiguous spelling keeps its kanji, conjugated or not",
			ja:     "ご飯を食べた。",
			tokens: []Token{tok("ご飯を食べた。", "ご飯", "ごはん"), tok("ご飯を食べた。", "食べ", "たべ")},
			lookup: fakeLookup{"ご飯": hit(1, "ごはん"), "食べ": hit(2, "たべる")},
			want:   "ご飯を食べた。",
		},
		{
			name:   "one entry with several readings is ambiguous too",
			ja:     "明日行く。",
			tokens: []Token{tok("明日行く。", "明日", "あした"), tok("明日行く。", "行く", "いく")},
			lookup: fakeLookup{"明日": hit(1, "あした", "あす", "みょうにち"), "行く": hit(2, "いく")},
			want:   "あした行く。",
		},
		{
			name:   "a kana token is never replaced, however many readings it has",
			ja:     "ほんをよむ。",
			tokens: []Token{tok("ほんをよむ。", "ほん", "ほん")},
			lookup: fakeLookup{"ほん": ambiguous([]string{"ほん"}, []string{"ほん"})},
			want:   "ほんをよむ。",
		},
		{
			name:   "readings that differ only in kana script are one reading",
			ja:     "今日です。",
			tokens: []Token{tok("今日です。", "今日", "きょう")},
			lookup: fakeLookup{"今日": ambiguous([]string{"きょう"}, []string{"キョウ"})},
			want:   "今日です。",
		},
		{
			name:   "a kanji token that links to no entry is kept",
			ja:     "今日です。",
			tokens: []Token{tok("今日です。", "今日", "きょう")},
			lookup: fakeLookup{},
			want:   "今日です。",
		},
		{
			name:   "an unlinked token is kept as written even when its spelling is ambiguous",
			ja:     "今日です。",
			tokens: []Token{{Surface: "今日", Start: 0, End: 2, Reading: "きょう"}},
			lookup: fakeLookup{"今日": ambiguous([]string{"きょう"}, []string{"こんにち"})},
			want:   "今日です。",
		},
		{
			name:   "a token with no stored reading is kept",
			ja:     "今日です。",
			tokens: []Token{tok("今日です。", "今日", "")},
			lookup: fakeLookup{"今日": ambiguous([]string{"きょう"}, []string{"こんにち"})},
			want:   "今日です。",
		},
		{
			name:   "text between tokens is kept as written",
			ja:     "今日 は「晴れ」。",
			tokens: []Token{tok("今日 は「晴れ」。", "今日", "きょう"), tok("今日 は「晴れ」。", "晴れ", "はれ")},
			lookup: fakeLookup{"今日": ambiguous([]string{"きょう"}, []string{"こんにち"}), "晴れ": hit(2, "はれ")},
			want:   "きょう は「晴れ」。",
		},
		{
			name:   "a token with offsets outside the sentence is left alone",
			ja:     "今日",
			tokens: []Token{{Surface: "今日", Start: 5, End: 7, Reading: "きょう"}},
			lookup: fakeLookup{"今日": ambiguous([]string{"きょう"}, []string{"こんにち"})},
			want:   "今日",
		},
		{
			name:   "a sentence with no tokens is sent as written",
			ja:     "今日です。",
			lookup: fakeLookup{},
			want:   "今日です。",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := SpeechText(context.Background(), tc.lookup, tc.ja, tc.tokens)
			if err != nil || got != tc.want {
				t.Fatalf("SpeechText = %q, %v; want %q", got, err, tc.want)
			}
		})
	}
}

func TestSpeechTextLooksUpEachSpellingOnce(t *testing.T) {
	ja := "今日も今日だ。"
	ent := int64(1)
	counting := &countingLookup{inner: fakeLookup{"今日": ambiguous([]string{"きょう"}, []string{"こんにち"})}}
	tokens := []Token{{Surface: "今日", Start: 0, End: 2, Reading: "きょう", EntSeq: &ent}, {Surface: "今日", Start: 3, End: 5, Reading: "きょう", EntSeq: &ent}}
	got, err := SpeechText(context.Background(), counting, ja, tokens)
	if err != nil || got != "きょうもきょうだ。" {
		t.Fatalf("SpeechText = %q, %v", got, err)
	}
	if counting.counts["今日"] != 1 {
		t.Fatalf("今日 looked up %d times, want 1", counting.counts["今日"])
	}
}

type failingLookup struct{}

func (failingLookup) Lookup(context.Context, string, string) (VocabHit, bool, error) {
	return VocabHit{}, false, errors.New("db down")
}

func TestSpeechTextReportsALookupFailure(t *testing.T) {
	ent := int64(1)
	_, err := SpeechText(context.Background(), failingLookup{}, "今日", []Token{{Surface: "今日", Start: 0, End: 2, Reading: "きょう", EntSeq: &ent}})
	if err == nil {
		t.Fatal("want the lookup error, got nil")
	}
}
