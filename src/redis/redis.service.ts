import {
  Global,
  Injectable,
  Logger,
  Module,
  type OnModuleDestroy,
} from '@nestjs/common';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  readonly client: Redis | null;
  readonly url: string | null;

  constructor() {
    const url = process.env.REDIS_URL ?? null;
    this.url = url;
    if (!url) {
      this.client = null;
      return;
    }
    const client = new Redis(url, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      lazyConnect: false,
    });
    client.on('error', (error) => {
      this.logger.warn(`Redis error: ${error.message}`);
    });
    this.client = client;
  }

  get enabled(): boolean {
    return this.client !== null;
  }

  async get(key: string): Promise<string | null> {
    if (!this.client) return null;
    try {
      return await this.client.get(key);
    } catch {
      return null;
    }
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    if (!this.client) return;
    try {
      await this.client.set(key, value, 'EX', ttlSeconds);
    } catch {
      // Redis opsional; kegagalan cache tidak boleh menggagalkan request.
    }
  }

  async del(key: string): Promise<void> {
    if (!this.client) return;
    try {
      await this.client.del(key);
    } catch {
      // abaikan
    }
  }

  async acquireLock(key: string, ttlSeconds: number): Promise<string | null> {
    if (!this.client) return null;
    const token = randomUUID();
    try {
      const result = await this.client.set(
        key,
        token,
        'EX',
        ttlSeconds,
        'NX',
      );
      return result === 'OK' ? token : null;
    } catch {
      return null;
    }
  }

  async releaseLock(key: string, token: string): Promise<void> {
    if (!this.client) return;
    try {
      const current = await this.client.get(key);
      if (current === token) await this.client.del(key);
    } catch {
      // abaikan
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.client) return;
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }
}

@Global()
@Module({
  providers: [RedisService],
  exports: [RedisService],
})
export class RedisModule {}
