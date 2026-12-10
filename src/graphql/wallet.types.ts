import { Field, InputType, Int, ObjectType } from '@nestjs/graphql';

@ObjectType('User')
export class UserObject {
  @Field(() => Int)
  id!: number;

  @Field(() => String)
  name!: string;

  @Field(() => [AccountObject])
  accounts!: AccountObject[];

  @Field(() => [MonthlyStatsObject])
  monthlyStats!: MonthlyStatsObject[];
}

@ObjectType('Account')
export class AccountObject {
  @Field(() => Int)
  id!: number;

  userId!: number;

  @Field(() => String)
  name!: string;

  @Field(() => String)
  currency!: string;

  @Field(() => String, {
    description: 'Posted balance as an exact decimal string.',
  })
  balance!: string;

  @Field(() => String, {
    description: 'Posted balance less unresolved outgoing holds.',
  })
  available!: string;

  @Field(() => [TransactionObject])
  transactions!: TransactionObject[];
}

@ObjectType('Transaction')
export class TransactionObject {
  @Field(() => Int)
  id!: number;

  @Field(() => Int, { nullable: true })
  accountFromId!: number | null;

  @Field(() => Int, { nullable: true })
  accountToId!: number | null;

  @Field(() => String)
  amount!: string;

  @Field(() => String)
  status!: string;

  @Field(() => Int, { nullable: true })
  parentId!: number | null;

  @Field(() => Date)
  createdAt!: Date;
}

@ObjectType('MonthlyStats')
export class MonthlyStatsObject {
  @Field(() => String, { description: 'UTC calendar month, YYYY-MM.' })
  month!: string;

  @Field(() => String)
  currency!: string;

  @Field(() => String)
  income!: string;

  @Field(() => String)
  expense!: string;

  @Field(() => Int)
  incomeCount!: number;

  @Field(() => Int)
  expenseCount!: number;
}

@InputType('MoneyInput')
export class AccountMutationInput {
  @Field(() => Int)
  accountId!: number;

  @Field(() => String, {
    description: 'Positive decimal amount, at most two fractional digits.',
  })
  amount!: string;

  @Field(() => String)
  idempotencyKey!: string;
}

@InputType()
export class TransferInput {
  @Field(() => Int)
  fromAccountId!: number;

  @Field(() => Int)
  toAccountId!: number;

  @Field(() => String)
  amount!: string;

  @Field(() => String)
  idempotencyKey!: string;
}
