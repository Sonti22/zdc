# Agent guide

Project conventions live in `.claude/skills/*/SKILL.md`, one file per area
(architecture, wallet domain, Prisma, NestJS, GraphQL, Docker, testing,
commits, decisions). Before changing code in an area, read the matching
skill and follow it, so the codebase stays consistent no matter who or what
wrote a given part.

- TypeScript strict mode, no `any`.
- Code, comments and docs in English.
- `npm run lint`, `npm run build`, and the two-replica `make test` integration
  suite must pass before a commit. A host-only `npm test` skip is not evidence.
- Design decisions are logged in `DECISIONS.md` following the `decisions`
  skill; attribute technical rationale and delegated work accurately.
