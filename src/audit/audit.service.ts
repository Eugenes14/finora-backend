import { Global, Injectable, Module } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

@Injectable()
export class AuditService {
  async write(
    client: PoolClient,
    userId: string | null,
    action: string,
    details: Record<string, unknown> = {},
  ): Promise<void> {
    await client.query(
      'INSERT INTO audit_logs (id, user_id, action, details) VALUES ($1, $2, $3, $4::jsonb)',
      [randomUUID(), userId, action, JSON.stringify(details)],
    );
  }
}

@Global()
@Module({
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
