---
name: docker
description: Reproducible wallet container lifecycle.
---
# Docker
Use multistage builds: runtime excludes the compiler and Prisma CLI; a one-shot
migration image prepares the database once before replicas start. Run application
containers without root, with a read-only filesystem and readiness checks. Start
two app replicas by default behind nginx. Make up must preserve database volumes;
destructive reset must be a separate explicit target. Local demo credentials must
be documented and overridden before exposing the service outside the local host.
