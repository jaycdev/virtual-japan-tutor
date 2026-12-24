package practice

import (
	"slices"
	"strings"
)

// blankMark stands for the missing text of a prompt: three full-width underscores.
const blankMark = "＿＿＿"

// blankOut replaces the runes from start to end with the blank.
func blankOut(text string, start, end int) string {
	runes := []rune(text)
	return string(runes[:start]) + blankMark + string(runes[end:])
}

// blanked is the prompt and answer, as written, of an Exercise already picked.
type blanked struct{ prompt, answer string }

// givesAway reports whether either prompt, of a picked Exercise or of the next
// one, shows the other's answer.
func givesAway(picked []blanked, next blanked) bool {
	return slices.ContainsFunc(picked, func(p blanked) bool {
		return strings.Contains(p.prompt, next.answer) || strings.Contains(next.prompt, p.answer)
	})
}
