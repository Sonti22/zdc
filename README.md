# Wallet GraphQL API

A NestJS, Prisma and PostgreSQL wallet with exact decimal amounts, atomic money
mutations and two application replicas behind nginx. Technical choices and their
limits are explained in [DECISIONS.md](DECISIONS.md).

This repository was created with **Use this template** from
[hopeinframeworks/template-319](https://github.com/hopeinframeworks/template-319),
with Git's **SHA-256** object format, rather than as a fork. SHA-256 identifies Git
objects; it is a hash algorithm, not repository encryption.

## Run

Requirements: Docker with the Compose v2 plugin, and a Git client that supports
SHA-256 repositories. `make` is optional. Local development and capture scripts use
Node.js 24 (the package requires at least 24.15).

```bash
git clone --branch feat/wallet-api https://github.com/Sonti22/zdc.git
cd zdc
docker compose up --build
```

Alternatively, `make up` builds and starts the stack in the background, waiting for
health checks. Neither command resets stored data. The default stack contains
PostgreSQL, a one-off migration service, **two app replicas**, and nginx.

- GraphQL: `http://127.0.0.1:3917/graphql`
- Liveness: `http://127.0.0.1:3917/health/live`
- Readiness, including a database check: `http://127.0.0.1:3917/health/ready`
- Local demo header: `Authorization: Bearer wallet-local-demo-token-change-me`

The host port binds to **localhost only**. PostgreSQL and the individual replicas
have no published host ports. Copy `.env.example` to `.env` to override
`WALLET_PORT`, `API_TOKEN` or `POSTGRES_PASSWORD`. Before exposing the API, replace
the demo token with a random value of at least 24 characters and choose a URL-safe
database password, since it is interpolated into the database URL. Configure TLS
and the deployment controls described below.

The bearer token is an **operator credential with access to every user and
account**. This API does not provide customer login or per-customer authorization.
Health endpoints and GraphQL introspection are public; business queries and
mutations require the token.

```bash
docker compose ps
docker compose logs -f app
make down    # Stops the stack; retains the database volume.
make clean   # Explicitly deletes this stack's database volume.
```

`X-Instance-Id` identifies the responding app process. Money safety is enforced in
PostgreSQL and does not depend on which replica receives a request.

## Query the wallet

Names match exactly and are case-sensitive: `Alice` and `alice` are different
users; an unknown name returns `null`. The example includes account names,
currencies, posted balances, available balances, transaction timestamps and
amounts, and monthly income/expense totals and counts.

```graphql
query Wallet($name: String!) {
  user(name: $name) {
    id
    name
    accounts {
      id
      name
      currency
      balance
      available
      transactions(limit: 20, afterId: 0) {
        id
        accountFromId
        accountToId
        createdAt
        amount
        status
        parentId
      }
    }
    monthlyStats(limit: 120) {
      month
      currency
      income
      expense
      incomeCount
      expenseCount
    }
  }
}
```

Variables: `{"name":"Alice"}`; substitute `Bob` or `Charlie` for the other users.
Transactions are ordered by ascending ID. For the next page, set `afterId` to the
last returned ID. Each account's page defaults to 20 rows and is limited to 100.
Monthly reports default to 120 month/currency rows, are limited to 240, and are
ordered by month descending, then currency ascending. Months without posted
external activity are omitted.

All money fields are decimal **strings**, such as `"0.30"`, never GraphQL Float or
Int. `balance` includes completed incoming minus completed outgoing entries.
`available` additionally subtracts unresolved outgoing holds. Incoming holds do
not increase spendable funds. Monthly reports use UTC and separate currencies;
transfers between a user's own accounts are excluded. Refunds and chargebacks are
completed movements in their actual direction and month.

A minimal HTTP example, using a POSIX shell:

```bash
curl http://127.0.0.1:3917/graphql \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer wallet-local-demo-token-change-me' \
  --data '{"query":"query { user(name: \"Alice\") { name accounts { name currency balance available } } }"}'
```

## Mutations

Each mutation returns the committed transaction directly. Amount inputs must be
positive decimal strings with at most 18 whole digits and two fractional digits.
Scientific notation, signs, whitespace, leading zeroes, zero and excessive
precision are rejected. Accounts must exist, withdrawals cannot exceed available
funds, and transfers require different accounts in the same currency. Currency
conversion is not implicit.

```graphql
mutation Deposit {
  deposit(
    input: {
      accountId: 101
      amount: "10.00"
      idempotencyKey: "example-deposit-1"
    }
  ) {
    id
    amount
    status
    createdAt
    accountFromId
    accountToId
  }
}

mutation Withdraw {
  withdraw(
    input: {
      accountId: 101
      amount: "5.00"
      idempotencyKey: "example-withdraw-1"
    }
  ) {
    id
    amount
    status
    createdAt
    accountFromId
    accountToId
  }
}

mutation Transfer {
  transfer(
    input: {
      fromAccountId: 101
      toAccountId: 201
      amount: "2.50"
      idempotencyKey: "example-transfer-1"
    }
  ) {
    id
    amount
    status
    createdAt
    accountFromId
    accountToId
  }
}
```

Send each named operation separately, or provide its `operationName` in the HTTP
request. `MoneyInput!` is the input type for deposit/withdraw; `TransferInput!` is
the input type for transfer.

An idempotency key is required and is globally unique across mutation types and
accounts. It must match `[A-Za-z0-9][A-Za-z0-9._:-]{0,99}`. Repeating the same
operation with the same key returns the original transaction, including across
replicas. Amounts are normalized, so `"10"` and `"10.00"` are equivalent. Reusing
the key with a different operation, account or amount returns
`IDEMPOTENCY_CONFLICT`. A rejected or rolled-back operation does not consume the
key. After a network timeout or `RETRYABLE_ERROR`, **retry with the same key**:
the first request may already have committed.

Other expected error codes include `BAD_USER_INPUT`, `NOT_FOUND`,
`INSUFFICIENT_FUNDS`, `CURRENCY_MISMATCH` and `UNAUTHENTICATED`. HTTP 200 can contain
GraphQL `errors`; clients must inspect the response body. Unexpected database
details and stack traces are not returned.

Requests are limited to 32 KiB, depth 8 and 200 expanded GraphQL fields, including
fragment use. HTTP query batching is disabled. nginx applies a per-IP request
limit and returns 429 when exceeded; it does not automatically replay mutations.

## Actual Alice, Bob and Charlie results

The following responses are captured from `Query.user` against the migrated seed
database. The capture query intentionally omits transaction histories for
readability; the full history query above is supported and tested.

```graphql
query Wallet($name: String!) {
  user(name: $name) {
    name
    accounts {
      id
      name
      currency
      balance
      available
    }
    monthlyStats {
      month
      currency
      income
      expense
      incomeCount
      expenseCount
    }
  }
}
```

### Alice

```json
{
  "data": {
    "user": {
      "name": "Alice",
      "accounts": [
        {
          "id": 101,
          "name": "USD account #101",
          "currency": "USD",
          "balance": "5723.68",
          "available": "5423.68"
        },
        {
          "id": 102,
          "name": "USD account #102",
          "currency": "USD",
          "balance": "501.23",
          "available": "301.23"
        },
        {
          "id": 103,
          "name": "EUR account #103",
          "currency": "EUR",
          "balance": "972.62",
          "available": "972.62"
        },
        {
          "id": 104,
          "name": "GBP account #104",
          "currency": "GBP",
          "balance": "0.00",
          "available": "0.00"
        }
      ],
      "monthlyStats": [
        {
          "month": "2026-12",
          "currency": "USD",
          "income": "0.00",
          "expense": "9.97",
          "incomeCount": 0,
          "expenseCount": 1
        },
        {
          "month": "2026-03",
          "currency": "EUR",
          "income": "20.69",
          "expense": "0.10",
          "incomeCount": 2,
          "expenseCount": 1
        },
        {
          "month": "2026-03",
          "currency": "USD",
          "income": "2500.10",
          "expense": "64.50",
          "incomeCount": 1,
          "expenseCount": 1
        },
        {
          "month": "2026-02",
          "currency": "EUR",
          "income": "1012.00",
          "expense": "59.97",
          "incomeCount": 1,
          "expenseCount": 3
        },
        {
          "month": "2026-02",
          "currency": "USD",
          "income": "226.77",
          "expense": "1212.33",
          "incomeCount": 5,
          "expenseCount": 5
        },
        {
          "month": "2026-01",
          "currency": "USD",
          "income": "2550.40",
          "expense": "265.66",
          "incomeCount": 4,
          "expenseCount": 3
        },
        {
          "month": "2025-12",
          "currency": "USD",
          "income": "2500.10",
          "expense": "0.00",
          "incomeCount": 1,
          "expenseCount": 0
        }
      ]
    }
  }
}
```

### Bob

```json
{
  "data": {
    "user": {
      "name": "Bob",
      "accounts": [
        {
          "id": 201,
          "name": "USD account #201",
          "currency": "USD",
          "balance": "620.57",
          "available": "560.57"
        },
        {
          "id": 202,
          "name": "EUR account #202",
          "currency": "EUR",
          "balance": "309.40",
          "available": "309.40"
        },
        {
          "id": 203,
          "name": "EUR account #203",
          "currency": "EUR",
          "balance": "150.00",
          "available": "116.67"
        }
      ],
      "monthlyStats": [
        {
          "month": "2026-04",
          "currency": "USD",
          "income": "400.00",
          "expense": "400.00",
          "incomeCount": 1,
          "expenseCount": 1
        },
        {
          "month": "2026-03",
          "currency": "EUR",
          "income": "0.10",
          "expense": "0.70",
          "incomeCount": 1,
          "expenseCount": 1
        },
        {
          "month": "2026-03",
          "currency": "USD",
          "income": "10.00",
          "expense": "489.18",
          "incomeCount": 1,
          "expenseCount": 5
        },
        {
          "month": "2026-02",
          "currency": "EUR",
          "income": "460.00",
          "expense": "0.00",
          "incomeCount": 1,
          "expenseCount": 0
        },
        {
          "month": "2026-02",
          "currency": "USD",
          "income": "125.00",
          "expense": "575.25",
          "incomeCount": 1,
          "expenseCount": 2
        },
        {
          "month": "2026-01",
          "currency": "USD",
          "income": "1800.00",
          "expense": "250.00",
          "incomeCount": 1,
          "expenseCount": 1
        }
      ]
    }
  }
}
```

### Charlie

```json
{
  "data": {
    "user": {
      "name": "Charlie",
      "accounts": [
        {
          "id": 301,
          "name": "USD account #301",
          "currency": "USD",
          "balance": "1047.23",
          "available": "1047.23"
        },
        {
          "id": 302,
          "name": "GBP account #302",
          "currency": "GBP",
          "balance": "0.00",
          "available": "0.00"
        }
      ],
      "monthlyStats": [
        {
          "month": "2026-03",
          "currency": "USD",
          "income": "120.00",
          "expense": "0.00",
          "incomeCount": 1,
          "expenseCount": 0
        },
        {
          "month": "2026-02",
          "currency": "USD",
          "income": "0.00",
          "expense": "245.00",
          "incomeCount": 0,
          "expenseCount": 2
        },
        {
          "month": "2026-01",
          "currency": "USD",
          "income": "1250.00",
          "expense": "77.77",
          "incomeCount": 2,
          "expenseCount": 1
        }
      ]
    }
  }
}
```

The raw HTTP response bodies are also saved in
[tests/readme-results.json](tests/readme-results.json). The independently
calculated [expected seed fixture](tests/expected-seed.json) is used by the tests;
it is separate from the captured API responses.

To capture again from the running local stack:

```bash
node scripts/capture-results.mjs
```

`WALLET_BASE_URL` and `API_TOKEN` override the capture target and token. Mutations
change these results; use an untouched migrated database to reproduce the seed
snapshot.

## Verification

```bash
npm ci
npm run lint
npm run build
make test
```

`make test` builds a separate `wallet319-test` Compose project with its own
database volume and a randomly assigned localhost port. Tests run inside that
network, require two distinct app replicas, and use temporary users/accounts.
They cover the seed balances and all monthly report fields, UTC boundaries,
decimal arithmetic, holds, concurrent withdrawals and opposite transfers,
cross-replica idempotency and visibility, rejected transfers, validation,
pagination, authentication and request limits.

Plain `npm test` skips the integration suite when
`WALLET_TEST_DATABASE_URL` is absent. A skipped suite is not evidence that the API
passed. To use an already provisioned isolated test stack, supply that variable
and the corresponding endpoint/replica network settings.

Verified locally on 2026-12-10: `npm run lint` and `npm run build` passed; the compiled Prisma ESM module imported successfully. The real PostgreSQL/two-replica integration suite passed **14/14 tests, 0 failures, 0 skips** (673 ms test runtime, excluding builds). Both replica IPs and distinct process headers were checked. `npm audit --omit=dev --audit-level=high` reported **0 vulnerabilities** after the targeted overrides. All captured seed balances/reports matched the independent expected fixture.

The GitHub Actions workflow runs install, lint, build and the isolated Compose
suite on pushes and pull requests. A workflow definition alone does not establish
that a remote CI run has passed.

## Deployment scope

This is a deployable operator API for the assignment. The runtime image runs as a
non-root user with a read-only filesystem; migrations run separately before both
replicas start. The default Compose database is persistent but single-host and
does not provide database high availability.

Measured locally: the application runtime image is **97,114,703 bytes (92.62 MiB)**, with Prisma CLI and Nest CLI absent. A warm `compose up --wait`, using existing images and an initialized database, reached two healthy replicas and nginx in **12.36 seconds**; this excludes image downloads/builds and is not a startup SLA. The local Docker daemon had exhausted its automatic address pools, so only the two new wallet project networks were assigned explicit free subnets; existing networks and containers were left intact.

A public production deployment needs environment-specific TLS termination,
managed secrets, an operator identity/access policy, least-privilege database
roles, backups with restore testing, and monitoring/alerting. Payment-provider
integration, customer authentication, FX execution and APIs for creating or
settling holds are outside this task. All future ledger writers must use the
same database locking rules; unrestricted direct SQL writes can bypass the
service's overdraft checks.
