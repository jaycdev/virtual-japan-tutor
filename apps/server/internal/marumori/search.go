package marumori

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

// VocabularyHit is one vocabulary result of MaruMori's public dictionary search: the
// word's identity and its written forms, nothing else. The results also carry
// definitions, readings, examples and more; none of it is decoded (ADR 0002).
type VocabularyHit struct {
	// VocabKey is the part after "Vocabulary/" in the result's _id; MaruMori's word page
	// is /dictionary/vocabulary/<VocabKey>.
	VocabKey string
	// EntSeq is the JMdict entry the word is (the result's `id`).
	EntSeq int64
	Forms  []Form
}

// Form is one written form of a MaruMori vocabulary word.
type Form struct {
	// ID is the form's `VocabularyForms/<key>`, what a Study List takes.
	ID       string
	Spelling string
	Main     bool
}

const (
	vocabularyPrefix = "Vocabulary/"
	formPrefix       = "VocabularyForms/"
)

// SearchVocabulary searches MaruMori's public dictionary for spelling and returns its
// vocabulary results in the order MaruMori ranks them. It sends no API key. The route is
// an internal SvelteKit one (ADR 0018): a payload that is not the expected shape is an
// ErrBadResponse, which callers treat as "could not look it up".
func (c *Client) SearchVocabulary(ctx context.Context, spelling string) ([]VocabularyHit, error) {
	spelling = strings.TrimSpace(spelling)
	if spelling == "" {
		return nil, &Error{Kind: ErrBadRequest, Detail: "nothing to search for"}
	}
	var raw rawBody
	err := c.send(ctx, call{
		method:    http.MethodGet,
		url:       c.searchBase + "/dictionary/search/__data.json?q=" + url.QueryEscape(spelling),
		path:      "/dictionary/search/__data.json",
		retryable: (*Error).retryable,
		timeout:   c.searchTimeout,
		attempts:  c.searchAttempts,
	}, &raw)
	if err != nil {
		return nil, err
	}
	hits, err := decodeSearch(ctx, raw)
	if err != nil {
		return nil, &Error{Kind: ErrBadResponse, Detail: err.Error()}
	}
	return hits, nil
}

// rawBody keeps a response's JSON as it came, for decoders that read it themselves.
type rawBody json.RawMessage

func (r *rawBody) UnmarshalJSON(b []byte) error { *r = append((*r)[:0], b...); return nil }

