package httpapi

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/aiprovider"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/llm"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/readaloud"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/story"
)

// WithReadAloud enables the Read Aloud audio routes (issue #143: a sentence or a Story
// Title spoken through the speech AI Provider, with the clips kept in Postgres).
func WithReadAloud(svc *readaloud.Service) Option { return func(s *server) { s.readAloud = svc } }

func (s *server) readAloudService() (*readaloud.Service, error) {
	if s.readAloud == nil {
		return nil, errors.New("read aloud service is not configured")
	}
	return s.readAloud, nil
}

// Problem codes of the audio endpoints (documented on the Audio responses in the spec).
const (
	codeSpeechNotAssigned = "speech_not_assigned"
	codeSpeechAuth        = "speech_auth"
	codeSpeechUnsupported = "speech_unsupported"
	codeSpeechRateLimited = "speech_rate_limited"
	codeSpeechTimeout     = "speech_timeout"
	codeSpeechUnreachable = "speech_unreachable"
	codeSpeechRejected    = "speech_rejected"
	codeSpeechFailed      = "speech_failed"
)

// slowWriteTimeout is the write deadline of the routes that wait on a speech provider; the
// server-wide default (30s) is too short for a clip that queues behind others or retries.
const slowWriteTimeout = 2 * time.Minute

// slowRoutes are the routes (ServeMux patterns) that get slowWriteTimeout.
var slowRoutes = map[string]bool{
	"GET /stories/{storyId}/title/audio":             true,
	"GET /stories/{storyId}/sentences/{index}/audio": true,
	"POST /ai-providers/{id}/test-speech":            true,
}

// extendSlowWriteDeadline lifts the write deadline for slowRoutes. A writer without
// deadline support (httptest recorders) is fine: the error is ignored.
func extendSlowWriteDeadline(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if slowRoutes[r.Pattern] {
			_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(slowWriteTimeout))
		}
		next.ServeHTTP(w, r)
	})
}

// audioCacheControl lets the browser keep a clip but makes it ask again before using it.
// "immutable" with a long max-age would be wrong: the clip behind the same URL changes
// when the Learner picks another voice or provider, or a relink changes a reading, and a
// stale copy would contradict the furigana. Revalidating costs one cheap request, since
// the server serves a kept clip without calling the provider.
const audioCacheControl = "private, no-cache"

// speechProblem maps a clip failure to the problem the reader shows, from the same llm
// error kinds Story generation and the connection test describe. ok is false for a fault
// that is ours (storage, a cancelled request), which stays a 500.
func speechProblem(err error) (code, message string, ok bool) {
	switch {
	case errors.Is(err, aiprovider.ErrKeyUnreadable):
		return codeSpeechAuth, err.Error(), true
	case errors.Is(err, llm.ErrAuth):
		return codeSpeechAuth, "The speech provider rejected the API key; check it in Settings.", true
	case errors.Is(err, llm.ErrEndpointNotFound):
		return codeSpeechUnsupported, "The speech provider has no speech endpoint (/audio/speech); choose one that supports speech in Settings.", true
	case errors.Is(err, llm.ErrModelNotFound):
		return codeSpeechUnsupported, "The speech provider does not know its model; check the model name in Settings.", true
	case errors.Is(err, llm.ErrRateLimited):
		return codeSpeechRateLimited, "The speech provider is rate limiting; try again in a moment.", true
	case errors.Is(err, llm.ErrTimeout), errors.Is(err, context.DeadlineExceeded):
		return codeSpeechTimeout, "The speech provider did not answer in time; try again.", true
	case errors.Is(err, llm.ErrUnreachable):
		return codeSpeechUnreachable, "Cannot reach the speech provider; check its base URL and your network.", true
	case errors.Is(err, llm.ErrBadRequest):
		return codeSpeechRejected, "The speech provider rejected the request; check that the voice exists on it.", true
	case errors.Is(err, llm.ErrBadResponse), errors.Is(err, llm.ErrServer):
		return codeSpeechFailed, "The speech provider did not return audio; try again.", true
	}
	return "", "", false
}

// sentenceIndex reads the {index} path parameter: ASCII digits only, so "+1", "1e3" and
// "" are as unknown as a sentence that does not exist. Path parameters bind before auth, so
// the spec declares it a plain string.
func sentenceIndex(raw string) (int, bool) {
	if raw == "" || strings.Trim(raw, "0123456789") != "" {
		return 0, false
	}
	i, err := strconv.Atoi(raw)
	return i, err == nil
}

func audioResponse(audio []byte) api.AudioAudiompegResponse {
	return api.AudioAudiompegResponse{
		Body:          bytes.NewReader(audio),
		ContentLength: int64(len(audio)),
		Headers:       api.AudioResponseHeaders{CacheControl: audioCacheControl},
	}
}

