import {
  HttpStatus,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Response } from 'express';
import { apiError } from '../../common/errors';
import { mapUserRow } from '../../common/mappers';
import { DatabaseService } from '../../database/database.service';
import {
  SESSION_COOKIE,
  hashToken,
  sessionCookieOptions,
} from './auth.constants';
import type { AuthenticatedRequest, SessionUserRow } from './auth.types';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly db: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<AuthenticatedRequest>();
    const response = http.getResponse<Response>();
    const token = request.cookies?.[SESSION_COOKIE] as string | undefined;
    if (!token) {
      apiError(
        'Sesi tidak ditemukan. Silakan masuk kembali.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const result = await this.db.query<SessionUserRow>(
      `SELECT s.id AS session_id, s.token_hash, u.id, u.display_name, u.email, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > NOW()`,
      [hashToken(token)],
    );
    const row = result.rows[0];
    if (!row) {
      response.clearCookie(SESSION_COOKIE, sessionCookieOptions());
      apiError(
        'Sesi telah berakhir. Silakan masuk kembali.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    request.user = mapUserRow({
      id: row.id,
      display_name: row.display_name,
      email: row.email,
      created_at: row.created_at,
    });
    request.sessionId = row.session_id;
    request.sessionTokenHash = row.token_hash;
    return true;
  }
}
