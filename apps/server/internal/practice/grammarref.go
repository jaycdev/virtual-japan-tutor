package practice

// GrammarRef addresses a Grammar Point in curated content, because ids differ
// between databases (ADR 0023). Pattern is the catalogue's normalised pattern.
type GrammarRef struct {
	Level   string `json:"level"`
	Pattern string `json:"pattern"`
	Ordinal int    `json:"ordinal"`
}
