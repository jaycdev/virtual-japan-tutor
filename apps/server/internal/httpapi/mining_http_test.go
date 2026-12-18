package httpapi_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth/authtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/httpapi"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/itemlist"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining/miningtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/story"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/story/storytest"
)

// Mining's OCR and Tokenize endpoints over HTTP (ADR 0020). The vision provider is a fake
// OpenAI-compatible server; tokenizing runs the real tokeniser over fake dictionary, Known
// Item and catalogue sources.

var (
	testPNG  = append([]byte("\x89PNG\r\n\x1a\n"), "pixels"...)
	testWebP = append([]byte("RIFF\x10\x00\x00\x00WEBPVP8 "), "pixels"...)
)

// miningDictionary links the words of 「この頃は暑い。」, each to its own entry.
type miningDictionary map[string]story.VocabHit

func (d miningDictionary) Lookup(_ context.Context, surface, _ string) (story.VocabHit, bool, error) {
	h, ok := d[surface]
	return h, ok, nil
}

type miningKnown map[int64]story.KnownView

func (k miningKnown) KnownVocab(_ context.Context, _ uuid.UUID, seqs []int64) (map[int64]story.KnownView, error) {
	out := map[int64]story.KnownView{}
	for _, s := range seqs {
		if v, ok := k[s]; ok {
			out[s] = v
		}
	}
	return out, nil
}

// miningCatalogue hints は and finds the Phrase この頃.
type miningCatalogue struct{}

func (miningCatalogue) GrammarHints(_ context.Context, _ uuid.UUID, surfaces []string) (map[string]story.GrammarHint, error) {
	out := map[string]story.GrammarHint{}
	for _, s := range surfaces {
		if s == "は" {
			level := 3
			out[s] = story.GrammarHint{GrammarPointID: 12, Pattern: "は", Meaning: "topic marker", JLPTLevel: "N5", SRSLevel: &level}
		}
	}
	return out, nil
}

func (miningCatalogue) DetectPhrases(_ context.Context, sentences []story.Sentence) error {
	for i := range sentences {
		if strings.HasPrefix(sentences[i].JA, "この頃") {
			sentences[i].Phrases = []story.Phrase{{Start: 0, End: 3, EntSeq: 7100, JA: "この頃", EN: "these days"}}
		}
	}
	return nil
}

type miningEnv struct {
	e      env
	alice  string // Authorization headers
	bob    string
	vision *upstream
	story  *upstream
	store  *miningtest.MemStore
	lists  *memItemListStore // where the Mined List lives
	jobs   []func()          // background work (translations) held until runJobs
}

// dictionaryEntries holds the entries 1 to 9999; any other does not exist.
type dictionaryEntries struct{}

func (dictionaryEntries) KnownEntSeqs(_ context.Context, seqs []int64) (map[int64]bool, error) {
	out := map[int64]bool{}
	for _, s := range seqs {
		if s >= 1 && s <= 9999 {
			out[s] = true
		}
	}
	return out, nil
}

func newMiningEnv(t *testing.T) *miningEnv {
	t.Helper()
	clock := authtest.NewFakeClock()
	authSvc := auth.NewService(authtest.NewMemStore(), auth.Options{TTL: time.Hour, Now: clock.Now, PasswordParams: authtest.FastPasswordParams})
	for _, name := range []string{"alice", "bob"} {
		if _, err := authSvc.CreateUser(context.Background(), name, password); err != nil {
			t.Fatal(err)
		}
	}
	ai := newAI(t)
	storySvc := story.NewService(storytest.New(), nil, nil, nil, nil, story.Settings{}, nil)
	dictionary := miningDictionary{
		"この": {EntSeq: 7001, JA: "この", Readings: []string{"この"}},
		"頃":  {EntSeq: 7002, JA: "頃", Readings: []string{"ころ", "ごろ"}},
		"暑い": {EntSeq: 7003, JA: "暑い", Readings: []string{"あつい"}},
	}
	known := miningKnown{7003: {IsKnown: true, SRSLevel: 6}}
	o := &miningEnv{store: miningtest.NewMemStore(), lists: newMemItemListStore()}
	svc := mining.NewService(ai, story.NewAnalyser(dictionary, known, miningCatalogue{}), storySvc,
		o.store, itemlist.NewService(o.lists), dictionaryEntries{},
		mining.WithBackground(func(job func()) { o.jobs = append(o.jobs, job) }))

	o.e = env{h: httpapi.New(fakeDB{}, authSvc, httpapi.WithAIProviders(ai), httpapi.WithMining(svc)), svc: authSvc, clock: clock, ai: ai}
	o.alice = "Bearer " + o.e.login(t, "alice")
	o.bob = "Bearer " + o.e.login(t, "bob")
	return o
}

