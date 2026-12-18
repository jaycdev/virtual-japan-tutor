package mining_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/aiprovider"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/itemlist"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/llm"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining/miningtest"
)

// The Mining library: saving, merging, reading, editing and deleting Mined Sentences, over
// the in-memory store (the Postgres store has the same contract, tested beside it).

// --- fakes ---

// knownEntries is the dictionary: the entries it holds exist. Entries 1 to 500 do.
type knownEntries map[int64]bool

func (k knownEntries) KnownEntSeqs(_ context.Context, seqs []int64) (map[int64]bool, error) {
	out := map[int64]bool{}
	for _, s := range seqs {
		if len(k) == 0 && s >= 1 && s <= 500 || k[s] {
			out[s] = true
		}
	}
	return out, nil
}

// minedLists is the Item List service as Mining uses it: one Mined List per user, and the
// items added to it.
type minedLists struct {
	mu      sync.Mutex
	lists   map[uuid.UUID]uuid.UUID
	made    int
	items   map[uuid.UUID][]itemlist.ItemKey // by list
	failAdd error
}

func (m *minedLists) EnsureMinedList(_ context.Context, userID uuid.UUID) (uuid.UUID, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.lists == nil {
		m.lists = map[uuid.UUID]uuid.UUID{}
	}
	if id, ok := m.lists[userID]; ok {
		return id, nil
	}
	id := uuid.New()
	m.lists[userID] = id
	m.made++
	return id, nil
}

func (m *minedLists) AddItem(_ context.Context, _, listID uuid.UUID, item itemlist.ItemKey) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.failAdd != nil {
		return m.failAdd
	}
	if m.items == nil {
		m.items = map[uuid.UUID][]itemlist.ItemKey{}
	}
	if !slices.Contains(m.items[listID], item) {
		m.items[listID] = append(m.items[listID], item)
	}
	return nil
}

// added is the refs of the vocabulary items on a user's Mined List, in the order added.
func (m *minedLists) added(userID uuid.UUID) []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	var refs []string
	for _, it := range m.items[m.lists[userID]] {
		if it.Kind != itemlist.KindVocabulary {
			return []string{"not vocabulary: " + it.Kind}
		}
		refs = append(refs, it.Ref)
	}
	return refs
}

// background collects the jobs the service starts, so a test runs them when it chooses.
type background struct{ jobs []func() }

func (b *background) start(job func()) { b.jobs = append(b.jobs, job) }

func (b *background) runAll() {
	jobs := b.jobs
	b.jobs = nil
	for _, j := range jobs {
		j()
	}
}

// --- the library under test ---

type library struct {
	svc        *mining.Service
	store      *miningtest.MemStore
	lists      *minedLists
	bg         *background
	translator *vision // the story provider; replies with the translation
	alice, bob uuid.UUID
}

func newLibrary(t *testing.T) *library {
	t.Helper()
	tr := newVision(t, "Good morning.")
	r := &resolver{story: newClient(t, tr)}
	l := &library{store: miningtest.NewMemStore(), lists: &minedLists{}, bg: &background{}, translator: tr, alice: uuid.New(), bob: uuid.New()}
	l.svc = mining.NewService(r, &analyser{}, settings{}, l.store, l.lists, knownEntries{}, mining.WithBackground(l.bg.start))
	return l
}

var (
	validSnapshot  = webpLossy(640, 360)
	validVoiceClip = opusClip(312, 312+48000*2)
)

func target(entSeq int64, spelling string) mining.Target {
	return mining.Target{EntSeq: entSeq, Spelling: spelling}
}

// save mines 「おはよう」 with one Target Word, unless the request says otherwise.
func (l *library) save(t *testing.T, user uuid.UUID, mod func(*mining.SaveRequest)) mining.SaveResult {
	t.Helper()
	req := mining.SaveRequest{Text: "おはよう", Source: "Persona 5", Targets: []mining.Target{target(1, "おはよう")}}
	if mod != nil {
		mod(&req)
	}
	got, err := l.svc.Save(context.Background(), user, req)
	if err != nil {
		t.Fatalf("Save = %v", err)
	}
	return got
}

func refs(sentence mining.Sentence) []int64 {
	var out []int64
	for _, tg := range sentence.Targets {
		out = append(out, tg.EntSeq)
	}
	return out
}

// --- save ---

func TestSavingKeepsTheSentenceWithItsTargetWordsAndMedia(t *testing.T) {
	l := newLibrary(t)
	got := l.save(t, l.alice, func(r *mining.SaveRequest) {
		r.Text, r.Source = "  この頃は暑い。\n", "  Persona 5 "
		r.Targets = []mining.Target{target(2, "頃"), target(3, "暑い")}
		r.Snapshot, r.VoiceClip = validSnapshot, validVoiceClip
	})
	if got.Merged {
		t.Error("a new sentence is not a merge")
	}
	s := got.Sentence
	if s.Text != "この頃は暑い。" || s.Source != "Persona 5" || !slices.Equal(refs(s), []int64{2, 3}) || !s.HasSnapshot || !s.HasVoiceClip {
		t.Errorf("sentence = %+v, want the trimmed text and Source, both Target Words and both media", s)
	}
	image, _ := l.svc.Snapshot(context.Background(), l.alice, s.ID)
	audio, _ := l.svc.VoiceClip(context.Background(), l.alice, s.ID)
	if !bytes.Equal(image, validSnapshot) || !bytes.Equal(audio, validVoiceClip) {
		t.Error("the media were not kept exactly as they were sent")
	}
}

func TestSavingNeedsNoSourceOrMedia(t *testing.T) {
	l := newLibrary(t)
	got := l.save(t, l.alice, func(r *mining.SaveRequest) { r.Source = "" })
	if got.Sentence.Source != "" || got.Sentence.HasSnapshot || got.Sentence.HasVoiceClip {
		t.Errorf("sentence = %+v", got.Sentence)
	}
}

