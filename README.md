# Tracewell

An AI-powered observability agent for order-sync pipelines. It watches a
database of orders for the kind of failure that's easy to miss by eye —
one stuck record silently blocking every record behind it — and when it
finds one, an LLM agent investigates the root cause the way an on-call
engineer would: by querying the data, forming a hypothesis, and checking it,
then writes up what it found in a structured report a human can act on.

## Why this exists

E-commerce sourcing/sales pipelines that pull orders from a third-party API
often process them in strict sequence, and only advance once each order
reaches a terminal state (e.g. settlement confirmed). If a single order gets
stuck, the whole downstream queue backs up — new orders keep arriving and
getting discovered, they just never make it through. Nothing crashes,
nothing alerts on its own, and by the time someone notices, they're manually
tracing timestamps across days of logs to find the one record that jammed
everything behind it.

Tracewell scans for that class of failure automatically and, instead of
just paging someone with "backlog detected," hands the incident to an agent
that traces it end-to-end and writes up a root-cause report — the way a
human on-call engineer would, minus the multi-day manual timestamp trace.

## What it actually does

1. **Scans continuously** for four classes of anomaly: a single record stuck
   in a non-terminal state, a backlog piling up behind a stuck record, a
   burst of sync failures, and a gap in new records arriving at all.
2. **Investigates autonomously.** When it flags something, a Claude agent
   with a fixed set of read-only database tools digs in on its own —
   pulling the record's history, comparing it against healthy neighbors,
   following whatever the evidence points to — with no human writing the
   query that finds the answer.
3. **Produces a structured report**: root cause, confidence, which records
   are affected, a step-by-step evidence trail, and concrete recommended
   actions. Not a chat transcript — a schema-enforced result you can render,
   store, or pipe into a ticket.
4. **Shows it all on a live dashboard**: pipeline health at a glance,
   the incident list, and each report in full.

## How to use it

Once it's running (see below), open the dashboard at `http://localhost:5173`:

- **Overview** — live stat tiles (backlog size, oldest stuck record, recent
  failure count, last-discovered timestamp) and a 14-day chart of records
  processed per day. A "Scan now" button forces an immediate scan instead
  of waiting for the next interval.
- **Incidents** — every anomaly the scanner has flagged, filterable by
  status. Click one to see the detector's summary, the agent's report (root
  cause, evidence trail, recommended actions), and the specific records
  involved. If a report hasn't been generated yet, an **Investigate** button
  triggers the agent on demand; **Re-investigate** reruns it; **Mark
  resolved** closes it out by hand (it also auto-resolves once the
  underlying condition clears).
- **Orders** — the raw record table, filterable by status, with each row
  expandable to its full event history — the same timeline you'd otherwise
  reconstruct by hand from logs.

Day to day, the only thing you *do* is read incident reports and act on
their recommendations — the scanning and investigating happen on their own.

## Why it's practical

- **It catches the failure class that alerting usually misses.** Uptime and
  error-rate monitors don't see this bug — nothing throws, nothing 5xxs, the
  pipeline just quietly stops making progress on a subset of records. This
  targets that gap specifically.
- **The investigation is the expensive part, and it's automated.** Anyone
  can write a query that says "51 orders aren't synced." Finding *which one*
  is the cause and *why* is the part that used to take days of manual
  timestamp-tracing — that's what the agent does instead.
- **The report is the artifact, not a chat log.** Structured output
  (enforced via a strict tool schema — the API rejects anything not
  conforming) means it's safe to render on a dashboard, store in a
  database, or forward to a ticketing system without parsing prose.
- **It's cheap to run.** The scanner is a plain SQL-querying cron job; the
  (paid, per-call) LLM agent only runs when something's actually flagged,
  not on every scan tick.
- **It's built to extend, not just demo.** Point `DATABASE_URL` at a read
  replica of your real orders table, adjust the Prisma schema and detectors
  to match your actual columns, and the same scanner/agent/dashboard stack
  works on production data. Adding a new failure class is one new file in
  `apps/server/src/scanner/detectors/`; giving the agent more context is one
  new tool in `apps/server/src/agent/tools.ts`.

## Architecture

