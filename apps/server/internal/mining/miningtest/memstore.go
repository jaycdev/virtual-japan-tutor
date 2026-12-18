// Package miningtest provides an in-memory mining.Store for tests.
package miningtest

import (
	"context"
	"slices"
	"sort"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining"
)

// MemStore mirrors the Postgres store's behaviour (the store contract test runs against
// both, which keeps this fake honest).
type MemStore struct {
	mu   sync.Mutex
	seq  int
	rows map[uuid.UUID]*row
}

type row struct {
	userID     uuid.UUID
	order      int // creation order, to break ties between equal times
	normalised string
	s          mining.Sentence
	snapshot   []byte
	voiceClip  []byte
}

func NewMemStore() *MemStore { return &MemStore{rows: map[uuid.UUID]*row{}} }

// Len is how many Mined Sentences are kept, for assertions.
func (m *MemStore) Len() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.rows)
}

// view returns the Mined Sentence as a caller may keep it.
func (r *row) view() mining.Sentence {
	s := r.s
	s.Targets = slices.Clone(r.s.Targets)
	s.HasSnapshot = r.snapshot != nil
	s.HasVoiceClip = r.voiceClip != nil
	return s
}

func (m *MemStore) own(userID, id uuid.UUID) *row {
	if r := m.rows[id]; r != nil && r.userID == userID {
		return r
	}
	return nil
}

func (m *MemStore) duplicate(userID uuid.UUID, normalised, source string, except uuid.UUID) *row {
	for _, r := range m.rows {
		if r.userID == userID && r.normalised == normalised && r.s.Source == source && r.s.ID != except {
			return r
		}
	}
	return nil
}

func (m *MemStore) Create(_ context.Context, userID uuid.UUID, in mining.NewSentence) (mining.Sentence, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(in.Targets) == 0 {
		return mining.Sentence{}, mining.ErrNoTargets
	}
	if m.duplicate(userID, in.NormalisedText, in.Source, uuid.Nil) != nil {
		return mining.Sentence{}, mining.ErrDuplicate
	}
	m.seq++
	now := time.Now()
	r := &row{
		userID: userID, order: m.seq, normalised: in.NormalisedText,
		s: mining.Sentence{
			ID: uuid.New(), Text: in.Text, Source: in.Source, Targets: uniqueTargets(nil, in.Targets),
			CreatedAt: now, UpdatedAt: now,
		},
		snapshot:  slices.Clone(in.Snapshot),
		voiceClip: slices.Clone(in.VoiceClip),
	}
	m.rows[r.s.ID] = r
	return r.view(), nil
}

// uniqueTargets appends the Target Words of add that are not in have yet.
func uniqueTargets(have, add []mining.Target) []mining.Target {
	out := slices.Clone(have)
	for _, t := range add {
		if !slices.ContainsFunc(out, func(o mining.Target) bool { return o.EntSeq == t.EntSeq }) {
			out = append(out, t)
		}
	}
	return out
}

func (m *MemStore) FindDuplicate(_ context.Context, userID uuid.UUID, normalised, source string) (mining.Sentence, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if r := m.duplicate(userID, normalised, source, uuid.Nil); r != nil {
		return r.view(), true, nil
	}
	return mining.Sentence{}, false, nil
}

func (m *MemStore) Get(_ context.Context, userID, id uuid.UUID) (mining.Sentence, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if r := m.own(userID, id); r != nil {
		return r.view(), true, nil
	}
	return mining.Sentence{}, false, nil
}

