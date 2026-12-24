package practice

import (
	"context"
	"math/rand"
	"sort"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
)

// Listening Dictation: the Learner hears a Story sentence and types the word
// missing from its text (issue #163).
const (
	// DictationSize is how many sentences a run holds.
	DictationSize = 10
	// dictationPerStory is how many sentences one Story gives, unless that
	// leaves the run short.
	dictationPerStory = 3
	minDictationRunes = 8
	maxDictationRunes = 60

	dictationBlank       = "＿＿＿"
	instructionDictation = "Type the missing word."
)

var (
	// ErrNoDictation answers a start when no sentence qualifies.
	ErrNoDictation = &Error{Status: 409, Code: "listening_dictation_no_items", Message: "Listening Dictation needs a Story you have read. Read one and mark it Read, then try again."}
	// ErrNoSpeech answers a start while no AI Provider is assigned to speech.
	// The code is the Read Aloud routes' own.
	ErrNoSpeech = &Error{Status: 409, Code: "speech_not_assigned", Message: "No AI provider is assigned to speech; choose one in Settings to use Listening Dictation."}
)

// DictationSentence is a sentence of a Story the Learner has opened.
type DictationSentence struct {
	StoryID uuid.UUID
	Index   int // position in the Story, as the sentence audio route takes it
	JA      string
	EN      string
	Words   []DictationWord // the tokens linked to the dictionary, in order
}

// DictationWord is one linked token. Start and End are rune offsets into the
// sentence. Particles and auxiliaries are never linked, so none is one.
type DictationWord struct {
	Surface string
	// Dictionary is the stored dictionary form: for a linked token, its
	// entry's headword, which may spell the word another way.
	Dictionary string
	// EntryForm says the surface is one of that entry's written forms or
	// readings.
	EntryForm bool
	Reading   string
	Start     int
	End       int
	EntSeq    int64
}

// DictationAnswer is what a dictation Exercise is marked against. Only the
// Story and sentence are sent before it is finished.
type DictationAnswer struct {
	StoryID       string
	SentenceIndex int
	Answer        string // the word as written
	Reading       string
	Translation   string
}

type dictationPick struct {
	sentence DictationSentence
	word     DictationWord
	item     mastery.ItemKey
	mastery  float64
}

// StartListeningDictation starts a run. The same seed and data build the same
// run.
func (s *Service) StartListeningDictation(ctx context.Context, userID uuid.UUID, seed int64) (string, error) {
	assigned := false
	if s.opts.SpeechAssigned != nil {
		var err error
		if assigned, err = s.opts.SpeechAssigned(ctx, userID); err != nil {
			return "", err
		}
	}
	if !assigned {
		return "", ErrNoSpeech
	}
	sentences, err := s.content.DictationSentences(ctx, userID)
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
	run := selectDictation(sentences, scored, rand.New(rand.NewSource(seed)))
	if len(run) == 0 {
		return "", ErrNoDictation
	}

	exercises := make([]Exercise, len(run))
	for i, p := range run {
		runes := []rune(p.sentence.JA)
		exercises[i] = Exercise{
			ID:          "e" + strconv.Itoa(i+1),
			Kind:        ExerciseDictation,
			Item:        p.item,
			Prompt:      string(runes[:p.word.Start]) + dictationBlank + string(runes[p.word.End:]),
			Instruction: instructionDictation,
			Dictation: &DictationAnswer{
				StoryID:       p.sentence.StoryID.String(),
				SentenceIndex: p.sentence.Index,
				Answer:        p.word.Surface,
				Reading:       p.word.Reading,
				Translation:   p.sentence.EN,
			},
		}
	}
	return s.putSession(ctx, &Session{
		UserID:     userID,
		Seed:       seed,
		TargetSize: len(exercises),
		Exercises:  exercises,
	})
}

// selectDictation picks up to DictationSize sentences, the weakest words first:
// no Item and no sentence twice.
func selectDictation(sentences []DictationSentence, scored []mastery.ScoredItem, rng *rand.Rand) []dictationPick {
	known := map[mastery.ItemKey]float64{}
	for _, it := range scored {
		known[it.Item.Key] = it.Mastery
	}
	var candidates []dictationPick
	for _, sentence := range sentences {
		runes := []rune(sentence.JA)
		if n := utf8.RuneCountInString(sentence.JA); n < minDictationRunes || n > maxDictationRunes {
			continue
		}
		for _, w := range sentence.Words {
			key := mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: strconv.FormatInt(w.EntSeq, 10)}
			score, ok := known[key]
			if !ok || w.Start < 0 || w.End <= w.Start || w.End > len(runes) || string(runes[w.Start:w.End]) != w.Surface {
				continue
			}
			if !uninflected(w) || shortKana(w.Surface) {
				continue
			}
			if strings.Index(sentence.JA, w.Surface) != strings.LastIndex(sentence.JA, w.Surface) {
				continue // the word would still be readable elsewhere
			}
			candidates = append(candidates, dictationPick{sentence: sentence, word: w, item: key, mastery: score})
		}
	}
	// Shuffle before the stable sort, so ties are broken by the seed.
	rng.Shuffle(len(candidates), func(i, j int) { candidates[i], candidates[j] = candidates[j], candidates[i] })
	sort.SliceStable(candidates, func(i, j int) bool { return candidates[i].mastery < candidates[j].mastery })

	type place struct {
		story uuid.UUID
		index int
	}
	usedItems, usedSentences := map[mastery.ItemKey]bool{}, map[place]bool{}
	perStory := map[uuid.UUID]int{}
	var run []dictationPick
	// The second pass lifts the per-Story limit for a run still short.
	for _, limit := range []int{dictationPerStory, DictationSize} {
		for _, c := range candidates {
			at := place{c.sentence.StoryID, c.sentence.Index}
			if len(run) == DictationSize {
				break
			}
			if usedItems[c.item] || usedSentences[at] || perStory[at.story] >= limit {
				continue
			}
			usedItems[c.item], usedSentences[at] = true, true
			perStory[at.story]++
			run = append(run, c)
		}
	}
	return run
}

// uninflected reports whether the word is written as the dictionary has it, so
// that 行っ of 行って is never asked for.
func uninflected(w DictationWord) bool {
	return w.Dictionary != "" && (w.Dictionary == w.Surface || w.EntryForm)
}

// shortKana reports one or two kana, mostly helper words such as いる or こと.
func shortKana(s string) bool {
	return utf8.RuneCountInString(s) <= 2 && strings.IndexFunc(s, func(r rune) bool {
		return !unicode.In(r, unicode.Hiragana, unicode.Katakana) && r != 'ー'
	}) < 0
}

// submitDictation marks a text, a give-up or a skip. The caller holds s.mu and
// has checked the exercise is open.
func (s *Service) submitDictation(ctx context.Context, sess *Session, idx int, in Input) (AnswerResult, error) {
	ex := sess.Exercises[idx]
	switch {
	case in.OptionID != nil:
		return AnswerResult{}, BadRequestError("exercise %q is answered with text, giveUp or skip", ex.ID)
	case in.Skip:
		return s.finish(ctx, sess, idx, Answer{Skipped: true})
	case in.GiveUp:
		return s.finish(ctx, sess, idx, Answer{Verdict: VerdictUnrecognised})
	}
	verdict, retry, err := s.markTyped(ctx, sess, idx, *in.Text, func(answer string) string {
		if matchesAny([]string{ex.Dictation.Answer, ex.Dictation.Reading}, answer) {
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
