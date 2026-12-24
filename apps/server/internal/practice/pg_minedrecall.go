package practice

import (
	"context"

	"github.com/google/uuid"
)

// Reads the Mining tables directly. The media is never read: a Snapshot or
// Voice Clip holds the answer.
const minedSentencesSQL = `
	SELECT s.id, s.text, COALESCE(s.translation, ''), s.source, t.ent_seq, t.spelling,
	       ARRAY(SELECT k.text FROM jmdict_kanji_forms k WHERE k.ent_seq = t.ent_seq)
	       || ARRAY(SELECT r.text FROM jmdict_readings r WHERE r.ent_seq = t.ent_seq),
	       (SELECT json_agg(json_build_object('text', r.text, 'noKanji', r.no_kanji,
	                                          'restrictTo', r.restrict_to, 'info', r.info) ORDER BY r.ord)
	        FROM jmdict_readings r WHERE r.ent_seq = t.ent_seq),
	       COALESCE((SELECT n.glosses[1] FROM jmdict_senses n
	                 WHERE n.ent_seq = t.ent_seq AND cardinality(n.glosses) > 0 ORDER BY n.ord LIMIT 1), '')
	FROM mined_sentences s
	JOIN mined_sentence_targets t ON t.sentence_id = s.id AND t.user_id = s.user_id
	WHERE s.user_id = $1
	ORDER BY s.created_at, s.id, t.position`

func (c *PostgresContent) MinedSentences(ctx context.Context, userID uuid.UUID) ([]MinedSentence, error) {
	rows, err := c.pool.Query(ctx, minedSentencesSQL, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []MinedSentence
	var previous uuid.UUID
	for rows.Next() {
		var id uuid.UUID
		var s MinedSentence
		var t MinedTarget
		if err := rows.Scan(&id, &s.Text, &s.Translation, &s.Source, &t.EntSeq, &t.Spelling, &t.Forms, &t.Readings, &t.Meaning); err != nil {
			return nil, err
		}
		if len(out) == 0 || id != previous {
			out, previous = append(out, s), id
		}
		last := &out[len(out)-1]
		last.Targets = append(last.Targets, t)
	}
	return out, rows.Err()
}
