package httpapi

import (
	"context"
	"errors"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumori"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumorisync"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/studylist"
)

// WithStudyLists enables the /mining/marumori routes (issue #154, ADR 0018): listing the
// Learner's MaruMori Study Lists and adding Target Words to one on request.
func WithStudyLists(svc *studylist.Service) Option { return func(s *server) { s.studyLists = svc } }

func (s *server) studyListService() (*studylist.Service, error) {
	if s.studyLists == nil {
		return nil, errors.New("study list service is not configured")
	}
	return s.studyLists, nil
}

// Problem codes of the Study List endpoints (documented on their responses in the spec).
const (
	codeMaruMoriNotConnected  = "marumori_not_connected"
	codeMaruMoriKeyUnreadable = "marumori_key_unreadable"
	codeInvalidListKey        = "invalid_list_key"
	codeMaruMoriAuth          = "marumori_auth"
	codeMaruMoriUnsupported   = "marumori_unsupported"
	codeMaruMoriRateLimited   = "marumori_rate_limited"
	codeMaruMoriTimeout       = "marumori_timeout"
	codeMaruMoriUnreachable   = "marumori_unreachable"
	codeMaruMoriRejected      = "marumori_rejected"
	codeMaruMoriFailed        = "marumori_failed"
)

// notConnected is the problem of a Learner with no usable MaruMori key: none stored, or one
// that cannot be decrypted, which the Learner fixes differently.
func notConnected(err error) (api.Error, bool) {
	switch {
	case errors.Is(err, marumorisync.ErrNoKey):
		return apiErr(codeMaruMoriNotConnected, "Add your MaruMori API key in Settings to use Study Lists."), true
	case errors.Is(err, marumorisync.ErrKeyUnreadable):
		return apiErr(codeMaruMoriKeyUnreadable, err.Error()), true
	}
	return api.Error{}, false
}

// maruMoriProblem maps a MaruMori adapter failure to the problem the Scanner shows. ok is
// false for a fault that is ours (a cancelled request), which stays a 500.
func maruMoriProblem(err error) (code, message string, ok bool) {
	switch {
	case errors.Is(err, marumori.ErrAuth):
		return codeMaruMoriAuth, "MaruMori rejected the API key; check it in Settings.", true
	case errors.Is(err, marumori.ErrEndpointNotFound):
		return codeMaruMoriUnsupported, "MaruMori has no such endpoint any more.", true
	case errors.Is(err, marumori.ErrRateLimited):
		return codeMaruMoriRateLimited, "MaruMori is rate limiting; try again in a moment.", true
	case errors.Is(err, marumori.ErrTimeout), errors.Is(err, context.DeadlineExceeded):
		return codeMaruMoriTimeout, "MaruMori did not answer in time; try again.", true
	case errors.Is(err, marumori.ErrUnreachable):
		return codeMaruMoriUnreachable, "Cannot reach MaruMori; check your network.", true
	case errors.Is(err, marumori.ErrBadRequest):
		return codeMaruMoriRejected, "MaruMori refused the request.", true
	case errors.Is(err, marumori.ErrBadResponse), errors.Is(err, marumori.ErrServer):
		return codeMaruMoriFailed, "MaruMori did not answer as expected; try again.", true
	}
	return "", "", false
}

func (s *server) ListMaruMoriStudyLists(ctx context.Context, _ api.ListMaruMoriStudyListsRequestObject) (api.ListMaruMoriStudyListsResponseObject, error) {
	svc, err := s.studyListService()
	if err != nil {
		return nil, err
	}
	userID, err := auth.UserID(ctx)
	if err != nil {
		return nil, err
	}
	lists, err := svc.Lists(ctx, userID)
	if problem, ok := notConnected(err); ok {
		return api.ListMaruMoriStudyLists409JSONResponse{MaruMoriNotConnectedJSONResponse: api.MaruMoriNotConnectedJSONResponse(problem)}, nil
	}
	if code, msg, ok := maruMoriProblem(err); ok {
		return api.ListMaruMoriStudyLists502JSONResponse{MaruMoriFailedJSONResponse: api.MaruMoriFailedJSONResponse(apiErr(code, msg))}, nil
	}
	if err != nil {
		return nil, err
	}
	out := make(api.ListMaruMoriStudyLists200JSONResponse, len(lists))
	for i, l := range lists {
		out[i] = api.MaruMoriStudyList{Key: l.Key, Title: l.Title}
	}
	return out, nil
}

func (s *server) AddToMaruMoriStudyList(ctx context.Context, request api.AddToMaruMoriStudyListRequestObject) (api.AddToMaruMoriStudyListResponseObject, error) {
	svc, err := s.studyListService()
	if err != nil {
		return nil, err
	}
	userID, err := auth.UserID(ctx)
	if err != nil {
		return nil, err
	}
	var listKey string
	var targets []studylist.Target
	if request.Body != nil {
		listKey = request.Body.ListKey
		for _, t := range request.Body.Targets {
			targets = append(targets, studylist.Target{EntSeq: t.EntSeq, Spelling: t.Spelling})
		}
	}
	results, err := svc.Add(ctx, userID, listKey, targets)
	switch {
	case errors.Is(err, studylist.ErrInvalidListKey):
		return api.AddToMaruMoriStudyList400JSONResponse(apiErr(codeInvalidListKey, "Choose a Study List: its key must be 1 to 100 characters.")), nil
	case errors.Is(err, studylist.ErrUnknownList):
		return api.AddToMaruMoriStudyList400JSONResponse(apiErr(codeInvalidListKey, "Choose one of your own MaruMori Study Lists for vocabulary.")), nil
	case errors.Is(err, studylist.ErrInvalidTargets):
		return api.AddToMaruMoriStudyList400JSONResponse(apiErr(codeInvalidTargets, "Send 1 to 50 Target Words, each with an entSeq and a spelling of 1 to 100 characters.")), nil
	}
	if problem, ok := notConnected(err); ok {
		return api.AddToMaruMoriStudyList409JSONResponse{MaruMoriNotConnectedJSONResponse: api.MaruMoriNotConnectedJSONResponse(problem)}, nil
	}
	if code, msg, ok := maruMoriProblem(err); ok {
		return api.AddToMaruMoriStudyList502JSONResponse{MaruMoriFailedJSONResponse: api.MaruMoriFailedJSONResponse(apiErr(code, msg))}, nil
	}
	if err != nil {
		return nil, err
	}
	out := api.MaruMoriStudyListAddResult{Results: make([]api.MaruMoriStudyListAddItem, len(results))}
	for i, r := range results {
		out.Results[i] = api.MaruMoriStudyListAddItem{
			EntSeq:      r.EntSeq,
			Spelling:    r.Spelling,
			Status:      api.MaruMoriStudyListAddItemStatus(r.Status),
			MarumoriUrl: r.URL,
		}
		if r.MaybeAdded {
			maybe := true
			out.Results[i].MaybeAdded = &maybe
		}
	}
	return api.AddToMaruMoriStudyList200JSONResponse(out), nil
}
