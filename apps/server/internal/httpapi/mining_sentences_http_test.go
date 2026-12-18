package httpapi_test

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"slices"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/itemlist"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining"
)

// The Mined Sentence endpoints over HTTP (issue #150, ADR 0019): saving with media,
// duplicates and merging, reading, editing, deleting, translating again, and which Device
// Token scope reaches what.

// --- hand-built media ---

// webpOfWidth is a lossy WebP header of the given width: all the server reads of it.
func webpOfWidth(width int) []byte {
	chunk := []byte{0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a}
	chunk = binary.LittleEndian.AppendUint16(chunk, uint16(width))
	chunk = binary.LittleEndian.AppendUint16(chunk, 720)
	body := append([]byte("WEBPVP8 "), binary.LittleEndian.AppendUint32(nil, uint32(len(chunk)))...)
	body = append(body, chunk...)
	return append(append([]byte("RIFF"), binary.LittleEndian.AppendUint32(nil, uint32(len(body)))...), body...)
}

// opusOfSamples is an Opus-in-Ogg stream playing for the given number of samples at 48 kHz.
func opusOfSamples(samples int64) []byte {
	head := append([]byte("OpusHead\x01\x01"), 0, 0) // pre-skip 0
	head = binary.LittleEndian.AppendUint32(head, 48000)
	head = append(head, 0, 0, 0)
	return append(oggPageOf(0, head), oggPageOf(samples, bytes.Repeat([]byte{7}, 100))...)
}

func padded(data []byte, size int) []byte {
	return append(data[:len(data):len(data)], make([]byte, size-len(data))...)
}

// opusOfSize is a valid three-second Opus-in-Ogg stream of exactly size bytes: filler pages
// that end no packet, then the last page, whose packet takes up the slack.
func opusOfSize(size int) []byte {
	const headPage, filler, lastOverhead = 47, 128, 28 // bytes: OpusHead page, a page of 100, a last page's header
	n := (size - headPage - lastOverhead - 100) / filler
	last := size - headPage - lastOverhead - n*filler
	out := opusOfSamples(0)[:headPage]
	for range n {
		out = append(out, oggPageOf(-1, bytes.Repeat([]byte{7}, 100))...)
	}
	return append(out, oggPageOf(48000*3, bytes.Repeat([]byte{7}, last))...)
}

func oggPageOf(granule int64, packet []byte) []byte {
	p := []byte("OggS\x00\x00")
	p = binary.LittleEndian.AppendUint64(p, uint64(granule))
	p = append(p, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, byte(len(packet)))
	return append(p, packet...)
}

var (
	goodSnapshot  = webpOfWidth(640)
	goodVoiceClip = opusOfSamples(48000 * 3)
)

// --- requests ---

// saveRaw POSTs a multipart form of text fields and files.
func (o *miningEnv) saveRaw(t *testing.T, authHeader string, fields map[string]string, files map[string][]byte) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	for name, value := range fields {
		_ = mw.WriteField(name, value)
	}
	for name, data := range files {
		h := textproto.MIMEHeader{}
		h.Set("Content-Disposition", fmt.Sprintf(`form-data; name=%q; filename="file"`, name))
		h.Set("Content-Type", "application/octet-stream")
		part, err := mw.CreatePart(h)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = part.Write(data)
	}
	_ = mw.Close()
	req := httptest.NewRequest("POST", "/mining/sentences", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	if authHeader != "" {
		req.Header.Set("Authorization", authHeader)
	}
	rec := httptest.NewRecorder()
	o.e.h.ServeHTTP(rec, req)
	return rec
}

func targetsJSON(targets ...api.MinedSentenceTarget) string {
	raw, _ := json.Marshal(targets)
	return string(raw)
}

func tw(entSeq int64, spelling string) api.MinedSentenceTarget {
	return api.MinedSentenceTarget{EntSeq: entSeq, Spelling: spelling}
}

// saveFields is a valid save of 「おはよう」 with the Target Word おはよう, changed by what is
// given (a field set to "-" is left out).
func saveFields(overrides map[string]string) map[string]string {
	fields := map[string]string{"text": "おはよう", "source": "Persona 5", "targets": targetsJSON(tw(1, "おはよう"))}
	for k, v := range overrides {
		if v == "-" {
			delete(fields, k)
		} else {
			fields[k] = v
		}
	}
	return fields
}

// mine saves as alice and returns the Mined Sentence.
func (o *miningEnv) mine(t *testing.T, overrides map[string]string, files map[string][]byte) api.MinedSentence {
	t.Helper()
	rec := o.saveRaw(t, o.alice, saveFields(overrides), files)
	if rec.Code != http.StatusCreated {
		t.Fatalf("save = %d %s", rec.Code, rec.Body)
	}
	var got api.MinedSentence
	mustJSON(t, rec, &got)
	return got
}

func (o *miningEnv) get(t *testing.T, authHeader, path string) *httptest.ResponseRecorder {
	t.Helper()
	return o.e.do(t, "GET", path, authHeader, nil)
}

