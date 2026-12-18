package marumori

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
)

// StudyList is one of the Learner's MaruMori Study Lists, as the list picker needs it.
// Only the key, the title and who owns it are decoded; the counts, images and
// descriptions are not (ADR 0002).
type StudyList struct {
	Key   string
	Title string
	// UserKey is the MaruMori user the list belongs to, empty when MaruMori did not say.
	UserKey string
	// Grammar is true for a list of grammar points, which takes no vocabulary.
	Grammar bool
}

// BuiltInUserKey is the MaruMori account that owns the lists MaruMori ships to everyone
// (the main course, the grammar course, the graveyard): they come back from /studylists
// next to the Learner's own, with keys like "PL-1" and userKey "1".
const BuiltInUserKey = "1"

// BuiltIn reports whether MaruMori itself owns the list. Nothing can be added to one.
func (l StudyList) BuiltIn() bool { return l.UserKey == BuiltInUserKey }

// StudyLists reads /studylists: the Learner's own lists and MaruMori's built-in ones, in
// MaruMori's order. Callers that offer a list to add to filter with BuiltIn.
func (c *Client) StudyLists(ctx context.Context) ([]StudyList, error) {
	var body struct {
		successFlag
		StudyLists []struct {
			Key       string          `json:"_key"`
			Title     string          `json:"title"`
			UserKey   json.RawMessage `json:"userKey"`
			IsGrammar bool            `json:"isGrammar"`
		} `json:"studyLists"`
	}
	if err := c.getJSON(ctx, "/studylists", &body); err != nil {
		return nil, err
	}
	out := make([]StudyList, 0, len(body.StudyLists))
	for _, l := range body.StudyLists {
		if l.Key == "" {
			return nil, &Error{Kind: ErrBadResponse, Detail: "a study list had no key"}
		}
		out = append(out, StudyList{Key: l.Key, Title: l.Title, UserKey: scalarText(l.UserKey), Grammar: l.IsGrammar})
	}
	return out, nil
}

// maxFormsPerAdd bounds one add request; the Scanner never sends more than 50 words.
const maxFormsPerAdd = 100

// AddToStudyList adds vocabulary forms (`VocabularyForms/<key>`) to one Study List. It is
// the only call that writes to MaruMori (ADR 0018). It is not retried after a timeout or
// a server error, so a slow answer never adds twice; a rate limit is waited out, since
// MaruMori did not process that request.
func (c *Client) AddToStudyList(ctx context.Context, listKey string, formIDs []string) error {
	if strings.TrimSpace(listKey) == "" || len(formIDs) == 0 || len(formIDs) > maxFormsPerAdd {
		return &Error{Kind: ErrBadRequest, Detail: "a study list key and 1 to 100 forms are required"}
	}
	for _, id := range formIDs {
		if !strings.HasPrefix(id, formPrefix) || len(id) == len(formPrefix) {
			return &Error{Kind: ErrBadRequest, Detail: "a form id must look like VocabularyForms/<key>"}
		}
	}
	body, err := json.Marshal(struct {
		Key   string   `json:"_key"`
		Items []string `json:"items"`
	}{listKey, formIDs})
	if err != nil {
		return err
	}
	var reply struct{ successFlag }
	err = c.send(ctx, call{
		method:    http.MethodPost,
		url:       c.base + "/studylists/items/add",
		path:      "/studylists/items/add",
		auth:      true,
		body:      body,
		retryable: func(e *Error) bool { return errors.Is(e.Kind, ErrRateLimited) },
	}, &reply)
	if err != nil {
		return err
	}
	if reply.Success == nil || !*reply.Success {
		return &Error{Kind: ErrBadResponse, Detail: "MaruMori did not confirm the add"}
	}
	return nil
}

// scalarText reads a JSON string or number as text.
func scalarText(raw json.RawMessage) string {
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s
	}
	var n json.Number
	if json.Unmarshal(raw, &n) == nil {
		return n.String()
	}
	return ""
}
