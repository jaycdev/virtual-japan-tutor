# Connected Devices sign in with long-lived, scoped Device Tokens

The Scanner and the MaruMori Companion don't log in with the Learner's username and password. Each uses a **Device Token** the Learner creates in Settings → Connected devices. A Device Token:

- has a name, a creation date and a last-used date, and is listed until the Learner revokes it;
- never expires on its own;
- is shown once when created. Only its hash is stored, like a session token;
- is sent as `Authorization: Bearer <token>`, like a session token, so the API client needs no second auth path;
- carries scopes, and the server refuses any route outside them:

| Scope | Allows | Given to |
| --- | --- | --- |
| `mining:write` | OCR, tokenizing, saving and merging Mined Sentences, asking for a translation again, adding to a Study List | Scanner |
| `mining:read` | Reading Mined Sentences, their media and their Sources | Scanner, MaruMori Companion |
| `mining:delete` | Deleting a Mined Sentence | MaruMori Companion |

A session from logging in keeps full access. A Device Token can never reach settings, AI Provider keys, the MaruMori key, Item Lists, Stories or account routes.

**Why long-lived:** sessions expire, and asking the Learner to log in again inside a userscript or a tray app every few weeks is friction with no security gain. Revoking a token is the control instead.

**Why scoped:** the MaruMori Companion runs inside a third-party page, marumori.io. If anything on that page could read the token, it should only be able to see and delete Mined Sentences, never take over the account or read stored API keys.

The MaruMori Companion is served by the Learner's own server at `/companion.user.js`. "Install Companion" in Connected devices creates its token and the server writes its own address into the script, so the Learner never types a URL. Its `@updateURL` points back at the same route, so it updates with the server.

## Considered Options

- **Log in with username and password in each client.** Rejected: it stores the password in a userscript, and sessions expire.
- **Unscoped long-lived tokens.** Rejected: a leak from marumori.io would expose the whole account.
- **OAuth device flow.** Rejected: far more machinery than one Learner on a self-hosted server needs.

## Consequences

- Route authorization gains a scope check. Every new route is session-only unless it opts into a scope.
- The Companion calls the server with `GM_xmlhttpRequest`, so the server needs no CORS rules for marumori.io.
- A Device Token pasted somewhere public is as good as the scopes it holds until revoked. The Connected devices list shows its last use to help spot that.