// runJobs runs the background work the server started, as it would have on its own.
func (o *miningEnv) runJobs() {
	jobs := o.jobs
	o.jobs = nil
	for _, j := range jobs {
		j()
	}
}

// assign saves up as a provider for alice and assigns it to the task.
func (o *miningEnv) assign(t *testing.T, task string, up *upstream) {
	t.Helper()
	rec := o.e.do(t, "POST", "/ai-providers", o.alice, map[string]any{"name": task + " provider", "baseUrl": up.URL, "model": "test-model", "apiKey": apiKey})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create provider = %d %s", rec.Code, rec.Body)
	}
	var p api.AiProvider
	mustJSON(t, rec, &p)
	if rec := o.e.do(t, "PUT", "/ai-tasks/"+task, o.alice, map[string]any{"providerId": p.Id}); rec.Code != http.StatusOK {
		t.Fatalf("assign %s = %d %s", task, rec.Code, rec.Body)
	}
}

// assignOCR saves up as a provider for alice and assigns it to the ocr task.
func (o *miningEnv) assignOCR(t *testing.T, up *upstream) {
	t.Helper()
	o.vision = up
	o.assign(t, "ocr", up)
}

// assignStory does the same for the story task, which translates Mined Sentences.
func (o *miningEnv) assignStory(t *testing.T, up *upstream) {
	t.Helper()
	o.story = up
	o.assign(t, "story", up)
}

// visionReplying is a vision provider that answers every request with text.
func visionReplying(t *testing.T, text string) *upstream {
	return newUpstream(t, func(w http.ResponseWriter, _ map[string]any) { chatOK(w, text) })
}

// uploadImage POSTs data as the `image` part of a multipart body, declaring it as declared.
func (e env) uploadImage(t *testing.T, authHeader string, data []byte, declared string) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	h := textproto.MIMEHeader{}
	h.Set("Content-Disposition", `form-data; name="image"; filename="box.png"`)
	h.Set("Content-Type", declared)
	part, err := mw.CreatePart(h)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = part.Write(data)
	_ = mw.Close()
	return e.postMultipart(authHeader, mw.FormDataContentType(), &body)
}

