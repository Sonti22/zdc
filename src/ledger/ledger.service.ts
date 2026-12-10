import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { GraphQLError } from 'graphql';
import { Prisma, type Transaction } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface MoneyInput {
  accountId: number;
  amount: string;
  idempotencyKey: string;
}

export interface TransferInput {
  fromAccountId: number;
  toAccountId: number;
  amount: string;
  idempotencyKey: string;
}

function reject(message: string, code: string): never {
  throw new GraphQLError(message, { extensions: { code } });
}

@Injectable()
export class LedgerService {
  private readonly logger = new Logger(LedgerService.name);

  constructor(private readonly prisma: PrismaService) {}

  deposit(input: MoneyInput): Promise<Transaction> {
    return this.move('deposit', null, input.accountId, input);
  }

  withdraw(input: MoneyInput): Promise<Transaction> {
    return this.move('withdraw', input.accountId, null, input);
  }

  transfer(input: TransferInput): Promise<Transaction> {
    return this.move('transfer', input.fromAccountId, input.toAccountId, input);
  }

  private async move(
    kind: string,
    from: number | null,
    to: number | null,
    input: { amount: string; idempotencyKey: string },
  ): Promise<Transaction> {
    const ids = [from, to].filter((id): id is number => id !== null);
    if (ids.some((id) => !Number.isInteger(id) || id <= 0 || id > 2147483647)) {
      reject('Account IDs must be positive integers.', 'BAD_USER_INPUT');
    }
    if (from !== null && from === to) {
      reject('Source and destination must differ.', 'BAD_USER_INPUT');
    }
    if (!/^(0|[1-9]\d{0,17})(\.\d{1,2})?$/.test(input.amount)) {
      reject(
        'Amount must be a positive decimal string with at most two decimals.',
        'BAD_USER_INPUT',
      );
    }
    const amount = new Prisma.Decimal(input.amount);
    if (!amount.isPositive() || amount.isZero()) {
      reject('Amount must be greater than zero.', 'BAD_USER_INPUT');
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(input.idempotencyKey)) {
      reject(
        'Idempotency key must contain 1 to 100 safe ASCII characters.',
        'BAD_USER_INPUT',
      );
    }
    const requestHash = createHash('sha256')
      .update(JSON.stringify([kind, from, to, amount.toFixed(2)]))
      .digest('hex');

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '4s'`;
          await tx.$executeRaw`SET LOCAL statement_timeout = '5s'`;
          // Serialize retries even if the same key is reused with different accounts.
          // Hash collisions only serialize unrelated requests; they cannot mix results.
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.idempotencyKey}, 0))::text`;
          const previous = await tx.transaction.findUnique({
            where: { idempotencyKey: input.idempotencyKey },
          });
          if (previous) {
            if (previous.requestHash !== requestHash) {
              reject(
                'Idempotency key already belongs to another request.',
                'IDEMPOTENCY_CONFLICT',
              );
            }
            return previous;
          }

          // Every money writer takes account locks in the same order, across replicas.
          const accounts = await tx.$queryRaw<
            { id: number; currency: string }[]
          >`
          SELECT id, currency FROM accounts
          WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE
        `;
          if (accounts.length !== ids.length)
            reject('Account not found.', 'NOT_FOUND');
          if (
            accounts.length === 2 &&
            accounts[0].currency !== accounts[1].currency
          ) {
            reject(
              'Cross-currency transfers require an explicit FX contract.',
              'CURRENCY_MISMATCH',
            );
          }

          if (from !== null) {
            // This statement starts AFTER the lock is acquired. READ COMMITTED sees
            // the previous writer's committed ledger entry, even if we had to wait.
            const [totals] = await tx.$queryRaw<{ available: string }[]>`
            SELECT (
              COALESCE(SUM(CASE WHEN status = 'COMPLETED' AND account_to = ${from} THEN amount ELSE 0 END),0)
              - COALESCE(SUM(CASE WHEN status = 'COMPLETED' AND account_from = ${from} THEN amount ELSE 0 END),0)
              - COALESCE(SUM(CASE WHEN status = 'HELD' AND account_from = ${from}
                  AND NOT EXISTS (SELECT 1 FROM transactions child
                    WHERE child.parent_id = t.id AND child.status IN ('COMPLETED','FAILED'))
                  THEN amount ELSE 0 END),0)
            )::text AS available FROM transactions t
            WHERE account_from = ${from} OR account_to = ${from}
          `;
            if (new Prisma.Decimal(totals.available).lessThan(amount)) {
              reject('Insufficient available funds.', 'INSUFFICIENT_FUNDS');
            }
          }

          return tx.transaction.create({
            data: {
              accountFromId: from,
              accountToId: to,
              amount,
              status: 'COMPLETED',
              createdAt: new Date(),
              idempotencyKey: input.idempotencyKey,
              requestHash,
            },
          });
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
          maxWait: 5000,
          timeout: 10000,
        },
      );
    } catch (error: unknown) {
      if (error instanceof GraphQLError) throw error;
      const code =
        error instanceof Prisma.PrismaClientKnownRequestError
          ? error.code
          : 'UNEXPECTED';
      this.logger.error(
        `Ledger transaction failed (${code}); retry with the same idempotency key.`,
      );
      reject(
        'Operation unavailable. Retry with the same idempotency key.',
        'RETRYABLE_ERROR',
      );
    }
  }
}