// minedListRefs is the vocabulary refs on every Mined List (one per user who mined), sorted,
// and how many Mined Lists there are.
func (o *miningEnv) minedListRefs() (refs []string, lists int) {
	for id, l := range o.lists.lists {
		if l.Name != itemlist.MinedListName {
			continue
		}
		lists++
		for _, it := range o.lists.items[id] {
			refs = append(refs, it.Kind+":"+it.Ref)
		}
	}
	sort.Strings(refs)
	return refs, lists
}

// --- save ---

func TestSavingAMinedSentenceKeepsItAndItsMedia(t *testing.T) {
	o := newMiningEnv(t)
	rec := o.saveRaw(t, o.alice, saveFields(map[string]string{
		"text": "  この頃は暑い。 ", "source": " Persona 5 ", "targets": targetsJSON(tw(7002, "頃"), tw(7003, "暑い")),
	}), map[string][]byte{"snapshot": goodSnapshot, "voiceClip": goodVoiceClip})
	if rec.Code != http.StatusCreated {
		t.Fatalf("save = %d %s", rec.Code, rec.Body)
	}
	var got api.MinedSentence
	mustJSON(t, rec, &got)
	if got.Id == uuid.Nil || got.Text != "この頃は暑い。" || got.Source != "Persona 5" || !got.HasSnapshot || !got.HasVoiceClip {
		t.Fatalf("sentence = %+v", got)
	}
	if len(got.Targets) != 2 || got.Targets[0] != tw(7002, "頃") || got.Targets[1] != tw(7003, "暑い") {
		t.Errorf("targets = %+v, want both, in order", got.Targets)
	}
	if got.Translation != nil {
		t.Errorf("translation = %q, want none until the background job has run", *got.Translation)
	}

	snap := o.get(t, o.alice, "/mining/sentences/"+got.Id.String()+"/snapshot")
	if snap.Code != http.StatusOK || snap.Header().Get("Content-Type") != "image/webp" || !bytes.Equal(snap.Body.Bytes(), goodSnapshot) {
		t.Errorf("snapshot = %d %q, %d bytes", snap.Code, snap.Header().Get("Content-Type"), snap.Body.Len())
	}
	if cc := snap.Header().Get("Cache-Control"); !strings.Contains(cc, "private") {
		t.Errorf("snapshot Cache-Control = %q, want private", cc)
	}
	clip := o.get(t, o.alice, "/mining/sentences/"+got.Id.String()+"/voice-clip")
	if clip.Code != http.StatusOK || clip.Header().Get("Content-Type") != "audio/ogg" || !bytes.Equal(clip.Body.Bytes(), goodVoiceClip) {
		t.Errorf("voice clip = %d %q, %d bytes", clip.Code, clip.Header().Get("Content-Type"), clip.Body.Len())
	}
	if cc := clip.Header().Get("Cache-Control"); !strings.Contains(cc, "private") {
		t.Errorf("voice clip Cache-Control = %q, want private", cc)
	}
}

func TestAMinedSentenceNeedsNoSourceOrMedia(t *testing.T) {
	o := newMiningEnv(t)
	got := o.mine(t, map[string]string{"source": "-"}, nil)
	if got.Source != "" || got.HasSnapshot || got.HasVoiceClip {
		t.Errorf("sentence = %+v", got)
	}
	wantError(t, o.get(t, o.alice, "/mining/sentences/"+got.Id.String()+"/snapshot"), http.StatusNotFound, "not_found")
	wantError(t, o.get(t, o.alice, "/mining/sentences/"+got.Id.String()+"/voice-clip"), http.StatusNotFound, "not_found")
}

