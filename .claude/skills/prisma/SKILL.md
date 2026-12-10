---
name: prisma
description: Prisma schema and migrations.
---
# Prisma
Generate src/generated/prisma with the exact locked Prisma version during npm ci.
Do not commit generated artifacts. Commit schema and forward-only migrations.
Keep original template migrations unchanged; repair them with a new migration.
Deploy migrations through one one-shot service before starting app replicas.
Seed IDs must advance their sequences. Tests use a disposable database.
