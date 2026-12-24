package practice_test

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

func text(s string) practice.Input { return practice.Input{Text: &s} }

func (e *env) submit(t *testing.T, sess *practice.Session, idx int, in practice.Input) practice.AnswerResult {
	t.Helper()
	res, err := e.svc.Submit(context.Background(), alice, sess.ID, sess.Exercises[idx].ID, in)
	if err != nil {
		t.Fatalf("Submit(%d): %v", idx, err)
	}
	return res
}

func (e *env) reload(t *testing.T, sess *practice.Session) *practice.Session {
	t.Helper()
	got, err := e.svc.GetSession(context.Background(), alice, sess.ID)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func toKatakana(s string) string {
	return strings.Map(func(r rune) rune {
		if r >= 'ぁ' && r <= 'ゖ' {
			return r + ('ァ' - 'ぁ')
		}
		return r
	}, s)
}

// Accept lists are ordered: kanji plain, kana plain, kanji polite, kana
// polite, then other accepted words. Each spelling below gets its own Scene.
func TestMarkingAcceptsEverySpelling(t *testing.T) {
	e := newEnv(t)
	sess := mustSpeedRun(t, e, alice, 3)
	spellings := []func(a []string) string{
		func(a []string) string { return a[0] },
		func(a []string) string { return a[1] },
		func(a []string) string { return toKatakana(a[1]) },
		func(a []string) string { return "　" + a[0] + " " },
		func(a []string) string { return a[1] + "。" },
		func(a []string) string { return a[2] },
		func(a []string) string { return a[3] },
	}
	for i, spell := range spellings {
		res := e.submit(t, sess, i, text(spell(sess.Exercises[i].Scene.Accept)))
		if !res.Correct || res.Verdict != practice.VerdictCorrect || res.Retry || res.CorrectOptionID != "" {
			t.Errorf("spelling %d of %v = %+v, want correct", i, sess.Exercises[i].Scene.Accept, res)
		}
	}
	got := e.mem.Practice[alice]
	if len(got) != len(spellings) {
		t.Fatalf("records = %d, want %d", len(got), len(spellings))
	}
	for i, r := range got {
		if !r.Correct || r.Key != sess.Exercises[i].Item {
			t.Errorf("record %d = %+v, want correct for %+v", i, r, sess.Exercises[i].Item)
		}
	}
}

func TestMarkingNormalisesFullWidthAndHalfWidth(t *testing.T) {
	e := newEnv(t)
	sess := mustSpeedRun(t, e, alice, 3)
	// Half-width katakana が開いた-style input, built for whatever verb came up.
	half := strings.NewReplacer("が", "ｶﾞ", "を", "ｦ")
	for i, ex := range sess.Exercises {
		if !ex.Scene.BlankHasParticle {
			continue
		}
		res := e.submit(t, sess, i, text(half.Replace(ex.Scene.Accept[1])+"｡"))
		if res.Verdict != practice.VerdictCorrect {
			t.Errorf("half-width %q = %+v", ex.Scene.Accept[1], res)
		}
		return
	}
	t.Fatal("no scene with a particle in the blank")
}

func TestMarkingThePartnerVerbIsIncorrect(t *testing.T) {
	e := newEnv(t)
	sess := mustSpeedRun(t, e, alice, 3)
	res := e.submit(t, sess, 0, text(toKatakana(sess.Exercises[0].Scene.Partner[1])+"。"))
	if res.Correct || res.Verdict != practice.VerdictPartner || res.Retry {
		t.Fatalf("result = %+v, want partner", res)
	}
	got := e.mem.Practice[alice]
	if len(got) != 1 || got[0].Correct || got[0].Key != sess.Exercises[0].Item {
		t.Errorf("records = %+v, want one incorrect", got)
	}
}

func TestMarkingAllowsOneUnrecognisedTry(t *testing.T) {
	e := newEnv(t)
	sess := mustSpeedRun(t, e, alice, 3)

	res := e.submit(t, sess, 0, text("ねこ"))
	if res.Correct || res.Verdict != practice.VerdictUnrecognised || !res.Retry || res.State != practice.StateInProgress {
		t.Fatalf("first miss = %+v, want a retry", res)
	}
	mid := e.reload(t, sess)
	if len(e.mem.Practice[alice]) != 0 || mid.Done[0] || mid.Attempts[0] != 1 {
		t.Fatalf("after first miss records=%d done=%v attempts=%d", len(e.mem.Practice[alice]), mid.Done[0], mid.Attempts[0])
	}

	// A typo, then the right answer.
	res = e.submit(t, sess, 0, text(sess.Exercises[0].Scene.Accept[0]))
	if !res.Correct || res.Retry {
		t.Fatalf("retry = %+v, want correct", res)
	}
	if got := e.mem.Practice[alice]; len(got) != 1 || !got[0].Correct {
		t.Fatalf("records = %+v, want one correct", got)
	}

	// Two typos.
	e.submit(t, sess, 1, text("ねこ"))
	res = e.submit(t, sess, 1, text("いぬ"))
	if res.Correct || res.Verdict != practice.VerdictUnrecognised || res.Retry {
		t.Fatalf("second miss = %+v, want finished", res)
	}
	after := e.reload(t, sess)
	if !after.Done[1] || after.Attempts[1] != 2 || after.Answers[1].GivenText != "いぬ" {
		t.Errorf("after two misses: done=%v attempts=%d answer=%+v", after.Done[1], after.Attempts[1], after.Answers[1])
	}
	if got := e.mem.Practice[alice]; len(got) != 2 || got[1].Correct {
		t.Errorf("records = %+v, want a second, incorrect one", got)
	}
}

func TestMarkingGiveUp(t *testing.T) {
	e := newEnv(t)
	sess := mustSpeedRun(t, e, alice, 3)
	e.submit(t, sess, 0, text("ねこ"))
	res := e.submit(t, sess, 0, practice.Input{GiveUp: true})
	if res.Correct || res.Verdict != practice.VerdictUnrecognised || res.Retry {
		t.Fatalf("give up = %+v", res)
	}
	got := e.reload(t, sess)
	if !got.Done[0] || got.Answers[0].GivenText != "" || len(e.mem.Practice[alice]) != 1 || e.mem.Practice[alice][0].Correct {
		t.Errorf("done=%v answer=%+v records=%+v", got.Done[0], got.Answers[0], e.mem.Practice[alice])
	}
	_, err := e.svc.Submit(context.Background(), alice, sess.ID, sess.Exercises[0].ID, practice.Input{GiveUp: true})
	if !errors.Is(err, practice.ErrAlreadyAnswered) {
		t.Errorf("again = %v, want already answered", err)
	}
}

func TestSubmitRejectsBadInput(t *testing.T) {
	e := newEnv(t)
	run := mustSpeedRun(t, e, alice, 3)
	focus := mustStart(t, e, alice, 3)
	ctx := context.Background()
	a, yes := "a", "が開いた"
	cases := map[string]struct {
		sess *practice.Session
		in   practice.Input
	}{
		"nothing":            {run, practice.Input{}},
		"two of the three":   {run, practice.Input{Text: &yes, GiveUp: true}},
		"option and text":    {focus, practice.Input{OptionID: &a, Text: &yes}},
		"option for a scene": {run, practice.Input{OptionID: &a}},
		"text for options":   {focus, text("が開いた")},
		"give up on options": {focus, practice.Input{GiveUp: true}},
		"empty text":         {run, text("")},
		"only spaces":        {run, text(" 　\n")},
		"only a full stop":   {run, text("。")},
		"too long":           {run, text(strings.Repeat("あ", 101))},
	}
	for name, c := range cases {
		var pErr *practice.Error
		_, err := e.svc.Submit(ctx, alice, c.sess.ID, c.sess.Exercises[0].ID, c.in)
		if !errors.As(err, &pErr) || pErr.Status != 400 {
			t.Errorf("%s: err = %v, want a 400", name, err)
		}
	}
	got := e.reload(t, run)
	if got.Attempts[0] != 0 || got.Done[0] || len(e.mem.Practice[alice]) != 0 {
		t.Errorf("a rejected answer used an attempt: %s", strconv.Itoa(got.Attempts[0]))
	}
	// 100 runes is still an answer.
	if res := e.submit(t, run, 0, text(strings.Repeat("あ", 100))); !res.Retry {
		t.Errorf("100 runes = %+v", res)
	}
}

// A failed Practice Record write leaves the Scene open, as for options.
func TestSpeedRunRecordFailureLeavesTheSceneOpen(t *testing.T) {
	e := newEnv(t)
	svc := practice.NewService(e.focusSvc, e.content, e.store, failingWriter{}, practice.Options{Now: e.clock.Now})
	sess := mustSpeedRun(t, e, alice, 3)
	in := practice.Input{GiveUp: true}
	if _, err := svc.Submit(context.Background(), alice, sess.ID, sess.Exercises[0].ID, in); err == nil {
		t.Fatal("want the write error")
	}
	if e.reload(t, sess).Done[0] {
		t.Error("the exercise was marked answered although nothing was recorded")
	}
}

type failingWriter struct{}

func (failingWriter) AppendResult(context.Context, uuid.UUID, mastery.ItemKey, bool, time.Time) error {
	return errors.New("disk on fire")
}
