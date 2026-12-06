package story

import (
	"context"
	"strings"
)

// SpeechText is the text Read Aloud sends the speech engine for one sentence (ADR 0017):
// ja as written, except that a token linked to a dictionary entry, whose surface contains
// kanji and whose spelling has more than one reading in the dictionary, is replaced by
// the token's own Reading, its linked reading in kana. The engine would otherwise pick a
// reading itself and could contradict the furigana. Everything else, kana tokens,
// unambiguous kanji, tokens that link to no entry and the text between tokens, is sent
// as written so the engine keeps its phrasing.
//
// A spelling is ambiguous when the readings of every entry that shares it (VocabHit.Alts,
// or the matched entry alone when there are none), compared in hiragana, number more than
// one. Each spelling is looked up once per call. Token offsets are rune indexes into ja;
// a token that does not fit the sentence is left as written.
func SpeechText(ctx context.Context, lookup VocabLookup, ja string, tokens []Token) (string, error) {
	runes := []rune(ja)
	ambiguous := map[string]bool{}
	var b strings.Builder
	pos := 0
	for _, t := range tokens {
		if t.Start < pos || t.End <= t.Start || t.End > len(runes) || string(runes[t.Start:t.End]) != t.Surface {
			continue
		}
		if t.EntSeq == nil || !hasKanji(t.Surface) || t.Reading == "" {
			continue
		}
		key := t.Surface + "\x00" + t.Dictionary
		amb, seen := ambiguous[key]
		if !seen {
			var err error
			if amb, err = spellingIsAmbiguous(ctx, lookup, t); err != nil {
				return "", err
			}
			ambiguous[key] = amb
		}
		if !amb {
			continue
		}
		b.WriteString(string(runes[pos:t.Start]))
		b.WriteString(t.Reading)
		pos = t.End
	}
	b.WriteString(string(runes[pos:]))
	return b.String(), nil
}

// spellingIsAmbiguous reports whether the dictionary gives t's spelling more than one
// distinct reading.
func spellingIsAmbiguous(ctx context.Context, lookup VocabLookup, t Token) (bool, error) {
	hit, ok, err := lookup.Lookup(ctx, t.Surface, t.Dictionary)
	if err != nil || !ok {
		return false, err
	}
	entries := hit.Alts
	if len(entries) == 0 {
		entries = []VocabHit{hit}
	}
	distinct := map[string]bool{}
	for _, e := range entries {
		for _, r := range e.Readings {
			if h := toHiragana(r); h != "" {
				distinct[h] = true
			}
		}
	}
	return len(distinct) > 1, nil
}
