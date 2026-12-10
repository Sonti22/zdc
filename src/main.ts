import 'dotenv/config';
import { hostname } from 'node:os';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const port = Number(process.env.PORT ?? 3917);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  app.useBodyParser('json', { limit: '32kb' });
  app.enableShutdownHooks();
  app.disable('x-powered-by');
  app.use((_req: IncomingMessage, res: ServerResponse, next: () => void) => {
    res.setHeader('X-Instance-Id', process.env.INSTANCE_ID ?? hostname());
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  const server = app.getHttpServer();
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  await app.listen(port, '0.0.0.0');
  Logger.log(
    `Wallet API listening on http://0.0.0.0:${port}/graphql`,
    'Bootstrap',
  );
}

await bootstrap();
