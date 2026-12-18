package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"strconv"
	"strings"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/aiprovider"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/llm"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining"
)

// The Mined Sentence endpoints (issue #150, ADR 0019): saving with media, the Mining
// Library's reading, editing and deleting, and translating again.

// Problem codes of the Mined Sentence endpoints (documented on their responses in the spec).
const (
	codeInvalidSource       = "invalid_source"
	codeInvalidTargets      = "invalid_targets"
	codeUnknownEntry        = "unknown_entry"
	codeTooManyTargets      = "too_many_targets"
	codeSnapshotNotWebP     = "snapshot_not_webp"
	codeSnapshotTooWide     = "snapshot_too_wide"
	codeSnapshotTooLarge    = "snapshot_too_large"
	codeVoiceClipNotOpus    = "voice_clip_not_opus"
	codeVoiceClipTooLong    = "voice_clip_too_long"
	codeVoiceClipTooLarge   = "voice_clip_too_large"
	codeDuplicateSentence   = "duplicate_mined_sentence"
	codeTranslationNotAssgn = "translation_not_assigned"
	codeTranslationAuth     = "translation_auth"
	codeTranslationUnsupp   = "translation_unsupported"
	codeTranslationRate     = "translation_rate_limited"
	codeTranslationTimeout  = "translation_timeout"
	codeTranslationUnreach  = "translation_unreachable"
	codeTranslationRejected = "translation_rejected"
	codeTranslationFailed   = "translation_failed"
)

// saveBodyBytes is the request body cap of POST /mining/sentences: both files at their
// limits, plus room for the text fields and the multipart framing around them. A file over
// its own limit but inside this is refused by name (snapshot_too_large); a body far over it
// is refused before it is read.
const saveBodyBytes = mining.MaxSnapshotBytes + mining.MaxVoiceClipBytes + 256<<10

// maxFieldBytes bounds one text field of the save form: a sentence, a Source or the Target
// Words, all far smaller.
const maxFieldBytes = 64 << 10

// Media route cache policy: the Learner's own picture or clip, not for shared caches.
const mediaCacheControl = "private"

// saveForm is the multipart body of POST /mining/sentences, read.
type saveForm struct {
	text, source, targets             string
	merge, replaceSnapshot, replaceVC bool
	snapshot, voiceClip               []byte // nil when the part is absent
}

// errBadForm is a field the form cannot be read from.
var errBadForm = errors.New("bad form")

// readSaveForm reads every part of the multipart body. A text field is bounded by
// maxFieldBytes; a file is read at most one byte past its limit, so one over the limit is
// told apart without being buffered. A body over the route's cap surfaces as a
// *http.MaxBytesError.
func readSaveForm(mr *multipart.Reader) (saveForm, error) {
	var f saveForm
	for {
		part, err := mr.NextPart()
		if errors.Is(err, io.EOF) {
			return f, nil
		}
		if err != nil {
			return saveForm{}, err
		}
		name := part.FormName()
		limit := int64(maxFieldBytes)
		switch name {
		case "snapshot":
			limit = mining.MaxSnapshotBytes
		case "voiceClip":
			limit = mining.MaxVoiceClipBytes
		}
		data, err := io.ReadAll(io.LimitReader(part, limit+1))
		_ = part.Close()
		if err != nil {
			return saveForm{}, err
		}
		switch name {
		case "snapshot":
			f.snapshot = nonNil(data)
		case "voiceClip":
			f.voiceClip = nonNil(data)
		case "text", "source", "targets", "merge", "replaceSnapshot", "replaceVoiceClip":
			if int64(len(data)) > limit {
				return saveForm{}, errBadForm
			}
			switch name {
			case "text":
				f.text = string(data)
			case "source":
				f.source = string(data)
			case "targets":
				f.targets = string(data)
			default:
				on, err := parseFlag(string(data))
				if err != nil {
					return saveForm{}, errBadForm
				}
				switch name {
				case "merge":
					f.merge = on
				case "replaceSnapshot":
					f.replaceSnapshot = on
				default:
					f.replaceVC = on
				}
			}
		}
	}
}

// nonNil keeps an empty file part as a present, empty file, which the checks then refuse.
func nonNil(b []byte) []byte {
	if b == nil {
		return []byte{}
	}
	return b
}

// parseFlag reads a form boolean: empty is false.
func parseFlag(s string) (bool, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return false, nil
	}
	return strconv.ParseBool(s)
}

