package httpapi

import (
	"context"
	"errors"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

// WithPractice enables the /practice/sessions routes (issue #9: Practice
// Sessions drawn from the Focus Set, recording into the Practice Record).
func WithPractice(svc *practice.Service) Option { return func(s *server) { s.practice = svc } }

// practice.Error carries an HTTP status; each handler maps it to its
// operation's declared error responses. A non-*practice.Error is a genuine
// server fault: return it so the strict handler answers 500.
func asPracticeError(err error) (*practice.Error, bool) {
	var pErr *practice.Error
	if errors.As(err, &pErr) {
		return pErr, true
	}
	return nil, false
}

func (s *server) practiceService() (*practice.Service, error) {
	if s.practice == nil {
		return nil, errors.New("practice service is not configured")
	}
	return s.practice, nil
}

func (s *server) StartPracticeSession(ctx context.Context, request api.StartPracticeSessionRequestObject) (api.StartPracticeSessionResponseObject, error) {
	svc, err := s.practiceService()
	if err != nil {
		return nil, err
	}
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return nil, auth.ErrUnauthenticated // unreachable behind requireSession; fail closed
	}
	seed, mode := int64(0), ""
	if request.Body != nil {
		if request.Body.Seed != nil {
			seed = *request.Body.Seed
		}
		if request.Body.Mode != nil {
			mode = string(*request.Body.Mode)
		}
	}
	sessionID, err := svc.Start(ctx, id.ID, mode, seed)
	if err != nil {
		if pErr, is := asPracticeError(err); is {
			switch pErr.Status {
			case 400:
				return api.StartPracticeSession400JSONResponse{Code: pErr.Code, Message: pErr.Message}, nil
			case 409:
				return api.StartPracticeSession409JSONResponse{Code: pErr.Code, Message: pErr.Message}, nil
			}
		}
		return nil, err
	}
	sess, err := svc.GetSession(ctx, id.ID, sessionID)
	if err != nil {
		return nil, err
	}
	return api.StartPracticeSession200JSONResponse(practiceSessionView(sess)), nil
}

func (s *server) GetPracticeSession(ctx context.Context, request api.GetPracticeSessionRequestObject) (api.GetPracticeSessionResponseObject, error) {
	svc, err := s.practiceService()
	if err != nil {
		return nil, err
	}
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return nil, auth.ErrUnauthenticated
	}
	sess, err := svc.GetSession(ctx, id.ID, string(request.SessionId))
	if err != nil {
		if pErr, is := asPracticeError(err); is && pErr.Status == 404 {
			return api.GetPracticeSession404JSONResponse{NotFoundJSONResponse: notFound(pErr.Message)}, nil
		}
		return nil, err
	}
	return api.GetPracticeSession200JSONResponse(practiceSessionView(sess)), nil
}

func (s *server) AnswerPracticeExercise(ctx context.Context, request api.AnswerPracticeExerciseRequestObject) (api.AnswerPracticeExerciseResponseObject, error) {
	svc, err := s.practiceService()
	if err != nil {
		return nil, err
	}
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return nil, auth.ErrUnauthenticated
	}
	if request.Body == nil {
		return api.AnswerPracticeExercise400JSONResponse{Code: "bad_request", Message: "exerciseId and an answer are required"}, nil
	}
	out, err := svc.Submit(ctx, id.ID, string(request.SessionId), request.Body.ExerciseId, practice.Input{
		OptionID: request.Body.OptionId,
		Text:     request.Body.Text,
		GiveUp:   request.Body.GiveUp != nil && *request.Body.GiveUp,
		Skip:     request.Body.Skip != nil && *request.Body.Skip,
	})
	if err != nil {
		if pErr, is := asPracticeError(err); is {
			switch pErr.Status {
			case 400:
				return api.AnswerPracticeExercise400JSONResponse{Code: pErr.Code, Message: pErr.Message}, nil
			case 404:
				return api.AnswerPracticeExercise404JSONResponse{NotFoundJSONResponse: notFound(pErr.Message)}, nil
			case 409:
				return api.AnswerPracticeExercise409JSONResponse{Code: pErr.Code, Message: pErr.Message}, nil
			}
		}
		return nil, err
	}
	res := api.AnswerPracticeExercise200JSONResponse{
		Correct: out.Correct,
		State:   api.PracticeState(out.State),
	}
	if out.Verdict != "" { // typed
		verdict := api.PracticeVerdict(out.Verdict)
		res.Verdict, res.Retry = &verdict, &out.Retry
	}
	if out.CorrectOptionID != "" {
		res.CorrectOptionId = &out.CorrectOptionID
	}
	if out.Step != "" { // kanji_word, still open
		step := api.PracticeStep(out.Step)
		res.Step = &step
	}
	return res, nil
}

