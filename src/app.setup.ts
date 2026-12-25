import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { RedisStore } from 'rate-limit-redis';
import { ApiExceptionFilter } from './common/api-exception.filter';
import { RedisService } from './redis/redis.service';

export function configureApp(app: NestExpressApplication): void {
  const http = app.getHttpAdapter().getInstance();
  http.disable('x-powered-by');
  if (process.env.TRUST_PROXY !== 'false') {
    http.set('trust proxy', 1);
  }

  app.use(helmet());
  app.use(
    cors({
      origin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:3000',
      credentials: true,
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '10kb' }));

  if (process.env.NODE_ENV !== 'test') {
    let store: RedisStore | undefined;
    try {
      const redis = app.get(RedisService, { strict: false });
      if (redis.client) {
        const client = redis.client;
        store = new RedisStore({
          prefix: 'finora:ratelimit:',
          sendCommand: ((command: string, ...args: string[]) =>
            client.call(command, ...args)) as never,
        });
      }
    } catch {
      store = undefined;
    }
    const authLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 10,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: 'Terlalu banyak percobaan. Coba lagi beberapa saat.' },
      ...(store ? { store } : {}),
    });
    app.use('/api/auth/register', authLimiter);
    app.use('/api/auth/login', authLimiter);
    app.use('/api/auth/password', authLimiter);
    app.use('/api/auth/forgot-password', authLimiter);
    app.use('/api/auth/reset-password', authLimiter);
  }

  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableShutdownHooks();
}
