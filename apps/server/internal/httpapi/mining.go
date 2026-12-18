package httpapi

import (
	"context"
	"errors"
	"io"
	"mime/multipart"
	"net/http"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/aiprovider"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/llm"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining"
)

// WithMining enables the /mining routes (issue #150, ADR 0019 to 0021): reading text off a
// picture through the ocr AI Provider, tokenizing it as a Story sentence is, and keeping,
// reading, editing and deleting Mined Sentences.
func WithMining(svc *mining.Service) Option { return func(s *server) { s.mining = svc } }

func (s *server) miningService() (*mining.Service, error) {
	if s.mining == nil {
		return nil, errors.New("mining service is not configured")
	}
	return s.mining, nil
}

// Problem codes of the Mining endpoints (documented on their responses in the spec).
const (
	codeInvalidImage   = "invalid_image"
	codeInvalidText    = "invalid_text"
	codeOCRNotAssigned = "ocr_not_assigned"
	codeOCRAuth        = "ocr_auth"
	codeOCRUnsupported = "ocr_unsupported"
	codeOCRRateLimited = "ocr_rate_limited"
	codeOCRTimeout     = "ocr_timeout"
	codeOCRUnreachable = "ocr_unreachable"
	codeOCRRejected    = "ocr_rejected"
	codeOCRFailed      = "ocr_failed"
)

// imageFieldName is the multipart field of the picture sent to POST /mining/ocr.
const imageFieldName = "image"

// ocrBodyBytes is the request body cap of POST /mining/ocr: the largest picture plus room
// for the multipart framing around it.
const ocrBodyBytes = mining.MaxImageBytes + 64<<10

// routeBodyLimits are the routes whose request bodies may be larger than the default cap,
// each with its own. A route is listed by its exact "METHOD /path", so only routes without
// path parameters can be; the cap replaces the default (or the configured one, when that is
// larger) for that route alone.
var routeBodyLimits = map[string]int64{
	"POST /mining/ocr":       ocrBodyBytes,
	"POST /mining/sentences": saveBodyBytes,
}

// ocrProblem maps a provider failure to the problem the Scanner shows, from the same llm
// error kinds Read Aloud and Story generation describe. ok is false for a fault that is
// ours (a cancelled request), which stays a 500.
func ocrProblem(err error) (code, message string, ok bool) {
	switch {
	case errors.Is(err, aiprovider.ErrKeyUnreadable):
		return codeOCRAuth, err.Error(), true
	case errors.Is(err, llm.ErrAuth):
		return codeOCRAuth, "The OCR provider rejected the API key; check it in Settings.", true
	case errors.Is(err, llm.ErrEndpointNotFound):
		return codeOCRUnsupported, "The OCR provider has no chat endpoint (/chat/completions); choose one that supports images in Settings.", true
	case errors.Is(err, llm.ErrModelNotFound):
		return codeOCRUnsupported, "The OCR provider does not know its model; check the model name in Settings.", true
	case errors.Is(err, llm.ErrRateLimited):
		return codeOCRRateLimited, "The OCR provider is rate limiting; try again in a moment.", true
	case errors.Is(err, llm.ErrTimeout), errors.Is(err, context.DeadlineExceeded):
		return codeOCRTimeout, "The OCR provider did not answer in time; try again.", true
	case errors.Is(err, llm.ErrUnreachable):
		return codeOCRUnreachable, "Cannot reach the OCR provider; check its base URL and your network.", true
	case errors.Is(err, llm.ErrBadRequest):
		return codeOCRRejected, "The OCR provider rejected the request; check that its model accepts images.", true
	case errors.Is(err, llm.ErrBadResponse), errors.Is(err, llm.ErrTruncated), errors.Is(err, llm.ErrServer):
		return codeOCRFailed, "The OCR provider did not return text; try again.", true
	}
	return "", "", false
}

