import type { Request } from 'express';
import type { PublicUser } from '../../common/contracts';

export type AuthenticatedRequest = Request & {
  user: PublicUser;
  sessionId: string;
  sessionTokenHash: string;
};

export type SessionUserRow = {
  session_id: string;
  token_hash: string;
  id: string;
  display_name: string;
  email: string;
  created_at: Date | string;
};
