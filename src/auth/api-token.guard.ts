import { createHash, timingSafeEqual } from 'node:crypto';
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { GqlExecutionContext } from '@nestjs/graphql';
import { GraphQLError } from 'graphql';

@Injectable()
export class ApiTokenGuard implements CanActivate {
  private readonly expected: Buffer;

  constructor() {
    const token = process.env.API_TOKEN;
    if (!token || token.length < 24) {
      throw new Error('API_TOKEN must contain at least 24 characters');
    }
    this.expected = createHash('sha256').update(`Bearer ${token}`).digest();
  }

  canActivate(context: ExecutionContext): boolean {
    const { req } = GqlExecutionContext.create(context).getContext<{
      req: { headers: { authorization?: string } };
    }>();
    const actual = createHash('sha256')
      .update(req.headers.authorization ?? '')
      .digest();
    if (!timingSafeEqual(this.expected, actual)) {
      throw new GraphQLError('Authentication required', {
        extensions: { code: 'UNAUTHENTICATED' },
      });
    }
    return true;
  }
}