```mermaid
flowchart LR
    API["Third-party\nsourcing API"] --> DB[("Orders DB\n(Postgres)")]
    DB --> Scanner{"Scanner\n(every 30s)"}
    Scanner -- "anomaly found" --> Incident["Incident"]
    Incident --> Agent["Claude agent\n(tool-use loop)"]
    Agent -- "read-only queries" --> DB
    Agent --> Report["Structured report\n(root cause, evidence,\nrecommended actions)"]
    Incident --> Dashboard["React dashboard"]
    Report --> Dashboard
```

```
apps/
  server/    Express + TypeScript API: anomaly scanner + Claude tool-use
             investigation agent + REST endpoints
  web/       React + TypeScript dashboard (pipeline health, incidents,
             orders)
packages/
  db/        Prisma schema, migrations, and the seed script that generates
             the mock stuck-order scenario
```

**Scanner** (`apps/server/src/scanner`) runs on an interval and checks for:
stuck orders (`detectStuckOrders`), a backlog piling up behind a stuck order
(`detectBlockedBacklog`), a burst of sync failures (`detectSyncFailureSpike`),
and a gap in new orders arriving at all (`detectDataFlowGaps`). Each finding
becomes an `Incident` row (deduped so it doesn't re-fire every cycle;
auto-resolved once the underlying condition clears).

**Agent** (`apps/server/src/agent`) is a tool-use loop against the Claude
API, not a chat wrapper: it's given a fixed set of read-only database tools
(`get_order`, `get_order_sync_history`, `search_sync_events`, etc., defined
in `agent/tools.ts`) and a system prompt telling it to investigate like an
engineer would. It calls tools iteratively, and finishes by calling a
`submit_incident_report` tool with a **strict** schema — the API guarantees
the result (root cause, confidence, affected orders, evidence trail,
recommended actions) validates exactly, so a malformed model response can
never reach the database.

**Dashboard** (`apps/web`) polls the API for live pipeline stats, lists
incidents with severity/status, and renders each incident's report
including the agent's investigation trail.

## The mock scenario

`packages/db/prisma/seed.ts` generates a deterministic dataset so you can
develop and demo this without production data:

- 300 healthy orders synced over the last ~20 days (with one already-resolved
  transient failure spike mixed in, so the dashboard isn't empty on first load)
- **order #301**: reaches `AWAITING_SETTLEMENT` and never confirms — it's
  the one order in the dataset priced in a different currency (MXN) than
  everything else, which the agent has to notice by comparing it against
  its neighbors, not because it's told
- **orders #302–#351**: a 50-order backlog discovered normally over the
  following 3 days but never synced, because the pipeline won't advance
  its cursor past #301

Nothing pre-labels the currency mismatch as the cause — that's for the
agent to find. In testing, it does: it samples the healthy orders, notices
they're all USD and settle within minutes, notices #301 is the only MXN
order and the only one stuck, and names that as the root cause with high
confidence — then correctly calls the 50-order backlog a *symptom* of the
pipeline's sequential design, not a second, unrelated problem.

## Running locally (without Docker)

Requires Node 20+, npm, and a Postgres instance.

```bash
cp .env.example .env
# edit .env: set DATABASE_URL and ANTHROPIC_API_KEY

npm install
npm run db:migrate
npm run db:seed

npm run dev:server   # http://localhost:4000
npm run dev:web      # http://localhost:5173
```

Without `ANTHROPIC_API_KEY` set, the scanner still detects and lists
incidents — it just skips the automatic investigation step, and any manual
"Investigate" click fails with a clear message instead of crashing.

**If your API key is identity-linked** (spans multiple workspaces), the
first agent call will fail with a 400 asking for a workspace id. Set
`ANTHROPIC_WORKSPACE_ID` in `.env` — find the id at console.anthropic.com
under your workspace settings (it looks like `wrkspc_01...`).

## Running with Docker

```bash
export ANTHROPIC_API_KEY=sk-ant-...
docker compose up --build -d postgres server web
docker compose --profile seed run --rm --build seed
```

Then open http://localhost:5173. The scanner starts polling as soon as
`server` is up (default every 30s — see `SCANNER_INTERVAL_SECONDS`), so the
backlog incident should appear within a minute of seeding, with its
agent-generated report following shortly after.

Postgres is exposed on host port **5433**, not 5432, to avoid colliding with
a locally-installed Postgres — see `.env.example`.

## Testing

```bash
npm test              # both workspaces
npm run test:coverage # both workspaces, with coverage reports
```

**Backend** (`apps/server`, Vitest + Supertest): 80 tests across detectors,
services, routes, and the agent — run as integration tests against a real,
disposable `tracewell_test` Postgres database (auto-created and migrated by
a Vitest global setup script), not mocked Prisma calls. The one thing that
*is* mocked is the Anthropic client itself — the tool-use loop is tested
against a scripted fake model response, so it's deterministic, free, and
covers cases a live call can't reliably reproduce on demand (a malformed
report, a max-iterations timeout, an API error). One of those tests is a
direct regression test for a bug this project actually hit: a live Claude
response once omitted a required field and crashed the Prisma write before
`submit_incident_report` was hardened with a strict schema.