func TestSavingRefusesWhatIsNotAMinedSentence(t *testing.T) {
	for _, tc := range []struct {
		name string
		mod  func(*mining.SaveRequest)
		want error
	}{
		{"empty text", func(r *mining.SaveRequest) { r.Text = " \n" }, mining.ErrInvalidText},
		{"text over 200 characters", func(r *mining.SaveRequest) { r.Text = strings.Repeat("あ", 201) }, mining.ErrInvalidText},
		{"a Source over 100 characters", func(r *mining.SaveRequest) { r.Source = strings.Repeat("a", 101) }, mining.ErrInvalidSource},
		{"no Target Word", func(r *mining.SaveRequest) { r.Targets = nil }, mining.ErrInvalidTargets},
		{"too many Target Words", func(r *mining.SaveRequest) {
			r.Targets = nil
			for i := 1; i <= mining.MaxTargets+1; i++ {
				r.Targets = append(r.Targets, target(int64(i%9+1), strconv.Itoa(i)))
			}
		}, mining.ErrInvalidTargets},
		{"a Target Word without a spelling", func(r *mining.SaveRequest) { r.Targets = []mining.Target{target(1, "  ")} }, mining.ErrInvalidTargets},
		{"a spelling over 100 characters", func(r *mining.SaveRequest) { r.Targets = []mining.Target{target(1, strings.Repeat("あ", 101))} }, mining.ErrInvalidTargets},
		{"an entry that is not a number", func(r *mining.SaveRequest) { r.Targets = []mining.Target{target(0, "あ")} }, mining.ErrInvalidTargets},
		{"an entry the dictionary does not have", func(r *mining.SaveRequest) { r.Targets = []mining.Target{target(1, "あ"), target(999, "い")} }, mining.ErrUnknownEntry},
		{"a Snapshot that is not WebP", func(r *mining.SaveRequest) { r.Snapshot = pngBytes }, mining.ErrSnapshotNotWebP},
		{"a Snapshot too wide", func(r *mining.SaveRequest) { r.Snapshot = webpLossy(1281, 720) }, mining.ErrSnapshotTooWide},
		{"a Snapshot too large", func(r *mining.SaveRequest) { r.Snapshot = make([]byte, mining.MaxSnapshotBytes+1) }, mining.ErrSnapshotTooLarge},
		{"a Voice Clip that is not Opus", func(r *mining.SaveRequest) { r.VoiceClip = []byte("ID3") }, mining.ErrVoiceClipNotOpus},
		{"a Voice Clip too long", func(r *mining.SaveRequest) { r.VoiceClip = opusClip(0, 48000*16) }, mining.ErrVoiceClipTooLong},
		{"a Voice Clip too large", func(r *mining.SaveRequest) { r.VoiceClip = make([]byte, mining.MaxVoiceClipBytes+1) }, mining.ErrVoiceClipTooLarge},
		{"an empty Snapshot", func(r *mining.SaveRequest) { r.Snapshot = []byte{} }, mining.ErrSnapshotNotWebP},
		{"an empty Voice Clip", func(r *mining.SaveRequest) { r.VoiceClip = []byte{} }, mining.ErrVoiceClipNotOpus},
	} {
		t.Run(tc.name, func(t *testing.T) {
			l := newLibrary(t)
			req := mining.SaveRequest{Text: "おはよう", Source: "S", Targets: []mining.Target{target(1, "おはよう")}}
			tc.mod(&req)
			if _, err := l.svc.Save(context.Background(), l.alice, req); !errors.Is(err, tc.want) {
				t.Fatalf("Save = %v, want %v", err, tc.want)
			}
			if l.store.Len() != 0 || len(l.lists.added(l.alice)) != 0 || len(l.bg.jobs) != 0 {
				t.Error("a refused save left a sentence, a Mined List item or a translation job behind")
			}
		})
	}
}

func TestTheSameTargetWordTwiceIsKeptOnce(t *testing.T) {
	l := newLibrary(t)
	got := l.save(t, l.alice, func(r *mining.SaveRequest) {
		r.Targets = []mining.Target{target(1, "first"), target(2, "b"), target(1, "second")}
	})
	if !slices.Equal(refs(got.Sentence), []int64{1, 2}) || got.Sentence.Targets[0].Spelling != "first" {
		t.Errorf("targets = %+v", got.Sentence.Targets)
	}
}

// --- the Mined List ---

func TestEverySaveAddsItsTargetWordsToTheMinedList(t *testing.T) {
	l := newLibrary(t)
	l.save(t, l.alice, func(r *mining.SaveRequest) {
		r.Targets = []mining.Target{target(2, "a"), target(3, "b")}
	})
	l.save(t, l.alice, func(r *mining.SaveRequest) {
		r.Text = "こんにちは"
		r.Targets = []mining.Target{target(3, "b"), target(4, "c")}
	})
	if got := l.lists.added(l.alice); !slices.Equal(got, []string{"2", "3", "4"}) {
		t.Errorf("Mined List = %v, want each Target Word once, as vocabulary items by ent_seq", got)
	}
	if l.lists.made != 1 {
		t.Errorf("%d Mined Lists made, want one", l.lists.made)
	}
	if got := l.lists.added(l.bob); len(got) != 0 {
		t.Errorf("another user's Mined List = %v", got)
	}
}

