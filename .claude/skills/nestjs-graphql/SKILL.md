---
name: nestjs-graphql
description: GraphQL schema and bounded data loading.
---
# GraphQL
Use explicit field scalar types: IDs/counts Int, money decimal String, timestamps
DateTime. Resolve optional data only when requested. SQL aggregates compute exact
balances and monthly statistics. Batch transaction pages across accounts to avoid
an account-count-dependent query count. Bound page sizes, document pagination,
and limit AST field count and depth. Never expose database errors or stack traces.
Protect wallet operations with the operator bearer token; health probes are public.
