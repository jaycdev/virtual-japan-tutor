package practice

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
)

// Meanwhile: the Learner picks which way of saying "while" fits a sentence.
const (
	// meanwhilePerPoint is how many sentences of each Grammar Point a run holds.
	meanwhilePerPoint = 3
	meanwhileOptions  = 3
)

// The curated sentences for Meanwhile (ADR 0023).
//
//go:embed meanwhile.json
var meanwhileJSON []byte

// ErrNoMeanwhile answers a start when no sentence's Grammar Point is known to
// the catalogue.
var ErrNoMeanwhile = &Error{Status: 409, Code: "meanwhile_no_items", Message: "Meanwhile needs the Grammar Catalogue, which isn't imported yet."}

// MeanwhileSentence is a sentence with an expression blanked. The first of the
// Options is the one that fills it.
type MeanwhileSentence struct {
	ID      string     `json:"id"`
	Text    string     `json:"text"`
	Options []string   `json:"options"`
	Cue     string     `json:"cue"`
	Reason  string     `json:"reason"`
	Grammar GrammarRef `json:"grammar"`
}

var loadMeanwhile = sync.OnceValues(func() ([]MeanwhileSentence, error) { return parseMeanwhile(meanwhileJSON) })

// MeanwhileSentences returns the embedded data, parsed and validated once.
// Callers must not modify it.
func MeanwhileSentences() ([]MeanwhileSentence, error) { return loadMeanwhile() }

func parseMeanwhile(data []byte) ([]MeanwhileSentence, error) {
	var sentences []MeanwhileSentence
	if err := json.Unmarshal(data, &sentences); err != nil {
		return nil, fmt.Errorf("meanwhile sentences: %w", err)
	}
	if err := validateMeanwhile(sentences); err != nil {
		return nil, fmt.Errorf("meanwhile sentences: %w", err)
	}
	return sentences, nil
}

func validateMeanwhile(sentences []MeanwhileSentence) error {
	ids := map[string]bool{}
	for _, s := range sentences {
		if ids[s.ID] {
			return fmt.Errorf("duplicate sentence id %q", s.ID)
		}
		ids[s.ID] = true
		if err := validateMeanwhileSentence(s); err != nil {
			return fmt.Errorf("sentence %q: %w", s.ID, err)
		}
	}
	return nil
}

func validateMeanwhileSentence(s MeanwhileSentence) error {
	if !hasOneBlank(s.Text) {
		return errors.New("text must have exactly one ＿＿＿ blank")
	}
	if strings.TrimSpace(s.Cue) == "" || strings.TrimSpace(s.Reason) == "" {
		return errors.New("empty cue or reason")
	}
	if len(s.Options) != meanwhileOptions {
		return fmt.Errorf("want %d options, got %d", meanwhileOptions, len(s.Options))
	}
	for i, o := range s.Options {
		if strings.TrimSpace(o) == "" {
			return errors.New("empty option")
		}
		if slices.Contains(s.Options[:i], o) {
			return fmt.Errorf("option %q listed twice", o)
		}
	}
	if g := s.Grammar; g.Level == "" || g.Pattern == "" || g.Ordinal < 1 {
		return errors.New("incomplete grammar point")
	}
	return nil
}

type meanwhilePick struct {
	sentence *MeanwhileSentence
	item     mastery.ItemKey
}

// StartMeanwhile starts a run. The same seed and data build the same run.
// Every Grammar Point is covered, so Mastery doesn't choose between them.
func (s *Service) StartMeanwhile(ctx context.Context, userID uuid.UUID, seed int64) (string, error) {
	sentences, err := MeanwhileSentences()
	if err != nil {
		return "", err
	}
	// Grammar Points in the data's order, so the seed alone decides the run.
	var refs []GrammarRef
	byRef := map[GrammarRef][]*MeanwhileSentence{}
	for i := range sentences {
		ref := sentences[i].Grammar
		if _, ok := byRef[ref]; !ok {
			refs = append(refs, ref)
		}
		byRef[ref] = append(byRef[ref], &sentences[i])
	}
	if seed == 0 {
		seed = s.opts.Now().UnixNano()
	}
	rng := rand.New(rand.NewSource(seed))

	var run []meanwhilePick
	for _, ref := range refs {
		id, found, err := s.content.GrammarPointID(ctx, ref)
		if err != nil {
			return "", err
		}
		if !found {
			continue
		}
		item := mastery.ItemKey{Kind: mastery.KindGrammar, Ref: strconv.FormatInt(id, 10)}
		group := byRef[ref]
		for _, n := range rng.Perm(len(group))[:min(meanwhilePerPoint, len(group))] {
			run = append(run, meanwhilePick{sentence: group[n], item: item})
		}
	}
	if len(run) == 0 {
		return "", ErrNoMeanwhile
	}
	spread(run, func(p meanwhilePick) string { return p.item.Ref }, rng)

	g := &generator{rng: rng}
	exercises := make([]Exercise, len(run))
	for i, p := range run {
		answer := p.sentence.Options[0]
		options, correctID := g.options(answer, p.sentence.Options[1:])
		exercises[i] = Exercise{
			ID:              "e" + strconv.Itoa(i+1),
			Kind:            ExerciseConfusable,
			Item:            p.item,
			Prompt:          p.sentence.Text,
			Instruction:     instructionConfusable,
			Options:         options,
			CorrectOptionID: correctID,
			Confusable:      &ConfusableAnswer{Cue: p.sentence.Cue, Answer: answer, Reason: p.sentence.Reason},
		}
	}
	return s.putSession(ctx, &Session{
		UserID:         userID,
		Seed:           seed,
		TargetSize:     len(exercises),
		Exercises:      exercises,
		RecordPerPoint: true,
	})
}
