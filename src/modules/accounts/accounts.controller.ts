import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { PublicUser } from '../../common/contracts';
import { assertUuid, parseInput } from '../../common/validation';
import { CurrentUser } from '../auth/auth.decorators';
import { AuthGuard } from '../auth/auth.guard';
import {
  beginConnectionSchema,
  failConnectionSchema,
} from './accounts.schemas';
import { AccountsService } from './accounts.service';
import { ProviderGatewayService } from './provider-gateway.service';

@Controller('api')
@UseGuards(AuthGuard)
export class AccountsController {
  constructor(
    private readonly accounts: AccountsService,
    private readonly gateway: ProviderGatewayService,
  ) {}

  @Get('providers')
  listProviders() {
    return {
      providers: this.accounts.listProviders().map((provider) => ({
        ...provider,
        mode: this.gateway.modeFor(provider.id),
      })),
    };
  }

  @Get('accounts')
  async listAccounts(@CurrentUser() user: PublicUser) {
    return { accounts: await this.accounts.listAccounts(user.id) };
  }

  @Post('accounts')
  async beginConnection(
    @CurrentUser() user: PublicUser,
    @Body() body: unknown,
  ) {
    const input = parseInput(beginConnectionSchema, body);
    return {
      account: await this.accounts.beginConnection(user.id, input),
    };
  }

  @Post('accounts/sync-all')
  @HttpCode(HttpStatus.OK)
  async syncAll(@CurrentUser() user: PublicUser) {
    return this.accounts.syncAllAccounts(user.id);
  }

  @Post('accounts/:accountId/complete')
  @HttpCode(HttpStatus.OK)
  async complete(
    @CurrentUser() user: PublicUser,
    @Param('accountId') accountId: string,
  ) {
    assertUuid(accountId, 'Akun tidak valid.');
    return {
      account: await this.accounts.completeConnection(
        user.id,
        accountId.toLowerCase(),
      ),
    };
  }

  @Post('accounts/:accountId/fail')
  @HttpCode(HttpStatus.OK)
  async fail(
    @CurrentUser() user: PublicUser,
    @Param('accountId') accountId: string,
    @Body() body: unknown,
  ) {
    assertUuid(accountId, 'Akun tidak valid.');
    const input = parseInput(failConnectionSchema, body);
    return {
      account: await this.accounts.failConnection(
        user.id,
        accountId.toLowerCase(),
        input.reason,
      ),
    };
  }

  @Post('accounts/:accountId/reauthorize')
  @HttpCode(HttpStatus.OK)
  async reauthorize(
    @CurrentUser() user: PublicUser,
    @Param('accountId') accountId: string,
  ) {
    assertUuid(accountId, 'Akun tidak valid.');
    return {
      account: await this.accounts.reauthorizeAccount(
        user.id,
        accountId.toLowerCase(),
      ),
    };
  }

  @Post('accounts/:accountId/sync')
  @HttpCode(HttpStatus.OK)
  async sync(
    @CurrentUser() user: PublicUser,
    @Param('accountId') accountId: string,
  ) {
    assertUuid(accountId, 'Akun tidak valid.');
    return this.accounts.syncAccount(user.id, accountId.toLowerCase());
  }

  @Post('accounts/:accountId/disconnect')
  @HttpCode(HttpStatus.OK)
  async disconnect(
    @CurrentUser() user: PublicUser,
    @Param('accountId') accountId: string,
  ) {
    assertUuid(accountId, 'Akun tidak valid.');
    return {
      account: await this.accounts.disconnectAccount(
        user.id,
        accountId.toLowerCase(),
      ),
    };
  }

  @Get('sync-logs')
  async syncLogs(
    @CurrentUser() user: PublicUser,
    @Query('accountId') accountId?: string,
  ) {
    if (accountId !== undefined) {
      assertUuid(accountId, 'Akun tidak valid.');
    }
    return {
      logs: await this.accounts.listSyncLogs(
        user.id,
        accountId?.toLowerCase(),
      ),
    };
  }
}
