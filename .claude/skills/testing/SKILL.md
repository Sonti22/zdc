---
name: testing
description: Wallet verification.
---
# Testing
Tests live under tests/. Use the Node test runner to exercise the real GraphQL
API and PostgreSQL without a second test framework. Integration checks must use
a disposable Compose project and directly address both app replicas. Cover exact
money, holds, UTC month boundaries, atomic transfers, competing withdrawals,
idempotent retries and invalid input. Do not represent skipped tests as executed.
Lint and build must pass before commit. Never use a real customer database.
