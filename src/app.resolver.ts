import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { ApiTokenGuard } from './auth/api-token.guard.js';
import {
  AccountMutationInput,
  TransferInput,
  TransactionObject,
  UserObject,
} from './graphql/wallet.types.js';
import { LedgerService } from './ledger/ledger.service.js';
import { WalletReadService } from './read/wallet-read.service.js';

@Resolver()
@UseGuards(ApiTokenGuard)
export class AppResolver {
  constructor(
    private readonly reads: WalletReadService,
    private readonly ledger: LedgerService,
  ) {}

  @Query(() => UserObject, { nullable: true })
  user(@Args('name', { type: () => String }) name: string) {
    return this.reads.user(name);
  }

  @Mutation(() => TransactionObject)
  deposit(@Args('input') input: AccountMutationInput) {
    return this.ledger.deposit(input);
  }

  @Mutation(() => TransactionObject)
  withdraw(@Args('input') input: AccountMutationInput) {
    return this.ledger.withdraw(input);
  }

  @Mutation(() => TransactionObject)
  transfer(@Args('input') input: TransferInput) {
    return this.ledger.transfer(input);
  }
}
