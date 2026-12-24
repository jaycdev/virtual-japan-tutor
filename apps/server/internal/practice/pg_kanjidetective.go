package practice

import "context"

const n3WordsSQL = `
	SELECT e.ent_seq, e.is_common, COALESCE(f.text, ''), COALESCE(f.info, '{}'),
	  (SELECT json_agg(json_build_object('text', r.text, 'noKanji', r.no_kanji,
	                                     'restrictTo', r.restrict_to, 'info', r.info) ORDER BY r.ord)
	   FROM jmdict_readings r WHERE r.ent_seq = e.ent_seq),
	  ARRAY(SELECT g FROM jmdict_senses s CROSS JOIN LATERAL unnest(s.glosses) WITH ORDINALITY AS u(g, n)
	        WHERE s.ent_seq = e.ent_seq ORDER BY s.ord, u.n)
	FROM jmdict_jlpt_level l
	JOIN jmdict_entries e ON e.ent_seq = l.ent_seq
	LEFT JOIN LATERAL (SELECT k.text, k.info FROM jmdict_kanji_forms k
	                   WHERE k.ent_seq = e.ent_seq ORDER BY k.ord LIMIT 1) f ON true
	WHERE l.jlpt_level = 'N3'
	ORDER BY e.ent_seq`

func (c *PostgresContent) N3Words(ctx context.Context) ([]DetectiveWord, error) {
	rows, err := c.pool.Query(ctx, n3WordsSQL)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []DetectiveWord
	for rows.Next() {
		var w DetectiveWord
		if err := rows.Scan(&w.EntSeq, &w.Common, &w.Written, &w.WrittenInfo, &w.Readings, &w.Glosses); err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

func (c *PostgresContent) BeginnerKanji(ctx context.Context) ([]string, error) {
	return collectText(ctx, c.pool, `SELECT literal FROM kanji_jlpt_level WHERE jlpt_level IN ('N5', 'N4') ORDER BY literal`)
}
