# runestone

An [OpenCode](https://opencode.ai) plugin that gives every workspace a verbatim
session memory. All events of sessions that live inside the plugin's workspace
are recorded into `<workspace>/.runestone/journal.sqlite`, and the agent gets
four tools to read and maintain them.

Storage is the `log-search` library: one `events` table with FTS5 full-text
search. No LLM, no summarization, no cloud.

## Install

Local plugin directory (recommended):

```sh
git clone https://github.com/Stellarhold170NT/runestone .opencode/plugins/runestone
cd .opencode/plugins/runestone
bun install
```

Or reference it in `opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["github:Stellarhold170NT/runestone"]
}
```

With the config reference, OpenCode installs the dependencies on first load. Both paths require Bun, OpenCode's runtime.

## What it records

One row per server event, only for sessions whose directory is inside the
plugin's workspace. Recorded: session lifecycle (created, renamed, idle,
execution started/succeeded/failed, forked), prompt enqueued events (the full
prompt body: user text, attachments, delivery mode; the later delivered event
is a bodyless pointer), assistant text
and reasoning events, tool calls with inputs and results, usage records, and the
permission audit (`permission.asked` / `permission.replied`).

Delta events (`*.delta`) are skipped; each ended event already carries the
full snapshot.

Scope is per plugin instance: `ctx.location` is where the instance loaded, and
an event is recorded only when the event's own directory sits inside that
root. OpenCode loads the plugin per project as sessions start there, so each
workspace gets its own `.runestone/` store. Two consequences worth knowing:

- A session that moves to another workspace (`session.move`) stops being
  recorded in the old store, and the new workspace records it only once the
  plugin has loaded there (start a session in it). Until then its events are
  written nowhere.
- `recorded_at` is the recording time, not the event's creation time: server
  events carry no timestamp, so the journal stamps `Date.now()` at append.

## Tools

- `runestone_describe` — paginated inventory of recorded event types; per-type field kinds and samples.
- `runestone_search` — SQLite FTS5 MATCH over the journal (phrases, AND/OR/NOT, prefix); hits carry journal positions.
- `runestone_query` — one read-only SELECT over `events(position, recorded_at, type, event, record)`; writes, PRAGMAs, and shadow tables are rejected. List sessions with `json_extract(event, '$.sessionID')`.
- `runestone_prune` — deletes a position range. Always asks.

Every describe, search, and query result carries `session`: the caller's
current sessionID. Filter on it to read the current session's own history, or
ignore it to read every session of the workspace.

## Prune consent

`runestone_prune` never deletes on a single call, and a past approval never
carries over:

1. First call returns the deletion count, a single-use confirmation token, and an instruction to ask the user. Nothing is deleted.
2. After the user approves, the model calls again with the token. The token is memory-only, single-use, and expires in 5 minutes.
3. OpenCode's permission prompt then gates the deletion. The plugin injects a session-scoped `ask` rule for action `runestone_prune` and proposes no saved patterns. "Allow always" therefore stores nothing, and the next prune prompts again.

## Development

The plugin injects one line into the system prompt of every in-workspace
session (via a `context` hook): "Use the runestone log tools to find relevant
information in your event history." No `AGENTS.md` entry is needed. Sessions
created before the plugin loaded get the tools but not the line.

- `npm install` — dependencies.
- `bun test` - 20 tests. Requires Bun: the journal dependency ships as TypeScript, and Node refuses type-stripping under `node_modules`.

## License

MIT. The journal layer is `log-search`
([github.com/vanguard-lint/log-search](https://github.com/vanguard-lint/log-search)),
derived from `clavia-labs/tardigrade@13214a5` — see its
`LICENSE.tardigrade`.