func TestAMinedListThatCannotBeAddedToDoesNotFailASaveThatIsKept(t *testing.T) {
	l := newLibrary(t)
	l.lists.failAdd = errors.New("database is down")
	got, err := l.svc.Save(context.Background(), l.alice, mining.SaveRequest{Text: "あ", Targets: []mining.Target{target(1, "あ")}})
	if err != nil {
		t.Fatalf("Save = %v, want success: the sentence is kept, so a retry would only meet a duplicate", err)
	}
	if _, err := l.svc.Get(context.Background(), l.alice, got.Sentence.ID); err != nil {
		t.Errorf("the sentence was not kept: %v", err)
	}
	if len(l.bg.jobs) != 1 {
		t.Errorf("%d translation jobs, want it still scheduled", len(l.bg.jobs))
	}

	// The same for a merge and an edit that add Target Words.
	merged, err := l.svc.Save(context.Background(), l.alice, mining.SaveRequest{Text: "あ", Merge: true, Targets: []mining.Target{target(2, "い")}})
	if err != nil || !merged.Merged || len(merged.Sentence.Targets) != 2 {
		t.Errorf("merge = %+v, %v, want it kept", merged, err)
	}
	targets := []mining.Target{target(3, "う")}
	if edited, err := l.svc.Edit(context.Background(), l.alice, got.Sentence.ID, mining.EditRequest{Targets: &targets}); err != nil || edited.Deleted || len(edited.Sentence.Targets) != 1 {
		t.Errorf("edit = %+v, %v, want it kept", edited, err)
	}
}

// --- duplicates and merging ---

func TestSavingADuplicateSavesNothingAndReturnsTheExistingSentence(t *testing.T) {
	l := newLibrary(t)
	first := l.save(t, l.alice, func(r *mining.SaveRequest) { r.Text = "この頃は暑い。" })

	_, err := l.svc.Save(context.Background(), l.alice, mining.SaveRequest{
		Text: "この頃は 暑い。", Source: "Persona 5", Targets: []mining.Target{target(2, "頃")}, Snapshot: validSnapshot,
	})
	var dup *mining.DuplicateError
	if !errors.As(err, &dup) || !errors.Is(err, mining.ErrDuplicate) {
		t.Fatalf("Save = %v, want a DuplicateError", err)
	}
	if dup.Existing.ID != first.Sentence.ID || dup.Existing.Text != "この頃は暑い。" {
		t.Errorf("existing = %+v, want the first sentence", dup.Existing)
	}
	if l.store.Len() != 1 {
		t.Errorf("%d sentences kept, want the first only", l.store.Len())
	}
	if got := l.lists.added(l.alice); !slices.Equal(got, []string{"1"}) {
		t.Errorf("Mined List = %v, want the refused save's words not added", got)
	}
}

func TestTheSameTextFromAnotherSourceOrUserIsNotADuplicate(t *testing.T) {
	l := newLibrary(t)
	l.save(t, l.alice, nil)
	l.save(t, l.alice, func(r *mining.SaveRequest) { r.Source = "Another game" })
	l.save(t, l.alice, func(r *mining.SaveRequest) { r.Source = "" })
	l.save(t, l.bob, nil)
	if l.store.Len() != 4 {
		t.Errorf("%d sentences kept, want 4", l.store.Len())
	}
}

func TestMergingAddsTargetWordsAndKeepsTheMediaUnlessToldToReplaceThem(t *testing.T) {
	l := newLibrary(t)
	first := l.save(t, l.alice, func(r *mining.SaveRequest) { r.Snapshot, r.VoiceClip = validSnapshot, validVoiceClip })
	newImage, newAudio := webpLossy(320, 180), opusClip(0, 48000)

	got := l.save(t, l.alice, func(r *mining.SaveRequest) {
		r.Merge = true
		r.Targets = []mining.Target{target(1, "おはよう"), target(2, "はよ")}
		r.Snapshot, r.VoiceClip = newImage, newAudio
	})
	if !got.Merged || got.Sentence.ID != first.Sentence.ID {
		t.Fatalf("result = %+v, want a merge into the first sentence", got)
	}
	if !slices.Equal(refs(got.Sentence), []int64{1, 2}) {
		t.Errorf("targets = %v, want the new Target Word added", refs(got.Sentence))
	}
	image, _ := l.svc.Snapshot(context.Background(), l.alice, first.Sentence.ID)
	audio, _ := l.svc.VoiceClip(context.Background(), l.alice, first.Sentence.ID)
	if !bytes.Equal(image, validSnapshot) || !bytes.Equal(audio, validVoiceClip) {
		t.Error("the media were replaced without the request asking for it")
	}
	if l.store.Len() != 1 {
		t.Errorf("%d sentences kept, want the one", l.store.Len())
	}
	if added := l.lists.added(l.alice); !slices.Equal(added, []string{"1", "2"}) {
		t.Errorf("Mined List = %v, want the merged Target Words on it", added)
	}

	l.save(t, l.alice, func(r *mining.SaveRequest) {
		r.Merge, r.ReplaceSnapshot, r.Snapshot, r.VoiceClip = true, true, newImage, newAudio
	})
	image, _ = l.svc.Snapshot(context.Background(), l.alice, first.Sentence.ID)
	audio, _ = l.svc.VoiceClip(context.Background(), l.alice, first.Sentence.ID)
	if !bytes.Equal(image, newImage) || !bytes.Equal(audio, validVoiceClip) {
		t.Error("replaceSnapshot must replace the Snapshot and only the Snapshot")
	}
	l.save(t, l.alice, func(r *mining.SaveRequest) { r.Merge, r.ReplaceVoiceClip, r.VoiceClip = true, true, newAudio })
	audio, _ = l.svc.VoiceClip(context.Background(), l.alice, first.Sentence.ID)
	if !bytes.Equal(audio, newAudio) {
		t.Error("replaceVoiceClip must replace the Voice Clip")
	}
}

