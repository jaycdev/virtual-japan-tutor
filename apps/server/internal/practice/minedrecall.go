package practice

import (
	"context"
	"math/rand"
	"slices"
	"sort"
	"strconv"
	"strings"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/wholeword"
)

// Mined Sentence Recall: the Learner types the Target Word missing from one of
// their own Mined Sentences (issue #164).
const (
	// MinedRecallSize is how many words a run asks for.
	MinedRecallSize = 10

	instructionMined = "Type the missing word."
)

// ErrNoMined answers a start when no Target Word can be asked for.
var ErrNoMined = &Error{Status: 409, Code: "mined_recall_no_items", Message: "Mined Sentence Recall needs a Mined Sentence with a word it can blank. Mine a sentence, then try again."}

// MinedSentence is one of the Learner's Mined Sentences.
type MinedSentence struct {
	Text        string
	Translation string // "" when there is none
	Source      string // "" when there is none
	Targets     []MinedTarget
}

// MinedTarget is a Target Word with its dictionary entry.
type MinedTarget struct {
	EntSeq   int64
	Spelling string   // the picked token, as written when mined
	Forms    []string // every written form and reading of the entry
	Readings []DetectiveReading
	Meaning  string // the first gloss
}

// MinedAnswer is what a mined_word Exercise is marked against. Only Cue and
// Source are sent before it is finished.
type MinedAnswer struct {
	Answer  string // the word as written in the sentence
	Accept  []string
	Cue     string
	Source  string
	Meaning string
}

type minedPick struct {
	sentence int // index into the Learner's sentences
	item     mastery.ItemKey
	prompt   string
	answer   MinedAnswer
	tier     int // see ranker
	mastery  float64
}

// StartMinedRecall starts a run. The same seed and data build the same run.
func (s *Service) StartMinedRecall(ctx context.Context, userID uuid.UUID, seed int64) (string, error) {
	sentences, err := s.content.MinedSentences(ctx, userID)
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
	run := selectMined(sentences, scored, rand.New(rand.NewSource(seed)))
	if len(run) == 0 {
		return "", ErrNoMined
	}

	exercises := make([]Exercise, len(run))
	for i, p := range run {
		exercises[i] = Exercise{
			ID:          "e" + strconv.Itoa(i+1),
			Kind:        ExerciseMinedWord,
			Item:        p.item,
			Prompt:      p.prompt,
			Instruction: instructionMined,
			Mined:       &p.answer,
		}
	}
	return s.putSession(ctx, &Session{
		UserID:     userID,
		Seed:       seed,
		TargetSize: len(exercises),
		Exercises:  exercises,
	})
}

// selectMined picks up to MinedRecallSize words, the weakest first: no Item
// and no sentence twice, and none whose prompt shows another's answer or whose
// answer another's prompt shows.
func selectMined(sentences []MinedSentence, scored []mastery.ScoredItem, rng *rand.Rand) []minedPick {
	rank := ranker(scored)
	var candidates []minedPick
	for i, sentence := range sentences {
		for _, target := range sentence.Targets {
			p, ok := askFor(sentence, target)
			if !ok {
				continue
			}
			p.sentence = i
			p.item = mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: strconv.FormatInt(target.EntSeq, 10)}
			p.tier, p.mastery = rank(p.item)
			candidates = append(candidates, p)
		}
	}
	// Shuffle before the stable sort, so ties are broken by the seed.
	rng.Shuffle(len(candidates), func(i, j int) { candidates[i], candidates[j] = candidates[j], candidates[i] })
	sort.SliceStable(candidates, func(i, j int) bool {
		a, b := candidates[i], candidates[j]
		if a.tier != b.tier {
			return a.tier < b.tier
		}
		return a.mastery < b.mastery
	})

	usedItems, usedSentences := map[mastery.ItemKey]bool{}, map[int]bool{}
	var run []minedPick
	var picked []blanked
	for _, c := range candidates {
		if len(run) == MinedRecallSize {
			break
		}
		next := blanked{c.prompt, c.answer.Answer}
		if usedItems[c.item] || usedSentences[c.sentence] || givesAway(picked, next) {
			continue
		}
		picked = append(picked, next)
		usedItems[c.item], usedSentences[c.sentence] = true, true
		run = append(run, c)
	}
	return run
}

// askFor builds the question for one Target Word; ok is false when the word
// can't be blanked whole, or every cue would give it away.
func askFor(sentence MinedSentence, target MinedTarget) (minedPick, bool) {
	word, ok := wholeword.Find(sentence.Text, target.Spelling)
	if !ok {
		return minedPick{}, false
	}
	accept := []string{word.Surface}
	switch {
	case slices.Contains(target.Forms, word.Surface):
		// A dictionary form is read as the entry says.
		accept = append(accept, readingsOf(DetectiveWord{Written: word.Surface, Readings: target.Readings})...)
	case word.Reading != "" && slices.Contains(target.Forms, word.Base) && hasReading(target, word.BaseReading):
		// Inflected: the analyser's reading, if it read this entry's word.
		accept = append(accept, normaliseAnswer(word.Reading))
	}
	accept = slices.Compact(accept)

	gives := func(text string) bool {
		text = normaliseAnswer(text)
		return slices.ContainsFunc(accept, func(a string) bool { return strings.Contains(text, normaliseAnswer(a)) })
	}
	cue := sentence.Translation
	if cue == "" || gives(cue) {
		cue = target.Meaning
	}
	if cue == "" || gives(cue) {
		return minedPick{}, false
	}
	source := sentence.Source
	if gives(source) {
		source = ""
	}

	return minedPick{
		prompt: blankOut(sentence.Text, word.Start, word.End),
		answer: MinedAnswer{Answer: word.Surface, Accept: accept, Cue: cue, Source: source, Meaning: target.Meaning},
	}, true
}

func hasReading(target MinedTarget, reading string) bool {
	return slices.ContainsFunc(target.Readings, func(r DetectiveReading) bool { return normaliseAnswer(r.Text) == normaliseAnswer(reading) })
}