func (m *MemStore) List(_ context.Context, userID uuid.UUID, f mining.ListFilter) ([]mining.Sentence, int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var matches []*row
	for _, r := range m.rows {
		if r.userID != userID {
			continue
		}
		if f.Source != nil && r.s.Source != *f.Source {
			continue
		}
		if f.EntSeq != nil && !slices.ContainsFunc(r.s.Targets, func(t mining.Target) bool { return t.EntSeq == *f.EntSeq }) {
			continue
		}
		matches = append(matches, r)
	}
	sort.Slice(matches, func(i, j int) bool {
		if !matches[i].s.CreatedAt.Equal(matches[j].s.CreatedAt) {
			return matches[i].s.CreatedAt.After(matches[j].s.CreatedAt)
		}
		return matches[i].order > matches[j].order
	})
	total := len(matches)
	matches = matches[min(f.Offset, total):]
	if f.Limit > 0 && len(matches) > f.Limit {
		matches = matches[:f.Limit]
	}
	out := make([]mining.Sentence, 0, len(matches))
	for _, r := range matches {
		out = append(out, r.view())
	}
	return out, total, nil
}

func (m *MemStore) Sources(_ context.Context, userID uuid.UUID) ([]mining.SourceCount, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	counts := map[string]int{}
	for _, r := range m.rows {
		if r.userID == userID {
			counts[r.s.Source]++
		}
	}
	out := make([]mining.SourceCount, 0, len(counts))
	for s, n := range counts {
		out = append(out, mining.SourceCount{Source: s, Count: n})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return out[i].Source < out[j].Source
	})
	return out, nil
}

func (m *MemStore) Snapshot(_ context.Context, userID, id uuid.UUID) ([]byte, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if r := m.own(userID, id); r != nil && r.snapshot != nil {
		return slices.Clone(r.snapshot), true, nil
	}
	return nil, false, nil
}

func (m *MemStore) VoiceClip(_ context.Context, userID, id uuid.UUID) ([]byte, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if r := m.own(userID, id); r != nil && r.voiceClip != nil {
		return slices.Clone(r.voiceClip), true, nil
	}
	return nil, false, nil
}

func (m *MemStore) Merge(_ context.Context, userID, id uuid.UUID, mg mining.Merge) (mining.Sentence, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	r := m.own(userID, id)
	if r == nil {
		return mining.Sentence{}, mining.ErrNotFound
	}
	targets := uniqueTargets(r.s.Targets, mg.Targets)
	if len(targets) > mining.MaxTargets {
		return mining.Sentence{}, mining.ErrTooManyTargets
	}
	r.s.Targets = targets
	if mg.Snapshot != nil {
		r.snapshot = slices.Clone(mg.Snapshot)
	}
	if mg.VoiceClip != nil {
		r.voiceClip = slices.Clone(mg.VoiceClip)
	}
	r.s.UpdatedAt = time.Now()
	return r.view(), nil
}

func (m *MemStore) Edit(_ context.Context, userID, id uuid.UUID, e mining.Edit) (mining.Sentence, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	r := m.own(userID, id)
	if r == nil {
		return mining.Sentence{}, false, mining.ErrNotFound
	}
	if e.Targets != nil && len(*e.Targets) == 0 {
		delete(m.rows, id)
		return mining.Sentence{}, true, nil
	}
	normalised, source := r.normalised, r.s.Source
	if e.Text != nil {
		normalised = e.NormalisedText
	}
	if e.Source != nil {
		source = *e.Source
	}
	if m.duplicate(userID, normalised, source, id) != nil {
		return mining.Sentence{}, false, mining.ErrDuplicate
	}
	if e.Text != nil {
		if *e.Text != r.s.Text {
			r.s.Translation = ""
		}
		r.s.Text, r.normalised = *e.Text, normalised
	}
	r.s.Source = source
	if e.Targets != nil {
		r.s.Targets = uniqueTargets(nil, *e.Targets)
	}
	r.s.UpdatedAt = time.Now()
	return r.view(), false, nil
}

func (m *MemStore) SetTranslation(_ context.Context, userID, id uuid.UUID, forText, translation string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if r := m.own(userID, id); r != nil && r.s.Text == forText {
		r.s.Translation = translation
	}
	return nil
}

func (m *MemStore) Delete(_ context.Context, userID, id uuid.UUID) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.own(userID, id) == nil {
		return false, nil
	}
	delete(m.rows, id)
	return true, nil
}
