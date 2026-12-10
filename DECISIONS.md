# Decisions

This document records the implemented tradeoffs and their limits. The code and
technical rationale were prepared with Codex agents for the supplied assignment;
the text does not claim to express the repository owner's personal opinions or
to have received a separate human review.

## Money type

Chosen: PostgreSQL `NUMERIC(20,2)`, Prisma `Decimal`, and GraphQL decimal strings
([schema](prisma/schema.prisma), [ledger](src/ledger/ledger.service.ts),
[GraphQL types](src/graphql/wallet.types.ts)).

Money must survive summation, comparison and JSON serialization without binary
floating-point rounding. A decimal database column handles arithmetic exactly;
Prisma Decimal preserves it in the mutation code. Strings preserve both precision
and the two-place display scale for clients. GraphQL Int is unsuitable for
fractional major-unit amounts and is limited to signed 32-bit values; Float would
reintroduce binary rounding. Integer minor units would also work, but would need
a separate scale contract and a scalar/string for large values.

For example, the README returns `"0.30"`, not a JSON number that can appear as
`0.30000000000000004` after floating-point arithmetic. Inputs allow at most 18
whole digits and two decimal places. A forward migration converts the original
Float column using decimal rounding. This repairs this supplied seed; it cannot
recover arbitrary precision already lost in historical Float data. A real
existing database would require a reconciliation before this conversion.

## Primary keys and seed data

Chosen: retain sequence-backed integer IDs, repair their values after the seed,
and make user names unique with exact, case-sensitive lookup
([repair migration](prisma/migrations/20261210090000_wallet_integrity/migration.sql)).

The template inserts explicit IDs without advancing the sequences. Without a
repair, a later insert can collide with an existing user or transaction ID. The
new migration calls `setval` using each table's maximum ID: the first subsequent
user, account and transaction IDs follow 10, 1001 and 70 respectively. It leaves
the two original migrations intact. Retaining those IDs makes the supplied
relationships and examples easy to inspect; switching to UUIDs would add work
without fixing a problem in this task.

Accounts have real `name` fields, initialized to values such as
`USD account #101`, because the original table had no account name. Alice's two
USD accounts therefore remain distinct. A unique name constraint makes
`Query.user(name)` deterministic; `Alice`, `alice` and `Alice Jr` remain different
names.

## Balance and available

Chosen: sum completed directional ledger movements; subtract unresolved outgoing
holds only for available funds
([read service](src/read/wallet-read.service.ts)).

Every `COMPLETED` incoming entry adds to balance and every `COMPLETED` outgoing
entry subtracts, including entries with `parent_id`. A refund is a new movement
in the opposite direction, and a subsequent chargeback is another movement;
excluding all child rows would lose real money. `FAILED` rows never affect money.

An outgoing `HELD` row reserves its full amount until it has a direct
`COMPLETED` or `FAILED` child. A terminal child closes the reservation; a partial
capture releases the unused remainder. In the seed, hold #23 for 80.00 has a
64.50 completed child #24: balance loses 64.50 and the remaining 15.50 is released.
Hold #25 for 25.00 is released by failed child #26. Hold #22 for 300.00 remains
active, so Alice's account #101 has balance 5723.68 and available 5423.68.
Incoming holds, such as #27, add no spendable money.

These are explicit interpretations of the supplied parent/status data. There is
no API here for partial authorization chains or multiple captures against an
open hold. Such a product would need a more explicit authorization/settlement
model, rather than silently changing the meaning of this data.

## Monthly stats

Chosen: UTC calendar months, completed external movements, separate currency
totals and counts ([read service](src/read/wallet-read.service.ts)).

Grouping uses `created_at AT TIME ZONE 'UTC'`, independent of the database host's
time zone. Seed transaction #11 belongs to February despite its local January
timestamp; #21 also belongs to February despite its local March timestamp; #45
belongs to March; #58 belongs to January. These cases are checked against an
independent fixture.

Reports are for the user as a whole. Transfers between that user's own accounts
are neither income nor expense, even though both account balances change.
Transfers involving another user or an external endpoint count in the direction
of money movement. Completed refunds count as income in their posting month;
chargebacks count as expense in theirs. This describes cash flow rather than
restating earlier months. Counts are transaction counts, not distinct merchants.

