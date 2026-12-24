package practice

import (
	"context"
	"math/rand"
	"slices"
	"sort"
	"strconv"
	"strings"
	"unicode"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
)

// Kanji Detective: the Learner types the reading, then picks the meaning, of
// N3 words they don't know yet made only of kanji they do know (issue #161).
const (
	// KanjiDetectiveSize is how many words a run holds.
	KanjiDetectiveSize = 10

	instructionReading = "Type the reading."
	InstructionMeaning = "Pick the meaning."
)

// Steps of a kanji_word Exercise, matching the OpenAPI enum.
const (
	StepReading = "reading"
	StepMeaning = "meaning"
)

// ErrNoKanjiWords answers a Kanji Detective start when no word qualifies.
var ErrNoKanjiWords = &Error{Status: 409, Code: "kanji_detective_no_items", Message: "No N3 words are made only of kanji you know yet."}

// excludedFormTags are JMdict's outdated, irregular and search-only tags on
// kanji forms and readings.
var excludedFormTags = []string{"ok", "oK", "ik", "iK", "io", "sk", "sK"}

// DetectiveWord is an N3 dictionary entry as a Kanji Detective reads it.
type DetectiveWord struct {
	EntSeq      int64
	Written     string // first kanji form; "" when it has none
	WrittenInfo []string
	Common      bool
	Readings    []DetectiveReading
	Glosses     []string // of every sense, in dictionary order
}

// DetectiveReading is one JMdict reading of an entry.
type DetectiveReading struct {
	Text       string   `json:"text"`
	NoKanji    bool     `json:"noKanji"`
	RestrictTo []string `json:"restrictTo"`
	Info       []string `json:"info"`
}

// DetectiveAnswer is what a kanji_word Exercise is marked against; server-side
// until revealed. Accept[0] is the reading shown.
type DetectiveAnswer struct {
	Accept  []string
	Meaning string
}

// ReadingStep is how a kanji_word's reading step was settled.
type ReadingStep struct {
	Done    bool
	Correct bool
}

// StartKanjiDetective starts a run. The same seed and data build the same run.
func (s *Service) StartKanjiDetective(ctx context.Context, userID uuid.UUID, seed int64) (string, error) {
	words, err := s.content.N3Words(ctx)
	if err != nil {
		return "", err
	}
	beginner, err := s.content.BeginnerKanji(ctx)
	if err != nil {
		return "", err
	}
	scored, err := s.focus.Score(ctx, userID)
	if err != nil {
		return "", err
	}
	if seed == 0 {
		seed = s.opts.Now().UnixNano()
	}
	exercises := detectiveRun(words, beginner, scored, rand.New(rand.NewSource(seed)))
	if len(exercises) == 0 {
		return "", ErrNoKanjiWords
	}
	return s.putSession(ctx, &Session{
		UserID:     userID,
		Seed:       seed,
		TargetSize: len(exercises),
		Exercises:  exercises,
	})
}

// detectiveRun picks up to KanjiDetectiveSize words: those of Known kanji
// first, then those that need N5/N4 kanji too, common words first in each.
func detectiveRun(words []DetectiveWord, beginner []string, scored []mastery.ScoredItem, rng *rand.Rand) []Exercise {
	known, knownWords := map[rune]bool{}, map[string]bool{}
	for _, it := range scored {
		switch it.Item.Key.Kind {
		case mastery.KindKanji:
			if r := []rune(it.Item.Key.Ref); len(r) == 1 {
				known[r[0]] = true
			}
		case mastery.KindVocabulary:
			knownWords[it.Item.Key.Ref] = true
		}
	}
	easy := map[rune]bool{}
	for _, literal := range beginner {
		for _, r := range literal {
			easy[r] = true
		}
	}

	type candidate struct {
		word    DetectiveWord
		filling bool
	}
	var candidates []candidate
	for _, w := range words {
		if knownWords[strconv.FormatInt(w.EntSeq, 10)] || hasExcludedTag(w.WrittenInfo) {
			continue
		}
		switch {
		case madeOf(w.Written, func(r rune) bool { return known[r] }):
			candidates = append(candidates, candidate{word: w})
		case madeOf(w.Written, func(r rune) bool { return known[r] || easy[r] }):
			candidates = append(candidates, candidate{word: w, filling: true})
		}
	}
	rng.Shuffle(len(candidates), func(i, j int) { candidates[i], candidates[j] = candidates[j], candidates[i] })
	sort.SliceStable(candidates, func(i, j int) bool {
		a, b := candidates[i], candidates[j]
		if a.filling != b.filling {
			return b.filling
		}
		return a.word.Common && !b.word.Common
	})

	g := &generator{rng: rng}
	var run []Exercise
	used := map[string]bool{}
	for _, c := range candidates {
		if len(run) == KanjiDetectiveSize {
			break
		}
		w := c.word
		accept := readingsOf(w)
		if used[w.Written] || len(accept) == 0 || len(w.Glosses) == 0 {
			continue
		}
		distractors := otherGlosses(w, words, rng)
		if len(distractors) < OptionsPerExercise-1 {
			continue
		}
		used[w.Written] = true
		options, correctID := g.options(w.Glosses[0], distractors)
		run = append(run, Exercise{
			Kind:            ExerciseKanjiWord,
			Item:            mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: strconv.FormatInt(w.EntSeq, 10)},
			Prompt:          w.Written,
			Instruction:     instructionReading,
			Options:         options,
			CorrectOptionID: correctID,
			Detective:       &DetectiveAnswer{Accept: accept, Meaning: w.Glosses[0]},
		})
	}
	rng.Shuffle(len(run), func(i, j int) { run[i], run[j] = run[j], run[i] })
	for i := range run {
		run[i].ID = "e" + strconv.Itoa(i+1)
	}
	return run
}