func TestMergingFillsAMediaSlotTheSentenceDoesNotHaveYet(t *testing.T) {
	l := newLibrary(t)
	first := l.save(t, l.alice, nil)
	got := l.save(t, l.alice, func(r *mining.SaveRequest) { r.Merge, r.Snapshot, r.VoiceClip = true, validSnapshot, validVoiceClip })
	if !got.Merged || !got.Sentence.HasSnapshot || !got.Sentence.HasVoiceClip || got.Sentence.ID != first.Sentence.ID {
		t.Errorf("result = %+v, want the missing media added: keeping nothing would throw the new ones away", got)
	}
}

func TestAskingToMergeWhenThereIsNothingToMergeIntoSavesANewSentence(t *testing.T) {
	l := newLibrary(t)
	got := l.save(t, l.alice, func(r *mining.SaveRequest) { r.Merge = true })
	if got.Merged || l.store.Len() != 1 {
		t.Errorf("result = %+v, %d kept", got, l.store.Len())
	}
}

func TestMergedMediaAreChecked(t *testing.T) {
	l := newLibrary(t)
	l.save(t, l.alice, nil)
	_, err := l.svc.Save(context.Background(), l.alice, mining.SaveRequest{
		Text: "おはよう", Source: "Persona 5", Targets: []mining.Target{target(1, "x")}, Merge: true, Snapshot: pngBytes,
	})
	if !errors.Is(err, mining.ErrSnapshotNotWebP) {
		t.Errorf("Save = %v, want the Snapshot refused as when saving", err)
	}
}

// --- translation ---

func TestAfterASaveTheStoryProviderTranslatesInTheBackground(t *testing.T) {
	l := newLibrary(t)
	got := l.save(t, l.alice, nil)
	if got.Sentence.Translation != "" {
		t.Errorf("the save waited for a translation: %q", got.Sentence.Translation)
	}
	if len(l.translator.calls()) != 0 {
		t.Fatal("the provider was asked before the background job ran")
	}
	l.bg.runAll()
	s, _ := l.svc.Get(context.Background(), l.alice, got.Sentence.ID)
	if s.Translation != "Good morning." {
		t.Fatalf("translation = %q", s.Translation)
	}
	calls := l.translator.calls()
	if len(calls) != 1 || !strings.Contains(callText(calls[0]), "おはよう") {
		t.Errorf("provider calls = %v, want one asking about the sentence", calls)
	}
}

func callText(body map[string]any) string {
	msgs, _ := body["messages"].([]any)
	var sb strings.Builder
	for _, m := range msgs {
		if mm, ok := m.(map[string]any); ok {
			if c, ok := mm["content"].(string); ok {
				sb.WriteString(c)
			}
		}
	}
	return sb.String()
}

func TestAFailedTranslationLeavesNoTranslationAndIsLogged(t *testing.T) {
	l := newLibrary(t)
	l.translator.failWith(500)
	got := l.save(t, l.alice, nil)
	l.bg.runAll() // must not panic or surface anywhere
	s, _ := l.svc.Get(context.Background(), l.alice, got.Sentence.ID)
	if s.Translation != "" {
		t.Errorf("translation = %q, want none", s.Translation)
	}
}

func TestWithNoStoryProviderNothingIsTranslated(t *testing.T) {
	l := newLibrary(t)
	l.svc = mining.NewService(&resolver{}, &analyser{}, settings{}, l.store, l.lists, knownEntries{}, mining.WithBackground(l.bg.start))
	got := l.save(t, l.alice, nil)
	l.bg.runAll()
	if s, _ := l.svc.Get(context.Background(), l.alice, got.Sentence.ID); s.Translation != "" {
		t.Errorf("translation = %q", s.Translation)
	}
}

func TestTheBackgroundTranslationFinishesEvenIfTheRequestIsCancelled(t *testing.T) {
	l := newLibrary(t)
	ctx, cancel := context.WithCancel(context.Background())
	got, err := l.svc.Save(ctx, l.alice, mining.SaveRequest{Text: "おはよう", Targets: []mining.Target{target(1, "x")}})
	if err != nil {
		t.Fatal(err)
	}
	cancel() // the Scanner moved on
	l.bg.runAll()
	if s, _ := l.svc.Get(context.Background(), l.alice, got.Sentence.ID); s.Translation != "Good morning." {
		t.Errorf("translation = %q, want the work finished for the Learner", s.Translation)
	}
}

func TestATranslationOfTextThatWasEditedMeanwhileIsDropped(t *testing.T) {
	l := newLibrary(t)
	got := l.save(t, l.alice, nil)
	text := "こんばんは"
	if _, err := l.svc.Edit(context.Background(), l.alice, got.Sentence.ID, mining.EditRequest{Text: &text}); err != nil {
		t.Fatal(err)
	}
	l.translator.setReply("Good evening.")
	l.bg.runAll() // the save's job (of the old text) and the edit's job (of the new)
	s, _ := l.svc.Get(context.Background(), l.alice, got.Sentence.ID)
	if s.Translation != "Good evening." {
		t.Errorf("translation = %q, want the one of the new text only", s.Translation)
	}
}

func TestEditingTheTextTranslatesItAgain(t *testing.T) {
	l := newLibrary(t)
	got := l.save(t, l.alice, nil)
	l.bg.runAll()
	text := "おはようございます"
	edited, err := l.svc.Edit(context.Background(), l.alice, got.Sentence.ID, mining.EditRequest{Text: &text})
	if err != nil || edited.Sentence.Translation != "" {
		t.Fatalf("Edit = %+v, %v, want the old translation dropped", edited.Sentence, err)
	}
	if len(l.bg.jobs) != 1 {
		t.Fatalf("%d translation jobs after the edit, want 1", len(l.bg.jobs))
	}
	l.translator.setReply("Good morning (polite).")
	l.bg.runAll()
	if s, _ := l.svc.Get(context.Background(), l.alice, got.Sentence.ID); s.Translation != "Good morning (polite)." {
		t.Errorf("translation = %q", s.Translation)
	}
}