func TestSavingRefusesWhatIsNotAMinedSentenceWithADistinctCodeForEach(t *testing.T) {
	long := strings.Repeat("あ", 201)
	manyTargets := make([]api.MinedSentenceTarget, mining.MaxTargets+1)
	for i := range manyTargets {
		manyTargets[i] = tw(1, "x")
	}
	for _, tc := range []struct {
		name   string
		fields map[string]string
		files  map[string][]byte
		status int
		code   string
	}{
		{"no text", map[string]string{"text": "-"}, nil, 400, "invalid_text"},
		{"blank text", map[string]string{"text": " \n "}, nil, 400, "invalid_text"},
		{"text over 200 characters", map[string]string{"text": long}, nil, 400, "invalid_text"},
		{"a Source over 100 characters", map[string]string{"source": strings.Repeat("a", 101)}, nil, 400, "invalid_source"},
		{"no targets", map[string]string{"targets": "-"}, nil, 400, "invalid_targets"},
		{"an empty target list", map[string]string{"targets": "[]"}, nil, 400, "invalid_targets"},
		{"targets that are not JSON", map[string]string{"targets": "{nope"}, nil, 400, "invalid_targets"},
		{"too many targets", map[string]string{"targets": targetsJSON(manyTargets...)}, nil, 400, "invalid_targets"},
		{"a target without a spelling", map[string]string{"targets": targetsJSON(tw(1, ""))}, nil, 400, "invalid_targets"},
		{"a target without an entry", map[string]string{"targets": `[{"spelling":"あ"}]`}, nil, 400, "invalid_targets"},
		{"an entry the dictionary lacks", map[string]string{"targets": targetsJSON(tw(1, "あ"), tw(99999, "い"))}, nil, 400, "unknown_entry"},
		{"a merge flag that is not a boolean", map[string]string{"merge": "maybe"}, nil, 400, "bad_request"},
		{"a Snapshot that is not WebP", nil, map[string][]byte{"snapshot": testPNG}, 400, "snapshot_not_webp"},
		{"an empty Snapshot", nil, map[string][]byte{"snapshot": {}}, 400, "snapshot_not_webp"},
		{"a Snapshot over 1280 pixels wide", nil, map[string][]byte{"snapshot": webpOfWidth(1281)}, 400, "snapshot_too_wide"},
		{"a Snapshot over 1 MB", nil, map[string][]byte{"snapshot": padded(goodSnapshot, mining.MaxSnapshotBytes+1)}, 413, "snapshot_too_large"},
		{"a Voice Clip that is not Opus", nil, map[string][]byte{"voiceClip": []byte("ID3 and an mp3")}, 400, "voice_clip_not_opus"},
		{"a Voice Clip over 15 seconds", nil, map[string][]byte{"voiceClip": opusOfSamples(48000*15 + 1)}, 400, "voice_clip_too_long"},
		{"a Voice Clip over 300 KB", nil, map[string][]byte{"voiceClip": padded(goodVoiceClip, mining.MaxVoiceClipBytes+1)}, 413, "voice_clip_too_large"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			o := newMiningEnv(t)
			wantError(t, o.saveRaw(t, o.alice, saveFields(tc.fields), tc.files), tc.status, tc.code)
			if o.store.Len() != 0 {
				t.Error("a refused save kept a sentence")
			}
			if refs, lists := o.minedListRefs(); len(refs) != 0 || lists != 0 {
				t.Errorf("a refused save touched the Mined List: %v, %d lists", refs, lists)
			}
		})
	}
}