Currencies are never summed together. The paired FX-desk movements in the seed
remain USD and EUR cash flows; the API does not infer a rate or economic link
that the schema does not record. New cross-currency transfers are rejected until
an explicit FX contract exists. Reports are bounded month/currency rows, newest
first, and omit months without completed external activity.

## Mutations and concurrency

Chosen: PostgreSQL transactions, ordered account row locks, and database-backed
idempotency ([ledger service](src/ledger/ledger.service.ts)).

Each mutation locks all involved account rows with `SELECT ... FOR UPDATE` in
ascending ID order. A withdrawal checks available funds in a new statement after
obtaining the lock. At `READ COMMITTED`, that statement sees the previous
writer's committed ledger entry if it had to wait. Both replicas use these same
database locks, so concurrent withdrawals cannot both spend the same funds.
Ordering both transfer accounts consistently avoids the usual opposite-transfer
lock-order cycle. A transfer is one ledger row inside one database transaction,
so its two account effects commit together.

An advisory transaction lock serializes requests by idempotency key before their
account locks are taken, including conflicting payloads for different accounts.
A unique key and a SHA-256 fingerprint of mutation type, account endpoints and
normalized amount identify an already committed result. Replays return that
transaction; different payloads conflict. Advisory-lock hash collisions only
serialize unrelated keys and cannot substitute their results. Failed
transactions roll back both the movement and key. Bounded lock, statement and
transaction timeouts return a retryable error; callers must retain the same key
when retrying after uncertain delivery.

In-process promise locks and sticky sessions cannot serialize different clients
or replicas. Replica-local balance caches would also return stale money after
another replica writes. Neither is used. Serializable isolation could also
protect a suitably designed transaction but would require explicit retry logic;
the account lock protocol is smaller and directly testable here. Future write
paths, including hold lifecycle APIs or administrative tools, must follow the
same protocol. Direct unrestricted database writers can bypass it.

## Nested data in GraphQL

Chosen: field resolvers, SQL aggregates, request-scoped memoization and batched
bounded history reads ([resolvers](src/read/wallet-fields.resolver.ts),
[read service](src/read/wallet-read.service.ts)).

The README query without transactions executes three SQL statements for one
user: exact user lookup, account balance/available aggregation, and monthly
aggregation. It does not retrieve every historical row into application memory.
Selecting only a user's name executes only the lookup. Selecting transactions
with the same arguments across accounts adds one lateral batch query with a
per-account limit, rather than one query per account. Different history argument
sets require separate batches. The memoization exists only within the GraphQL
request and is not a cross-replica balance cache.

The API uses ascending transaction IDs as a simple, stable pagination cursor;
page limits prevent unbounded history responses. SQL indexes support endpoint
and parent lookups. A larger ledger may warrant incremental projections, but
those would add reconciliation and freshness responsibilities premature for this
assignment.

The separate read fields use separate `READ COMMITTED` statement snapshots.
Each statement sees committed data, but the complete GraphQL response is not a
single point-in-time snapshot during concurrent writes. A strict accounting
export would need an explicit repeatable-read snapshot or an as-of ledger
boundary; this response does not claim that guarantee.

## Database initialization

Chosen: one dedicated Compose migration service before application startup
([Compose](docker-compose.yml), [migrations](prisma/migrations)).

PostgreSQL becomes healthy before `prisma migrate deploy` starts. Both app
replicas depend on its successful completion. The migration image includes the
CLI; the runtime image does not. This avoids every app replica attempting schema
work at startup and keeps migration privileges/tooling separate from serving
requests.

The one-off service can run again on a later deployment; Prisma's migration
history records applied migrations so a successful migration is not reapplied.
This is an idempotent deployment gate, not a claim that a process can execute
exactly once under every failure. A multi-host deployment should use a single
release migration job and retain Prisma's database coordination; a failed job
must block the rollout and be investigated. The supplied seed remains a data
migration for reproducibility. Production environments with different data would
need a separate bootstrap/data migration policy.

## Dockerfile

