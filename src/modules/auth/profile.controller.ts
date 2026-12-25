import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import type { PublicUser } from '../../common/contracts';
import { parseInput } from '../../common/validation';
import {
  SESSION_COOKIE,
  sessionCookieOptions,
} from './auth.constants';
import { CurrentUser } from './auth.decorators';
import { AuthGuard } from './auth.guard';
import { updatePreferencesSchema } from './auth.schemas';
import { ProfileService } from './profile.service';

@Controller('api')
@UseGuards(AuthGuard)
export class ProfileController {
  constructor(private readonly profile: ProfileService) {}

  @Get('preferences')
  async getPreferences(@CurrentUser() user: PublicUser) {
    return { preferences: await this.profile.getPreferences(user.id) };
  }

  @Patch('preferences')
  async updatePreferences(
    @CurrentUser() user: PublicUser,
    @Body() body: unknown,
  ) {
    const input = parseInput(updatePreferencesSchema, body);
    return {
      preferences: await this.profile.updatePreferences(user.id, input),
    };
  }

  @Post('cloud-sync')
  @HttpCode(HttpStatus.OK)
  async syncCloud(@CurrentUser() user: PublicUser) {
    return { preferences: await this.profile.syncCloud(user.id) };
  }

  @Get('account/export')
  async exportAccount(
    @CurrentUser() user: PublicUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    const data = await this.profile.exportData(user.id);
    const localPart =
      user.email.split('@')[0]?.replace(/[^a-zA-Z0-9._-]/g, '') || 'akun';
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="finora-data-${localPart}.json"`,
    );
    return data;
  }

  @Delete('account')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteAccount(
    @CurrentUser() user: PublicUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.profile.deleteAccount(user.id);
    response.clearCookie(SESSION_COOKIE, sessionCookieOptions());
  }

  @Post('account/reset-demo')
  @HttpCode(HttpStatus.NO_CONTENT)
  async resetDemoData(@CurrentUser() user: PublicUser): Promise<void> {
    await this.profile.resetDemoData(user.id);
  }
}