func TestSavingAcceptsBothFilesAtTheirLimits(t *testing.T) {
	o := newMiningEnv(t)
	rec := o.saveRaw(t, o.alice, saveFields(nil), map[string][]byte{
		"snapshot":  padded(webpOfWidth(1280), mining.MaxSnapshotBytes),
		"voiceClip": opusOfSize(mining.MaxVoiceClipBytes),
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("a 1 MB, 1280 px Snapshot with a 300 KB Voice Clip = %d %s", rec.Code, rec.Body)
	}
}

func TestSavingARequestFarOverTheRouteCapIsRefusedBeforeItIsRead(t *testing.T) {
	o := newMiningEnv(t)
	huge := make([]byte, 4<<20)
	wantError(t, o.saveRaw(t, o.alice, saveFields(nil), map[string][]byte{"snapshot": huge}), http.StatusRequestEntityTooLarge, "payload_too_large")
}

func TestSavingNeedsMultipart(t *testing.T) {
	o := newMiningEnv(t)
	wantError(t, o.e.do(t, "POST", "/mining/sentences", o.alice, map[string]any{"text": "あ"}), http.StatusBadRequest, "bad_request")
}

func TestSavingRequiresASession(t *testing.T) {
	o := newMiningEnv(t)
	wantError(t, o.saveRaw(t, "", saveFields(nil), nil), http.StatusUnauthorized, "unauthorized")
}

// --- the Mined List ---

func TestSavingAddsItsTargetWordsToTheMinedList(t *testing.T) {
	o := newMiningEnv(t)
	o.mine(t, map[string]string{"targets": targetsJSON(tw(7002, "頃"), tw(7003, "暑い"))}, nil)
	o.mine(t, map[string]string{"text": "こんにちは", "targets": targetsJSON(tw(7003, "暑い"), tw(5, "x"))}, nil)

	refs, lists := o.minedListRefs()
	if want := []string{"vocabulary:5", "vocabulary:7002", "vocabulary:7003"}; !slices.Equal(refs, want) || lists != 1 {
		t.Errorf("Mined List = %v in %d lists, want %v in one", refs, lists, want)
	}
}

// --- duplicates and merging ---

func TestSavingADuplicateSavesNothingAndAnswersWithTheExistingSentence(t *testing.T) {
	o := newMiningEnv(t)
	first := o.mine(t, map[string]string{"text": "この頃は暑い。"}, nil)

	rec := o.saveRaw(t, o.alice, saveFields(map[string]string{"text": "この頃は 暑い。", "targets": targetsJSON(tw(7002, "頃"))}),
		map[string][]byte{"snapshot": goodSnapshot})
	if rec.Code != http.StatusConflict {
		t.Fatalf("save of a duplicate = %d %s", rec.Code, rec.Body)
	}
	var dup api.MinedSentenceDuplicate
	mustJSON(t, rec, &dup)
	if dup.Code != "duplicate_mined_sentence" || dup.Message == "" || dup.Existing.Id != first.Id || dup.Existing.Text != "この頃は暑い。" {
		t.Errorf("409 body = %+v, want the code and the existing sentence", dup)
	}
	if o.store.Len() != 1 {
		t.Errorf("%d sentences kept, want the first only", o.store.Len())
	}
	if refs, _ := o.minedListRefs(); !slices.Equal(refs, []string{"vocabulary:1"}) {
		t.Errorf("Mined List = %v, want the refused save's word not on it", refs)
	}
}

func TestTheSameTextFromAnotherSourceIsNotADuplicate(t *testing.T) {
	o := newMiningEnv(t)
	o.mine(t, nil, nil)
	o.mine(t, map[string]string{"source": "Another game"}, nil)
	o.mine(t, map[string]string{"source": "-"}, nil)
	if o.store.Len() != 3 {
		t.Errorf("%d sentences kept, want 3", o.store.Len())
	}
}

func TestMergingAddsTargetWordsAndKeepsTheMediaUnlessToldToReplaceThem(t *testing.T) {
	o := newMiningEnv(t)
	first := o.mine(t, nil, map[string][]byte{"snapshot": goodSnapshot, "voiceClip": goodVoiceClip})
	newSnapshot, newClip := webpOfWidth(320), opusOfSamples(48000)
	media := map[string][]byte{"snapshot": newSnapshot, "voiceClip": newClip}
	path := "/mining/sentences/" + first.Id.String()

	rec := o.saveRaw(t, o.alice, saveFields(map[string]string{"merge": "true", "targets": targetsJSON(tw(1, "おはよう"), tw(2, "はよ"))}), media)
	if rec.Code != http.StatusOK {
		t.Fatalf("merge = %d %s", rec.Code, rec.Body)
	}
	var merged api.MinedSentence
	mustJSON(t, rec, &merged)
	if merged.Id != first.Id || len(merged.Targets) != 2 || merged.Targets[1] != tw(2, "はよ") {
		t.Errorf("merged = %+v, want the first sentence with the new Target Word added", merged)
	}
	if got := o.get(t, o.alice, path+"/snapshot").Body.Bytes(); !bytes.Equal(got, goodSnapshot) {
		t.Error("the Snapshot was replaced without replaceSnapshot")
	}
	if got := o.get(t, o.alice, path+"/voice-clip").Body.Bytes(); !bytes.Equal(got, goodVoiceClip) {
		t.Error("the Voice Clip was replaced without replaceVoiceClip")
	}
	if o.store.Len() != 1 {
		t.Errorf("%d sentences kept, want one", o.store.Len())
	}
	if refs, _ := o.minedListRefs(); !slices.Equal(refs, []string{"vocabulary:1", "vocabulary:2"}) {
		t.Errorf("Mined List = %v, want the merged word on it", refs)
	}

	o.saveRaw(t, o.alice, saveFields(map[string]string{"merge": "true", "replaceSnapshot": "true"}), media)
	if got := o.get(t, o.alice, path+"/snapshot").Body.Bytes(); !bytes.Equal(got, newSnapshot) {
		t.Error("replaceSnapshot did not replace the Snapshot")
	}
	if got := o.get(t, o.alice, path+"/voice-clip").Body.Bytes(); !bytes.Equal(got, goodVoiceClip) {
		t.Error("replaceSnapshot replaced the Voice Clip too")
	}
	o.saveRaw(t, o.alice, saveFields(map[string]string{"merge": "true", "replaceVoiceClip": "true"}), media)
	if got := o.get(t, o.alice, path+"/voice-clip").Body.Bytes(); !bytes.Equal(got, newClip) {
		t.Error("replaceVoiceClip did not replace the Voice Clip")
	}
}

func TestMergingPastFiftyTargetWordsIsRefusedAndChangesNothing(t *testing.T) {
	o := newMiningEnv(t)
	var fifty []api.MinedSentenceTarget
	for i := 1; i <= 50; i++ {
		fifty = append(fifty, tw(int64(i), "w"))
	}
	first := o.mine(t, map[string]string{"targets": targetsJSON(fifty...)}, nil)

	rec := o.saveRaw(t, o.alice, saveFields(map[string]string{"merge": "true", "targets": targetsJSON(tw(51, "x"))}), nil)
	wantError(t, rec, http.StatusBadRequest, "too_many_targets")
	var after api.MinedSentence
	mustJSON(t, o.get(t, o.alice, "/mining/sentences/"+first.Id.String()), &after)
	if len(after.Targets) != 50 {
		t.Errorf("%d Target Words after the refused merge, want 50", len(after.Targets))
	}
}

func TestMergeWithNoDuplicateSavesANewSentence(t *testing.T) {
	o := newMiningEnv(t)
	rec := o.saveRaw(t, o.alice, saveFields(map[string]string{"merge": "true"}), nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("save with merge and no duplicate = %d %s", rec.Code, rec.Body)
	}
}

// --- translation ---

func TestAfterASaveTheStoryProviderTranslatesInTheBackground(t *testing.T) {
	o := newMiningEnv(t)
	o.assignStory(t, newUpstream(t, func(w http.ResponseWriter, _ map[string]any) { chatOK(w, "Good morning.") }))
	got := o.mine(t, nil, nil)
	if got.Translation != nil {
		t.Fatal("the save waited for the translation")
	}
	o.runJobs()
	rec := o.get(t, o.alice, "/mining/sentences/"+got.Id.String())
	var after api.MinedSentence
	mustJSON(t, rec, &after)
	if after.Translation == nil || *after.Translation != "Good morning." {
		t.Errorf("translation = %v", after.Translation)
	}
	if o.story.lastAuth() != "Bearer "+apiKey {
		t.Errorf("the story provider's key was not used: %q", o.story.lastAuth())
	}
}

func TestAFailedBackgroundTranslationLeavesNoTranslationAndTheSaveStands(t *testing.T) {
	o := newMiningEnv(t)
	o.assignStory(t, newUpstream(t, func(w http.ResponseWriter, _ map[string]any) { w.WriteHeader(500) }))
	got := o.mine(t, nil, nil)
	o.runJobs()
	var after api.MinedSentence
	mustJSON(t, o.get(t, o.alice, "/mining/sentences/"+got.Id.String()), &after)
	if after.Translation != nil || after.Id != got.Id {
		t.Errorf("sentence = %+v", after)
	}
}

func TestTranslatingAgainAsksTheProviderNowAndReturnsTheSentence(t *testing.T) {
	o := newMiningEnv(t)
	got := o.mine(t, nil, nil) // no story provider yet: nothing was translated
	o.runJobs()
	o.assignStory(t, newUpstream(t, func(w http.ResponseWriter, _ map[string]any) { chatOK(w, "Good morning.") }))

	rec := o.e.do(t, "POST", "/mining/sentences/"+got.Id.String()+"/translation", o.alice, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("translate = %d %s", rec.Code, rec.Body)
	}
	var after api.MinedSentence
	mustJSON(t, rec, &after)
	if after.Id != got.Id || after.Translation == nil || *after.Translation != "Good morning." {
		t.Errorf("sentence = %+v", after)
	}
}

func TestTranslatingAgainWithNoStoryProviderHasItsOwnCode(t *testing.T) {
	o := newMiningEnv(t)
	got := o.mine(t, nil, nil)
	wantError(t, o.e.do(t, "POST", "/mining/sentences/"+got.Id.String()+"/translation", o.alice, nil), http.StatusConflict, "translation_not_assigned")
}

func TestTranslatingAgainSaysHowTheProviderFailed(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		code   string
	}{
		{"key rejected", 401, "translation_auth"},
		{"rate limited", 429, "translation_rate_limited"},
		{"server error", 500, "translation_failed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			o := newMiningEnv(t)
			o.assignStory(t, newUpstream(t, func(w http.ResponseWriter, _ map[string]any) {
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(`{"error":{"message":"no"}}`))
			}))
			got := o.mine(t, nil, nil)
			rec := o.e.do(t, "POST", "/mining/sentences/"+got.Id.String()+"/translation", o.alice, nil)
			wantError(t, rec, http.StatusBadGateway, tc.code)
			assertNoKey(t, "translation error", rec.Body.String())
		})
	}
}