Current coverage: **94.5% statements / 97.7% lines / 77.4% branches** (v8
coverage, `npm run test:coverage -w apps/server`).

**Frontend** (`apps/web`, Vitest + React Testing Library): 27 tests
covering the presentational components, the `usePolling` hook, and the API
client's request/error handling. The four page components (`Overview`,
`Incidents`, `Orders`, `IncidentDetail`) are thin composition of those
already-tested pieces plus polling and aren't separately covered — current
statement coverage is **42.5%**, concentrated in the tested layers rather
than spread thin across untested pages.

CI (`.github/workflows/ci.yml`) runs `npm run build` and `npm test` on every
push and PR, against a Postgres service container. Backend tests default to
`postgresql://tracewell:tracewell@localhost:5433/tracewell_test` (the local
docker-compose Postgres); set `TEST_DATABASE_URL` to point them elsewhere.

## Accuracy eval

The mock scenario above proves the agent *can* find one root cause. The eval
in `apps/server/eval/` measures how *often* it finds the right one, on cases
it has never seen. Success was defined before building it:

- **Root cause accuracy ≥ 80%**: the report names the right cause *and* the
  right order.
- **Confident and wrong ≤ 5%**: a wrong answer marked `high` confidence is
  the failure that does the most damage, so it's tracked separately.
- **Honest when the data can't say**: on cases where nothing distinguishes
  the stuck order, the right answer is "can't tell", not a confident guess.

**30 planted scenarios**, each a fresh deterministic database with one known
cause that nothing in the data labels:

| Set | Kinds |
|---|---|
| Standard (24) | unseen currency, $0 or far-out-of-range amount, malformed email, external id in a different format, 429 rate limiting, 503 outage, 401 auth failure visible only in event metadata, two "unknowable" cases, three decoys (the stuck order is odd in two ways, but healthy orders share one of them) |
| Hard (6) | cause only in event metadata, a currency + amount *combination* that's normal field by field, a duplicate of an order placed 3 minutes earlier, a sequence number that was never discovered |

The real detectors raise each incident, the real agent investigates it, and a
**deterministic grader** (patterns and field checks, no model judge) scores
the report. Reports that mention a decoy are flagged for a human read.

**No-AI baseline.** `eval/baseline.ts` is the script an on-call engineer
might write in an hour: count HTTP status codes on a failure spike, or find
the one field on the stuck order that no healthy order shares.

| | Standard (24) | Hard (6) | Confident & wrong |
|---|---|---|---|
| Rule-based baseline | **24/24** | **0/6** | 0/30 |
| Claude agent (`claude-sonnet-5`, partial) | **12/12** run so far | not run yet | 0/12 |

**Claude agent, partial run (2026-12-08).** The first paid run stopped after
12 of the 30 scenarios when the API account ran out of credit, so the other
18 errored before the agent started and are not counted. The 12 that ran were
all standard cases (4 currency, 4 amount, 3 email, 1 external id), and the
agent got every one right, 10 at `high` confidence and 2 at `medium`. Each
took 26 to 47 seconds and cost $0.06 to $0.21, $1.37 in total. On these cases
the baseline does just as well for free, so this shows the agent works, not
that it is worth paying for. The hard set, the decoys, the unknowable cases
and the HTTP failure spikes are the comparison that matters, and they have
not been run yet. Raw output: `apps/server/eval/results/2026-12-08T10-43-06-874Z/`.

