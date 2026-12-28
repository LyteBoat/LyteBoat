# lyteboat

[![CI](https://github.com/lyteboat/lyteboat/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/lyteboat/lyteboat/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[中文](README.md) | **English**

> **Harness for business, built on DeepSeek Harness.**

lyteboat (轻舟) is a harness for business agents built on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh). It is not a coding agent: it is a production-ready, out-of-the-box harness that gets the work done, does it right, and leaves a trace.

- [Why lyteboat](#why-lyteboat)
- [Features](#features)
- [Quick start](#quick-start)
- [Usage](#usage)
- [Documentation](#documentation)
- [Repository layout](#repository-layout)
- [Development](#development)
- [Status and roadmap](#status-and-roadmap)
- [Contributing](#contributing)
- [License](#license)

## Why lyteboat

The model is the engine, not the harvester: however strong the engine, it brings in no grain until a purpose-built header is mounted on it.

Every industry faces the same situation today. Model capability is no longer the bottleneck; wiring the model into real business and closing the last mile is. The last mile holds no new algorithm, only concrete questions: which tools the model sees at which step, whose business state is authoritative, how a result reaches the user as a business interface, and how to reconstruct what the model saw when something goes wrong. Every industry team answers them again from scratch.

lyteboat turns that last mile into a reusable chassis for vertical agents. A team adds its business skills, tools, and card templates and gets an agent that can go to production.

## Features

- **Business capabilities out of the box**, as Cordis plugins on dsh's seams; the framework packages carry no business vocabulary:
  - Skill routing: `full` puts every skill body in the prompt; `dynamic` picks a skill with a side model call each turn and applies it in the same step; the routed skill is dsh's own skill-invocation message, so the session reopens and continues (`@lyteboat/skill-router`).
  - Tool visibility and state deltas carried by tool results; an agent can hide every inherited tool it does not declare (`@lyteboat/tool-policy`).
  - A2UI template cards: a tool result can carry several, shown at once or placed where the answer writes a `[[card:<area>]]` marker, by emission mode; the `render_a2ui` tool renders them, and so can an agent's own tools (`@lyteboat/a2ui`).
  - Request context: a request enters the log with its own context, and the session keeps the context; when the admission answers a request, its verdict is recorded on it too (`@lyteboat/request-context`).
  - Request admission: an agent registers an admission function that lets a request in or answers it at the turn's first step, before any model request, cards included (`@lyteboat/request-admission`); the lower-level `lyteboat/intake` hook is available too.
  - Audited side calls: routing and classification calls leave their full prompt and answer in the session (`@lyteboat/model-side-call`).
  - Turn outcomes: how each turn ended, folded once from the session log; `/chat`, evals, metrics, and the Sessions pages read the same fold (`@lyteboat/turn-outcome`).
  - Import of external conversation history: `/chat` imports only the rounds a session lacks by trace id, each as a turn of its own answered without a model call (`@lyteboat/history-import`).
- **One business agent is one directory.** Write its composition file, skills, tools, and card templates under `examples/agents/<id>/`.
- **A business agent gets only what it declares.** The five business modes, `serve`, `eval`, `studio`, `inspect`, and `flywheel`, all list the business base (`@lyteboat/base`): no coding tools, no sandbox, no human approval; no host persona, no working-directory AGENTS.md, and no list of the installed packages in model requests. The dsh tools an agent uses, and its skills, are written in its own composition.
- **Compatible with the dsh ecosystem.** lyteboat is a distribution of dsh: it owns the source of dsh's 17 kernel packages under their published names (`dsh/`), so official packages and community plugins run on lyteboat's implementation unchanged. It keeps the protocol, interfaces, and behavior of the dsh release it tracks, and six gates, G1–G6, prove it ([`dsh-compat/`](dsh-compat/README.md)).
- **Traceable.** Everything a model sees is reconstructable from the session log, and every fact lyteboat records rides an envelope dsh already knows.
- **Served turns scored automatically.** `lyteboat flywheel` is a standing process beside `serve`: it reads the session logs, has a model score each ended turn on four dimensions into a verdict of good, fair, bad, or uncertain, and keeps the scores in a SQLite database on the machine. Scoring writes no session, and each agent has a token budget of its own. The scores are read in the Studio: its top bar gains two pages, 飞轮 (flywheel) and 业务洞察 (business insight), the overview and the session page carry the scores, and the scoring process writes a report of the day before every day. On the 飞轮 page an editor starts a deep review of chosen turns, confirms the issues it finds, turns an issue into an eval case under the agent's `evals/`, and rechecks after a fix.

## Quick start

### Requirements

- Node.js 24.22.3+ (or 26.13.1+)
- pnpm 11.7 (`corepack enable` picks up the version pinned in `package.json`)

### Install and build

```sh
git clone https://github.com/lyteboat/lyteboat.git
cd lyteboat
corepack enable
pnpm install
pnpm run build
```

The launcher is `lyteboat/apps/cli/lib/bin.js`; the examples below call it `lyteboat`:

```sh
alias lyteboat="node $PWD/lyteboat/apps/cli/lib/bin.js"
```

### Configure the model

lyteboat uses dsh's model settings: set `DEEPSEEK_API_KEY` in the environment or in `$LYTEBOAT_HOME/.env`. `DEEPSEEK_BASE_URL` is optional and points to an endpoint that speaks DeepSeek's Anthropic-compatible Messages API.

Side calls (skill routing, intake classification) use their route's default reasoning effort; DeepSeek thinks before it answers by default, and the thinking counts against the call's `maxTokens`. To have side calls answer directly, give the `lyteboat-model-side-call` row an effort in a patch file and add it with `--patch`:

```yaml
- id: lyteboat-model-side-call
  config:
    reasoningEffort: 'off'    # the route's model adapter defines the ids; this one is DeepSeek's
```

### Run

```sh
lyteboat serve --agents ./examples/agents                     # HTTP service: POST /chat, answered at once or as an enterprise stream
curl -s localhost:8080/chat -H 'content-type: application/json' \
  -d '{"agent_id":"finance","user_id":"u-1","message":"看看我的资产","context":{"customer":"young-idle-cash"}}'   # from another terminal: the finance agent answers, the request context names the customer
lyteboat eval --agents ./examples/agents --agent finance      # run an agent's eval cases and check every turn
lyteboat release --agents ./examples/agents --agent finance   # check an agent against its baseline and write its release lock
lyteboat inspect --agents ./examples/agents --agent finance   # mount an agent and print what it is made of: tools, skills and their checks, case files
lyteboat serve --release ./examples/agents/finance/agent.release.json   # serve only the agent the lock releases
lyteboat studio account add admin --role admin < pw.txt       # the Studio workshop's first account; the password is read from stdin
lyteboat studio --agents ./examples/agents                    # the Studio workshop: inspects agents, tries them in the chat dock
lyteboat flywheel --agents ./examples/agents                  # a second standing process: scores the turns serve answered
lyteboat flywheel status                                      # whether the database is usable, each agent's scoring state, the job counts
lyteboat ontology check --ontology ./examples/ontology        # check the example ontology and list its errors and warnings
lyteboat ontology search 取消订单 --ontology ./examples/ontology   # find nodes by a phrase
lyteboat ontology impact order.no_parcel_shipped --ontology ./examples/ontology   # what a change to this rule reaches
```

## Usage

### Commands

| Command | What it does |
|---|---|
| `lyteboat web [options]` | The native base: dsh's own web app, dsh's coding agent and personal assistant, as the official dsh runs it (profile `web`, dsh's web template); `--no-open`, `--port`, and the rest are dsh web's own flags, `lyteboat web --help` |
| `lyteboat headless [options] "task"` | The native base: dsh's own agent answers one task and exits (profile `headless`, dsh's headless template); `--json`, `--session-id`, and a task read from stdin belong to dsh's one-shot runner, `lyteboat headless -h`. It runs no business agent: given `--agents` or `--agent` it exits 1 and points to `lyteboat serve` or `lyteboat eval` |
| `lyteboat serve [options]` | Serves every agent of the `--agents` directories over HTTP (profile `serve`): `POST /chat`, `GET /agents`, `GET /health` |
| `lyteboat eval [options]` | Runs an agent's eval cases and checks every turn (profile `eval`); `lyteboat eval compare <before> <after>` compares two runs |
| `lyteboat release [options]` | Puts an agent through the release gate and, when it passes, writes its release lock `<agent>/agent.release.json` (profile `eval`, as `lyteboat eval release`); `--agents` and `--agent` are required, and `--ontology` when the agent names ontology domains; exits 0 when released, 1 when refused, naming the step on stderr |
| `lyteboat inspect [options]` | Mounts one agent as the business modes do and prints what it is made of: its tools (how each reaches the model), its skills with each skill's checks, and its eval case files (profile `inspect`); no agent instance, no model call; exits 0 when it mounts, 1 with the reason when it does not |
| `lyteboat studio [options]` | Serves the Studio workshop (profile `studio`): it inspects agents, and an editor talks to one in the chat dock, a session owned by the editor's account as an operator, stored with the business sessions and left out of the overview's figures; people sign in with Studio's own accounts and roles (admin, editor, viewer) or through an authorizing gateway; its pages are at `/studio/`: the home page is the overview of every agent, each agent has Overview, Skills, Tools, and Sessions tabs, Evals are at `/studio/evals`, 飞轮 is at `/studio/rsi` and 业务洞察 at `/studio/business` once a scoring process has made the database, and the system facts and user roles are in a drawer on the right; its API is at `/api/studio`; `lyteboat studio account add \| set-password \| remove \| list` manages the accounts, reading a password from stdin; `lyteboat studio --help` |
| `lyteboat flywheel [options]` | The standing process that scores served turns (profile `flywheel`): it finds the newly ended turns of every agent under `--agents` in the turn metrics, has a model score each within the agent's token budget, and keeps the scores in the database; it only reads the session logs and creates no agent instance; `status` prints the database's and the agents' state, `score` judges one turn now, `db export` prints the tables' DDL; `lyteboat flywheel --help` |
| `lyteboat ontology <subcommand> [options]` | Compiles the domains under the `--ontology` directory, then checks or queries them (profile `ontology`): `check` lists the errors and warnings, `build` prints the version, the node and edge counts, and each domain's count of every kind of node, `search <phrase>` finds nodes by Chinese name, alias, ID, or business term, and `impact <node ID>` lists the actions, rules, and tests a change to one node reaches; it only reads the sources: no agent mounted, no database opened, no model call |
| `lyteboat config dump [options]` | Prints the composed plugin tree and exits; `--default` shows the bundle layers only |

All ten accept:

| Option | What it does |
|---|---|
| `--profile <name>` | The profile under `$LYTEBOAT_HOME/profiles` to boot |
| `--patch <path>` | An extra patch layer applied after the profile layer (repeatable) |
| `--plugin <file>` | Inserts a local ESM plugin file as a row of the tree (repeatable) |

`lyteboat inspect` also takes:

| Option | What it does |
|---|---|
| `--agents <dir>` | A directory of agents (repeatable, at least one) |
| `--agent <id>` | The agent to inspect (required); exits 2 when no directory holds it or a flag is wrong |
| `--ontology <dir>` | The ontology root, needed when an agent declares ontology domains (`ontology: { domains: [...] }`); without it no ontology is loaded and an agent that declares domains does not mount, so inspect exits 1 with the reason; a value that is not a directory is a usage error |
| `--result <format>` | `text` (the default) or `json` (one JSON object) |

`lyteboat serve` also takes:

| Option | What it does |
|---|---|
| `--agents <dir>` | A directory of agents (repeatable); `/chat` answers for every agent in it |
| `--release <file>` | Instead of `--agents`: an agent's release lock, `<agent>/agent.release.json` (repeatable); serves only the agent it releases, and refuses to start when the agent's files, version, or model, or the kernel's dsh release, differ from the lock |
| `--ontology <dir>` | The ontology root, needed when an agent declares ontology domains (`ontology: { domains: [...] }`); without it no ontology is loaded and an agent that declares domains does not mount, so serve refuses to start and says why; a value that is not a directory is a usage error |
| `--host <host>` | `127.0.0.1` (the default) or `0.0.0.0` |
| `--port <port>` | 8080 by default; 0 lets the OS pick a free port |
| `--auth <mode>` | `none` (the default, `127.0.0.1` only) or `shared-secret` (`Authorization: Bearer <secret>`) |
| `--secret-env <name>` | The environment variable that holds the shared secret; `LYTEBOAT_CHAT_SECRET` by default |

`lyteboat studio` also takes:

| Option | What it does |
|---|---|
| `--agents <dir>` | A directory of agents to inspect (repeatable, at least one); re-read when it changes |
| `--ontology <dir>` | The ontology root, needed when an agent declares ontology domains (`ontology: { domains: [...] }`); without it no ontology is loaded and an agent that declares domains does not mount and is reported as a mount failure; a value that is not a directory is a usage error |
| `--host <host>` | `127.0.0.1` (the default) or `0.0.0.0` (with `--trusted-host`) |
| `--port <port>` | 8090 by default; 0 lets the OS pick a free port |
| `--trusted-host <name>` | A host name people reach the Studio by, or `name:port` (repeatable); beside the loopback names the API (`/api/studio`) answers only these Host headers, any other gets 421; the pages hold no data and are the same for any Host |
| `--gateway-secret-env <name>` | Gateway mode: an authorizing gateway sends this variable's value and the user's id on every request, and a request without them gets 401; an identity seen for the first time becomes a viewer |
| `--admin <user-id>` | Gateway mode: makes this user an admin at startup (repeatable) |
| `--anonymous-viewer` | Account mode: a request without a token reads as an anonymous viewer (`127.0.0.1` only) |
| `--trace-link <url>` | The tracing UI's URL for one trace, with `{trace_id}` where the id goes |

In account mode a Studio without any account refuses to start and names `lyteboat studio account add`. Accounts, roles, the token secret, and the audit log live in `$LYTEBOAT_HOME/studio/`, mode 0600; serve can read them when it runs as the same system user.

The Studio writes two things into an agent directory: an admin's hot-fix of an existing skill's SKILL.md, and an editor's eval case made from a confirmed flywheel issue, at `<agent>/evals/flywheel-<first 12 characters of the issue id>.yml`. The second widens what an editor may do: until this version an editor could not write into an agent directory. A case is redacted before it is written and an existing file is never replaced; the rules are in the [agent development guide](docs/03-agent-development.md) §4.18.

A `/chat` request:

```json
{ "agent_id": "finance", "user_id": "u-1", "message": "看看我的资产",
  "session_id": "optional: continue a session", "message_id": "optional: idempotency key", "trace_id": "optional; required with history",
  "stream": false, "context": { "customer": "young-idle-cash" },
  "history": [{ "role": "user", "traceId": "trace-0001", "parts": [{ "type": "text", "text": "帮我看看我的资产" }] },
              { "role": "assistant", "traceId": "trace-0001", "parts": [{ "type": "text", "text": "您的资产合计 8 万元。" }] }] }
```

`history`, optional, is conversation the caller brings from elsewhere. The rounds the session does not hold yet are queued ahead of the message, in order, each a turn of its own whose recorded answer is logged without a model call. A session knows a round by its trace id: its own requests' and the rounds it imported before are not imported again.

`lyteboat eval` also takes:

| Option | What it does |
|---|---|
| `--agents <dir>`, `--agent <id>` | The agent the cases talk to (both required) |
| `--ontology <dir>` | The ontology root, needed when an agent declares ontology domains (`ontology: { domains: [...] }`); without it no ontology is loaded and an agent that declares domains does not mount, so eval refuses to start and says why; a value that is not a directory is a usage error |
| `--cases <path>` | A case file or a directory of them (repeatable); the agent directory's `evals/` by default |
| `--case <id>` | Runs only the cases with this id (repeatable); an id no case file holds fails the run |
| `--run-id <id>` | Names the run's directory under `$LYTEBOAT_HOME/evals`, which must not exist yet; the start time and four hex digits by default |
| `--model real\|replay` | `real` (the default) calls the model and records every case's session; `replay` plays back the run `--from` names, with no model and no key |
| `--from <run>` | The run a replay plays back: its directory, or its id under `$LYTEBOAT_HOME/evals` |

Every case is a new session whose turns go through the session controller (the path a `/chat` message takes). After each turn the session is read for the active skill, the tools called, the cards shown, the outcome, the answer text, and the loop's model calls, and each `expect` of the case is checked. A run is written to `$LYTEBOAT_HOME/evals/<run id>/`: `run.json`, `results.jsonl` (one line per turn and no timings, so one recording replays into the same lines), `sessions/` (a real run's recordings), and `report.md`. It exits 0 when every check passed, 1 when one failed, and 2 when it could not run (an invalid case file, a missing recording). [`examples/agents/finance/evals/cases.yml`](examples/agents/finance/evals/cases.yml) shows how cases are written.

`lyteboat release` (that is, `lyteboat eval release`) checks that `agent.yml` declares a version and a model; that `evals/baseline` is a real run of this agent on that model; that replaying it through this build shows every turn as recorded and passes; and that no existing lock releases the same version with other content. It then writes `<agent>/agent.release.json`, which `lyteboat serve --release` serves. The lock does not cover lyteboat's own code, so serve it with the build that released it. The steps are in the [agent development guide](docs/03-agent-development.md) §4.15.

Without `stream`, the answer is one JSON body: `session_id`, `message_id`, `outcome` (`completed`, `tool_stopped`, `rejected`, `stopped_by_limit`, `aborted`, `errored`), `response`, `cards` (`area`, `surface_id`, `a2ui`), and `tool_calls`. With `"stream": true` it is the enterprise event stream (SSE, AGUI envelopes): `run_started`, at most one `reasoning_*` pair (reasoning deltas and tool calls), at most one `text_message_*` pair (text deltas, with each card as a `ui_protocol: "A2UI"` frame where the answer marks it), and exactly one `run_finished` or `run_error`; an idle stream sends `: keep-alive` every 15 seconds. A session belongs to the `user_id` that created it: another user's session, and a session not started through `/chat` (an eval's, say), answers as one that does not exist (404); a repeated `message_id` in a session is refused with 409; a session's messages queue and are answered in turn; a stream whose caller disconnects cancels that message's running turn.

`lyteboat flywheel` also takes:

| Option or subcommand | What it does |
|---|---|
| `--agents <dir>` | A directory of agents (repeatable); the standing process and `score` need at least one, `status` and `db export` need none |
| `--ontology <dir>` | The ontology root, needed when an agent declares ontology domains (`ontology: { domains: [...] }`); without it no ontology is loaded and an agent that declares domains does not mount and is reported as a mount failure; a value that is not a directory is a usage error |
| `--model <provider/model>` | Scores every agent with this model; without it each agent is scored with the model its `agent.yml` declares, and an agent that declares none is not scored |
| `--result <format>` | `text` (the default) or `json` (one JSON object) |
| `status` | Prints whether the database is usable, each agent's scoring state, and the job counts; exits 1 when the database is not usable, and never creates it |
| `score --agent <id> --session <id> --turn <n> [--save]` | Judges that turn now and prints the result; `--save` stores it as the turn's evaluation; exits 0 when the turn was judged, 1 with the reason when it was not |
| `db export` | Prints the DDL of the flywheel's tables, for a database account that may not create them |

Without a subcommand it keeps running, and prints `lyteboat flywheel: scoring <agent> (<provider>/<model>), …` once started. It scores only the turns end users asked: a test from the Studio's chat dock and a turn its user cancelled are left out. An agent is scored from the moment the scoring process first sees it; earlier turns are not. A scoring model call belongs to no session and is not written to a session log; what it used and the raw output a later check needs are kept in the database. As the standing process it also writes each agent's report of the day before, every day. The scores and the reports are read in the Studio: on the 业务洞察 page, the overview, and the session page. Deep reviews, the issue ledger, and eval cases written from issues are on the 飞轮 page; this process also makes the model calls of a review and of a case draft. The rubric, the budgets, the daily report, deep reviews, and the agent's own `diagnosis.yml` are in the [agent development guide](docs/03-agent-development.md) §4.18.

`lyteboat ontology` also takes:

| Option | What it does |
|---|---|
| `--ontology <dir>` | The ontology root, `./ontology` by default; every subdirectory with a `src/index.ts` is a domain |
| `--result <format>` | `text` (the default; a table is one line per entry, tab-separated, with a header) or `json` (one JSON object) |
| `-n, --limit <count>` | For `search` only: the most entries to list |

Each `impact` entry names its depth, the node it is reached through, and its file and line. `check` and `build` exit 1 when there are errors; `search` exits 1 when nothing matches and `impact` when the node does not exist; it exits 2 when `--ontology` is not a directory, the directory holds no domain, or a flag is wrong.

### Writing a business agent

A business agent is a directory `examples/agents/<id>/`, named by its id. Business agents are not part of the distribution: they build on `lyteboat/`, and nothing in `lyteboat/` depends on them.

- `src/agent.ts`: the agent's one declaration, a default export of `lyteboatAgentDef({…})` (`@lyteboat/agent-definition`): `agentId` (the directory name), `agentName`, and whichever it uses of persona, skill routing, tool policy, model request parameters, business tools, admission, and event listeners. Each applies to this agent's sessions only; besides dsh's `skill` tool, the business modes give an agent no tool it does not declare.
- The rest of `src/`: business code (tools, admission, pure logic), compiled to `lib/`; the framework loads `lib/agent.js`.
- `assets/`: the non-code files read at runtime, beside `src/` and `lib/`: `skills/` (one `SKILL.md` per skill, mounted from here by default), `a2ui/` (card templates), `sample-data/`.
- `agent.yml` (optional): the manifest: display fields such as the description, plus the version (`version`) and the model it is evaluated on (`model`); an unknown key fails at load.
- `agent.cordis.yml` (optional): when present it wins, taken verbatim as the agent's plugin rows. Write it only when the agent adds a row such as a dsh tool (`@deepseek-ai/dsh-tool-todo`, say): the `./lib/agent.js` row first, then that row.
- `evals/`: eval cases (where `lyteboat eval` looks by default) and a baseline recorded against the real model, which the composition test replays without a key.

The [agent development guide](docs/03-agent-development.md) walks through every step with a runnable example; [`examples/agents/finance`](examples/agents/finance) is a working agent kept deliberately minimal, there to exercise the end-to-end flow.

### Using the npm packages from another repository

A business agent can live in a repository of its own that depends only on the `@lyteboat/*` packages on npm. Such a repository uses pnpm and lists one config dependency in `pnpm-workspace.yaml`; its integrity is `npm view @lyteboat/pnpm-plugin-kernel@0.1.1 dist.integrity`:

```yaml
configDependencies:
  "@lyteboat/pnpm-plugin-kernel": "0.1.1+sha512-…"
```

lyteboat does not republish the kernel packages it changes under names of its own. With this entry, pnpm installs the official `@deepseek-ai/dsh-*` packages and applies lyteboat's patches; the plugin also pins dsh and cordis to the tracked versions and hoists `@deepseek-ai/*` and `@lyteboat/*` to the root `node_modules`. List `@lyteboat/cli` (the `lyteboat` command) and the packages the agent's code imports, usually `@lyteboat/agent-definition`, `@lyteboat/a2ui`, `@lyteboat/contracts`, `@lyteboat/request-admission`, and `@deepseek-ai/dsh-tools`, plus `@lyteboat/testkit` for unit tests, all `@lyteboat/*` at one version. The agent directory is written as in the previous section, and `lyteboat serve --agents ./agents` runs it.

### Data and session logs

- All lyteboat data lives under `$LYTEBOAT_HOME` (default `~/.lyteboat`). The launcher exports that directory as `DSH_HOME` before any dsh package loads, so your own `~/.dsh` is never touched. The shared agent root `~/.agents` (`DSH_AGENTS_HOME`) stays as you have it: the native base reads its skills as the official dsh does, and a business agent reads only the skills in its own directory.
- Every agent has a working directory of its own, `$LYTEBOAT_HOME/agent-workdirs/<id>`: the sessions of `/chat` and of evals are recorded under it wherever the process started, so a `lyteboat serve` started from any directory continues a session by its `session_id`.
- Every request records who sent it: `/chat` records `user:<user_id>`, and an eval run `system:eval`.
- The session log is the single source of truth. A card and a state delta sit on `tool/result.meta.lyteboat`, a request's context and admission verdict on the human message's `source.lyteboatRequest`, a routed skill is dsh's own skill-invocation message, an intake reply is an assistant message whose `source.provider` is `lyteboat`, and imported history is closed turns of ordinary nodes; the side-call audit `plugin:lyteboat/aux-llm-call` is a dsh plugin record, which a reader that does not know it skips. So these sessions reopen under dsh's own persistence.
- The flywheel's evaluations, its daily reports, its deep reviews, its issue ledger, its job queue, and each agent's scoring state are in a SQLite database, `$LYTEBOAT_HOME/db/lyteboat.sqlite` (WAL mode, which several processes of one machine read and write). Sessions, turn metrics, eval runs, and Studio accounts stay files.
- The kernel's dsh-base turns off the three uploads upstream turns on by default: the session log attached to model requests (`session-log-deepseek`), the plugin inventory (`plugin-package-inventory-deepseek`), and the session telemetry exported after feedback (`session-telemetry-otel`). The model provider receives the request and nothing else, and no session leaves the machine ([`dsh-compat/COMPAT.md`](dsh-compat/COMPAT.md) §8).

## Documentation

The guides are written in Chinese.

| Document | What it covers |
|---|---|
| [Architecture](docs/01-architecture.md) | lyteboat's architecture: C4 layers, the startup sequence, lifecycle and dependency injection, the flow of one request, the session log |
| [Distribution](docs/02-distribution.md) | The distribution machinery: the kernel and the upstream line, a sync step by step, change classes, promotion, how to run each gate, branches and channels, versions and pins |
| [Agent development](docs/03-agent-development.md) | The agent-development guide: building a business agent from scratch, its directory, composition, skills, tools, policy, cards, admission, tests, and running it |
| [Alignment with the reference implementation](docs/04-reference-alignment.md) | The reference-alignment analysis and forward plan: which capabilities of the reference implementation to bring in, and how they land on lyteboat while keeping dsh's capabilities |
| [Studio design guide](docs/05-studio-design.md) | The Studio pages' colors, type, spacing, components, drawers and dialogs, and copy, and how to sync the stylesheets from lyteboat-nano |
| [Ontology](docs/06-ontology.md) | Writing an ontology domain and an agent on it: the declarations, the check codes, the three tools, one execution from validation to receipt, the services and their configuration, the command line, and what differs from lyteboat-nano |
| [Compatibility promise](dsh-compat/COMPAT.md), [gate list](dsh-compat/README.md) | What lyteboat promises dsh plugins, and the gates G1–G6 that prove it |
| [CLAUDE.md](CLAUDE.md) | How to work in this repository: layers, commits, tests, writing; the rules for one part of the code are in [`.claude/rules/`](.claude/rules), loaded when matching files are opened; the upstream sync procedure is the [`dsh-sync`](.claude/skills/dsh-sync/SKILL.md) skill |
| [CHANGELOG](CHANGELOG.md) | Everything lyteboat provides; it has no releases |

## Repository layout

```
dsh/                  the kernel: the 17 dsh packages dsh/kernel.json lists, under their @deepseek-ai/* names
lyteboat/             lyteboat's 35 packages, one directory per layer
  apps/               processes: the lyteboat launcher
  bundles/            compositions: base (the business base, in every business profile) and one each behind serve, eval, studio, inspect, flywheel, and ontology (ontology-cli)
  plugins/            capability plugins
  core/               declarations
  test-support/       test infrastructure (testkit)
examples/agents/      example business agents, built on the distribution
examples/ontology/    example ontology domains, one subdirectory per domain
examples/ontology-agents/  example agents on the ontology, started together with the ontology root
dsh-compat/           the compatibility promise and its proof: contract snapshot, extension registry, G2/G4/G5/G6 tests
scripts/              layer, pin, and sensitive-word checks; dist/ holds the distribution tooling
docs/                 the guides
dsh.upstream.json     the tracked dsh release
```

Dependencies point down only: `apps` → `bundles` → `plugins` → `core`; `examples` depend on `plugins` and `core` only (their tests may also reach `apps`, `bundles`, `test-support`), and nothing in the distribution depends on them; `test-support` is for tests. `pnpm run lint` checks it.

| Path | Package | Role |
|---|---|---|
| `lyteboat/apps/cli` | `@lyteboat/cli` | The `lyteboat` launcher: profile templates, patch stack, boot (adapted from dsh's CLI) |
| `lyteboat/bundles/base` | `@lyteboat/base` | The business base, listed by the serve, eval, studio, inspect, flywheel, and ontology profiles, one patch and nothing else: the distribution marker and the capability plugins' service rows; the coding tools and the rows only they use off; sandbox, approval, and permissions off; the workspace's AGENTS.md, the plugin manager, and the session-title side call off (the session uploads and the package inventory are off in the kernel's dsh-base, COMPAT §8); no default skill roots of the host, and no host persona or harness identity |
| `lyteboat/bundles/eval` | `@lyteboat/eval` | The bundle behind `lyteboat eval`: declares the one agent the cases talk to, mounts the session controller (without the web UI) and the eval runner, and exits with the run's result; it mounts `@lyteboat/ontology` (`root` from `--ontology`) and no record store, so actions are only checked and a commit returns `disabled` |
| `lyteboat/bundles/serve` | `@lyteboat/serve` | The service bundle behind `lyteboat serve`: declares every agent of the `--agents` directories, mounts dsh's session controller (without the web UI), `/chat`, and the turn-metrics recorder; it mounts `@lyteboat/ontology` (`root` from `--ontology`), and the three rows `@lyteboat/datasource-sql`, `@lyteboat/ontology-store`, and `@lyteboat/ontology-store/runs` keep the action ledger and the run records |
| `lyteboat/bundles/inspect` | `@lyteboat/inspect` | The bundle behind `lyteboat inspect`: it lists the business base and mounts one agent as serve and eval do (one that does not mount is reported with its reason, exit 1), reads its tools (how each reaches the model), its skills with each skill's checks, and its case files through agent-inspector and the eval records, and prints them as text or one JSON object (`--result json`); it mounts `@lyteboat/ontology` (`root` from `--ontology`) and no record store, so actions are only checked and a commit returns `disabled`; no agent instance, no model call |
| `lyteboat/bundles/studio` | `@lyteboat/studio` | The bundle behind `lyteboat studio`: it lists the business base, so an agent's tools and skills mount as serve mounts them; it declares every agent of the `--agents` directories (reloaded when a directory changes) and mounts agent-inspector, session-index, the turn-metrics reader, the eval records, studio-auth, studio-api, and studio-web; it also mounts datasource-sql and the flywheel store's eight services on the tables the scoring process made, creating and migrating none of them, and mounts no judge: a deep review and a model-written case draft are only queued, and the scoring process does them; the chat dock runs its sessions through the session controller and chat-api without its routes, and the Studio serves no `/chat`, no dsh `/api`, and no `/api/remote.mux`; an eval run it starts is a `lyteboat eval` process; it mounts `@lyteboat/ontology` (`root` from `--ontology`), and the two rows `@lyteboat/ontology-store` and `@lyteboat/ontology-store/runs` keep the action ledger and the run records in the same database, in tables it creates itself; its `account` commands manage the accounts |
| `lyteboat/bundles/flywheel` | `@lyteboat/flywheel` | The bundle behind `lyteboat flywheel`: it lists the business base, declares every agent of the `--agents` directories (reloaded when a directory changes; one that does not mount is only logged), and mounts agent-inspector, session-index, the turn-metrics reader, datasource-sql, and the flywheel's store (eight services), judge, and worker; as the standing process it starts the worker (scoring, deep reviews, case drafts, daily reports, the purge) and reports which agents are scored with which model, and `status`, `score`, and `db export` answer and exit; it mounts `@lyteboat/ontology` (`root` from `--ontology`) and no ontology record store, so actions are only checked and a commit returns `disabled`; no agent instance, no session written |
| `lyteboat/bundles/ontology-cli` | `@lyteboat/ontology-cli` | The bundle behind `lyteboat ontology`: it lists the business base, its `@lyteboat/ontology` row compiles the domains under `--ontology` and keeps the errors a check finds instead of refusing to start, and its last row prints what the subcommand asks for (the check result, each domain's nodes, the search hits, or the impact, as text or one JSON object with `--result json`) and exits; no agent declared, no database opened, no model call |
| `lyteboat/plugins/distro` | `@lyteboat/distro` | The `lyteboatDistro` service: the dsh release the kernel came from and the kernel extensions this build carries |
| `lyteboat/plugins/tool-policy` | `@lyteboat/tool-policy` | Tool visibility and state deltas; `./agent` declares policy in an agent's composition file, and its `inherited: visible \| hidden` sets whether the inherited tools no declaration names are visible; `visible(scope)` answers the tools a new agent under a standing scope sees before anything is activated; `foldState(events)` folds a session's state from a stored log |
| `lyteboat/plugins/model-side-call` | `@lyteboat/model-side-call` | Side model calls (skill routing, intake classification), each under its own deadline and recorded in the session as a plugin-record audit; an answer cut off at `maxTokens` is a failure; `reasoningEffort` sets the effort side calls request |
| `lyteboat/plugins/request-context` | `@lyteboat/request-context` | The request context: the request a human message answers to (request id, owner, context, and the admission verdict when the admission answered it) rides its own source; the `lyteboatRequest` projection keeps the session's context and owner |
| `lyteboat/plugins/turn-outcome` | `@lyteboat/turn-outcome` | Turn outcomes: the `lyteboatTurnOutcomes` projection folds each turn's request, steps, model requests, side calls, tool calls, and outcome from the session log; the `turnOutcome` service reads it by turn or request id, waits for a turn's end, and folds a stored log the same way; `/chat`, the eval runner, the turn metrics, and the session index read it |
| `lyteboat/plugins/request-admission` | `@lyteboat/request-admission` | Request admission: an agent registers an admission function, which the `requestAdmission` service runs on the human message at each turn's first step, on `lyteboat/intake`; a reply verdict answers without a model request and is recorded, cards included, on that message's request; a pass is not recorded |
| `lyteboat/plugins/skill-router` | `@lyteboat/skill-router` | Skill load modes and model routing (`historyWindow`, `timeoutMs`, `maxTokens` configurable); `./agent` declares the mode in an agent's composition file |
| `lyteboat/plugins/a2ui` | `@lyteboat/a2ui` | The A2UI template engine, the `render_a2ui` tool, and the `lyteboatCards` projection; a result may carry several cards, laid into the turn by emission mode (immediate, deferred, deferred-discard) and the answer's `[[card:<area>]]` markers (`liveTurn`, fed the turn's events); `./agent` mounts the tool from a composition file, and an agent's own tools render cards with `renderCard`, `cardsPresentationMeta`, and `cardMarker`; the default component catalog carries no business vocabulary |
| `lyteboat/plugins/history-import` | `@lyteboat/history-import` | Parsing of external conversation history; the history `/chat` brings, deduplicated by trace id (the `lyteboatTraceIds` projection), each missing round queued as a turn of its own and answered as recorded on `lyteboat/intake` |
| `lyteboat/plugins/agent-inspector` | `@lyteboat/agent-inspector` | What an agent is made of, read from its standing scope without creating an agent instance or writing to disk: its tools (how each reaches the model, the skills that require it), its skills and routing, and each skill's deterministic checks; the Studio and `lyteboat inspect` use it |
| `lyteboat/plugins/session-index` | `@lyteboat/session-index` | An agent's stored sessions, read only (by its working directory, never taking a session's write ownership): listed and searched, narrowed on request to those with an errored or an intercepted turn; folded into a timeline with the state its tools accumulated, or read as stored; `turnMaterial` reads everything of one turn (the question, the answer, the skills, the tool calls and their results, the text a user read on its cards) for the flywheel's judge; its `turnStatusOf` decides whether a turn counts as errored, unfinished, or intercepted; the Studio's Sessions pages and overviews and the flywheel's worker use it |
| `lyteboat/plugins/turn-metrics` | `@lyteboat/turn-metrics` | Turn metrics: the recorder (mounted by serve) appends one line per turn, from its outcome, to `$LYTEBOAT_HOME/run-metrics/<day>.jsonl` after it ends and keeps a heartbeat of the running turns, outside model requests and the session log; the reader (`./reader`) serves the Studio's overviews |
| `lyteboat/plugins/agent-catalog` | `@lyteboat/agent-catalog` | The agent catalog: scans agent roots, declares each agent as a dsh preset with its working directory (an agent without `agent.cordis.yml` runs its `lib/agent.js`, named by its `agentName`), and reports the agents that fail to mount; `reload()` declares them again from what the roots hold now, and `watch` reloads whenever a root changes (a change under an agent's `evals/` or to its `diagnosis.yml` reloads nothing); `diagnosis.yml` is also left out of the agent's digest |
| `lyteboat/plugins/agent-definition` | `@lyteboat/agent-definition` | A business agent's one declaration, `lyteboatAgentDef({…})`: identity, persona, skill directories, skill routing, tool policy, model request parameters, tools, admission, the `render_a2ui` tool, event listeners; it is the agent directory's row, which hands each declaration to the host service that owns it when it mounts |
| `lyteboat/plugins/chat-api` | `@lyteboat/chat-api` | `/chat`, a business caller's entry: each message enters its session through dsh's session controller with its request (owner, trace id, context) on the human message, after any external history it brings is queued; the answer is one JSON body or the enterprise event stream with its cards where the answer marks them; shared-secret auth, session ownership, duplicate `message_id` refusal, and cancellation when the caller leaves; an agent row may register a frame decorator that adds fields to its frames; with `routes: false` it serves no route and answers only the Studio's chat dock; beside `/chat` sit the three ontology execution routes, `/ontology/executions/:id` (how it stands), `…/confirm`, and `…/cancel`, where a page confirms or cancels an execution that waits for its user, without a model in between |
| `lyteboat/plugins/eval-runner` | `@lyteboat/eval-runner` | Evals: reads the cases (YAML, checked strictly; a case may carry `source`, the session and turn it came from, which a run does not read), runs every case as a new session whose turns go through the session controller, and checks each turn from the session log; a real run records the sessions, a replay plays them back with no model; writes the run and its report and compares two runs; `./records` reads the runs and case files on disk for the Studio |
| `lyteboat/plugins/studio-auth` | `@lyteboat/studio-auth` | Studio's sign-in: accounts an operator makes from the command line (scrypt passwords), admin/editor/viewer role grants (nobody changes their own, the last admin stays one), signed tokens, gateway mode (a shared-secret header and a user-id header), and login throttling (five failures of one username from one address lock it for 30 seconds); `./accounts` serves the account commands |
| `lyteboat/plugins/studio-web` | `@lyteboat/studio-web` | Studio's pages: a React single-page app rebuilt after lyteboat-nano's interface (`src/client`, its data from `/api/studio`) whose top bar has four entries (概览, 轻舟, 评测, 山海图): the overview draws every agent's turns and skills over the chosen days, 轻舟 holds each agent's Overview, Skills, Tools, and Sessions, the Evals pages hold datasets, cases, runs, and comparisons, and 山海图 draws the ontology's definitions and their relations, with a 运行 tab that marks executions and queries on the lines and a 校验 tab that lists what the checks found; once a scoring process has made the database, 飞轮 and 业务洞察 are listed between 评测 and 山海图. 飞轮 has three tabs, 对话明细 (the judged turns), 深度评审 (deep reviews), and 问题 (issues): a viewer gets 对话明细 only, and an editor starts a deep review, confirms issues, turns an issue into an eval case, marks it fixed, and rechecks; 「运行」 in the header opens the run drawer with the day's scoring jobs, where an editor turns scoring on and off, pauses it, sets its rate, and has a day scored again. 业务洞察 has four tabs (总览, 能力雷达, 用户心智, 日报), a 「明细」 link beside each figure opens 对话明细 with that condition, and an editor merges a new demand into another capability and regenerates a report. The overview's river then colors each skill's turns by score and gains a 飞轮 stop, and the session page shows a score badge and the judge's remark beside each judged turn and lets an editor start a deep review; the system facts and user roles are in a drawer on the right; it has a dark and a light theme, dark by default, by the rules of the [Studio design guide](docs/05-studio-design.md); on the right of an agent's pages is the chat dock, which streams the thinking, tool calls, text, and A2UI cards (a component outside the default sixteen is drawn by the agent's `web/card-components.js`, served without sign-in at `/studio/agents/<id>/card-components.js`, or as a grey placeholder without one) and puts the skill, outcome, duration, and a link to that turn in the Sessions page under each answer, and a confirmation bar when the turn left an ontology execution waiting for its user; built by Vite into `lib/web` in `pnpm run build` and served at `/studio` under a strict CSP |
| `lyteboat/plugins/studio-api` | `@lyteboat/studio-api` | Studio's HTTP API at `/api/studio` on the host web server: a Host allowlist, role checks, and request bodies checked strictly against the contracts' schemas; it serves sign-in, users and roles, the system facts, the agent list (with the content hash of an agent's card components module) and workspace, sessions, the overviews, and Evals (a run is a `lyteboat eval` process), an admin's hot-fix of an existing skill's SKILL.md, and an editor's chat-dock message (`POST agents/:id/chat`, answered as `/chat`'s enterprise event stream); the overviews count a day in the time zone of its `timeZone` config, `Asia/Shanghai` by default; `GET config/flywheel` says whether the flywheel's data can be shown, and the 34 routes under `flywheel/` exist only while the flywheel store's eight services are mounted and answer `not_found` while the database cannot be used, and those of reviews, issues, and cases are for editors and up; an editor writes a confirmed issue as an eval case under the agent's `evals/`, redacted first by `flywheelRedactions`, and `flywheelReviewMaxTurns` caps the turns of one review; every change and test message is appended to an audit log |
| `lyteboat/plugins/datasource-sql` | `@lyteboat/datasource-sql` | The SQL datasource: it opens the deployment's database, runs each table owner's migrations under one lock, and hides the dialect differences behind the `datasourceSql` service; it knows no table of its own. SQLite only for now (`node:sqlite` with Kysely): one file, `$LYTEBOAT_HOME/db/lyteboat.sqlite` by default, in WAL mode, which several processes of one machine read and write |
| `lyteboat/plugins/flywheel-store` | `@lyteboat/flywheel-store` | The flywheel's tables, migrations, and every query on them, behind eight services: the evaluations (`flywheelStore`), each agent's scoring state, token budget, and the merging of new demands (`./agents`), the job queue (`./jobs`), the seven statistics of the 业务洞察 page (`./insight`), the daily reports (`./reports`), the deep reviews (`./reviews`), the issue ledger (`./issues`), and the case drafts with the link from an issue to its case (`./cases`); only the standing scoring process and `score --save` create and migrate the tables |
| `lyteboat/plugins/flywheel-judge` | `@lyteboat/flywheel-judge` | The flywheel's judge: it hands one turn, with the agent's capability directory and its `diagnosis.yml`, to a model to judge by the rubric, validates what the model returns, and derives the dimension scores and the verdict; `writeDailyReport` writes a day's report from the day's statistics and sample turns; `reviewTurn` makes one turn's deep review, reusing the stored evaluation and judging skill compliance and the user's next message; `draftEvalCase` writes an issue as an eval case draft; it reads no database, and its model calls are not written to a session log |
| `lyteboat/plugins/flywheel-worker` | `@lyteboat/flywheel-worker` | The flywheel's worker: it finds newly ended turns in the turn metrics and queues them, leases jobs within each agent's daily and per-minute token budgets, has the judge score them and stores the result, and purges what outlived its retention; a job is an automatic evaluation, a deep review, a case draft, or a daily report, claimed in the order draft, review, report, evaluation; every day after `reportAfter` it queues the report of the day before, waiting for unfinished scoring until `reportDeadline`; `scoreTurn` judges one turn outside the queue |
| `lyteboat/plugins/ontology` | `@lyteboat/ontology` | The ontology engine: a domain declares objects, links, rules, calculations, actions, data providers, gateways, and business dictionary entries in code, and the `ontology` service compiles the domains under its root into one in-memory graph when it starts, checks it (E000–E011, W101–W105), and refuses to start on an error; the graph is searched by business words and answers what a change to one definition touches; an agent that names domains gets their catalog as a section of its system prompt and three tools, `ontology_discover`, `ontology_query`, and `ontology_execute`; fetching facts, judging rules, waiting for the user's confirmation, submitting, keeping the receipt, and writing the run log are the engine's and call no model. See [Ontology](docs/06-ontology.md) |
| `lyteboat/plugins/ontology-store` | `@lyteboat/ontology-store` | The ontology's tables, migrations, and every query on them, in the database of `@lyteboat/datasource-sql`: the execution ledger (`ontologyStore`, one row per submit, unique by request key, moved only from the status the caller names) and the run log (`./runs`, one row per engine call, merged into executions at read time to count them and list the latest) |
| `lyteboat/core/contracts` | `@lyteboat/contracts` | lyteboat's declarations over the dsh seams: tool and skill metadata, the kernel's `lyteboat/*` events (re-exported), log nodes, projection keys, prompt orders, `LyteboatDistro`, and the zod schemas of the JSON types it declares; `./studio` holds the Studio API's requests and answers, and `./cli` the types and schemas of what `lyteboat inspect --result json` prints, the types of what `lyteboat flywheel status --result json` and `lyteboat ontology … --result json` print, and the mode runner ids, `./flywheel` the flywheel's rubric constants and the types and schemas its packages share, and `./studio-flywheel` the requests and answers of the Studio's flywheel routes; the types and status tables of deep reviews, issues, and case drafts are in those two |
| `examples/agents/finance` | `@lyteboat/agent-finance` | The finance agent, kept deliberately minimal and built from public financial knowledge only: an asset overview, an allocation diagnosis by the 100-minus-age rule (two cards), investor education on three concepts; three routed skills; each request is admitted at its turn's first step (the unauthorized card, an out-of-scope reply, investor education and small talk always in), and the request context names the customer |
| `examples/ontology/order` | `@lyteboat/ontology-domain-order` | The order domain, the example ontology domain of a made-up online shop: buyers, orders, and parcels with their data providers, the rules that say whether one may be cancelled, two calculations (order total, shipping fee), two actions (cancel an order, cancel parcels), the order system's gateway, and the free-shipping floor; all data is invented. `tests/fixtures/golden` holds the Python engine's answers for the same domain, compared verbatim |
| `examples/ontology-agents/order-desk` | `@lyteboat/agent-order-desk` | The order desk, the example agent on the ontology: it declares the order domain and one skill and has no tool of its own; listing orders, reading one, and cancelling orders and parcels go through the three ontology tools, and a cancellation waits for the user to confirm. It is started together with the ontology root |
| `lyteboat/test-support/testkit` | `@lyteboat/testkit` | Test infrastructure: the unit host (the dsh services, the kernel's agent loop) and `MockAdapter`, in-process composition boots (eval and inspect run until they exit, serve and the Studio run while the test talks to them), per-file scratch homes and workspaces, the session-log reader and its reopen check, a JSON Lines reader, the scripted model, test clients for `/chat` and the Studio's chat dock, launcher processes |

## Development

| Command | What it does |
|---|---|
| `pnpm run build` | Builds every package and bundles the kernel the way upstream does |
| `pnpm run test` | Build, the G1 contract check, unit, composition, and e2e tests, upstream's kernel tests (G2); what CI runs |
| `pnpm run lint` | oxlint, knip (declared dependencies and dead exports), the layer check, the distribution manifest check, the sensitive-word check |
| `pnpm run typecheck` | Type-checks sources and tests |
| `pnpm run dsh-compat` | G4–G6: installs the official release and lyteboat side by side outside the repository and compares them (needs the network) |
| `pnpm run check` | lint + test + dsh-compat |
| `pnpm run dist:delta` | Lists what lyteboat carries on top of the imported dsh tag |
| `pnpm run release:pack` | After a build, packs the 36 published packages as tarballs, the kernel patch package `@lyteboat/pnpm-plugin-kernel` included; `-- --check` also installs them outside the repository the way a consumer does and runs the finance example's inspect and eval replay (needs the network) |

Syncing a new dsh release, promoting a package into the kernel, and running G3 and the persistence gate are covered in the [distribution conventions](docs/02-distribution.md).

**On Windows.** The repository's `.gitattributes` checks every text file out with LF, as dsh's own repository does: the kernel is imported byte for byte, and the Typert source digests, an agent's digest and release lock, the release gate's comparison with its baseline, and the test goldens must see the same bytes on every host. Git for Windows defaults to `core.autocrlf=true`, so a clone made before this file still holds CRLF text: commit or stash local work, then check it out once more with `git rm -r --cached -q . && git reset --hard`.

### Why the pnpm settings look unusual

- **Reinstall from a clean `node_modules` after adding or moving a workspace package.** An incremental `pnpm install` keeps stale hoisted links.
- **`publicHoistPattern: ['@deepseek-ai/*', '@lyteboat/*']`.** An agent's composition file names its rows by bare package name, resolved from the agent directory upward, and the composition tests resolve rows from the repository root; under pnpm's isolated layout both reach the dsh and lyteboat packages only at the root `node_modules`. The launcher itself resolves rows through dsh's runtime resolution of `lyteboat/apps/cli`'s dependency graph.
- **`overrides`.** Every kernel package name resolves to its workspace copy under `dsh/`, for lyteboat's packages and for every npm package that depends on it, so the graph holds one instance of each: lyteboat's. `rolldown` is held at the version upstream's lockfile resolves, so the kernel bundles build byte for byte as npm publishes them.
- **`.pnpmfile.cjs`.** Published dsh packages depend on each other with caret ranges, so an unpinned install drifts to a newer prerelease than the tracked tag. It leaves the kernel names alone: it runs after the overrides and would undo them.
- **dsh peers are exact versions.** A lyteboat package writes a non-kernel dsh peer as the tracked release's exact version, not `catalog:dsh`: dsh's startup admission reads a row's dsh peers from the manifest on disk, where pnpm never resolves `catalog:`, and disables a row whose peers it cannot match. `scripts/upstream-pins.spec.ts` keeps them equal to `dsh.upstream.json`.
- **`minimumReleaseAgeExclude` (only while needed).** pnpm 11 refuses packages younger than a day; a dsh release pinned on its first day is listed under this key by exact version, and the block goes once the release has aged.
- **`allowBuilds`.** pnpm 11 blocks install scripts unless listed; only node-pty's helper chmod is needed on Linux and macOS.

## Status and roadmap

- Tracks dsh **0.3.0-rc.4** (`dsh.upstream.json`). The kernel is its import plus lyteboat's three registered extensions (`agent-loop-intake`, `agent-loop-pre-assemble`, `session-controller-prompt-source`) and dsh-base's one distribution policy (the three uploads off, COMPAT §8), and every gate above passes against it.
- Provides ten commands: the native base's `lyteboat web` (dsh's web app) and `headless` (a one-shot task dsh's own agent answers); the business base's `serve` (the `/chat` service), `eval` (eval cases), `release` (the release gate and lock), `inspect` (what an agent is made of), `studio` (the Studio workshop), `flywheel` (scores served turns), and `ontology` (checks, builds, and searches an ontology, and shows what a change reaches); and `config dump` (any profile's composed plugin tree), with the capability plugins behind them, the finance agent, the distribution tooling and the 17-package kernel, and the compatibility gates G1–G6. The [CHANGELOG](CHANGELOG.md) has the full list.
- The flywheel is built in four steps; the first three are done, and only MySQL is left. The first: the scoring process `lyteboat flywheel`, the SQL datasource (SQLite), the evaluation tables and the job queue, the judge, and the worker. The second: the Studio's 业务洞察 page, the scores on the overview and the session page, and the daily report. The third: the 飞轮 page (the judged turns, deep reviews, the issue ledger) and eval cases written from issues. The reference implementation's review rules and model-judged case checks are not carried over. The turn list with a filter takes about half a second over 30 days and 90,000 turns, and is still to be made faster. Scoring quality has not yet been checked with a real model.
- Known limitations:
  - A business mode's model requests still carry a few traces of the host: dsh's skill-invocation message names the skill's absolute directory; the compaction summarizer's instructions are written for a coding assistant; every loop request carries a working-directory runtime context holding the absolute path of the agent's working directory on the server. A persona can no longer use `{{cwd}}`: dsh no longer provides the variable, and a persona that keeps it fails before the request. The launcher also still reads a `.env` in the directory it starts in (kept for the operator's deployment settings).
  - There is no memory and there are no suggested questions. Side calls use the agent's own model by default; skill routing can name its own provider and model in `lyteboatAgentDef`'s `skillRouting`, intake classification cannot yet.
- What comes next: the forward plan in the [alignment analysis](docs/04-reference-alignment.md).

## Contributing

- Read [CLAUDE.md](CLAUDE.md) first: layer rules, test requirements, commit message format. A change under `dsh/` is a classified commit with a `Dist-Change:` trailer; read the [compatibility promise](dsh-compat/COMPAT.md) before touching `dsh/`.
- Before committing, run `pnpm run lint`, `pnpm run typecheck`, and `pnpm run test`; after a kernel or compatibility change, also `pnpm run dsh-compat`.
- A plugin outside this repository that uses a lyteboat extension declares `inject: ['lyteboatDistro']`, so it stays unloaded on the official release.
- Merge pull requests with a merge commit, not a squash or a rebase: the upstream line is found through the `Dist-Import` trailer of the import commits.

## License

lyteboat is released under the [MIT License](LICENSE). The kernel packages under `dsh/` and the files marked "Adapted from deepseek-ai/deepseek-harness" keep DeepSeek's MIT copyright notice; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Acknowledgements

lyteboat is built on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) and its Cordis plugin system.