// --- reading ---

func TestListingPagesNewestFirstWithoutMediaAndFiltersByWordAndSource(t *testing.T) {
	o := newMiningEnv(t)
	var ids []uuid.UUID
	for _, tc := range []struct {
		text, source string
		entSeq       int64
	}{{"a", "Game", 1}, {"b", "Show", 2}, {"c", "Game", 2}, {"d", "-", 3}} {
		ids = append(ids, o.mine(t, map[string]string{"text": tc.text, "source": tc.source, "targets": targetsJSON(tw(tc.entSeq, "x"))},
			map[string][]byte{"snapshot": goodSnapshot}).Id)
		time.Sleep(3 * time.Millisecond)
	}
	list := func(query string) api.MinedSentencePage {
		t.Helper()
		rec := o.get(t, o.alice, "/mining/sentences"+query)
		if rec.Code != http.StatusOK {
			t.Fatalf("list %q = %d %s", query, rec.Code, rec.Body)
		}
		var page api.MinedSentencePage
		mustJSON(t, rec, &page)
		return page
	}
	idsOf := func(p api.MinedSentencePage) []uuid.UUID {
		var out []uuid.UUID
		for _, it := range p.Items {
			out = append(out, it.Id)
		}
		return out
	}

	page := list("?limit=3")
	if page.Total != 4 || page.Limit != 3 || page.Offset != 0 || !slices.Equal(idsOf(page), []uuid.UUID{ids[3], ids[2], ids[1]}) {
		t.Errorf("first page = %+v", page)
	}
	if !page.Items[0].HasSnapshot || page.Items[0].HasVoiceClip {
		t.Errorf("flags = %+v, want a Snapshot and no Voice Clip", page.Items[0])
	}
	if page = list("?limit=3&offset=3"); !slices.Equal(idsOf(page), []uuid.UUID{ids[0]}) || page.Offset != 3 {
		t.Errorf("second page = %+v", page)
	}
	if page = list("?entSeq=2"); page.Total != 2 || !slices.Equal(idsOf(page), []uuid.UUID{ids[2], ids[1]}) {
		t.Errorf("sentences of word 2 = %+v", page)
	}
	if page = list("?source=Game"); page.Total != 2 {
		t.Errorf("sentences from Game = %+v", page)
	}
	if page = list("?source="); page.Total != 1 || page.Items[0].Id != ids[3] {
		t.Errorf("sentences with no Source = %+v, want only the one without", page)
	}
	if page = list("?entSeq=2&source=Game"); page.Total != 1 || page.Items[0].Id != ids[2] {
		t.Errorf("both filters = %+v", page)
	}
	if page = list("?limit=100000"); page.Limit != mining.MaxPageSize {
		t.Errorf("limit = %d, want it bounded to %d", page.Limit, mining.MaxPageSize)
	}
	if raw := o.get(t, o.alice, "/mining/sentences").Body.String(); strings.Contains(raw, "UklGR") {
		t.Error("the list carries media bytes")
	}
}