func TestEditingSomethingElseKeepsTheTranslation(t *testing.T) {
	l := newLibrary(t)
	got := l.save(t, l.alice, nil)
	l.bg.runAll()
	src := "Another game"
	edited, err := l.svc.Edit(context.Background(), l.alice, got.Sentence.ID, mining.EditRequest{Source: &src})
	if err != nil || edited.Sentence.Translation != "Good morning." || len(l.bg.jobs) != 0 {
		t.Errorf("Edit = %+v, %v, %d jobs, want the translation kept and none asked for", edited.Sentence, err, len(l.bg.jobs))
	}
}

func TestMergingAsksAgainOnlyForASentenceWithoutATranslation(t *testing.T) {
	l := newLibrary(t)
	l.save(t, l.alice, nil)
	l.bg.runAll()
	l.save(t, l.alice, func(r *mining.SaveRequest) { r.Merge = true })
	if len(l.bg.jobs) != 0 {
		t.Error("a merge asked again for a translation the sentence has")
	}

	l2 := newLibrary(t)
	l2.translator.failWith(500)
	l2.save(t, l2.alice, nil)
	l2.bg.runAll() // the first translation failed
	l2.save(t, l2.alice, func(r *mining.SaveRequest) { r.Merge = true })
	if len(l2.bg.jobs) != 1 {
		t.Errorf("%d jobs after a merge into a sentence with no translation, want 1", len(l2.bg.jobs))
	}
}

func TestTranslatingAgainAsksNowAndKeepsTheAnswer(t *testing.T) {
	l := newLibrary(t)
	got := l.save(t, l.alice, nil)
	l.bg.jobs = nil
	l.translator.setReply("  Morning!\n")
	s, err := l.svc.Translate(context.Background(), l.alice, got.Sentence.ID)
	if err != nil || s.Translation != "Morning!" || s.ID != got.Sentence.ID {
		t.Fatalf("Translate = %+v, %v, want the translation, trimmed", s, err)
	}
	if kept, _ := l.svc.Get(context.Background(), l.alice, got.Sentence.ID); kept.Translation != "Morning!" {
		t.Errorf("kept translation = %q", kept.Translation)
	}
}

func TestTranslatingAgainSaysWhyItFailed(t *testing.T) {
	l := newLibrary(t)
	got := l.save(t, l.alice, nil)

	l.translator.setReply("  ")
	if _, err := l.svc.Translate(context.Background(), l.alice, got.Sentence.ID); !errors.Is(err, llm.ErrBadResponse) {
		t.Errorf("an empty reply = %v, want llm.ErrBadResponse", err)
	}
	l.translator.failWith(401)
	if _, err := l.svc.Translate(context.Background(), l.alice, got.Sentence.ID); !errors.Is(err, llm.ErrAuth) {
		t.Errorf("a rejected key = %v, want llm.ErrAuth", err)
	}
	none := newLibrary(t)
	none.svc = mining.NewService(&resolver{}, &analyser{}, settings{}, none.store, none.lists, knownEntries{}, mining.WithBackground(none.bg.start))
	s := none.save(t, none.alice, nil)
	if _, err := none.svc.Translate(context.Background(), none.alice, s.Sentence.ID); !errors.Is(err, aiprovider.ErrNotAssigned) {
		t.Errorf("no story provider = %v, want ErrNotAssigned", err)
	}
	if _, err := l.svc.Translate(context.Background(), l.bob, got.Sentence.ID); !errors.Is(err, mining.ErrNotFound) {
		t.Errorf("another user's sentence = %v, want ErrNotFound", err)
	}
}

// --- reading ---

func TestListingPagesNewestFirstAndFiltersByWordAndSource(t *testing.T) {
	l := newLibrary(t)
	var ids []uuid.UUID
	for _, tc := range []struct {
		text, source string
		entSeq       int64
	}{{"a", "Game", 1}, {"b", "Show", 2}, {"c", "Game", 2}, {"d", "", 3}} {
		ids = append(ids, l.save(t, l.alice, func(r *mining.SaveRequest) {
			r.Text, r.Source, r.Targets = tc.text, tc.source, []mining.Target{target(tc.entSeq, "x")}
		}).Sentence.ID)
		pause()
	}
	ctx := context.Background()

	page, err := l.svc.List(ctx, l.alice, mining.ListQuery{Limit: 3})
	if err != nil || page.Total != 4 || len(page.Sentences) != 3 || page.Sentences[0].ID != ids[3] || page.Limit != 3 || page.Offset != 0 {
		t.Fatalf("first page = %+v, %v", page, err)
	}
	page, _ = l.svc.List(ctx, l.alice, mining.ListQuery{Limit: 3, Offset: 3})
	if len(page.Sentences) != 1 || page.Sentences[0].ID != ids[0] || page.Offset != 3 {
		t.Errorf("second page = %+v", page)
	}
	two, game, none := int64(2), "Game", ""
	page, _ = l.svc.List(ctx, l.alice, mining.ListQuery{EntSeq: &two})
	if page.Total != 2 || page.Sentences[0].ID != ids[2] || page.Sentences[1].ID != ids[1] {
		t.Errorf("sentences of word 2 = %+v", page)
	}
	page, _ = l.svc.List(ctx, l.alice, mining.ListQuery{Source: &game})
	if page.Total != 2 {
		t.Errorf("sentences from Game = %+v", page)
	}
	page, _ = l.svc.List(ctx, l.alice, mining.ListQuery{Source: &none})
	if page.Total != 1 || page.Sentences[0].ID != ids[3] {
		t.Errorf("sentences with no Source = %+v", page)
	}
	page, _ = l.svc.List(ctx, l.alice, mining.ListQuery{EntSeq: &two, Source: &game})
	if page.Total != 1 || page.Sentences[0].ID != ids[2] {
		t.Errorf("both filters = %+v", page)
	}
	if page, _ := l.svc.List(ctx, l.bob, mining.ListQuery{}); page.Total != 0 || len(page.Sentences) != 0 {
		t.Errorf("another user's list = %+v", page)
	}
}