func targetsFromAPI(in []api.MinedSentenceTarget) []mining.Target {
	out := make([]mining.Target, len(in))
	for i, t := range in {
		out[i] = mining.Target{EntSeq: t.EntSeq, Spelling: t.Spelling}
	}
	return out
}

func minedSentenceView(s mining.Sentence) api.MinedSentence {
	targets := make([]api.MinedSentenceTarget, len(s.Targets))
	for i, t := range s.Targets {
		targets[i] = api.MinedSentenceTarget{EntSeq: t.EntSeq, Spelling: t.Spelling}
	}
	out := api.MinedSentence{
		Id: s.ID, Text: s.Text, Source: s.Source, Targets: targets,
		HasSnapshot: s.HasSnapshot, HasVoiceClip: s.HasVoiceClip, CreatedAt: s.CreatedAt, UpdatedAt: s.UpdatedAt,
	}
	if s.Translation != "" {
		out.Translation = &s.Translation
	}
	return out
}

// sentenceProblem maps a refusal of the sentence's own fields to its status and problem;
// ok is false for any other error. The statuses are 400, except the media size limits, 413.
func sentenceProblem(err error) (status int, p api.Error, ok bool) {
	switch {
	case errors.Is(err, mining.ErrInvalidText):
		return 400, apiErr(codeInvalidText, "The text must be 1 to 200 characters."), true
	case errors.Is(err, mining.ErrInvalidSource):
		return 400, apiErr(codeInvalidSource, "The Source must be at most 100 characters."), true
	case errors.Is(err, mining.ErrInvalidTargets):
		return 400, apiErr(codeInvalidTargets, "Send 1 to 50 Target Words, each with an entSeq and a spelling of 1 to 100 characters."), true
	case errors.Is(err, mining.ErrTooManyTargets):
		return 400, apiErr(codeTooManyTargets, "The merge would leave the sentence with more than 50 Target Words."), true
	case errors.Is(err, mining.ErrUnknownEntry):
		return 400, apiErr(codeUnknownEntry, "A Target Word is not a dictionary entry."), true
	case errors.Is(err, mining.ErrSnapshotNotWebP):
		return 400, apiErr(codeSnapshotNotWebP, "The Snapshot must be a WebP picture."), true
	case errors.Is(err, mining.ErrSnapshotTooWide):
		return 400, apiErr(codeSnapshotTooWide, "The Snapshot must be at most 1280 pixels wide."), true
	case errors.Is(err, mining.ErrSnapshotTooLarge):
		return 413, apiErr(codeSnapshotTooLarge, "The Snapshot must be at most 1 MB."), true
	case errors.Is(err, mining.ErrVoiceClipNotOpus):
		return 400, apiErr(codeVoiceClipNotOpus, "The Voice Clip must be Opus audio in an Ogg file."), true
	case errors.Is(err, mining.ErrVoiceClipTooLong):
		return 400, apiErr(codeVoiceClipTooLong, "The Voice Clip must be at most 15 seconds long."), true
	case errors.Is(err, mining.ErrVoiceClipTooLarge):
		return 413, apiErr(codeVoiceClipTooLarge, "The Voice Clip must be at most 300 KB."), true
	}
	return 0, api.Error{}, false
}

func duplicateProblem(d *mining.DuplicateError) api.MinedSentenceDuplicate {
	return api.MinedSentenceDuplicate{
		Code:     codeDuplicateSentence,
		Message:  "You have already mined this sentence from this Source; merge into it instead.",
		Existing: minedSentenceView(d.Existing),
	}
}

