---
name: wallet
description: Exact money and shared concurrency control.
---
# Wallet
Store money as NUMERIC(20,2); expose fixed-scale decimal strings in GraphQL.
Validate positive amounts and at most two fractional digits without JS numbers.
Execute each mutation in one database transaction. Lock every affected account
in ascending ID order before reading available funds. Every writer must follow
this protocol. Per-process locks and sticky routing do not protect shared money.
Completed ledger events count in balance. Open outgoing holds reduce available;
a direct COMPLETED or FAILED child closes the hold, including a partial capture.
Incoming holds never increase spendable funds. Do not cache balances in-process.
Use durable idempotency keys with a canonical payload hash. Reject key reuse with
a different payload. New transfers require distinct accounts in the same currency.
