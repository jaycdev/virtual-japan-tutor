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
	// tier is 0 for a Known Item, 1 for one that isn't, 2 for a graduated one.
	tier    int
	mastery float64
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
// and no sentence twice, as one prompt would show the other's answer.
func selectMined(sentences []MinedSentence, scored []mastery.ScoredItem, rng *rand.Rand) []minedPick {
	known := map[mastery.ItemKey]mastery.ScoredItem{}
	for _, it := range scored {
		known[it.Item.Key] = it
	}
	var candidates []minedPick
	for i, sentence := range sentences {
		for _, target := range sentence.Targets {
			p, ok := askFor(sentence, target)
			if !ok {
				continue
			}
			p.sentence, p.tier = i, 1
			p.item = mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: strconv.FormatInt(target.EntSeq, 10)}
			if it, ok := known[p.item]; ok {
				p.tier, p.mastery = 0, it.Mastery
				if it.Graduated {
					p.tier = 2
				}
			}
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
	for _, c := range candidates {
		if len(run) == MinedRecallSize {
			break
		}
		if usedItems[c.item] || usedSentences[c.sentence] {
			continue
		}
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

	runes := []rune(sentence.Text)
	return minedPick{
		prompt: string(runes[:word.Start]) + dictationBlank + string(runes[word.End:]),
		answer: MinedAnswer{Answer: word.Surface, Accept: accept, Cue: cue, Source: source, Meaning: target.Meaning},
	}, true
}

func hasReading(target MinedTarget, reading string) bool {
	return slices.ContainsFunc(target.Readings, func(r DetectiveReading) bool { return normaliseAnswer(r.Text) == normaliseAnswer(reading) })
}

// submitMined marks a text or a give-up. The caller holds s.mu and has checked
// the exercise is open.
func (s *Service) submitMined(ctx context.Context, sess *Session, idx int, in Input) (AnswerResult, error) {
	ex := sess.Exercises[idx]
	switch {
	case in.OptionID != nil:
		return AnswerResult{}, BadRequestError("exercise %q is answered with text or giveUp", ex.ID)
	case in.GiveUp:
		return s.finish(ctx, sess, idx, Answer{Verdict: VerdictUnrecognised})
	}
	verdict, retry, err := s.markTyped(ctx, sess, idx, *in.Text, func(answer string) string {
		if matchesAny(ex.Mined.Accept, answer) {
			return VerdictCorrect
		}
		return VerdictUnrecognised
	})
	if err != nil {
		return AnswerResult{}, err
	}
	if retry {
		return AnswerResult{Verdict: verdict, Retry: true, State: sess.State}, nil
	}
	return s.finish(ctx, sess, idx, Answer{GivenText: *in.Text, Verdict: verdict, Correct: verdict == VerdictCorrect})
}