func (s *server) SaveMinedSentence(ctx context.Context, request api.SaveMinedSentenceRequestObject) (api.SaveMinedSentenceResponseObject, error) {
	svc, err := s.miningService()
	if err != nil {
		return nil, err
	}
	userID, err := auth.UserID(ctx)
	if err != nil {
		return nil, err
	}
	badRequest := api.SaveMinedSentence400JSONResponse{}
	badRequest.MinedSentenceInvalidJSONResponse = api.MinedSentenceInvalidJSONResponse(
		apiErr("bad_request", "Send the sentence as multipart form fields: text, source, targets and the files snapshot and voiceClip."))
	tooLarge := api.SaveMinedSentence413JSONResponse{}
	tooLarge.MinedSentenceTooLargeJSONResponse = api.MinedSentenceTooLargeJSONResponse(apiErr("payload_too_large", "The request is too large."))

	form, err := readSaveForm(request.Body)
	var bodyTooBig *http.MaxBytesError
	switch {
	case errors.As(err, &bodyTooBig):
		return tooLarge, nil
	case err != nil:
		return badRequest, nil
	}
	var targets []api.MinedSentenceTarget
	if strings.TrimSpace(form.targets) != "" {
		if err := json.Unmarshal([]byte(form.targets), &targets); err != nil {
			return api.SaveMinedSentence400JSONResponse{MinedSentenceInvalidJSONResponse: api.MinedSentenceInvalidJSONResponse(
				apiErr(codeInvalidTargets, "targets must be a JSON array of {entSeq, spelling}."))}, nil
		}
	}

	got, err := svc.Save(ctx, userID, mining.SaveRequest{
		Text: form.text, Source: form.source, Targets: targetsFromAPI(targets),
		Snapshot: form.snapshot, VoiceClip: form.voiceClip,
		Merge: form.merge, ReplaceSnapshot: form.replaceSnapshot, ReplaceVoiceClip: form.replaceVC,
	})
	var dup *mining.DuplicateError
	switch {
	case err == nil && got.Merged:
		return api.SaveMinedSentence200JSONResponse(minedSentenceView(got.Sentence)), nil
	case err == nil:
		return api.SaveMinedSentence201JSONResponse(minedSentenceView(got.Sentence)), nil
	case errors.As(err, &dup):
		return api.SaveMinedSentence409JSONResponse{MinedSentenceExistsJSONResponse: api.MinedSentenceExistsJSONResponse(duplicateProblem(dup))}, nil
	}
	if status, p, ok := sentenceProblem(err); ok {
		if status == http.StatusRequestEntityTooLarge {
			return api.SaveMinedSentence413JSONResponse{MinedSentenceTooLargeJSONResponse: api.MinedSentenceTooLargeJSONResponse(p)}, nil
		}
		return api.SaveMinedSentence400JSONResponse{MinedSentenceInvalidJSONResponse: api.MinedSentenceInvalidJSONResponse(p)}, nil
	}
	return nil, err
}

func (s *server) ListMinedSentences(ctx context.Context, request api.ListMinedSentencesRequestObject) (api.ListMinedSentencesResponseObject, error) {
	svc, err := s.miningService()
	if err != nil {
		return nil, err
	}
	userID, err := auth.UserID(ctx)
	if err != nil {
		return nil, err
	}
	q := mining.ListQuery{EntSeq: request.Params.EntSeq, Source: request.Params.Source}
	if request.Params.Limit != nil {
		q.Limit = *request.Params.Limit
	}
	if request.Params.Offset != nil {
		q.Offset = *request.Params.Offset
	}
	page, err := svc.List(ctx, userID, q)
	if err != nil {
		return nil, err
	}
	items := make([]api.MinedSentence, len(page.Sentences))
	for i, sen := range page.Sentences {
		items[i] = minedSentenceView(sen)
	}
	return api.ListMinedSentences200JSONResponse{Items: items, Total: page.Total, Limit: page.Limit, Offset: page.Offset}, nil
}

func minedSentenceNotFound() api.NotFoundJSONResponse { return notFound("Mined Sentence not found") }

func (s *server) GetMinedSentence(ctx context.Context, request api.GetMinedSentenceRequestObject) (api.GetMinedSentenceResponseObject, error) {
	svc, err := s.miningService()
	if err != nil {
		return nil, err
	}
	userID, err := auth.UserID(ctx)
	if err != nil {
		return nil, err
	}
	id, ok := parseID(request.Id)
	if !ok {
		return api.GetMinedSentence404JSONResponse{NotFoundJSONResponse: minedSentenceNotFound()}, nil
	}
	sen, err := svc.Get(ctx, userID, id)
	switch {
	case err == nil:
		return api.GetMinedSentence200JSONResponse(minedSentenceView(sen)), nil
	case errors.Is(err, mining.ErrNotFound):
		return api.GetMinedSentence404JSONResponse{NotFoundJSONResponse: minedSentenceNotFound()}, nil
	}
	return nil, err
}

