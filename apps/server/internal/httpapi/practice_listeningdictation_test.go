package httpapi_test

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

var (
	dictationBase = []string{"id", "kind", "itemKind", "itemRef", "prompt", "instruction", "answered", "storyId", "sentenceIndex", "attempts"}
	dictationDone = append(slices.Clone(dictationBase), "correct", "answerText", "translation")
)

// dictationHTTPEnv gives alice two Story sentences and a speech provider.
func dictationHTTPEnv(t *testing.T) (*practiceEnv, uuid.UUID) {
	t.Helper()
	o := newPracticeEnvWith(t, nil, func(po *practice.Options) {
		po.SpeechAssigned = func(context.Context, uuid.UUID) (bool, error) { return true, nil }
	})
	o.store.AddKnownItem(o.uid, mastery.KnownItem{
		Key: mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: "1000"}, Source: mastery.SourceMaruMori,
	})
	o.store.AddKnownItem(o.uid, mastery.KnownItem{
		Key: mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: "2000"}, Source: mastery.SourceMaruMori,
	})
	story := uuid.New()
	for i, ref := range []int64{1000, 2000} {
		word := []string{"学校", "公園"}[i]
		ja := "今日は" + word + "へ行きました。"
		o.content.AddSentences(o.uid, practice.DictationSentence{
			StoryID: story, Index: i, JA: ja, EN: "I went today.",
			Words: []practice.DictationWord{{Surface: word, Dictionary: word, Reading: "よみ", Start: 3, End: 5, EntSeq: ref}},
		})
	}
	return o, story
}

func TestListeningDictationOverHTTP(t *testing.T) {
	o, story := dictationHTTPEnv(t)
	sess := o.start(t, "alice", map[string]any{"mode": "listening_dictation", "seed": 1})
	if len(sess.Exercises) != 2 {
		t.Fatalf("session = %+v", sess)
	}
	_, raw := o.get(t, sess.Id)
	assertOnly(t, raw, 0, dictationBase...)
	first := sess.Exercises[0]
	if first.Kind != api.Dictation || *first.StoryId != story.String() || first.ItemRef != "" ||
		!strings.Contains(first.Prompt, "＿＿＿") || *first.Instruction != "Type the missing word." {
		t.Fatalf("exercise = %+v", first)
	}

	res := o.answerOK(t, sess.Id, map[string]any{"exerciseId": "e1", "text": "よみ"})
	if !res.Correct || res.Verdict == nil || *res.Verdict != "correct" {
		t.Fatalf("answer = %+v", res)
	}
	done, raw := o.get(t, sess.Id)
	assertOnly(t, raw, 0, append(slices.Clone(dictationDone), "verdict", "givenText")...)
	assertOnly(t, raw, 1, dictationBase...)
	if ex := done.Exercises[0]; ex.ItemRef == "" || *ex.Translation != "I went today." || !strings.Contains("学校公園", *ex.AnswerText) {
		t.Fatalf("finished = %+v", ex)
	}

	o.answerOK(t, sess.Id, map[string]any{"exerciseId": "e2", "skip": true})
	done, raw = o.get(t, sess.Id)
	assertOnly(t, raw, 1, append(slices.Clone(dictationDone), "skipped")...)
	if done.State != api.Complete || done.Results.Total != 1 || done.Results.Correct != 1 || len(*done.Results.Items) != 1 {
		t.Fatalf("results = %+v", done.Results)
	}
}

func TestAnAllSkippedDictationRunCompletes(t *testing.T) {
	o, _ := dictationHTTPEnv(t)
	sess := o.start(t, "alice", map[string]any{"mode": "listening_dictation"})
	for _, ex := range sess.Exercises {
		o.answerOK(t, sess.Id, map[string]any{"exerciseId": ex.Id, "skip": true})
	}
	done, _ := o.get(t, sess.Id)
	if done.State != api.Complete || done.Results.Total != 0 || done.Results.Correct != 0 || len(*done.Results.Items) != 0 {
		t.Fatalf("results = %+v", done.Results)
	}
}

func TestListeningDictationCannotStart(t *testing.T) {
	bare := newPracticeEnv(t)
	wantError(t, bare.e.do(t, "POST", "/practice/sessions", "Bearer "+bare.e.login(t, "alice"),
		map[string]any{"mode": "listening_dictation"}), http.StatusConflict, "speech_not_assigned")

	o, _ := dictationHTTPEnv(t)
	wantError(t, o.e.do(t, "POST", "/practice/sessions", "Bearer "+o.e.login(t, "bob"),
		map[string]any{"mode": "listening_dictation"}), http.StatusConflict, "listening_dictation_no_items")
}