func TestListPageSizeIsBounded(t *testing.T) {
	l := newLibrary(t)
	l.save(t, l.alice, nil)
	ctx := context.Background()
	for _, tc := range []struct{ in, want int }{{0, mining.DefaultPageSize}, {-5, mining.DefaultPageSize}, {10, 10}, {100000, mining.MaxPageSize}} {
		if page, _ := l.svc.List(ctx, l.alice, mining.ListQuery{Limit: tc.in}); page.Limit != tc.want {
			t.Errorf("Limit %d gave %d, want %d", tc.in, page.Limit, tc.want)
		}
	}
	if page, _ := l.svc.List(ctx, l.alice, mining.ListQuery{Offset: -3}); page.Offset != 0 {
		t.Errorf("a negative offset gave %d", page.Offset)
	}
}

func TestSourcesAreCountedForTheMiningLibraryFilter(t *testing.T) {
	l := newLibrary(t)
	for i, src := range []string{"Show", "Game", "Game"} {
		l.save(t, l.alice, func(r *mining.SaveRequest) { r.Text, r.Source = strconv.Itoa(i), src })
	}
	l.save(t, l.bob, func(r *mining.SaveRequest) { r.Source = "Bob's" })
	got, err := l.svc.Sources(context.Background(), l.alice)
	want := []mining.SourceCount{{Source: "Game", Count: 2}, {Source: "Show", Count: 1}}
	if err != nil || !slices.Equal(got, want) {
		t.Errorf("Sources = %v, %v, want %v", got, err, want)
	}
}

func TestMediaAreNotFoundWhenTheSentenceHasNone(t *testing.T) {
	l := newLibrary(t)
	bare := l.save(t, l.alice, nil).Sentence
	full := l.save(t, l.alice, func(r *mining.SaveRequest) {
		r.Text, r.Snapshot, r.VoiceClip = "full", validSnapshot, validVoiceClip
	}).Sentence
	ctx := context.Background()
	if _, err := l.svc.Snapshot(ctx, l.alice, bare.ID); !errors.Is(err, mining.ErrNotFound) {
		t.Errorf("Snapshot of a sentence without one = %v", err)
	}
	if _, err := l.svc.VoiceClip(ctx, l.alice, bare.ID); !errors.Is(err, mining.ErrNotFound) {
		t.Errorf("VoiceClip of a sentence without one = %v", err)
	}
	if _, err := l.svc.Snapshot(ctx, l.bob, full.ID); !errors.Is(err, mining.ErrNotFound) {
		t.Errorf("another user's Snapshot = %v", err)
	}
	if _, err := l.svc.VoiceClip(ctx, l.bob, full.ID); !errors.Is(err, mining.ErrNotFound) {
		t.Errorf("another user's Voice Clip = %v", err)
	}
	if _, err := l.svc.Get(ctx, l.bob, full.ID); !errors.Is(err, mining.ErrNotFound) {
		t.Errorf("another user's sentence = %v", err)
	}
}

// --- editing and deleting ---

func TestEditingChangesTheTextSourceAndTargetWords(t *testing.T) {
	l := newLibrary(t)
	made := l.save(t, l.alice, func(r *mining.SaveRequest) { r.Targets = []mining.Target{target(1, "a"), target(2, "b")} }).Sentence
	text, src := "  おはようございます \n", "  Show  "
	targets := []mining.Target{target(2, "b"), target(3, "c")}
	got, err := l.svc.Edit(context.Background(), l.alice, made.ID, mining.EditRequest{Text: &text, Source: &src, Targets: &targets})
	if err != nil || got.Deleted {
		t.Fatalf("Edit = %+v, %v", got, err)
	}
	s := got.Sentence
	if s.Text != "おはようございます" || s.Source != "Show" || !slices.Equal(refs(s), []int64{2, 3}) {
		t.Errorf("sentence = %+v, want the trimmed text and Source and the new Target Words", s)
	}
	if added := l.lists.added(l.alice); !slices.Equal(added, []string{"1", "2", "3"}) {
		t.Errorf("Mined List = %v, want the Target Word added by the edit on it too", added)
	}
	empty := ""
	if got, err := l.svc.Edit(context.Background(), l.alice, made.ID, mining.EditRequest{Source: &empty}); err != nil || got.Sentence.Source != "" {
		t.Errorf("clearing the Source = %+v, %v", got.Sentence, err)
	}
}

func TestEditingRefusesWhatSavingRefuses(t *testing.T) {
	l := newLibrary(t)
	made := l.save(t, l.alice, nil).Sentence
	long, blank := strings.Repeat("あ", 201), "  "
	longSource := strings.Repeat("a", 101)
	noSpelling := []mining.Target{target(1, " ")}
	unknown := []mining.Target{target(999, "x")}
	ctx := context.Background()
	for name, tc := range map[string]struct {
		req  mining.EditRequest
		want error
	}{
		"text over 200 characters": {mining.EditRequest{Text: &long}, mining.ErrInvalidText},
		"blank text":               {mining.EditRequest{Text: &blank}, mining.ErrInvalidText},
		"a long Source":            {mining.EditRequest{Source: &longSource}, mining.ErrInvalidSource},
		"a blank spelling":         {mining.EditRequest{Targets: &noSpelling}, mining.ErrInvalidTargets},
		"an unknown entry":         {mining.EditRequest{Targets: &unknown}, mining.ErrUnknownEntry},
	} {
		if _, err := l.svc.Edit(ctx, l.alice, made.ID, tc.req); !errors.Is(err, tc.want) {
			t.Errorf("%s: Edit = %v, want %v", name, err, tc.want)
		}
	}
	if kept, _ := l.svc.Get(ctx, l.alice, made.ID); kept.Text != "おはよう" {
		t.Errorf("a refused edit changed the sentence: %+v", kept)
	}
}