Chosen: separate dependency/build/migration stages and a pruned non-root runtime
([Dockerfile](Dockerfile)).

Node 24 runs the application; validation used the Node 24.24 Alpine image. The
runtime contains compiled JavaScript, the compiled generated Prisma client,
production dependencies and package metadata. It excludes the TypeScript
compiler, source tree and Prisma migration CLI. Dependency pruning also omits
optional and peer-only tooling; required runtime packages are explicit
dependencies. The CLI remains in the migration stage where it is needed.

The app runs as `node`, with a read-only filesystem, a temporary `/tmp`, dropped
capabilities and no privilege escalation. `make` is a host convenience, so
installing it in every runtime image has no operational purpose here. Readiness
checks the database, liveness checks the process, and shutdown hooks disconnect
Prisma. Current image size/start measurements are recorded in the README from
the actual local run; they are observations for that environment, not a startup
SLA. Images use version-family tags rather than immutable digests; a release
pipeline should pin reviewed digests for exact image reproducibility.

## Template conventions

Chosen: retain useful NestJS/Prisma conventions and correct conflicting template
rules in `.claude/skills/`.

- Keep strict TypeScript without `any`, English code/docs, code-first GraphQL,
  explicit scalar declarations, port 3917, shutdown hooks, tests under `tests/`,
  forward-only migrations, and the commit-message trailer convention.
- Replace the microservice/monorepo/CQRS prescription with one modular NestJS
  application. The task has one ledger and two replicas; separate TCP services
  and message contracts would add failure modes without an independent scaling
  or ownership requirement.
- Replace the wallet Float, process-lock, sticky-routing and local-cache rules
  with exact decimals and database coordination. Their original safety claims
  do not hold for two replicas or multiple clients.
- Replace eager whole-ledger GraphQL loading with selected fields and SQL
  aggregates. Explicit `Int`, `String` and date declarations avoid accidental
  scalar inference for money and identifiers.
- Generate the Prisma client from the exact locked CLI during install/build,
  rather than commit generated code. Keep the generated source ignored and
  compile the reviewed schema's client into the image. Set
  `importFileExtension = "js"` explicitly so compiled ESM imports resolve in Node;
  the template's inferred `.ts` imports passed compilation but failed at startup.
- Replace per-replica migrations and the single-stage Docker prescription with
  the dedicated gate and smaller runtime. Use ordinary health-check intervals;
  a prime-number interval is not a correctness guarantee.
- Use Node's built-in test runner for the real HTTP/database integration suite
  instead of adding Jest solely to satisfy the template. Preserve the separate
  `tests/` directory.
- Allow honest technical rationale in this document because the user's task
  explicitly requests it; remove the unanswered owner prompts without inventing
  personal authorship.

The original lockfile was repaired, dependency versions are exact, and targeted
overrides pin `@graphql-tools/utils` 12.1.0 and `effect` 3.22.1. Locking makes
installations reproducible; it does not replace dependency updates or security
review. Validation evidence, including the audit result, is recorded in README.

## What was delegated and checked

Chosen: parallel Codex implementation with separated file ownership, a bounded
independent review, and executable integration verification.

The main agent coordinated the design, implemented the ledger and schema
repairs, and reconciled the final result. Separate agents implemented the
GraphQL/read path and startup protections, Docker/test infrastructure, and the
GitHub access checks plus independent expected-result calculation. The repository
owner created the SHA-256 repository with the template button; the main agent
verified the template relationship and local object format. The seed
fixture was calculated from the original SQL using decimal arithmetic, without
calling the implemented read service. These responsibilities are agent actions,
not actions attributed to the human owner.

The verification combines strict compilation/lint, actual HTTP requests through
two app processes, database-backed concurrency/idempotency tests, and comparison
of all published seed balances/report fields against that independent fixture.
A bounded independent review identified a nullable SQL `CHECK` issue in the
idempotency constraint; explicit non-null conditions fixed it. Actual execution
results and limits are in README, rather than inferred from the presence of a
test or CI file. The deployment remains an operator API with environment-specific
TLS, identity controls, least-privilege database roles, backups and monitoring to
be supplied by its operator.
