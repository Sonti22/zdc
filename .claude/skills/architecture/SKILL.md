---
name: architecture
description: Wallet application structure.
---
# Architecture
Use a modular NestJS application with stateless replicas sharing PostgreSQL.
GraphQL resolves transport concerns, WalletReadService runs selective read queries,
and LedgerService owns atomic monetary commands. Do not add network services or
CQRS buses without an independently deployable responsibility that requires them.
