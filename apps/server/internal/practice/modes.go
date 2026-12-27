package practice

import (
	"context"

	"github.com/google/uuid"
)

// Session modes, matching the OpenAPI enum.
const (
	ModeFocus              = "focus"
	ModeVerbPairs          = "verb_pairs"
	ModeKanjiDetective     = "kanji_detective"
	ModeSynonymShowdown    = "synonym_showdown"
	ModeListeningDictation = "listening_dictation"
	ModeMinedRecall        = "mined_recall"
	ModeParticleSprint     = "particle_sprint"
	ModeMeanwhile          = "meanwhile"
)

// modes maps each mode to the builder of its session.
var modes = map[string]func(*Service, context.Context, uuid.UUID, int64) (string, error){
	ModeFocus:              (*Service).StartSession,
	ModeVerbPairs:          (*Service).StartVerbPairSession,
	ModeKanjiDetective:     (*Service).StartKanjiDetective,
	ModeSynonymShowdown:    (*Service).StartSynonymShowdown,
	ModeListeningDictation: (*Service).StartListeningDictation,
	ModeMinedRecall:        (*Service).StartMinedRecall,
	ModeParticleSprint:     (*Service).StartParticleSprint,
	ModeMeanwhile:          (*Service).StartMeanwhile,
}

// Start builds a session of the given mode; "" is ModeFocus.
func (s *Service) Start(ctx context.Context, userID uuid.UUID, mode string, seed int64) (string, error) {
	if mode == "" {
		mode = ModeFocus
	}
	start, ok := modes[mode]
	if !ok {
		return "", BadRequestError("unknown mode %q", mode)
	}
	return start(s, ctx, userID, seed)
}
