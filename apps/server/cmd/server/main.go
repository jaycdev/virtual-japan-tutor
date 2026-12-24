package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	// Embed the IANA zone table in the binary: container images often ship
	// without /usr/share/zoneinfo, and the Learner's Timezone (issue #32)
	// must resolve there too.
	_ "time/tzdata"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/aiprovider"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/buildinfo"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/companion"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/config"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/db"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/dictionary"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/grammar"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/httpapi"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/itemlist"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/knowngrammar"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumori"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumorisync"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/readaloud"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/refdata"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/secrets"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/story"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/studylist"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/webui"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		slog.Error("server failed", "err", err)
		os.Exit(1)
	}
}

// run serves the API, or runs a subcommand (`create-user`, `relink-stories`).
func run(args []string) error {
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		return err
	}
	// Fail fast on a bootstrap account we could never create.
	if cfg.BootstrapUsername != "" {
		if err := auth.ValidateCredentials(cfg.BootstrapUsername, cfg.BootstrapPassword); err != nil {
			return fmt.Errorf("VJT_BOOTSTRAP_USERNAME / VJT_BOOTSTRAP_PASSWORD: %w", err)
		}
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if len(args) > 0 {
		switch args[0] {
		case "create-user":
			return createUserCmd(ctx, cfg, args[1:])
		case "relink-stories":
			return relinkStoriesCmd(ctx, cfg, args[1:])
		default:
			return fmt.Errorf("unknown command %q (available: create-user, relink-stories)", args[0])
		}
	}

	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()

	svc := auth.NewService(auth.NewPostgresStore(pool), auth.Options{TTL: cfg.SessionTTL})
	box, err := secrets.NewFromKey(cfg.SecretsKey)
	if err != nil {
		return err
	}
	ai := aiprovider.NewService(aiprovider.NewPostgresStore(pool), box)

	// MaruMori Sync: the Service decrypts each learner's key per run and hands it to a
	// fresh upstream reader (ADR-0002: knowledge state only, never item content).
	refStore := refdata.NewStore(pool)
	knownGrammar := knowngrammar.NewService(knowngrammar.NewPostgresStore(pool), refStore, refdata.NormalisePattern)
	maru := marumorisync.NewService(
		marumorisync.NewPostgresStore(pool), box, refStore,
		func(baseURL, apiKey string) (marumorisync.Upstream, error) { return marumori.New(baseURL, apiKey) },
		marumorisync.WithBaseURL(cfg.MaruMoriBaseURL),
		marumorisync.WithGrammarObserver(knownGrammar),
		marumorisync.WithStudyLists(func(baseURL, apiKey string) (marumorisync.StudyListUpstream, error) {
			return marumori.New(baseURL, apiKey)
		}),
	)
	// Mastery and the Focus Set (issue #7): read-only over the knowledge state
	// and the signals; scoring weights and rotation knobs come from config.
	focus := mastery.NewService(mastery.NewPostgresStore(pool), cfg.Mastery)

	// Dictionary lookups for the story reader (issue #11): one JMdict entry
	// per token plus Kanjium pitch (ADR-0006) and the Learner's Known Item
	// state — word and constituent kanji — with Mastery from the same
	// scoring the Focus Set uses.
	dictionarySvc := dictionary.NewService(refStore, dictionary.NewPGKnownStore(pool), focus)

	// Stories (issue #10): the background generator builds passages from the
	// Focus Set behind the kagome validation gate; the request path only
	// ever reads stored stories. Gate bounds come from STORY_* env vars.
	storySvc := story.NewPostgresService(pool, ai, focus, cfg.Story, nil)

	// Read Aloud (issue #143): sentences and Story Titles spoken through the
	// speech AI Provider, each clip made on first play and kept in Postgres.
	readAloudSvc := readaloud.NewService(storySvc, ai, story.NewRefdataLookup(pool), readaloud.NewPostgresStore(pool))

	// Practice Sessions (issue #9): exercises drawn from the Focus Set, with
	// every answer appended to the Practice Record the mastery service reads.
	// Listening Dictation starts only with a speech AI Provider assigned.
	practiceOpts := cfg.Practice
	practiceOpts.SpeechAssigned = readAloudSvc.SpeechAssigned
	practiceSvc := practice.NewService(focus, practice.NewPostgresContent(pool),
		practice.NewMemStore(cfg.PracticeSessionTTL), practice.NewPostgresResults(pool), practiceOpts)

	// Item Lists and Weak Signals (issue #12): named lists feeding the
	// boosting bonus and Stretch Items, plus the reader's held-lookup and
	// unblur signals — validated against this Learner's Known Items.
	itemListSvc := itemlist.NewService(itemlist.NewPostgresStore(pool))

	// Mining (issue #150): the Learner's OCR provider reads a sentence off a
	// picture, the same linking a Story sentence gets splits it into words, and
	// Mined Sentences are kept in Postgres with their media (ADR 0019). Every
	// save adds its Target Words to the Mined List, through the Item List code.
	miningStore := mining.NewPostgresStore(pool)
	miningSvc := mining.NewService(ai, story.NewAnalyser(story.NewRefdataLookup(pool),
		story.NewMasteryFocus(pool, focus), story.NewPostgresStore(pool)), storySvc,
		miningStore, itemListSvc, miningStore)

	// Adding Target Words to a MaruMori Study List (issue #154, ADR 0018): only on request,
	// with the Learner's stored MaruMori key; the words are found through MaruMori's
	// public dictionary search.
	studyListSvc := studylist.NewService(maru, studylist.WithDictionary(refStore),
		studylist.WithDeadline(studyListDeadline(cfg.WriteTimeout)))

	// The grammar store doubles as the JMdict-backed dictionary the example
	// validator checks words against.
	grammarStore := grammar.NewPostgresStore(pool)
	grammarGen := grammar.NewGenerator(grammarStore, grammarStore, ai)

	// Migrate (then seed the first account and the default AI Provider) in the background so
	// the server (and /health) is up even while Postgres is still starting; retry until it
	// succeeds or we shut down.
	go prepareDatabase(ctx, cfg, svc, pool, ai)

	if cfg.MaruMoriSyncEnabled {
		scheduler := marumorisync.NewScheduler(maru, cfg.MaruMoriSyncInterval)
		go scheduler.Run(ctx)
		slog.Info("marumori scheduled syncs enabled", "interval", cfg.MaruMoriSyncInterval)
	}

	if cfg.StoryEnabled {
		storySched := story.NewScheduler(storySvc, cfg.StoryInterval, nil)
		go storySched.Run(ctx)
		slog.Info("story background generation enabled", "interval", cfg.StoryInterval)
	}

	apiOpts := []httpapi.Option{httpapi.WithAIProviders(ai), httpapi.WithMaruMori(maru), httpapi.WithGrammar(grammarStore, grammarGen), httpapi.WithKnownGrammar(knownGrammar), httpapi.WithFocusSet(focus), httpapi.WithPractice(practiceSvc), httpapi.WithStory(storySvc), httpapi.WithReadAloud(readAloudSvc), httpapi.WithMining(miningSvc), httpapi.WithStudyLists(studyListSvc), httpapi.WithDictionary(dictionarySvc), httpapi.WithItemLists(itemListSvc), httpapi.WithMaxBodyBytes(cfg.MaxBodyBytes)}
	// The MaruMori Companion (issue #153): the built userscript, served with this server's address
	// written in. The server image sets COMPANION_SCRIPT; without it the route answers 404.
	if cfg.CompanionScript != "" {
		script, err := companion.Load(cfg.CompanionScript, buildinfo.Version, companion.WithDevBuild(buildinfo.DevBase, buildinfo.BuiltAt))
		if err != nil {
			return err
		}
		apiOpts = append(apiOpts, httpapi.WithCompanion(script, cfg.TrustProxyHeaders))
		slog.Info("serving the MaruMori Companion", "script", cfg.CompanionScript, "trust_proxy_headers", cfg.TrustProxyHeaders)
	} else {
		slog.Info("COMPANION_SCRIPT not set: /companion.user.js is not served")
	}
	api := httpapi.New(pool, svc, apiOpts...)
	handler := api
	if cfg.WebDir != "" {
		if handler, err = webui.Handler(cfg.WebDir, api); err != nil {
			return err
		}
		slog.Info("serving the web app", "dir", cfg.WebDir)
	} else {
		slog.Info("WEB_DIR not set: serving the API only")
	}

	srv := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       cfg.ReadTimeout,
		WriteTimeout:      cfg.WriteTimeout,
		IdleTimeout:       cfg.IdleTimeout,
	}

	errCh := make(chan error, 1)
	go func() {
		slog.Info("listening", "addr", cfg.HTTPAddr)
		errCh <- srv.ListenAndServe()
	}()

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
		slog.Info("shutting down")
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func prepareDatabase(ctx context.Context, cfg config.Config, svc *auth.Service, pool *pgxpool.Pool, ai *aiprovider.Service) {
	if !retry(ctx, "migration", func() error { return db.Migrate(ctx, cfg.DatabaseURL) }) {
		return
	}
	slog.Info("migrations applied")

	if cfg.BootstrapUsername != "" {
		var created bool
		if !retry(ctx, "bootstrap user", func() (err error) {
			created, err = svc.Bootstrap(ctx, cfg.BootstrapUsername, cfg.BootstrapPassword)
			return err
		}) {
			return
		}
		if created {
			slog.Info("created bootstrap user", "username", cfg.BootstrapUsername)
		} else {
			slog.Info("bootstrap user skipped: users already exist")
		}
	}

	if cfg.AIDefaultBaseURL != "" {
		var seeded bool
		if !retry(ctx, "default AI provider", func() (err error) {
			seeded, err = seedAIDefault(ctx, pool, ai, cfg)
			return err
		}) {
			return
		}
		if seeded {
			slog.Info("created default AI provider from AI_DEFAULT_* and assigned it to every task", "base_url", cfg.AIDefaultBaseURL, "model", cfg.AIDefaultModel)
		} else {
			slog.Info("default AI provider skipped: needs exactly one user who has no providers yet")
		}
	}

	// Give stored Stories their dictionary links (issue #94) once per database.
	// A failure is logged, not fatal: the API keeps serving and the next start retries.
	rep, ran, err := relinkOnce(ctx, pool)
	switch {
	case err != nil && ctx.Err() == nil:
		slog.Error("relink of stored stories failed; it retries on the next start", "err", err)
	case err == nil && ran:
		slog.Info("relinked stored stories", "stories", rep.Stories, "stories_changed", rep.StoriesChanged,
			"tokens_linked", rep.TokensLinked, "sentences_skipped", rep.SentencesSkipped, "failed", rep.Failed)
	}
}

// retry runs fn with backoff until it succeeds (true) or ctx is cancelled (false).
func retry(ctx context.Context, what string, fn func() error) bool {
	for delay := time.Second; ; delay = min(delay*2, 15*time.Second) {
		err := fn()
		if err == nil {
			return true
		}
		slog.Warn(what+" failed, retrying", "err", err, "in", delay)
		select {
		case <-ctx.Done():
			return false
		case <-time.After(delay):
		}
	}
}

// studyListDeadline bounds adding Target Words to a Study List below the HTTP write
// timeout, so the Learner gets an answer even when the write to MaruMori went through. A
// disabled timeout (0) leaves the service's default.
func studyListDeadline(writeTimeout time.Duration) time.Duration {
	if writeTimeout <= 0 {
		return 0
	}
	return max(writeTimeout-5*time.Second, writeTimeout/2)
}