// readImagePart reads the `image` part of a multipart upload, at most one byte past the
// picture cap so an oversized one is told apart without being buffered. found is false
// when there is no such part. A body over the route's cap surfaces as a *http.MaxBytesError.
func readImagePart(mr *multipart.Reader) (data []byte, found bool, err error) {
	for {
		part, err := mr.NextPart()
		if errors.Is(err, io.EOF) {
			return nil, false, nil
		}
		if err != nil {
			return nil, false, err
		}
		if part.FormName() != imageFieldName {
			_, err = io.Copy(io.Discard, part)
			_ = part.Close()
			if err != nil {
				return nil, false, err
			}
			continue
		}
		data, err = io.ReadAll(io.LimitReader(part, mining.MaxImageBytes+1))
		_ = part.Close()
		return data, true, err
	}
}

func (s *server) OcrImage(ctx context.Context, request api.OcrImageRequestObject) (api.OcrImageResponseObject, error) {
	svc, err := s.miningService()
	if err != nil {
		return nil, err
	}
	userID, err := auth.UserID(ctx)
	if err != nil {
		return nil, err
	}
	image, found, err := readImagePart(request.Body)
	var tooBig *http.MaxBytesError
	switch {
	case errors.As(err, &tooBig):
		return api.OcrImage413JSONResponse(apiErr("payload_too_large", "The picture is too large (at most 4 MB).")), nil
	case err != nil:
		return api.OcrImage400JSONResponse(apiErr(codeInvalidImage, "The upload could not be read; send the picture as the multipart field \"image\".")), nil
	case !found:
		return api.OcrImage400JSONResponse(apiErr(codeInvalidImage, "Send the picture as the multipart field \"image\".")), nil
	}
	text, err := svc.ReadText(ctx, userID, image)
	switch {
	case err == nil:
		return api.OcrImage200JSONResponse(api.MiningOcrResult{Text: text}), nil
	case errors.Is(err, mining.ErrInvalidImage):
		return api.OcrImage400JSONResponse(apiErr(codeInvalidImage, "The picture must be a PNG, JPEG or WebP image.")), nil
	case errors.Is(err, mining.ErrImageTooLarge):
		return api.OcrImage413JSONResponse(apiErr("payload_too_large", "The picture is too large (at most 4 MB).")), nil
	case errors.Is(err, mining.ErrNotAssigned):
		return api.OcrImage409JSONResponse{OcrNotAssignedJSONResponse: api.OcrNotAssignedJSONResponse(
			apiErr(codeOCRNotAssigned, "No AI provider is assigned to OCR; choose one in Settings to read text from pictures."))}, nil
	}
	if code, msg, ok := ocrProblem(err); ok {
		return api.OcrImage502JSONResponse{OcrFailedJSONResponse: api.OcrFailedJSONResponse(apiErr(code, msg))}, nil
	}
	return nil, err
}

func (s *server) TokenizeMiningText(ctx context.Context, request api.TokenizeMiningTextRequestObject) (api.TokenizeMiningTextResponseObject, error) {
	svc, err := s.miningService()
	if err != nil {
		return nil, err
	}
	userID, err := auth.UserID(ctx)
	if err != nil {
		return nil, err
	}
	text := ""
	if request.Body != nil {
		text = request.Body.Text
	}
	got, err := svc.Tokenize(ctx, userID, text)
	if errors.Is(err, mining.ErrInvalidText) {
		return api.TokenizeMiningText400JSONResponse(apiErr(codeInvalidText, "The text must be 1 to 200 characters.")), nil
	}
	if err != nil {
		return nil, err
	}
	return api.TokenizeMiningText200JSONResponse(api.MiningSentence{
		Ja:      got.Sentence.JA,
		Tokens:  storyTokenViews(got.Sentence.Tokens, got.FuriganaThreshold),
		Phrases: storyPhraseViews(got.Sentence.Phrases),
	}), nil
}

// bodyLimitFor is the request body cap of a request: its route's own when it has one, else
// the server-wide default.
func (s *server) bodyLimitFor(r *http.Request) int64 {
	if n, ok := routeBodyLimits[r.Method+" "+r.URL.Path]; ok {
		return max(n, s.maxBody)
	}
	return s.maxBody
}