// madeOf reports whether written is 2 to 4 kanji that are all allowed. 々
// stands for the kanji before it.
func madeOf(written string, allowed func(rune) bool) bool {
	runes := []rune(written)
	if len(runes) < 2 || len(runes) > 4 {
		return false
	}
	var previous rune
	for _, r := range runes {
		if r == '々' {
			r = previous
		}
		if !unicode.Is(unicode.Han, r) || !allowed(r) {
			return false
		}
		previous = r
	}
	return true
}

func hasExcludedTag(info []string) bool {
	return slices.ContainsFunc(info, func(tag string) bool { return slices.Contains(excludedFormTags, tag) })
}

// readingsOf lists the readings that apply to the word's shown form.
func readingsOf(w DetectiveWord) []string {
	var out []string
	for _, r := range w.Readings {
		if r.NoKanji || hasExcludedTag(r.Info) || (len(r.RestrictTo) > 0 && !slices.Contains(r.RestrictTo, w.Written)) {
			continue
		}
		out = append(out, r.Text)
	}
	return out
}

// otherGlosses draws first glosses of other N3 words, none equal to any gloss
// of the word itself.
func otherGlosses(word DetectiveWord, words []DetectiveWord, rng *rand.Rand) []string {
	taken := map[string]bool{}
	for _, g := range word.Glosses {
		taken[strings.ToLower(g)] = true
	}
	var out []string
	for _, i := range rng.Perm(len(words)) {
		other := words[i]
		if other.EntSeq == word.EntSeq || len(other.Glosses) == 0 || taken[strings.ToLower(other.Glosses[0])] {
			continue
		}
		taken[strings.ToLower(other.Glosses[0])] = true
		out = append(out, other.Glosses[0])
		if len(out) == OptionsPerExercise-1 {
			break
		}
	}
	return out
}

// submitKanjiWord marks one step: the typed reading, then the picked meaning.
// The Exercise is correct only if both are. The caller holds s.mu and has
// checked the exercise is open.
func (s *Service) submitKanjiWord(ctx context.Context, sess *Session, idx int, in Input) (AnswerResult, error) {
	ex := sess.Exercises[idx]
	step := sess.ReadingSteps[idx]
	if step.Done {
		if in.OptionID == nil {
			return AnswerResult{}, BadRequestError("exercise %q is waiting for the meaning: send an optionId", ex.ID)
		}
		if !hasOption(ex, *in.OptionID) {
			return AnswerResult{}, BadRequestError("no option %q for exercise %q", *in.OptionID, ex.ID)
		}
		return s.finish(ctx, sess, idx, Answer{OptionID: *in.OptionID, Correct: step.Correct && *in.OptionID == ex.CorrectOptionID})
	}

	switch {
	case in.OptionID != nil:
		return AnswerResult{}, BadRequestError("exercise %q is waiting for the reading: send text or giveUp", ex.ID)
	case in.GiveUp:
		return s.finish(ctx, sess, idx, Answer{Verdict: VerdictUnrecognised})
	}
	verdict, retry, err := s.markTyped(ctx, sess, idx, *in.Text, func(answer string) string {
		if matchesAny(ex.Detective.Accept, answer) {
			return VerdictCorrect
		}
		return VerdictUnrecognised
	})
	if err != nil {
		return AnswerResult{}, err
	}
	if retry {
		return AnswerResult{Verdict: verdict, Retry: true, Step: StepReading, State: sess.State}, nil
	}
	right := verdict == VerdictCorrect
	sess.ReadingSteps[idx] = ReadingStep{Done: true, Correct: right}
	if err := s.sessions.Put(ctx, sess); err != nil {
		return AnswerResult{}, err
	}
	return AnswerResult{Correct: right, Verdict: verdict, Step: StepMeaning, State: sess.State}, nil
}