func (e env) postMultipart(authHeader, contentType string, body *bytes.Buffer) *httptest.ResponseRecorder {
	req := httptest.NewRequest("POST", "/mining/ocr", body)
	req.Header.Set("Content-Type", contentType)
	if authHeader != "" {
		req.Header.Set("Authorization", authHeader)
	}
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

// --- OCR ---

func TestOCRReadsTheTextFromThePicture(t *testing.T) {
	o := newMiningEnv(t)
	var sent map[string]any
	o.assignOCR(t, newUpstream(t, func(w http.ResponseWriter, body map[string]any) {
		sent = body
		chatOK(w, "  今日はいい天気ですね。\n")
	}))

	rec := o.e.uploadImage(t, o.alice, testPNG, "image/png")
	if rec.Code != http.StatusOK {
		t.Fatalf("ocr = %d %s", rec.Code, rec.Body)
	}
	var got api.MiningOcrResult
	mustJSON(t, rec, &got)
	if got.Text != "今日はいい天気ですね。" {
		t.Errorf("text = %q", got.Text)
	}
	raw, _ := json.Marshal(sent)
	if want := "data:image/png;base64," + base64.StdEncoding.EncodeToString(testPNG); !strings.Contains(string(raw), want) {
		t.Errorf("the provider was not sent the picture as a data URL: %s", raw)
	}
	if o.vision.lastAuth() != "Bearer "+apiKey {
		t.Errorf("provider auth = %q", o.vision.lastAuth())
	}
}

func TestOCROfAPictureWithNoTextIsAnEmptyTextNotAnError(t *testing.T) {
	o := newMiningEnv(t)
	o.assignOCR(t, visionReplying(t, ""))
	rec := o.e.uploadImage(t, o.alice, testPNG, "image/png")
	if rec.Code != http.StatusOK {
		t.Fatalf("ocr = %d %s, want 200", rec.Code, rec.Body)
	}
	var got api.MiningOcrResult
	mustJSON(t, rec, &got)
	if got.Text != "" {
		t.Errorf("text = %q, want empty", got.Text)
	}
}

func TestOCRChecksThePictureByItsBytesNotTheDeclaredType(t *testing.T) {
	o := newMiningEnv(t)
	o.assignOCR(t, visionReplying(t, "はい"))

	// WebP declared as a PNG is fine: the bytes decide what it is.
	if rec := o.e.uploadImage(t, o.alice, testWebP, "image/png"); rec.Code != http.StatusOK {
		t.Fatalf("webp = %d %s", rec.Code, rec.Body)
	}
	// Text declared as a PNG is not a picture.
	wantError(t, o.e.uploadImage(t, o.alice, []byte("not a picture"), "image/png"), http.StatusBadRequest, "invalid_image")
	// A GIF is a picture, but not one OCR takes.
	wantError(t, o.e.uploadImage(t, o.alice, []byte("GIF89a\x01\x00\x01\x00"), "image/gif"), http.StatusBadRequest, "invalid_image")
	wantError(t, o.e.uploadImage(t, o.alice, nil, "image/png"), http.StatusBadRequest, "invalid_image")
}

func TestOCRWithoutAnImagePartIsInvalid(t *testing.T) {
	o := newMiningEnv(t)
	o.assignOCR(t, visionReplying(t, "はい"))
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	_ = mw.WriteField("note", "no picture here")
	_ = mw.Close()
	wantError(t, o.e.postMultipart(o.alice, mw.FormDataContentType(), &body), http.StatusBadRequest, "invalid_image")
}

func TestOCROfAnythingButMultipartIsBadRequest(t *testing.T) {
	o := newMiningEnv(t)
	o.assignOCR(t, visionReplying(t, "はい"))
	wantError(t, o.e.do(t, "POST", "/mining/ocr", o.alice, map[string]any{"image": "x"}), http.StatusBadRequest, "bad_request")
}

func TestOCRAcceptsAPictureOverTheDefaultBodyCapUpToFourMegabytes(t *testing.T) {
	o := newMiningEnv(t)
	o.assignOCR(t, visionReplying(t, "はい"))
	atCap := append(append([]byte(nil), testPNG...), make([]byte, mining.MaxImageBytes-len(testPNG))...)
	if rec := o.e.uploadImage(t, o.alice, atCap, "image/png"); rec.Code != http.StatusOK {
		t.Fatalf("a 4 MB picture = %d %s", rec.Code, rec.Body)
	}
	// One byte over the picture cap is refused by the handler, and a body far over the
	// route's cap is refused before it is read.
	wantError(t, o.e.uploadImage(t, o.alice, append(atCap, 0), "image/png"), http.StatusRequestEntityTooLarge, "payload_too_large")
	huge := append(append([]byte(nil), testPNG...), make([]byte, 6<<20)...)
	wantError(t, o.e.uploadImage(t, o.alice, huge, "image/png"), http.StatusRequestEntityTooLarge, "payload_too_large")
}

func TestOtherRoutesKeepTheDefaultBodyCap(t *testing.T) {
	o := newMiningEnv(t)
	big := `{"text":"` + strings.Repeat("a", 2<<20) + `"}`
	wantError(t, o.e.do(t, "POST", "/mining/tokenize", o.alice, big), http.StatusRequestEntityTooLarge, "payload_too_large")
}

func TestOCRWithNoProviderAssignedHasItsOwnCode(t *testing.T) {
	o := newMiningEnv(t)
	wantError(t, o.e.uploadImage(t, o.alice, testPNG, "image/png"), http.StatusConflict, "ocr_not_assigned")
}

func TestOCRProviderFailuresSayHowTheyFailed(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		body   string
		code   string
	}{
		{"key rejected", 401, `{"error":{"message":"bad key"}}`, "ocr_auth"},
		{"no chat endpoint", 404, `404 page not found`, "ocr_unsupported"},
		{"rate limited", 429, `{"error":{"message":"slow down"}}`, "ocr_rate_limited"},
		{"model without vision", 400, `{"error":{"message":"this model does not support images"}}`, "ocr_rejected"},
		{"server error", 500, `{"error":{"message":"boom"}}`, "ocr_failed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			o := newMiningEnv(t)
			o.assignOCR(t, newUpstream(t, func(w http.ResponseWriter, _ map[string]any) {
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			rec := o.e.uploadImage(t, o.alice, testPNG, "image/png")
			wantError(t, rec, http.StatusBadGateway, tc.code)
			assertNoKey(t, "ocr error", rec.Body.String())
		})
	}
}

func TestOCRRequiresASession(t *testing.T) {
	o := newMiningEnv(t)
	wantError(t, o.e.uploadImage(t, "", testPNG, "image/png"), http.StatusUnauthorized, "unauthorized")
}

// --- Tokenize ---

func TestTokenizeSplitsTextIntoLinkedTokens(t *testing.T) {
	o := newMiningEnv(t)
	rec := o.e.do(t, "POST", "/mining/tokenize", o.alice, map[string]any{"text": "  この頃は暑い。 "})
	if rec.Code != http.StatusOK {
		t.Fatalf("tokenize = %d %s", rec.Code, rec.Body)
	}
	var got api.MiningSentence
	mustJSON(t, rec, &got)
	if got.Ja != "この頃は暑い。" {
		t.Fatalf("ja = %q, want the trimmed text", got.Ja)
	}
	byName := map[string]api.StoryToken{}
	for _, tok := range got.Tokens {
		byName[tok.Surface] = tok
	}
	kono, atsui, wa := byName["この"], byName["暑い"], byName["は"]
	if kono.EntSeq == nil || *kono.EntSeq != 7001 || kono.Tag != api.Unknown || kono.Start != 0 || kono.End != 2 {
		t.Errorf("この = %+v", kono)
	}
	if atsui.EntSeq == nil || *atsui.EntSeq != 7003 || atsui.Tag != api.Known || atsui.SrsLevel == nil || *atsui.SrsLevel != 6 {
		t.Errorf("暑い = %+v, want a Known Item at SRS Level 6", atsui)
	}
	if atsui.Reading == nil || *atsui.Reading != "あつい" {
		t.Errorf("暑い reading = %v", atsui.Reading)
	}
	if wa.EntSeq != nil || wa.GrammarHint == nil || wa.GrammarHint.Meaning != "topic marker" || wa.GrammarHint.GrammarPointId != "12" {
		t.Errorf("は = %+v, want an unlinked particle with the catalogue hint", wa)
	}
	if len(got.Phrases) != 1 || got.Phrases[0].Ja != "この頃" || got.Phrases[0].Start != 0 || got.Phrases[0].End != 3 {
		t.Errorf("phrases = %+v", got.Phrases)
	}
}

func TestTokenizeLeavesNoNullListsForClients(t *testing.T) {
	o := newMiningEnv(t)
	rec := o.e.do(t, "POST", "/mining/tokenize", o.alice, map[string]any{"text": "あ"})
	if rec.Code != http.StatusOK {
		t.Fatalf("tokenize = %d %s", rec.Code, rec.Body)
	}
	if strings.Contains(rec.Body.String(), "null") {
		t.Errorf("body = %s, want empty lists, never null", rec.Body)
	}
}

func TestTokenizeTextMustBeOneToTwoHundredCharacters(t *testing.T) {
	o := newMiningEnv(t)
	for _, text := range []string{"あ", strings.Repeat("あ", 200)} {
		if rec := o.e.do(t, "POST", "/mining/tokenize", o.alice, map[string]any{"text": text}); rec.Code != http.StatusOK {
			t.Errorf("%d characters = %d %s", len([]rune(text)), rec.Code, rec.Body)
		}
	}
	for _, text := range []string{"", " \n　", strings.Repeat("あ", 201)} {
		wantError(t, o.e.do(t, "POST", "/mining/tokenize", o.alice, map[string]any{"text": text}), http.StatusBadRequest, "invalid_text")
	}
	wantError(t, o.e.do(t, "POST", "/mining/tokenize", o.alice, "{not json"), http.StatusBadRequest, "bad_request")
}

func TestTokenizeRequiresASession(t *testing.T) {
	o := newMiningEnv(t)
	wantError(t, o.e.do(t, "POST", "/mining/tokenize", "", map[string]any{"text": "あ"}), http.StatusUnauthorized, "unauthorized")
}

// --- Device Tokens ---

func TestADeviceTokenWithMiningWriteReachesOCRAndTokenize(t *testing.T) {
	o := newMiningEnv(t)
	o.assignOCR(t, visionReplying(t, "おはよう"))
	scanner := "Bearer " + o.e.createDeviceToken(t, strings.TrimPrefix(o.alice, "Bearer "), "Scanner", "mining:write").Token

	if rec := o.e.uploadImage(t, scanner, testPNG, "image/png"); rec.Code != http.StatusOK {
		t.Errorf("ocr with mining:write = %d %s", rec.Code, rec.Body)
	}
	if rec := o.e.do(t, "POST", "/mining/tokenize", scanner, map[string]any{"text": "おはよう"}); rec.Code != http.StatusOK {
		t.Errorf("tokenize with mining:write = %d %s", rec.Code, rec.Body)
	}
}

func TestADeviceTokenWithOnlyMiningReadIsRefusedOCRAndTokenize(t *testing.T) {
	o := newMiningEnv(t)
	o.assignOCR(t, visionReplying(t, "おはよう"))
	reader := "Bearer " + o.e.createDeviceToken(t, strings.TrimPrefix(o.alice, "Bearer "), "Companion", "mining:read").Token

	wantError(t, o.e.uploadImage(t, reader, testPNG, "image/png"), http.StatusForbidden, "insufficient_scope")
	wantError(t, o.e.do(t, "POST", "/mining/tokenize", reader, map[string]any{"text": "おはよう"}), http.StatusForbidden, "insufficient_scope")
	if o.vision.lastAuth() != "" {
		t.Error("the provider was called for a Device Token without the scope")
	}
}
