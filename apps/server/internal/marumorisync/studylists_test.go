package marumorisync_test

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumori"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumorisync"
)

type noStudyLists struct{}

func (noStudyLists) SearchVocabulary(context.Context, string) ([]marumori.VocabularyHit, error) {
	return nil, nil
}
func (noStudyLists) StudyLists(context.Context) ([]marumori.StudyList, error) { return nil, nil }
func (noStudyLists) AddToStudyList(context.Context, string, []string) error   { return nil }

func TestStudyListClientIsBuiltFromTheLearnersDecryptedKey(t *testing.T) {
	t.Parallel()
	var gotBase, gotKey string
	e := newEnv(t, testRefs(), marumorisync.WithBaseURL("http://marumori.test"),
		marumorisync.WithStudyLists(func(baseURL, apiKey string) (marumorisync.StudyListUpstream, error) {
			gotBase, gotKey = baseURL, apiKey
			return noStudyLists{}, nil
		}))

	if _, err := e.svc.StudyListClient(e.ctx, e.uid); !errors.Is(err, marumorisync.ErrNoKey) {
		t.Fatalf("not connected: err = %v, want ErrNoKey", err)
	}

	e.connect(t)
	if _, err := e.svc.StudyListClient(e.ctx, e.uid); err != nil {
		t.Fatal(err)
	}
	if gotBase != "http://marumori.test" || gotKey != testKey {
		t.Errorf("factory got (%q, %q), want the base URL and the decrypted key", gotBase, gotKey)
	}

	if _, err := e.svc.StudyListClient(e.ctx, uuid.New()); !errors.Is(err, marumorisync.ErrNoKey) {
		t.Errorf("another Learner: err = %v, want ErrNoKey: a key must never be shared", err)
	}
}

func TestStudyListClientNeedsAFactory(t *testing.T) {
	t.Parallel()
	e := newEnv(t, testRefs())
	e.connect(t)
	if _, err := e.svc.StudyListClient(e.ctx, e.uid); err == nil {
		t.Fatal("want an error when Study Lists are not configured")
	}
}

func TestStudyListClientRefusesAKeyThatCannotBeDecrypted(t *testing.T) {
	t.Parallel()
	e := newEnv(t, testRefs(), marumorisync.WithStudyLists(func(_, _ string) (marumorisync.StudyListUpstream, error) {
		t.Error("a client was built from a key that could not be decrypted")
		return noStudyLists{}, nil
	}))
	if _, err := e.store.SetAPIKey(e.ctx, e.uid, "not-ciphertext", e.now); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.StudyListClient(e.ctx, e.uid); !errors.Is(err, marumorisync.ErrKeyUnreadable) {
		t.Fatalf("err = %v, want ErrKeyUnreadable", err)
	}
}
