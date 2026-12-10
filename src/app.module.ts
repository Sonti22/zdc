import { ApolloServerPluginLandingPageDisabled } from '@apollo/server/plugin/disabled';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { AppResolver } from './app.resolver.js';
import { ApiTokenGuard } from './auth/api-token.guard.js';
import { queryLimits } from './graphql/query-limits.js';
import { HealthController } from './health.controller.js';
import { LedgerService } from './ledger/ledger.service.js';
import { PrismaModule } from './prisma/prisma.module.js';
import {
  AccountFieldsResolver,
  TransactionFieldsResolver,
  UserFieldsResolver,
} from './read/wallet-fields.resolver.js';
import { WalletReadService } from './read/wallet-read.service.js';

const publicErrorCodes = new Set([
  'BAD_USER_INPUT',
  'NOT_FOUND',
  'INSUFFICIENT_FUNDS',
  'CURRENCY_MISMATCH',
  'IDEMPOTENCY_CONFLICT',
  'UNAUTHENTICATED',
  'CONFLICT',
  'RETRYABLE_ERROR',
  'GRAPHQL_PARSE_FAILED',
  'GRAPHQL_VALIDATION_FAILED',
  'OPERATION_RESOLUTION_FAILURE',
  'BAD_REQUEST',
]);

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: true,
      playground: false,
      introspection: true,
      csrfPrevention: true,
      allowBatchedHttpRequests: false,
      includeStacktraceInErrorResponses: false,
      validationRules: [queryLimits],
      plugins: [ApolloServerPluginLandingPageDisabled()],
      formatError(formatted) {
        const code = formatted.extensions?.code;
        if (typeof code !== 'string' || !publicErrorCodes.has(code)) {
          return {
            message: 'Operation failed',
            extensions: { code: 'INTERNAL_SERVER_ERROR' },
          };
        }
        return {
          message: formatted.message,
          locations: formatted.locations,
          path: formatted.path,
          extensions: { code },
        };
      },
    }),
    PrismaModule,
  ],
  controllers: [HealthController],
  providers: [
    AppResolver,
    ApiTokenGuard,
    LedgerService,
    WalletReadService,
    UserFieldsResolver,
    AccountFieldsResolver,
    TransactionFieldsResolver,
  ],
})
export class AppModule {}