func TestEditingIntoAnotherSentenceReturnsThatSentence(t *testing.T) {
	l := newLibrary(t)
	other := l.save(t, l.alice, func(r *mining.SaveRequest) { r.Text = "こんにちは" }).Sentence
	made := l.save(t, l.alice, nil).Sentence
	text := "こんにちは"
	_, err := l.svc.Edit(context.Background(), l.alice, made.ID, mining.EditRequest{Text: &text})
	var dup *mining.DuplicateError
	if !errors.As(err, &dup) || dup.Existing.ID != other.ID {
		t.Fatalf("Edit = %v, want a DuplicateError for the other sentence", err)
	}
	if kept, _ := l.svc.Get(context.Background(), l.alice, made.ID); kept.Text != "おはよう" {
		t.Error("the refused edit changed the sentence")
	}
}

func TestSettingTheTargetWordsToNoneDeletesTheSentence(t *testing.T) {
	l := newLibrary(t)
	made := l.save(t, l.alice, func(r *mining.SaveRequest) { r.Snapshot = validSnapshot }).Sentence
	none := []mining.Target{}
	got, err := l.svc.Edit(context.Background(), l.alice, made.ID, mining.EditRequest{Targets: &none})
	if err != nil || !got.Deleted {
		t.Fatalf("Edit = %+v, %v, want it deleted", got, err)
	}
	if _, err := l.svc.Get(context.Background(), l.alice, made.ID); !errors.Is(err, mining.ErrNotFound) {
		t.Errorf("Get after = %v, want ErrNotFound", err)
	}
	if _, err := l.svc.Snapshot(context.Background(), l.alice, made.ID); !errors.Is(err, mining.ErrNotFound) {
		t.Errorf("Snapshot after = %v, want ErrNotFound", err)
	}
}

func TestDeleting(t *testing.T) {
	l := newLibrary(t)
	made := l.save(t, l.alice, nil).Sentence
	ctx := context.Background()
	if err := l.svc.Delete(ctx, l.bob, made.ID); !errors.Is(err, mining.ErrNotFound) {
		t.Errorf("another user deleting = %v, want ErrNotFound", err)
	}
	if err := l.svc.Delete(ctx, l.alice, made.ID); err != nil {
		t.Fatalf("Delete = %v", err)
	}
	if err := l.svc.Delete(ctx, l.alice, made.ID); !errors.Is(err, mining.ErrNotFound) {
		t.Errorf("deleting twice = %v, want ErrNotFound", err)
	}
	if l.store.Len() != 0 {
		t.Error("the sentence was not deleted")
	}
}

func TestAnotherUsersSentenceCannotBeEditedOrMerged(t *testing.T) {
	l := newLibrary(t)
	made := l.save(t, l.alice, nil).Sentence
	src := "x"
	if _, err := l.svc.Edit(context.Background(), l.bob, made.ID, mining.EditRequest{Source: &src}); !errors.Is(err, mining.ErrNotFound) {
		t.Errorf("Edit = %v, want ErrNotFound", err)
	}
	// Bob saving the same text does not touch alice's sentence: it is his own.
	got := l.save(t, l.bob, func(r *mining.SaveRequest) { r.Merge = true })
	if got.Merged || got.Sentence.ID == made.ID {
		t.Errorf("bob's save = %+v, want a sentence of his own", got)
	}
}

// --- merging many Target Words ---

func manyTargets(from, n int) []mining.Target {
	var out []mining.Target
	for i := from; i < from+n; i++ {
		out = append(out, target(int64(i), "w"+strconv.Itoa(i)))
	}
	return out
}

func TestMergingPastFiftyTargetWordsIsRefusedAndChangesNothing(t *testing.T) {
	l := newLibrary(t)
	first := l.save(t, l.alice, func(r *mining.SaveRequest) { r.Targets = manyTargets(1, mining.MaxTargets) })
	_, err := l.svc.Save(context.Background(), l.alice, mining.SaveRequest{
		Text: "おはよう", Source: "Persona 5", Merge: true, Targets: manyTargets(100, 1), Snapshot: validSnapshot,
	})
	if !errors.Is(err, mining.ErrTooManyTargets) {
		t.Fatalf("Save = %v, want ErrTooManyTargets", err)
	}
	got, _ := l.svc.Get(context.Background(), l.alice, first.Sentence.ID)
	if len(got.Targets) != mining.MaxTargets || got.HasSnapshot {
		t.Errorf("sentence = %+v, want it unchanged", got)
	}
	if added := l.lists.added(l.alice); len(added) != mining.MaxTargets {
		t.Errorf("%d words on the Mined List, want the refused merge's word not added", len(added))
	}

	// Words the sentence already has do not count again.
	if _, err := l.svc.Save(context.Background(), l.alice, mining.SaveRequest{
		Text: "おはよう", Source: "Persona 5", Merge: true, Targets: manyTargets(1, mining.MaxTargets),
	}); err != nil {
		t.Errorf("merging the same fifty words = %v, want it accepted", err)
	}
}

// --- races ---

// racyStore lets a test interleave another request's work with a save.
type racyStore struct {
	mining.Store
	beforeMerge   func()
	hideDuplicate int // FindDuplicate answers "none" this many times
}

func (r *racyStore) Merge(ctx context.Context, userID, id uuid.UUID, m mining.Merge) (mining.Sentence, error) {
	if r.beforeMerge != nil {
		r.beforeMerge()
	}
	return r.Store.Merge(ctx, userID, id, m)
}