func (s *server) EditMinedSentence(ctx context.Context, request api.EditMinedSentenceRequestObject) (api.EditMinedSentenceResponseObject, error) {
	svc, err := s.miningService()
	if err != nil {
		return nil, err
	}
	userID, err := auth.UserID(ctx)
	if err != nil {
		return nil, err
	}
	id, ok := parseID(request.Id)
	if !ok {
		return api.EditMinedSentence404JSONResponse{NotFoundJSONResponse: minedSentenceNotFound()}, nil
	}
	var req mining.EditRequest
	if b := request.Body; b != nil {
		req.Text, req.Source = b.Text, b.Source
		if b.Targets != nil {
			targets := targetsFromAPI(*b.Targets)
			req.Targets = &targets
		}
	}
	got, err := svc.Edit(ctx, userID, id, req)
	var dup *mining.DuplicateError
	switch {
	case err == nil && got.Deleted:
		return api.EditMinedSentence204Response{}, nil
	case err == nil:
		return api.EditMinedSentence200JSONResponse(minedSentenceView(got.Sentence)), nil
	case errors.Is(err, mining.ErrNotFound):
		return api.EditMinedSentence404JSONResponse{NotFoundJSONResponse: minedSentenceNotFound()}, nil
	case errors.As(err, &dup):
		return api.EditMinedSentence409JSONResponse{MinedSentenceExistsJSONResponse: api.MinedSentenceExistsJSONResponse(duplicateProblem(dup))}, nil
	}
	if _, p, ok := sentenceProblem(err); ok {
		return api.EditMinedSentence400JSONResponse{MinedSentenceInvalidJSONResponse: api.MinedSentenceInvalidJSONResponse(p)}, nil
	}
	return nil, err
}

func (s *server) DeleteMinedSentence(ctx context.Context, request api.DeleteMinedSentenceRequestObject) (api.DeleteMinedSentenceResponseObject, error) {
	svc, err := s.miningService()
	if err != nil {
		return nil, err
	}
	userID, err := auth.UserID(ctx)
	if err != nil {
		return nil, err
	}
	id, ok := parseID(request.Id)
	if !ok {
		return api.DeleteMinedSentence404JSONResponse{NotFoundJSONResponse: minedSentenceNotFound()}, nil
	}
	switch err := svc.Delete(ctx, userID, id); {
	case err == nil:
		return api.DeleteMinedSentence204Response{}, nil
	case errors.Is(err, mining.ErrNotFound):
		return api.DeleteMinedSentence404JSONResponse{NotFoundJSONResponse: minedSentenceNotFound()}, nil
	default:
		return nil, err
	}
}

// sentenceRequest finds the service, the caller and the Mined Sentence id a request is
// about; found is false when the id is not one, which is a 404.
func (s *server) sentenceRequest(ctx context.Context, rawID string) (svc *mining.Service, userID, id uuid.UUID, found bool, err error) {
	svc, err = s.miningService()
	if err != nil {
		return nil, uuid.Nil, uuid.Nil, false, err
	}
	userID, err = auth.UserID(ctx)
	if err != nil {
		return nil, uuid.Nil, uuid.Nil, false, err
	}
	id, found = parseID(rawID)
	return svc, userID, id, found, nil
}

func (s *server) GetMinedSentenceSnapshot(ctx context.Context, request api.GetMinedSentenceSnapshotRequestObject) (api.GetMinedSentenceSnapshotResponseObject, error) {
	svc, userID, id, found, err := s.sentenceRequest(ctx, request.Id)
	if err != nil {
		return nil, err
	}
	notFoundResponse := api.GetMinedSentenceSnapshot404JSONResponse{NotFoundJSONResponse: notFound("Snapshot not found")}
	if !found {
		return notFoundResponse, nil
	}
	data, err := svc.Snapshot(ctx, userID, id)
	switch {
	case err == nil:
		return api.GetMinedSentenceSnapshot200ImagewebpResponse{MinedSentenceSnapshotImagewebpResponse: api.MinedSentenceSnapshotImagewebpResponse{
			Body: bytes.NewReader(data), ContentLength: int64(len(data)),
			Headers: api.MinedSentenceSnapshotResponseHeaders{CacheControl: mediaCacheControl},
		}}, nil
	case errors.Is(err, mining.ErrNotFound):
		return notFoundResponse, nil
	}
	return nil, err
}