func notAssignedProblem() api.Error {
	return apiErr(codeSpeechNotAssigned, "No AI provider is assigned to speech; choose one in Settings to use Read Aloud.")
}

func (s *server) GetStoryTitleAudio(ctx context.Context, request api.GetStoryTitleAudioRequestObject) (api.GetStoryTitleAudioResponseObject, error) {
	svc, err := s.readAloudService()
	if err != nil {
		return nil, err
	}
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return nil, auth.ErrUnauthenticated
	}
	sid, ok := storyID(request.StoryId)
	if !ok {
		return api.GetStoryTitleAudio404JSONResponse{NotFoundJSONResponse: notFound("Story not found")}, nil
	}
	audio, err := svc.TitleClip(ctx, id.ID, sid)
	switch {
	case err == nil:
		return api.GetStoryTitleAudio200AudiompegResponse{AudioAudiompegResponse: audioResponse(audio)}, nil
	case errors.Is(err, readaloud.ErrNotFound):
		return api.GetStoryTitleAudio404JSONResponse{NotFoundJSONResponse: notFound("Story not found")}, nil
	case errors.Is(err, readaloud.ErrNotAssigned):
		return api.GetStoryTitleAudio409JSONResponse{SpeechNotAssignedJSONResponse: api.SpeechNotAssignedJSONResponse(notAssignedProblem())}, nil
	}
	if code, msg, ok := speechProblem(err); ok {
		return api.GetStoryTitleAudio502JSONResponse{SpeechFailedJSONResponse: api.SpeechFailedJSONResponse(apiErr(code, msg))}, nil
	}
	return nil, err
}

func (s *server) GetStorySentenceAudio(ctx context.Context, request api.GetStorySentenceAudioRequestObject) (api.GetStorySentenceAudioResponseObject, error) {
	svc, err := s.readAloudService()
	if err != nil {
		return nil, err
	}
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return nil, auth.ErrUnauthenticated
	}
	sid, ok := storyID(request.StoryId)
	index, indexOK := sentenceIndex(request.Index)
	if !ok || !indexOK {
		return api.GetStorySentenceAudio404JSONResponse{NotFoundJSONResponse: notFound("Sentence not found")}, nil
	}
	audio, err := svc.SentenceClip(ctx, id.ID, sid, index)
	switch {
	case err == nil:
		return api.GetStorySentenceAudio200AudiompegResponse{AudioAudiompegResponse: audioResponse(audio)}, nil
	case errors.Is(err, readaloud.ErrNotFound):
		return api.GetStorySentenceAudio404JSONResponse{NotFoundJSONResponse: notFound("Sentence not found")}, nil
	case errors.Is(err, readaloud.ErrNotAssigned):
		return api.GetStorySentenceAudio409JSONResponse{SpeechNotAssignedJSONResponse: api.SpeechNotAssignedJSONResponse(notAssignedProblem())}, nil
	}
	if code, msg, ok := speechProblem(err); ok {
		return api.GetStorySentenceAudio502JSONResponse{SpeechFailedJSONResponse: api.SpeechFailedJSONResponse(apiErr(code, msg))}, nil
	}
	return nil, err
}

// TestAiProviderSpeech is the Speech Test: the provider speaks a sample sentence in the
// Learner's voice. Without a story service there are no reading settings, so the default
// voice is used.
func (s *server) TestAiProviderSpeech(ctx context.Context, req api.TestAiProviderSpeechRequestObject) (api.TestAiProviderSpeechResponseObject, error) {
	svc, err := s.providers()
	if err != nil {
		return nil, err
	}
	id, ok := parseID(req.Id)
	if !ok {
		return api.TestAiProviderSpeech404JSONResponse{NotFoundJSONResponse: notFound("AI provider not found")}, nil
	}
	voice := story.DefaultSpeechVoice
	if s.story != nil {
		ident, ok := auth.IdentityFrom(ctx)
		if !ok {
			return nil, auth.ErrUnauthenticated
		}
		rs, err := s.story.GetReadingSettings(ctx, ident.ID)
		if err != nil {
			return nil, err
		}
		voice = rs.SpeechVoice
	}
	res, err := svc.TestSpeech(ctx, id, voice)
	switch {
	case errors.Is(err, aiprovider.ErrNotFound):
		return api.TestAiProviderSpeech404JSONResponse{NotFoundJSONResponse: notFound("AI provider not found")}, nil
	case err != nil:
		return nil, err
	}
	return api.TestAiProviderSpeech200JSONResponse{Ok: res.OK, LatencyMs: res.Latency.Milliseconds(), Message: res.Message}, nil
}
