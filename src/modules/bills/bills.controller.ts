import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { PublicUser } from '../../common/contracts';
import { assertUuid, parseInput } from '../../common/validation';
import { CurrentUser } from '../auth/auth.decorators';
import { AuthGuard } from '../auth/auth.guard';
import {
  billInputSchema,
  billPaySchema,
  billStatusSchema,
} from './bills.schemas';
import { BillsService } from './bills.service';

@Controller('api')
@UseGuards(AuthGuard)
export class BillsController {
  constructor(private readonly bills: BillsService) {}

  @Get('bills')
  async list(@CurrentUser() user: PublicUser) {
    return { bills: await this.bills.listBills(user.id) };
  }

  @Get('bill-payments')
  async listPayments(@CurrentUser() user: PublicUser) {
    return { billPayments: await this.bills.listBillPayments(user.id) };
  }

  @Post('bills')
  async create(@CurrentUser() user: PublicUser, @Body() body: unknown) {
    const input = parseInput(billInputSchema, body);
    return { bill: await this.bills.createBill(user.id, input) };
  }

  @Patch('bills/:billId')
  @HttpCode(HttpStatus.OK)
  async update(
    @CurrentUser() user: PublicUser,
    @Param('billId') billId: string,
    @Body() body: unknown,
  ) {
    assertUuid(billId, 'Tagihan tidak valid.');
    const input = parseInput(billInputSchema, body);
    return {
      bill: await this.bills.updateBill(user.id, billId.toLowerCase(), input),
    };
  }

  @Post('bills/:billId/pay')
  @HttpCode(HttpStatus.OK)
  async pay(
    @CurrentUser() user: PublicUser,
    @Param('billId') billId: string,
    @Body() body: unknown,
  ) {
    assertUuid(billId, 'Tagihan tidak valid.');
    const input = parseInput(billPaySchema, body);
    return this.bills.markBillPaid(user.id, billId.toLowerCase(), input);
  }

  @Post('bills/:billId/skip')
  @HttpCode(HttpStatus.OK)
  async skip(
    @CurrentUser() user: PublicUser,
    @Param('billId') billId: string,
  ) {
    assertUuid(billId, 'Tagihan tidak valid.');
    return {
      bill: await this.bills.skipBillPeriod(user.id, billId.toLowerCase()),
    };
  }

  @Patch('bills/:billId/status')
  @HttpCode(HttpStatus.OK)
  async setStatus(
    @CurrentUser() user: PublicUser,
    @Param('billId') billId: string,
    @Body() body: unknown,
  ) {
    assertUuid(billId, 'Tagihan tidak valid.');
    const input = parseInput(billStatusSchema, body);
    return {
      bill: await this.bills.setBillStatus(
        user.id,
        billId.toLowerCase(),
        input.status,
      ),
    };
  }
}
