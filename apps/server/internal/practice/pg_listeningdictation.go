package practice

import (
	"context"

	"github.com/google/uuid"
)

// A Story counts as opened once it is marked Read or a comprehension question
// was answered; an unread one, such as the Story waiting to be read, never
// does. Gate failures are never used.
const dictationSentencesSQL = `
	SELECT s.id, ss.position, ss.ja, ss.en, t.surface, t.dictionary, t.reading, t.start, t."end", t.ent_seq,
	       EXISTS (SELECT 1 FROM jmdict_kanji_forms k WHERE k.ent_seq = t.ent_seq AND k.text = t.surface)
	       OR EXISTS (SELECT 1 FROM jmdict_readings r WHERE r.ent_seq = t.ent_seq AND r.text = t.surface)
	FROM stories s
	JOIN story_sentences ss ON ss.story_id = s.id
	JOIN story_tokens t ON t.sentence_id = ss.id
	WHERE s.user_id = $1 AND s.validated
	  AND (s.read_at IS NOT NULL OR s.practiced_at IS NOT NULL)
	  AND char_length(ss.ja) BETWEEN $2 AND $3
	  AND t.ent_seq IS NOT NULL
	ORDER BY s.created_at, s.id, ss.position, t.position`

func (c *PostgresContent) DictationSentences(ctx context.Context, userID uuid.UUID) ([]DictationSentence, error) {
	rows, err := c.pool.Query(ctx, dictationSentencesSQL, userID, minDictationRunes, maxDictationRunes)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []DictationSentence
	for rows.Next() {
		var s DictationSentence
		var w DictationWord
		if err := rows.Scan(&s.StoryID, &s.Index, &s.JA, &s.EN, &w.Surface, &w.Dictionary, &w.Reading, &w.Start, &w.End, &w.EntSeq, &w.EntryForm); err != nil {
			return nil, err
		}
		if n := len(out); n == 0 || out[n-1].StoryID != s.StoryID || out[n-1].Index != s.Index {
			out = append(out, s)
		}
		last := &out[len(out)-1]
		last.Words = append(last.Words, w)
	}
	return out, rows.Err()
}
