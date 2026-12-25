import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { PublicUser } from '../../common/contracts';
import type { AuthenticatedRequest } from './auth.types';

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): PublicUser => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    return request.user;
  },
);

export type AuthSession = { id: string; tokenHash: string };

export const CurrentSession = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthSession => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    return { id: request.sessionId, tokenHash: request.sessionTokenHash };
  },
);
