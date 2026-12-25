import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { PublicUser } from '../../common/contracts';
import { parseInput, assertUuid } from '../../common/validation';
import {
  SESSION_COOKIE,
  SESSION_DURATION_MS,
  sessionCookieOptions,
} from './auth.constants';
import { CurrentSession, CurrentUser } from './auth.decorators';
import { AuthGuard } from './auth.guard';
import {
  changePasswordSchema,
  loginSchema,
  registerSchema,
  updateProfileSchema,
} from './auth.schemas';
import { AuthService } from './auth.service';

@Controller('api/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  async register(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const input = parseInput(registerSchema, body);
    const { user, token } = await this.auth.register(
      input,
      request.get('user-agent') ?? '',
    );
    response.cookie(SESSION_COOKIE, token, {
      ...sessionCookieOptions(),
      maxAge: SESSION_DURATION_MS,
    });
    return { user };
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const input = parseInput(loginSchema, body);
    const { user, token } = await this.auth.login(
      input,
      request.get('user-agent') ?? '',
    );
    response.cookie(SESSION_COOKIE, token, {
      ...sessionCookieOptions(),
      maxAge: SESSION_DURATION_MS,
    });
    return { user };
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const token = request.cookies?.[SESSION_COOKIE] as string | undefined;
    await this.auth.logout(token ?? null);
    response.clearCookie(SESSION_COOKIE, sessionCookieOptions());
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@CurrentUser() user: PublicUser) {
    return { user };
  }

  @Patch('me')
  @UseGuards(AuthGuard)
  async updateMe(
    @CurrentUser() user: PublicUser,
    @Body() body: unknown,
  ) {
    const input = parseInput(updateProfileSchema, body);
    return { user: await this.auth.updateProfile(user.id, input) };
  }

  @Patch('password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(AuthGuard)
  async changePassword(
    @CurrentUser() user: PublicUser,
    @CurrentSession() session: { tokenHash: string },
    @Body() body: unknown,
  ): Promise<void> {
    const input = parseInput(changePasswordSchema, body);
    await this.auth.changePassword(user.id, session.tokenHash, input);
  }

  @Get('sessions')
  @UseGuards(AuthGuard)
  async listSessions(
    @CurrentUser() user: PublicUser,
    @CurrentSession() session: { tokenHash: string },
  ) {
    return {
      sessions: await this.auth.listSessions(user.id, session.tokenHash),
    };
  }

  @Delete('sessions/:sessionId')
  @UseGuards(AuthGuard)
  async revokeSession(
    @CurrentUser() user: PublicUser,
    @CurrentSession() session: { tokenHash: string },
    @Param('sessionId') sessionId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    assertUuid(sessionId, 'Sesi tidak valid.');
    const result = await this.auth.revokeSession(
      user.id,
      sessionId.toLowerCase(),
      session.tokenHash,
    );
    if (result.currentRevoked) {
      response.clearCookie(SESSION_COOKIE, sessionCookieOptions());
    }
    return result;
  }

  @Get('audit-log')
  @UseGuards(AuthGuard)
  async auditLog(@CurrentUser() user: PublicUser) {
    return { events: await this.auth.listAuditEvents(user.id) };
  }
}
