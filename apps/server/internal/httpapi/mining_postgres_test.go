package httpapi_test

import (
	"bytes"
	"context"
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth/authtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/dbtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/httpapi"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/itemlist"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/story"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/story/storytest"
)

// Mining through the real Postgres stores (skipped without TEST_DATABASE_URL): the schema
// of migration 00019, the dictionary check against jmdict_entries, and the Mined List found
// by its marker, all behind the real routes. The in-memory doubles cannot catch drift in
// these.
func TestMiningAgainstPostgres(t *testing.T) {
	pool := dbtest.New(t)
	ctx := context.Background()
	for _, q := range []string{
		`INSERT INTO jmdict_entries (ent_seq, is_common) VALUES (1001, true), (1002, true)`,
	} {
		if _, err := pool.Exec(ctx, q); err != nil {
			t.Fatalf("seed: %v", err)
		}
	}

	authSvc := auth.NewService(auth.NewPostgresStore(pool), auth.Options{TTL: time.Hour, PasswordParams: authtest.FastPasswordParams})
	for _, name := range []string{"alice", "bob"} {
		if _, err := authSvc.CreateUser(ctx, name, password); err != nil {
			t.Fatal(err)
		}
	}
	ai := newAI(t)
	store := mining.NewPostgresStore(pool)
	lists := itemlist.NewService(itemlist.NewPostgresStore(pool))
	storySvc := story.NewService(storytest.New(), nil, nil, nil, nil, story.Settings{}, nil)
	svc := mining.NewService(ai, story.NewAnalyser(miningDictionary{}, miningKnown{}, miningCatalogue{}), storySvc,
		store, lists, store, mining.WithBackground(func(func()) {}))
	e := env{h: httpapi.New(pool, authSvc, httpapi.WithAIProviders(ai), httpapi.WithMining(svc), httpapi.WithItemLists(lists)), svc: authSvc, ai: ai}
	o := &miningEnv{e: e}
	o.alice = "Bearer " + e.login(t, "alice")
	o.bob = "Bearer " + e.login(t, "bob")

	made := o.mine(t, map[string]string{"targets": targetsJSON(tw(1001, "暑い"), tw(1002, "頃"))},
		map[string][]byte{"snapshot": goodSnapshot, "voiceClip": goodVoiceClip})
	path := "/mining/sentences/" + made.Id.String()
	if got := o.get(t, o.alice, path+"/snapshot").Body.Bytes(); !bytes.Equal(got, goodSnapshot) {
		t.Error("the Snapshot did not come back as it went in")
	}
	wantError(t, o.saveRaw(t, o.alice, saveFields(map[string]string{"targets": targetsJSON(tw(424242, "x"))}), nil), http.StatusBadRequest, "unknown_entry")

	// The Mined List is one list, found by its marker, with both words, and is not the Default List.
	var minedID string
	if err := pool.QueryRow(ctx, `SELECT id FROM item_lists WHERE built_in = 'mined' AND name = 'Mined'`).Scan(&minedID); err != nil {
		t.Fatalf("no Mined List by its marker: %v", err)
	}
	var refs []string
	rows, _ := pool.Query(ctx, `SELECT item_kind || ':' || item_ref FROM item_list_items WHERE list_id = $1 ORDER BY item_ref`, minedID)
	for rows.Next() {
		var r string
		_ = rows.Scan(&r)
		refs = append(refs, r)
	}
	rows.Close()
	if !slices.Equal(refs, []string{"vocabulary:1001", "vocabulary:1002"}) {
		t.Errorf("Mined List = %v", refs)
	}

	// The Learner renames it and turns boosting off; mining still finds it.
	if rec := e.do(t, "PUT", "/item-lists/"+minedID, o.alice, map[string]any{"name": "Games", "boosting": false}); rec.Code != http.StatusOK {
		t.Fatalf("rename the Mined List = %d %s", rec.Code, rec.Body)
	}
	o.mine(t, map[string]string{"text": "こんにちは", "targets": targetsJSON(tw(1001, "暑い"))}, nil)
	var n int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM item_lists WHERE built_in = 'mined'`).Scan(&n)
	if n != 1 {
		t.Errorf("%d Mined Lists after the rename, want the same one", n)
	}

	// Duplicate, merge, edit, and the Target Word rule.
	if rec := o.saveRaw(t, o.alice, saveFields(map[string]string{"targets": targetsJSON(tw(1002, "頃"))}), nil); rec.Code != http.StatusConflict {
		t.Errorf("duplicate = %d, want 409", rec.Code)
	}
	if rec := o.saveRaw(t, o.alice, saveFields(map[string]string{"merge": "true", "targets": targetsJSON(tw(1002, "頃"))}), nil); rec.Code != http.StatusOK {
		t.Errorf("merge = %d %s", rec.Code, rec.Body)
	}
	var page api.MinedSentencePage
	mustJSON(t, o.get(t, o.alice, "/mining/sentences?entSeq=1002"), &page)
	if page.Total != 1 || page.Items[0].Id != made.Id {
		t.Errorf("sentences of word 1002 = %+v", page)
	}
	wantError(t, o.get(t, o.bob, path), http.StatusNotFound, "not_found")

	if rec := o.e.do(t, "PATCH", path, o.alice, map[string]any{"targets": []api.MinedSentenceTarget{}}); rec.Code != http.StatusNoContent {
		t.Errorf("edit to no Target Words = %d %s", rec.Code, rec.Body)
	}
	for _, table := range []string{"mined_sentence_targets", "mined_sentence_snapshots", "mined_sentence_voice_clips"} {
		_ = pool.QueryRow(ctx, `SELECT count(*) FROM `+table+` WHERE sentence_id = $1`, made.Id).Scan(&n)
		if n != 0 {
			t.Errorf("%s still has %d rows of the deleted sentence", table, n)
		}
	}

	// If the Learner deletes the Mined List, the next save makes a new one.
	if rec := e.do(t, "DELETE", "/item-lists/"+minedID, o.alice, nil); rec.Code != http.StatusNoContent {
		t.Fatalf("delete the Mined List = %d %s", rec.Code, rec.Body)
	}
	o.mine(t, map[string]string{"text": "さようなら", "targets": targetsJSON(tw(1001, "暑い"))}, nil)
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM item_lists WHERE built_in = 'mined'`).Scan(&n)
	if n != 1 {
		t.Errorf("%d Mined Lists after deleting it and mining again, want a new one", n)
	}
}