func (s *server) GetMinedSentenceVoiceClip(ctx context.Context, request api.GetMinedSentenceVoiceClipRequestObject) (api.GetMinedSentenceVoiceClipResponseObject, error) {
	svc, userID, id, found, err := s.sentenceRequest(ctx, request.Id)
	if err != nil {
		return nil, err
	}
	notFoundResponse := api.GetMinedSentenceVoiceClip404JSONResponse{NotFoundJSONResponse: notFound("Voice Clip not found")}
	if !found {
		return notFoundResponse, nil
	}
	data, err := svc.VoiceClip(ctx, userID, id)
	switch {
	case err == nil:
		return api.GetMinedSentenceVoiceClip200AudiooggResponse{MinedSentenceVoiceClipAudiooggResponse: api.MinedSentenceVoiceClipAudiooggResponse{
			Body: bytes.NewReader(data), ContentLength: int64(len(data)),
			Headers: api.MinedSentenceVoiceClipResponseHeaders{CacheControl: mediaCacheControl},
		}}, nil
	case errors.Is(err, mining.ErrNotFound):
		return notFoundResponse, nil
	}
	return nil, err
}

func (s *server) ListMinedSources(ctx context.Context, _ api.ListMinedSourcesRequestObject) (api.ListMinedSourcesResponseObject, error) {
	svc, err := s.miningService()
	if err != nil {
		return nil, err
	}
	userID, err := auth.UserID(ctx)
	if err != nil {
		return nil, err
	}
	sources, err := svc.Sources(ctx, userID)
	if err != nil {
		return nil, err
	}
	out := make([]api.MinedSource, len(sources))
	for i, c := range sources {
		out[i] = api.MinedSource{Source: c.Source, Count: c.Count}
	}
	return api.ListMinedSources200JSONResponse(out), nil
}

// translationProblem maps a translation failure to the problem the Mining Library shows,
// from the same llm error kinds OCR and Read Aloud describe. ok is false for a fault that
// is ours (storage, a cancelled request), which stays a 500.
func translationProblem(err error) (code, message string, ok bool) {
	switch {
	case errors.Is(err, aiprovider.ErrKeyUnreadable):
		return codeTranslationAuth, err.Error(), true
	case errors.Is(err, llm.ErrAuth):
		return codeTranslationAuth, "The story provider rejected the API key; check it in Settings.", true
	case errors.Is(err, llm.ErrEndpointNotFound):
		return codeTranslationUnsupp, "The story provider has no chat endpoint (/chat/completions); choose one in Settings.", true
	case errors.Is(err, llm.ErrModelNotFound):
		return codeTranslationUnsupp, "The story provider does not know its model; check the model name in Settings.", true
	case errors.Is(err, llm.ErrRateLimited):
		return codeTranslationRate, "The story provider is rate limiting; try again in a moment.", true
	case errors.Is(err, llm.ErrTimeout), errors.Is(err, context.DeadlineExceeded):
		return codeTranslationTimeout, "The story provider did not answer in time; try again.", true
	case errors.Is(err, llm.ErrUnreachable):
		return codeTranslationUnreach, "Cannot reach the story provider; check its base URL and your network.", true
	case errors.Is(err, llm.ErrBadRequest):
		return codeTranslationRejected, "The story provider rejected the request.", true
	case errors.Is(err, llm.ErrBadResponse), errors.Is(err, llm.ErrTruncated), errors.Is(err, llm.ErrServer):
		return codeTranslationFailed, "The story provider did not return a translation; try again.", true
	}
	return "", "", false
}

func (s *server) TranslateMinedSentence(ctx context.Context, request api.TranslateMinedSentenceRequestObject) (api.TranslateMinedSentenceResponseObject, error) {
	svc, userID, id, found, err := s.sentenceRequest(ctx, request.Id)
	if err != nil {
		return nil, err
	}
	if !found {
		return api.TranslateMinedSentence404JSONResponse{NotFoundJSONResponse: minedSentenceNotFound()}, nil
	}
	sen, err := svc.Translate(ctx, userID, id)
	switch {
	case err == nil:
		return api.TranslateMinedSentence200JSONResponse(minedSentenceView(sen)), nil
	case errors.Is(err, mining.ErrNotFound):
		return api.TranslateMinedSentence404JSONResponse{NotFoundJSONResponse: minedSentenceNotFound()}, nil
	case errors.Is(err, aiprovider.ErrNotAssigned):
		return api.TranslateMinedSentence409JSONResponse{TranslationNotAssignedJSONResponse: api.TranslationNotAssignedJSONResponse(
			apiErr(codeTranslationNotAssgn, "No AI provider is assigned to the story task; choose one in Settings to translate Mined Sentences."))}, nil
	}
	if code, msg, ok := translationProblem(err); ok {
		return api.TranslateMinedSentence502JSONResponse{TranslationFailedJSONResponse: api.TranslationFailedJSONResponse(apiErr(code, msg))}, nil
	}
	return nil, err
}