func TestListingAnEmptyLibraryIsAnEmptyPageNotNull(t *testing.T) {
	o := newMiningEnv(t)
	rec := o.get(t, o.alice, "/mining/sentences")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"items":[]`) {
		t.Errorf("list = %d %s", rec.Code, rec.Body)
	}
	rec = o.get(t, o.alice, "/mining/sources")
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != "[]" {
		t.Errorf("sources = %d %s", rec.Code, rec.Body)
	}
}

func TestSourcesAreCountedWithTheUnnamedOnesUnderAnEmptyName(t *testing.T) {
	o := newMiningEnv(t)
	for i, src := range []string{"Show", "Game", "Game", "-"} {
		o.mine(t, map[string]string{"text": fmt.Sprint("sentence ", i), "source": src}, nil)
	}
	var got []api.MinedSource
	mustJSON(t, o.get(t, o.alice, "/mining/sources"), &got)
	want := []api.MinedSource{{Source: "Game", Count: 2}, {Source: "", Count: 1}, {Source: "Show", Count: 1}}
	sort.Slice(got[1:], func(i, j int) bool { return got[1+i].Source < got[1+j].Source })
	if !slices.Equal(got, want) {
		t.Errorf("sources = %+v, want %+v", got, want)
	}
}

func TestGettingOneSentence(t *testing.T) {
	o := newMiningEnv(t)
	made := o.mine(t, nil, nil)
	var got api.MinedSentence
	mustJSON(t, o.get(t, o.alice, "/mining/sentences/"+made.Id.String()), &got)
	if got.Id != made.Id || got.Text != "おはよう" {
		t.Errorf("sentence = %+v", got)
	}
	wantError(t, o.get(t, o.alice, "/mining/sentences/"+uuid.NewString()), http.StatusNotFound, "not_found")
	wantError(t, o.get(t, o.alice, "/mining/sentences/not-an-id"), http.StatusNotFound, "not_found")
	wantError(t, o.get(t, o.alice, "/mining/sentences/not-an-id/snapshot"), http.StatusNotFound, "not_found")
}

// --- editing and deleting ---

func TestEditingChangesTheTextSourceAndTargetWords(t *testing.T) {
	o := newMiningEnv(t)
	made := o.mine(t, nil, nil)
	o.runJobs()
	rec := o.e.do(t, "PATCH", "/mining/sentences/"+made.Id.String(), o.alice, map[string]any{
		"text": " おはようございます ", "source": "Show", "targets": []api.MinedSentenceTarget{tw(2, "ございます"), tw(1, "おはよう")},
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("edit = %d %s", rec.Code, rec.Body)
	}
	var got api.MinedSentence
	mustJSON(t, rec, &got)
	if got.Text != "おはようございます" || got.Source != "Show" || len(got.Targets) != 2 || got.Targets[0] != tw(2, "ございます") {
		t.Errorf("sentence = %+v", got)
	}
	if refs, _ := o.minedListRefs(); !slices.Equal(refs, []string{"vocabulary:1", "vocabulary:2"}) {
		t.Errorf("Mined List = %v, want the Target Word the edit added on it", refs)
	}
	if len(o.jobs) != 1 {
		t.Errorf("%d translation jobs after changing the text, want 1", len(o.jobs))
	}
}

func TestEditingKeepsWhatItIsNotGiven(t *testing.T) {
	o := newMiningEnv(t)
	made := o.mine(t, nil, map[string][]byte{"snapshot": goodSnapshot})
	var got api.MinedSentence
	mustJSON(t, o.e.do(t, "PATCH", "/mining/sentences/"+made.Id.String(), o.alice, map[string]any{"source": ""}), &got)
	if got.Source != "" || got.Text != "おはよう" || len(got.Targets) != 1 || !got.HasSnapshot {
		t.Errorf("sentence = %+v, want only the Source cleared", got)
	}
}

func TestEditingRefusesWhatSavingRefuses(t *testing.T) {
	o := newMiningEnv(t)
	made := o.mine(t, nil, nil)
	path := "/mining/sentences/" + made.Id.String()
	for name, tc := range map[string]struct {
		body map[string]any
		code string
	}{
		"blank text":      {map[string]any{"text": " "}, "invalid_text"},
		"long text":       {map[string]any{"text": strings.Repeat("あ", 201)}, "invalid_text"},
		"a long Source":   {map[string]any{"source": strings.Repeat("a", 101)}, "invalid_source"},
		"no spelling":     {map[string]any{"targets": []api.MinedSentenceTarget{tw(1, " ")}}, "invalid_targets"},
		"an unknown word": {map[string]any{"targets": []api.MinedSentenceTarget{tw(99999, "x")}}, "unknown_entry"},
	} {
		rec := o.e.do(t, "PATCH", path, o.alice, tc.body)
		if rec.Code != http.StatusBadRequest {
			t.Errorf("%s: edit = %d %s", name, rec.Code, rec.Body)
			continue
		}
		wantError(t, rec, http.StatusBadRequest, tc.code)
	}
}

func TestEditingIntoAnotherSentenceAnswersWithThatSentence(t *testing.T) {
	o := newMiningEnv(t)
	other := o.mine(t, map[string]string{"text": "こんにちは"}, nil)
	made := o.mine(t, nil, nil)
	rec := o.e.do(t, "PATCH", "/mining/sentences/"+made.Id.String(), o.alice, map[string]any{"text": "こんにちは"})
	if rec.Code != http.StatusConflict {
		t.Fatalf("edit = %d %s", rec.Code, rec.Body)
	}
	var dup api.MinedSentenceDuplicate
	mustJSON(t, rec, &dup)
	if dup.Code != "duplicate_mined_sentence" || dup.Existing.Id != other.Id {
		t.Errorf("409 body = %+v", dup)
	}
}

func TestSettingTheTargetWordsToNoneDeletesTheSentenceAndAnswers204(t *testing.T) {
	o := newMiningEnv(t)
	made := o.mine(t, nil, map[string][]byte{"snapshot": goodSnapshot})
	path := "/mining/sentences/" + made.Id.String()
	rec := o.e.do(t, "PATCH", path, o.alice, map[string]any{"targets": []api.MinedSentenceTarget{}})
	if rec.Code != http.StatusNoContent || rec.Body.Len() != 0 {
		t.Fatalf("edit to no Target Words = %d %q, want 204 and no body", rec.Code, rec.Body)
	}
	wantError(t, o.get(t, o.alice, path), http.StatusNotFound, "not_found")
	wantError(t, o.get(t, o.alice, path+"/snapshot"), http.StatusNotFound, "not_found")
}

func TestDeleting(t *testing.T) {
	o := newMiningEnv(t)
	made := o.mine(t, nil, nil)
	path := "/mining/sentences/" + made.Id.String()
	if rec := o.e.do(t, "DELETE", path, o.alice, nil); rec.Code != http.StatusNoContent {
		t.Fatalf("delete = %d %s", rec.Code, rec.Body)
	}
	wantError(t, o.get(t, o.alice, path), http.StatusNotFound, "not_found")
	wantError(t, o.e.do(t, "DELETE", path, o.alice, nil), http.StatusNotFound, "not_found")
	wantError(t, o.e.do(t, "DELETE", "/mining/sentences/not-an-id", o.alice, nil), http.StatusNotFound, "not_found")
	if refs, _ := o.minedListRefs(); !slices.Equal(refs, []string{"vocabulary:1"}) {
		t.Errorf("Mined List = %v, want the words to stay on it", refs)
	}
}

// --- owners ---

func TestAnotherLearnersSentencesAreNotFoundOnEveryRoute(t *testing.T) {
	o := newMiningEnv(t)
	made := o.mine(t, nil, map[string][]byte{"snapshot": goodSnapshot, "voiceClip": goodVoiceClip})
	path := "/mining/sentences/" + made.Id.String()

	wantError(t, o.get(t, o.bob, path), http.StatusNotFound, "not_found")
	wantError(t, o.get(t, o.bob, path+"/snapshot"), http.StatusNotFound, "not_found")
	wantError(t, o.get(t, o.bob, path+"/voice-clip"), http.StatusNotFound, "not_found")
	wantError(t, o.e.do(t, "POST", path+"/translation", o.bob, nil), http.StatusNotFound, "not_found")
	wantError(t, o.e.do(t, "PATCH", path, o.bob, map[string]any{"source": "mine now"}), http.StatusNotFound, "not_found")
	wantError(t, o.e.do(t, "PATCH", path, o.bob, map[string]any{"targets": []api.MinedSentenceTarget{}}), http.StatusNotFound, "not_found")
	wantError(t, o.e.do(t, "DELETE", path, o.bob, nil), http.StatusNotFound, "not_found")

	var page api.MinedSentencePage
	mustJSON(t, o.get(t, o.bob, "/mining/sentences"), &page)
	if page.Total != 0 || len(page.Items) != 0 {
		t.Errorf("bob's list = %+v", page)
	}
	var sources []api.MinedSource
	mustJSON(t, o.get(t, o.bob, "/mining/sources"), &sources)
	if len(sources) != 0 {
		t.Errorf("bob's sources = %+v", sources)
	}
	if rec := o.get(t, o.alice, path); rec.Code != http.StatusOK {
		t.Errorf("alice's sentence after bob's attempts = %d", rec.Code)
	}
	// His own save of the same text is a sentence of his own, not a duplicate of hers.
	rec := o.saveRaw(t, o.bob, saveFields(nil), nil)
	if rec.Code != http.StatusCreated {
		t.Errorf("bob saving the same text = %d %s", rec.Code, rec.Body)
	}
	if _, lists := o.minedListRefs(); lists != 2 {
		t.Errorf("%d Mined Lists, want one each", lists)
	}
}

func TestEveryMinedSentenceRouteRequiresASession(t *testing.T) {
	o := newMiningEnv(t)
	id := uuid.NewString()
	for _, route := range []struct{ method, path string }{
		{"GET", "/mining/sentences"}, {"GET", "/mining/sources"}, {"GET", "/mining/sentences/" + id},
		{"GET", "/mining/sentences/" + id + "/snapshot"}, {"GET", "/mining/sentences/" + id + "/voice-clip"},
		{"PATCH", "/mining/sentences/" + id}, {"DELETE", "/mining/sentences/" + id}, {"POST", "/mining/sentences/" + id + "/translation"},
	} {
		wantError(t, o.e.do(t, route.method, route.path, "", nil), http.StatusUnauthorized, "unauthorized")
	}
}

// --- Device Tokens ---

func TestDeviceTokenScopesDecideWhichMinedSentenceRoutesAreReachable(t *testing.T) {
	o := newMiningEnv(t)
	made := o.mine(t, nil, map[string][]byte{"snapshot": goodSnapshot, "voiceClip": goodVoiceClip})
	session := strings.TrimPrefix(o.alice, "Bearer ")
	id := made.Id.String()

	type call func(authHeader string) *httptest.ResponseRecorder
	calls := map[string]call{
		"list":      func(a string) *httptest.ResponseRecorder { return o.get(t, a, "/mining/sentences") },
		"get":       func(a string) *httptest.ResponseRecorder { return o.get(t, a, "/mining/sentences/"+id) },
		"snapshot":  func(a string) *httptest.ResponseRecorder { return o.get(t, a, "/mining/sentences/"+id+"/snapshot") },
		"voiceClip": func(a string) *httptest.ResponseRecorder { return o.get(t, a, "/mining/sentences/"+id+"/voice-clip") },
		"sources":   func(a string) *httptest.ResponseRecorder { return o.get(t, a, "/mining/sources") },
		"save": func(a string) *httptest.ResponseRecorder {
			return o.saveRaw(t, a, saveFields(map[string]string{"text": "new " + a[len(a)-6:]}), nil)
		},
		"translate": func(a string) *httptest.ResponseRecorder {
			return o.e.do(t, "POST", "/mining/sentences/"+id+"/translation", a, nil)
		},
		"edit": func(a string) *httptest.ResponseRecorder {
			return o.e.do(t, "PATCH", "/mining/sentences/"+id, a, map[string]any{"source": "x"})
		},
		"delete": func(a string) *httptest.ResponseRecorder {
			return o.e.do(t, "DELETE", "/mining/sentences/"+uuid.NewString(), a, nil) // never found: only the scope is tested
		},
	}
	reaches := func(scope string, allowed ...string) {
		t.Helper()
		token := "Bearer " + o.e.createDeviceToken(t, session, "device "+scope, scope).Token
		for name, do := range calls {
			rec := do(token)
			if slices.Contains(allowed, name) {
				if rec.Code == http.StatusForbidden || rec.Code == http.StatusUnauthorized {
					t.Errorf("%s with %s = %d, want it reached", name, scope, rec.Code)
				}
				continue
			}
			wantError(t, rec, http.StatusForbidden, "insufficient_scope")
		}
	}
	reaches("mining:read", "list", "get", "snapshot", "voiceClip", "sources")
	reaches("mining:write", "save", "translate")
	reaches("mining:delete", "delete")
}

func TestADeviceTokenWithMiningWriteCanSaveAndMerge(t *testing.T) {
	o := newMiningEnv(t)
	scanner := "Bearer " + o.e.createDeviceToken(t, strings.TrimPrefix(o.alice, "Bearer "), "Scanner", "mining:write").Token
	rec := o.saveRaw(t, scanner, saveFields(nil), map[string][]byte{"snapshot": goodSnapshot})
	if rec.Code != http.StatusCreated {
		t.Fatalf("save with mining:write = %d %s", rec.Code, rec.Body)
	}
	if rec := o.saveRaw(t, scanner, saveFields(nil), nil); rec.Code != http.StatusConflict {
		t.Errorf("duplicate with mining:write = %d, want 409", rec.Code)
	}
	if rec := o.saveRaw(t, scanner, saveFields(map[string]string{"merge": "true"}), nil); rec.Code != http.StatusOK {
		t.Errorf("merge with mining:write = %d %s", rec.Code, rec.Body)
	}
}

func TestADeviceTokenForTheCompanionReadsSentencesAndMediaOfItsOwnLearnerOnly(t *testing.T) {
	o := newMiningEnv(t)
	made := o.mine(t, nil, map[string][]byte{"snapshot": goodSnapshot})
	companion := "Bearer " + o.e.createDeviceToken(t, strings.TrimPrefix(o.bob, "Bearer "), "Companion", "mining:read").Token
	wantError(t, o.get(t, companion, "/mining/sentences/"+made.Id.String()), http.StatusNotFound, "not_found")
	var page api.MinedSentencePage
	mustJSON(t, o.get(t, companion, "/mining/sentences?entSeq=1"), &page)
	if page.Total != 0 {
		t.Errorf("a Device Token saw %d sentences of another Learner", page.Total)
	}
}
