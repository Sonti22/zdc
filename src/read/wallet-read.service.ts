import { Injectable, Scope } from '@nestjs/common';
import { GraphQLError } from 'graphql';
import { PrismaService } from '../prisma/prisma.service.js';

export interface AccountRow {
  id: number;
  userId: number;
  name: string;
  currency: string;
  balance: string;
  available: string;
}

export interface TransactionRow {
  id: number;
  accountFromId: number | null;
  accountToId: number | null;
  amount: string;
  status: string;
  parentId: number | null;
  createdAt: Date;
}

interface BatchedTransaction extends TransactionRow {
  ownerAccountId: number;
}

export interface MonthlyRow {
  month: string;
  currency: string;
  income: string;
  expense: string;
  incomeCount: number;
  expenseCount: number;
}

export function boundedLimit(limit: number, maximum: number): number {
  if (!Number.isInteger(limit) || limit < 1 || limit > maximum) {
    throw new GraphQLError(`limit must be between 1 and ${maximum}`, {
      extensions: { code: 'BAD_USER_INPUT' },
    });
  }
  return limit;
}

@Injectable({ scope: Scope.REQUEST })
export class WalletReadService {
  private readonly accountReads = new Map<number, Promise<AccountRow[]>>();
  private readonly monthlyReads = new Map<string, Promise<MonthlyRow[]>>();
  private readonly transactionReads = new Map<
    string,
    Promise<Map<number, TransactionRow[]>>
  >();

  constructor(private readonly prisma: PrismaService) {}

  user(name: string) {
    if (name.length > 100 || name.trim().length === 0) {
      throw new GraphQLError('name must contain 1 to 100 characters', {
        extensions: { code: 'BAD_USER_INPUT' },
      });
    }
    return this.prisma.user.findUnique({
      where: { name },
      select: { id: true, name: true },
    });
  }

  accounts(userId: number): Promise<AccountRow[]> {
    let result = this.accountReads.get(userId);
    if (!result) {
      result = this.prisma.$queryRaw<AccountRow[]>`
        SELECT a.id, a.user_id AS "userId", a.name, a.currency,
          ROUND(COALESCE(SUM(
            CASE WHEN t.status = 'COMPLETED' THEN
              (CASE WHEN t.account_to = a.id THEN t.amount ELSE 0 END) -
              (CASE WHEN t.account_from = a.id THEN t.amount ELSE 0 END)
            ELSE 0 END
          ), 0), 2)::text AS balance,
          ROUND(COALESCE(SUM(
            CASE WHEN t.status = 'COMPLETED' THEN
              (CASE WHEN t.account_to = a.id THEN t.amount ELSE 0 END) -
              (CASE WHEN t.account_from = a.id THEN t.amount ELSE 0 END)
            WHEN t.status = 'HELD' AND t.account_from = a.id
              AND NOT EXISTS (
                SELECT 1 FROM transactions child
                WHERE child.parent_id = t.id
                  AND child.status IN ('COMPLETED', 'FAILED')
              ) THEN -t.amount
            ELSE 0 END
          ), 0), 2)::text AS available
        FROM accounts a
        LEFT JOIN transactions t ON t.account_from = a.id OR t.account_to = a.id
        WHERE a.user_id = ${userId}
        GROUP BY a.id
        ORDER BY a.id
      `;
      this.accountReads.set(userId, result);
    }
    return result;
  }

  monthlyStats(userId: number, limit: number): Promise<MonthlyRow[]> {
    boundedLimit(limit, 240);
    const key = `${userId}:${limit}`;
    let result = this.monthlyReads.get(key);
    if (!result) {
      result = this.prisma.$queryRaw<MonthlyRow[]>`
        SELECT to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month,
          CASE WHEN dst.user_id = ${userId} THEN dst.currency ELSE src.currency END AS currency,
          ROUND(COALESCE(SUM(CASE WHEN dst.user_id = ${userId}
            THEN t.amount ELSE 0 END), 0), 2)::text AS income,
          ROUND(COALESCE(SUM(CASE WHEN src.user_id = ${userId}
            THEN t.amount ELSE 0 END), 0), 2)::text AS expense,
          COUNT(*) FILTER (WHERE dst.user_id = ${userId})::int AS "incomeCount",
          COUNT(*) FILTER (WHERE src.user_id = ${userId})::int AS "expenseCount"
        FROM transactions t
        LEFT JOIN accounts src ON src.id = t.account_from
        LEFT JOIN accounts dst ON dst.id = t.account_to
        WHERE t.status = 'COMPLETED' AND (
          (src.user_id = ${userId} AND dst.user_id IS DISTINCT FROM ${userId}) OR
          (dst.user_id = ${userId} AND src.user_id IS DISTINCT FROM ${userId})
        )
        GROUP BY 1, 2
        ORDER BY month DESC, currency
        LIMIT ${limit}
      `;
      this.monthlyReads.set(key, result);
    }
    return result;
  }

  async transactions(
    account: Pick<AccountRow, 'id' | 'userId'>,
    limit: number,
    afterId: number,
  ): Promise<TransactionRow[]> {
    boundedLimit(limit, 100);
    if (!Number.isInteger(afterId) || afterId < 0) {
      throw new GraphQLError('afterId must be a non-negative integer', {
        extensions: { code: 'BAD_USER_INPUT' },
      });
    }
    const key = `${account.userId}:${limit}:${afterId}`;
    let result = this.transactionReads.get(key);
    if (!result) {
      result = this.loadTransactions(account.userId, limit, afterId);
      this.transactionReads.set(key, result);
    }
    return (await result).get(account.id) ?? [];
  }

  private async loadTransactions(
    userId: number,
    limit: number,
    afterId: number,
  ): Promise<Map<number, TransactionRow[]>> {
    const rows = await this.prisma.$queryRaw<BatchedTransaction[]>`
      SELECT a.id AS "ownerAccountId", t.id,
        t.account_from AS "accountFromId", t.account_to AS "accountToId",
        ROUND(t.amount, 2)::text AS amount, t.status,
        t.parent_id AS "parentId", t.created_at AS "createdAt"
      FROM accounts a
      CROSS JOIN LATERAL (
        SELECT ledger.* FROM transactions ledger
        WHERE (ledger.account_from = a.id OR ledger.account_to = a.id)
          AND ledger.id > ${afterId}
        ORDER BY ledger.id
        LIMIT ${limit}
      ) t
      WHERE a.user_id = ${userId}
      ORDER BY a.id, t.id
    `;
    const grouped = new Map<number, TransactionRow[]>();
    for (const row of rows) {
      const { ownerAccountId, ...transaction } = row;
      const items = grouped.get(ownerAccountId) ?? [];
      items.push(transaction);
      grouped.set(ownerAccountId, items);
    }
    return grouped;
  }
}
