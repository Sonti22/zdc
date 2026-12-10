import { UseGuards } from '@nestjs/common';
import { Args, Int, Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { ApiTokenGuard } from '../auth/api-token.guard.js';
import {
  AccountObject,
  MonthlyStatsObject,
  TransactionObject,
  UserObject,
} from '../graphql/wallet.types.js';
import { WalletReadService } from './wallet-read.service.js';
import type { AccountRow } from './wallet-read.service.js';

@Resolver(() => UserObject)
@UseGuards(ApiTokenGuard)
export class UserFieldsResolver {
  constructor(private readonly reads: WalletReadService) {}

  @ResolveField(() => [AccountObject])
  accounts(@Parent() user: { id: number }) {
    return this.reads.accounts(user.id);
  }

  @ResolveField(() => [MonthlyStatsObject])
  monthlyStats(
    @Parent() user: { id: number },
    @Args('limit', { type: () => Int, defaultValue: 120 }) limit: number,
  ) {
    return this.reads.monthlyStats(user.id, limit);
  }
}

@Resolver(() => AccountObject)
@UseGuards(ApiTokenGuard)
export class AccountFieldsResolver {
  constructor(private readonly reads: WalletReadService) {}

  @ResolveField(() => [TransactionObject])
  transactions(
    @Parent() account: AccountRow,
    @Args('limit', { type: () => Int, defaultValue: 20 }) limit: number,
    @Args('afterId', { type: () => Int, defaultValue: 0 }) afterId: number,
  ) {
    return this.reads.transactions(account, limit, afterId);
  }
}

@Resolver(() => TransactionObject)
export class TransactionFieldsResolver {
  @ResolveField(() => String)
  amount(
    @Parent()
    transaction: {
      amount: string | { toFixed: (places: number) => string };
    },
  ) {
    return typeof transaction.amount === 'string'
      ? transaction.amount
      : transaction.amount.toFixed(2);
  }
}