func (r *racyStore) FindDuplicate(ctx context.Context, userID uuid.UUID, normalised, source string) (mining.Sentence, bool, error) {
	if r.hideDuplicate > 0 {
		r.hideDuplicate--
		return mining.Sentence{}, false, nil
	}
	return r.Store.FindDuplicate(ctx, userID, normalised, source)
}

func (l *library) withStore(store mining.Store) {
	r := &resolver{}
	l.svc = mining.NewService(r, &analyser{}, settings{}, store, l.lists, knownEntries{}, mining.WithBackground(l.bg.start))
}

func TestASentenceDeletedWhileBeingMergedIntoIsSavedFresh(t *testing.T) {
	l := newLibrary(t)
	first := l.save(t, l.alice, nil)
	racy := &racyStore{Store: l.store}
	racy.beforeMerge = func() { _ = l.svc.Delete(context.Background(), l.alice, first.Sentence.ID) }
	l.withStore(racy)

	got := l.save(t, l.alice, func(r *mining.SaveRequest) { r.Merge = true; r.Targets = []mining.Target{target(2, "x")} })
	if got.Merged || got.Sentence.ID == first.Sentence.ID || !slices.Equal(refs(got.Sentence), []int64{2}) {
		t.Errorf("result = %+v, want a new sentence, as if no duplicate had existed", got)
	}
	if l.store.Len() != 1 {
		t.Errorf("%d sentences kept, want the fresh one", l.store.Len())
	}
}

func TestLosingTheRaceEveryTimeStillAnswersAsADuplicate(t *testing.T) {
	l := newLibrary(t)
	first := l.save(t, l.alice, nil)
	l.withStore(&racyStore{Store: l.store, hideDuplicate: 3}) // Save looks three times before giving up

	_, err := l.svc.Save(context.Background(), l.alice, mining.SaveRequest{Text: "おはよう", Source: "Persona 5", Targets: []mining.Target{target(2, "x")}})
	var dup *mining.DuplicateError
	if !errors.As(err, &dup) || dup.Existing.ID != first.Sentence.ID {
		t.Fatalf("Save = %v, want a DuplicateError for the existing sentence, not a bare ErrDuplicate", err)
	}
}

// --- background translations are limited ---

// slowTranslator is a story provider that holds every request until released, and counts
// how many it is holding at once.
type slowTranslator struct {
	*httptest.Server
	mu           sync.Mutex
	current, max int
	started      chan struct{}
	release      chan struct{}
}

func newSlowTranslator(t *testing.T) *slowTranslator {
	t.Helper()
	s := &slowTranslator{started: make(chan struct{}, 100), release: make(chan struct{})}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		s.current++
		s.max = max(s.max, s.current)
		s.mu.Unlock()
		s.started <- struct{}{}
		<-s.release
		s.mu.Lock()
		s.current--
		s.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"finish_reason": "stop",
			"message": map[string]any{"role": "assistant", "content": "Hello."}}}})
	}))
	t.Cleanup(s.Close)
	return s
}

func TestAtMostTwoBackgroundTranslationsRunAtOnceForALearner(t *testing.T) {
	slow := newSlowTranslator(t)
	var wg sync.WaitGroup
	store := miningtest.NewMemStore()
	svc := mining.NewService(&resolver{story: newClientAt(t, slow.URL)}, &analyser{}, settings{}, store, &minedLists{}, knownEntries{},
		mining.WithBackground(func(job func()) { wg.Add(1); go func() { defer wg.Done(); job() }() }))
	alice := uuid.New()
	var ids []uuid.UUID
	for i := 0; i < 4; i++ {
		got, err := svc.Save(context.Background(), alice, mining.SaveRequest{Text: "文" + strconv.Itoa(i), Targets: []mining.Target{target(1, "x")}})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, got.Sentence.ID)
	}
	for range 2 {
		select {
		case <-slow.started:
		case <-time.After(5 * time.Second):
			t.Fatal("the first two translations did not start")
		}
	}
	select {
	case <-slow.started:
		t.Fatal("a third translation started while two were running")
	case <-time.After(150 * time.Millisecond):
	}
	close(slow.release)
	wg.Wait()
	slow.mu.Lock()
	peak := slow.max
	slow.mu.Unlock()
	if peak != 2 {
		t.Errorf("at most %d translations ran at once, want 2", peak)
	}
	for _, id := range ids {
		if s, _ := svc.Get(context.Background(), alice, id); s.Translation != "Hello." {
			t.Errorf("a queued translation never ran: %q", s.Translation)
		}
	}
}

func TestASentenceAlreadyBeingTranslatedIsNotTranslatedAgain(t *testing.T) {
	l := newLibrary(t)
	l.save(t, l.alice, nil)
	if len(l.bg.jobs) != 1 {
		t.Fatalf("%d jobs after the save, want 1", len(l.bg.jobs))
	}
	// The first translation has not finished (its job has not run), so merging in
	// another save of the same sentence starts nothing.
	l.save(t, l.alice, func(r *mining.SaveRequest) { r.Merge = true })
	if len(l.bg.jobs) != 1 {
		t.Errorf("%d jobs after the merge, want still the one in flight", len(l.bg.jobs))
	}
	l.bg.runAll()
	// Once it is done, a sentence that still has no translation can be asked about again.
	l.translator.failWith(500)
	other := l.save(t, l.alice, func(r *mining.SaveRequest) { r.Text = "こんにちは" })
	l.bg.runAll()
	l.save(t, l.alice, func(r *mining.SaveRequest) { r.Text = "こんにちは"; r.Merge = true })
	if len(l.bg.jobs) != 1 {
		t.Errorf("%d jobs after a failed translation and a merge, want 1 (sentence %s)", len(l.bg.jobs), other.Sentence.ID)
	}
}