// practiceSessionView maps the stored session to the API view. Once an
// exercise has been answered the Learner's answer and the right one are
// revealed, so a resumed session shows the same feedback; nothing is revealed
// before.
func practiceSessionView(sess *practice.Session) api.PracticeSession {
	view := api.PracticeSession{
		Id:         sess.ID,
		State:      api.PracticeState(sess.State),
		Skipped:    sess.Skipped,
		TargetSize: &sess.TargetSize,
		Exercises:  make([]api.PracticeExercise, 0, len(sess.Exercises)),
	}
	for i, e := range sess.Exercises {
		ex := api.PracticeExercise{
			Id:          e.ID,
			Kind:        api.PracticeExerciseKind(e.Kind),
			ItemKind:    api.ItemKind(e.Item.Kind),
			ItemRef:     e.Item.Ref,
			Prompt:      e.Prompt,
			Instruction: &e.Instruction,
		}
		if sess.Done[i] {
			ex.Answered = true
			correct := sess.Answers[i].Correct
			ex.Correct = &correct
		}
		switch e.Kind {
		case practice.ExerciseVerbPair:
			sceneView(&ex, e, sess.Attempts[i], sess.Done[i], sess.Answers[i])
		case practice.ExerciseKanjiWord:
			kanjiWordView(&ex, e, sess.ReadingSteps[i], sess.Attempts[i], sess.Done[i], sess.Answers[i])
		case practice.ExerciseConfusable:
			confusableView(&ex, e, sess.Done[i], sess.Answers[i])
		case practice.ExerciseDictation:
			dictationView(&ex, e, sess.Attempts[i], sess.Done[i], sess.Answers[i])
		case practice.ExerciseParticle:
			particleView(&ex, e, sess.Attempts[i], sess.Done[i], sess.Answers[i])
		case practice.ExerciseMinedWord:
			minedView(&ex, e, sess.Attempts[i], sess.Done[i], sess.Answers[i])
		default:
			optionsView(&ex, e, sess.Done[i], sess.Answers[i])
		}
		view.Exercises = append(view.Exercises, ex)
	}
	if sess.State == practice.StateComplete {
		total, right := 0, 0
		items := make([]api.PracticeResultsItem, 0, len(sess.Exercises))
		for i, e := range sess.Exercises {
			a := sess.Answers[i]
			if a.Skipped {
				continue
			}
			total++
			if a.Correct {
				right++
			}
			items = append(items, api.PracticeResultsItem{
				ItemKind: api.ItemKind(e.Item.Kind),
				ItemRef:  e.Item.Ref,
				Correct:  a.Correct,
			})
		}
		view.Results = &api.PracticeResults{Total: total, Correct: right, Items: &items}
	}
	return view
}

// optionsView adds an Exercise's options; which was chosen and which is right
// only once done.
func optionsView(ex *api.PracticeExercise, e practice.Exercise, done bool, answer practice.Answer) {
	opts := make([]api.PracticeOption, 0, len(e.Options))
	for _, o := range e.Options {
		opts = append(opts, api.PracticeOption{Id: o.ID, Text: o.Text})
	}
	ex.Options = &opts
	if done {
		ex.ChosenOptionId, ex.CorrectOptionId = &answer.OptionID, &e.CorrectOptionID
	}
}

// sceneView adds the verb_pair fields; the Scene's answers and the pair's
// words only once done.
func sceneView(ex *api.PracticeExercise, e practice.Exercise, attempts int, done bool, answer practice.Answer) {
	scene := e.Scene
	form := api.PracticeVerbForm(scene.Form)
	ex.Cue, ex.Form, ex.BlankHasParticle = &scene.Cue, &form, &scene.BlankHasParticle
	ex.Attempts = &attempts
	if !done {
		return
	}
	verdict := api.PracticeVerdict(answer.Verdict)
	ex.Verdict = &verdict
	ex.AnswerText, ex.PartnerText, ex.Reason = &scene.Accept[0], &scene.Partner[0], &scene.Reason
	ex.IntransitiveWord, ex.TransitiveWord = &e.Pair.Intransitive.Word, &e.Pair.Transitive.Word
	if answer.GivenText != "" {
		ex.GivenText = &answer.GivenText
	}
}