// decodeSearch reads the `__data.json` of the dictionary search page. SvelteKit sends
// the page's data in one document: {"type":"data","nodes":[...]}, each node holding a
// devalue-packed array. The node that carries `searchResults` is the page's own. ctx is
// checked between results, so a payload with very many of them cannot outlive its caller.
func decodeSearch(ctx context.Context, raw rawBody) ([]VocabularyHit, error) {
	var doc struct {
		Nodes []json.RawMessage `json:"nodes"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, errors.New("the search answer was not the expected document")
	}
	for _, node := range doc.Nodes {
		var n struct {
			Data []json.RawMessage `json:"data"`
		}
		if json.Unmarshal(node, &n) != nil || len(n.Data) == 0 {
			continue // a null node, a redirect or an error node
		}
		p := newPacked(n.Data)
		root, ok := p.object(0)
		if !ok {
			continue
		}
		results := ref(root, "searchResults")
		if results < 0 {
			continue
		}
		return decodeResults(ctx, p, results)
	}
	return nil, errors.New("the search answer had no results section")
}

func decodeResults(ctx context.Context, p *packed, results int) ([]VocabularyHit, error) {
	obj, ok := p.object(results)
	if !ok {
		return nil, errors.New("the search results were not an object")
	}
	vocab, ok := p.list(ref(obj, "vocab"))
	if !ok {
		return nil, errors.New("the search results had no vocabulary list")
	}
	hits := make([]VocabularyHit, 0, len(vocab))
	for _, at := range vocab {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if hit, ok := decodeHit(p, at); ok {
			hits = append(hits, hit)
		}
	}
	if len(vocab) > 0 && len(hits) == 0 {
		return nil, errors.New("none of the vocabulary results had an id and forms")
	}
	return hits, nil
}

// decodeHit reads one result, touching only _id, id and forms[]._id/.form/.main. A
// result without a usable identity cannot be matched to a Target Word and is skipped.
func decodeHit(p *packed, at int) (VocabularyHit, bool) {
	obj, ok := p.object(at)
	if !ok {
		return VocabularyHit{}, false
	}
	vocabID, ok := p.str(ref(obj, "_id"))
	if !ok || !strings.HasPrefix(vocabID, vocabularyPrefix) || len(vocabID) == len(vocabularyPrefix) {
		return VocabularyHit{}, false
	}
	entSeq, ok := p.int64(ref(obj, "id"))
	if !ok {
		return VocabularyHit{}, false
	}
	hit := VocabularyHit{VocabKey: strings.TrimPrefix(vocabID, vocabularyPrefix), EntSeq: entSeq}
	forms, _ := p.list(ref(obj, "forms"))
	for _, f := range forms {
		if form, ok := decodeForm(p, f); ok {
			hit.Forms = append(hit.Forms, form)
		}
	}
	if len(hit.Forms) == 0 {
		return VocabularyHit{}, false
	}
	return hit, true
}

// decodeForm reads one form. A form is also referred to from other parts of a result (its
// current form, its other forms), so each is decoded once per payload.
func decodeForm(p *packed, at int) (Form, bool) {
	if c, ok := p.forms[at]; ok {
		return c.form, c.ok
	}
	form, ok := readForm(p, at)
	p.forms[at] = decodedForm{form, ok}
	return form, ok
}

func readForm(p *packed, at int) (Form, bool) {
	fo, ok := p.object(at)
	if !ok {
		return Form{}, false
	}
	id, ok := p.str(ref(fo, "_id"))
	if !ok || !strings.HasPrefix(id, formPrefix) || len(id) == len(formPrefix) {
		return Form{}, false
	}
	spelling, ok := p.str(ref(fo, "form"))
	if !ok || spelling == "" {
		return Form{}, false
	}
	main, _ := p.boolean(ref(fo, "main"))
	return Form{ID: id, Spelling: spelling, Main: main}, true
}

// ref is the index a member refers to, or -1 (which no reader accepts) when the
// object has no such member.
func ref(members map[string]int, name string) int {
	if n, ok := members[name]; ok {
		return n
	}
	return -1
}

// packed is a devalue-packed array: one flat list in which every object, array and
// value sits at an index, and a structure refers to its parts by index. The readers
// below follow only the references a caller asks for, so content that nobody asks for is
// never decoded, only skipped. A reference that does not exist reads as "absent". What a
// reader has decoded is kept by index for the life of one payload, so a structure that
// many others refer to is parsed once.
type packed struct {
	raw     []json.RawMessage
	objects map[int]decodedRefs
	lists   map[int]decodedList
	forms   map[int]decodedForm
}

type (
	decodedRefs struct {
		refs map[string]int
		ok   bool
	}
	decodedList struct {
		refs []int
		ok   bool
	}
	decodedForm struct {
		form Form
		ok   bool
	}
)

func newPacked(raw []json.RawMessage) *packed {
	return &packed{raw: raw, objects: map[int]decodedRefs{}, lists: map[int]decodedList{}, forms: map[int]decodedForm{}}
}

func (p *packed) at(i int) (json.RawMessage, bool) {
	if i < 0 || i >= len(p.raw) {
		return nil, false
	}
	return p.raw[i], true
}

// object returns the references of a plain object's members.
func (p *packed) object(i int) (map[string]int, bool) {
	if c, ok := p.objects[i]; ok {
		return c.refs, c.ok
	}
	refs, ok := p.readObject(i)
	p.objects[i] = decodedRefs{refs, ok}
	return refs, ok
}

func (p *packed) readObject(i int) (map[string]int, bool) {
	raw, ok := p.at(i)
	if !ok || len(raw) == 0 || raw[0] != '{' {
		return nil, false
	}
	var members map[string]json.RawMessage
	if json.Unmarshal(raw, &members) != nil {
		return nil, false
	}
	refs := make(map[string]int, len(members))
	for k, v := range members {
		if n, err := strconv.Atoi(string(bytes.TrimSpace(v))); err == nil {
			refs[k] = n
		}
	}
	return refs, true
}

// list returns the references of a plain array's elements. An array whose first element
// is a string is devalue's tag of a typed value (Date, Set...), not a list.
func (p *packed) list(i int) ([]int, bool) {
	if c, ok := p.lists[i]; ok {
		return c.refs, c.ok
	}
	refs, ok := p.readList(i)
	p.lists[i] = decodedList{refs, ok}
	return refs, ok
}

func (p *packed) readList(i int) ([]int, bool) {
	raw, ok := p.at(i)
	if !ok || len(raw) == 0 || raw[0] != '[' {
		return nil, false
	}
	var items []json.RawMessage
	if json.Unmarshal(raw, &items) != nil {
		return nil, false
	}
	if len(items) > 0 && len(items[0]) > 0 && items[0][0] == '"' {
		return nil, false
	}
	refs := make([]int, 0, len(items))
	for _, v := range items {
		if n, err := strconv.Atoi(string(bytes.TrimSpace(v))); err == nil {
			refs = append(refs, n)
		}
	}
	return refs, true
}

func (p *packed) str(i int) (string, bool) {
	raw, ok := p.at(i)
	if !ok || len(raw) == 0 || raw[0] != '"' {
		return "", false
	}
	var s string
	return s, json.Unmarshal(raw, &s) == nil
}

// int64 reads a whole number that MaruMori sends either as a number or as a string.
func (p *packed) int64(i int) (int64, bool) {
	raw, ok := p.at(i)
	if !ok {
		return 0, false
	}
	text := strings.TrimSpace(string(raw))
	if len(text) > 0 && text[0] == '"' {
		var s string
		if json.Unmarshal(raw, &s) != nil {
			return 0, false
		}
		text = s
	}
	n, err := strconv.ParseInt(text, 10, 64)
	return n, err == nil
}

func (p *packed) boolean(i int) (bool, bool) {
	raw, ok := p.at(i)
	if !ok {
		return false, false
	}
	switch string(bytes.TrimSpace(raw)) {
	case "true":
		return true, true
	case "false":
		return false, true
	}
	return false, false
}
