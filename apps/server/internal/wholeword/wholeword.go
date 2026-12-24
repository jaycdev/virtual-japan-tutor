// Package wholeword finds a word in a Japanese sentence together with its
// conjugation, from kagome's morphemes. No AI Provider is involved.
package wholeword

import (
	"slices"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/ikawaha/kagome-dict/ipa"
	"github.com/ikawaha/kagome/v2/tokenizer"
)

var analyser = sync.OnceValues(func() (*tokenizer.Tokenizer, error) {
	return tokenizer.New(ipa.Dict(), tokenizer.OmitBosEos())
})

var mu sync.Mutex // kagome tokenisers are not goroutine-safe

func tokenise(s string) ([]tokenizer.Token, error) {
	t, err := analyser()
	if err != nil {
		return nil, err
	}
	mu.Lock()
	defer mu.Unlock()
	return t.Tokenize(s), nil
}

func pos(t tokenizer.Token, i int) string {
	if p := t.POS(); i < len(p) {
		return p[i]
	}
	return ""
}

// Word is a whole word of a sentence: the token the Learner picked and the
// inflections that belong to it.
type Word struct {
	Surface    string
	Start, End int // rune offsets
	// Reading is kagome's reading of Surface, in katakana; "" when unknown.
	Reading string
	// Base is the dictionary form kagome gives the picked token, and
	// BaseReading its reading. Both are "" when unknown.
	Base, BaseReading string
}

// Find finds the word spelled spelling in text and extends it over its
// conjugation, so 行っ of 行って is 行って. ok is false when spelling does not
// stand exactly once as whole tokens, or when where the word ends can't be
// told, as in 食べすぎた.
func Find(text, spelling string) (Word, bool) {
	at := strings.Index(text, spelling)
	if spelling == "" || at < 0 || at != strings.LastIndex(text, spelling) {
		return Word{}, false
	}
	toks, err := tokenise(text)
	if err != nil {
		return Word{}, false
	}
	start := utf8.RuneCountInString(text[:at])
	end := start + utf8.RuneCountInString(spelling)
	first := slices.IndexFunc(toks, func(t tokenizer.Token) bool { return t.Start == start })
	picked := slices.IndexFunc(toks, func(t tokenizer.Token) bool { return t.End == end })
	if first < 0 || picked < first {
		return Word{}, false
	}
	last := picked
	for last+1 < len(toks) && attaches(toks[last], toks[last+1]) {
		last++
	}
	var next *tokenizer.Token
	if last+1 < len(toks) {
		next = &toks[last+1]
	}
	if !endsWord(toks[last], next) {
		return Word{}, false
	}

	w := Word{
		Surface: string([]rune(text)[start:toks[last].End]),
		Start:   start,
		End:     toks[last].End,
		Reading: readingOf(toks[first : last+1]),
	}
	if first == picked {
		if base, ok := toks[picked].BaseForm(); ok {
			if bt, err := tokenise(base); err == nil {
				w.Base, w.BaseReading = base, readingOf(bt)
			}
		}
	}
	return w, true
}

// readingOf joins the tokens' readings; "" when any has none.
func readingOf(toks []tokenizer.Token) string {
	var b strings.Builder
	for _, t := range toks {
		r, ok := t.Reading()
		if !ok {
			return ""
		}
		b.WriteString(r)
	}
	return b.String()
}

func formOf(t tokenizer.Token) string {
	f, _ := t.InflectionalForm()
	return f
}

func inflects(t tokenizer.Token) bool {
	switch pos(t, 0) {
	case "動詞", "形容詞", "助動詞":
		return true
	}
	return false
}

// contractions are the helper verbs that have swallowed a て or で (行ってる,
// 行っちゃう), so the word before them cannot stand alone.
var contractions = []string{"てる", "でる", "ちゃう", "じゃう", "ちまう", "じまう", "とく", "どく", "とる", "どる"}

// attaches reports whether next is part of the word prev belongs to.
func attaches(prev, next tokenizer.Token) bool {
	if !inflects(prev) {
		return false
	}
	base, _ := next.BaseForm()
	// 行きません + でした.
	if before, _ := prev.BaseForm(); before == "ん" && next.Surface == "でし" {
		return true
	}
	if formOf(prev) == "基本形" {
		return false
	}
	switch pos(next, 0) {
	case "助動詞":
		return true
	case "助詞":
		switch pos(next, 1) {
		case "接続助詞":
			return slices.Contains([]string{"て", "で", "ば", "ちゃ", "じゃ"}, next.Surface)
		case "並立助詞":
			return next.Surface == "たり" || next.Surface == "だり"
		}
	case "動詞":
		return pos(next, 1) == "接尾" || pos(next, 1) == "非自立" && slices.Contains(contractions, base)
	}
	return false
}

// endsWord reports whether a word can end with last, given what follows.
func endsWord(last tokenizer.Token, next *tokenizer.Token) bool {
	if !inflects(last) {
		// ちゃ before a verb is the front half of ちゃう.
		cut := (last.Surface == "ちゃ" || last.Surface == "じゃ") && pos(last, 1) == "接続助詞"
		return !cut || next == nil || pos(*next, 0) != "動詞"
	}
	form := formOf(last)
	switch {
	case form == "基本形" || strings.HasPrefix(form, "命令") || strings.HasPrefix(form, "体言接続") && form != "体言接続特殊":
		return true
	case pos(last, 0) == "助動詞":
		return !strings.HasPrefix(form, "未然") && form != "連用タ接続" && form != "ガル接続"
	case pos(last, 0) == "形容詞":
		return form == "連用テ接続" // 早く
	case strings.HasPrefix(form, "仮定縮約"):
		return true
	case form == "連用形":
		// 見に行く and 読み、 end here; 食べすぎ and 降りそう do not.
		return next == nil || pos(*next, 0) == "助詞" || pos(*next, 0) == "記号"
	}
	return false
}