The baseline solving all 24 standard cases was the most useful result so
far: it showed that those cases alone can't justify an AI agent, which is
why the hard set exists. The baseline was written by the same person who
wrote the scenarios, so read it as an optimistic bar, not a fair fight.

The eval has its own tests (53): every scenario must raise its incident
through the real detectors, decoys must really be shared by healthy orders,
hard cases must really defeat the field-by-field check, and the grader must
reject reports that restate the symptom, name the wrong order, or guess
confidently on an unknowable case. Two of those tests caught bugs in the
scenarios themselves before any paid run (a stuck order too recent to cross
the 60-minute threshold, and a "3 minutes earlier" duplicate that was really
7 minutes earlier).

```bash
cd apps/server
npx tsx eval/run.ts --dry          # free: every scenario raises its incident
npx tsx eval/run.ts --baseline     # free: score the no-AI baseline
npx tsx eval/run.ts --fake         # free: real agent loop + tools, scripted model
npx tsx eval/run.ts --runs 3       # paid: the real agent, stops at --max-cost (default $40)
```

The eval uses its own database (`EVAL_DATABASE_URL`, default
`tracewell_eval` on local Postgres). CI runs the dry check and the baseline
on every push.

## Deploying to AWS

`infra/aws/` is Terraform for a single EC2 instance (free-tier sized) that
runs Postgres, the server and the dashboard with Docker Compose, pulling
images that `.github/workflows/docker.yml` publishes to GitHub Container
Registry. The dashboard reaches the API through an nginx proxy on the same
origin. CI checks the config with `terraform fmt` and `terraform validate`.

The AI investigation stays **off** unless you pass `anthropic_api_key`: the
demo has no login, so with a key set anyone could trigger paid API calls.

```bash
cd infra/aws
terraform init
terraform apply            # prints the dashboard URL
terraform destroy          # when you're done
```

## API reference

| Method | Path | Does |
|---|---|---|
| GET | `/api/pipeline/stats` | Live health snapshot (backlog, cursor, failure count, daily sync counts) |
| POST | `/api/pipeline/scan` | Force an immediate scan cycle |
| GET | `/api/incidents` | List incidents (`?status=OPEN\|INVESTIGATING\|RESOLVED\|IGNORED`) |
| GET | `/api/incidents/:id` | Incident detail, all reports, related orders |
| POST | `/api/incidents/:id/investigate` | Trigger (or rerun) the agent |
| POST | `/api/incidents/:id/resolve` | Mark resolved by hand |
| GET | `/api/orders` | List orders (`?status=...&limit=...`) |
| GET | `/api/orders/:id` | Order detail with full event history |

## Design decisions & what's out of scope

This was built to demonstrate the concept end-to-end — including a live,
unscripted Claude investigation that correctly found a root cause it was
never told — not to run against real production traffic. Deliberately left
out, and what I'd tackle first if that changed:

- **No auth.** The API and dashboard are wide open. Straightforward to add
  (session/JWT middleware on the Express routes) but skipped since this
  never leaves localhost.
- **Frontend page-level coverage is thin.** Components, hooks, and the API
  client are tested; the pages that compose them into a screen aren't — see
  [Testing](#testing).
- **No cost or rate-limit guardrails** beyond a 12-tool-call cap per
  investigation. Nothing stops repeated manual "Investigate" clicks from
  making repeated paid API calls.
- **No multi-instance coordination.** Two server replicas would each run
  the scanner independently — a real deployment would need a lock (e.g. a
  Postgres advisory lock) around the scan cycle.
- **Polling, not push.** The dashboard polls every few seconds rather than
  using WebSockets/SSE — fine at this scale, not at many concurrent viewers.

## Configuration

See `.env.example` for all variables: connection string, Anthropic model,
API key and optional workspace id, scanner interval, and the thresholds
each detector uses.

## Resetting the demo

```bash
npm run db:reset   # drops and re-migrates, then re-seeds
```

## License

[MIT](LICENSE)
