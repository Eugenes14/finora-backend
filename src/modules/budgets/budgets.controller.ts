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
import { budgetInputSchema, budgetStatusSchema } from './budgets.schemas';
import { BudgetsService } from './budgets.service';

@Controller('api/budgets')
@UseGuards(AuthGuard)
export class BudgetsController {
  constructor(private readonly budgets: BudgetsService) {}

  @Get()
  async list(@CurrentUser() user: PublicUser) {
    return { budgets: await this.budgets.listBudgets(user.id) };
  }

  @Post()
  async create(@CurrentUser() user: PublicUser, @Body() body: unknown) {
    const input = parseInput(budgetInputSchema, body);
    return { budget: await this.budgets.createBudget(user.id, input) };
  }

  @Patch(':budgetId')
  @HttpCode(HttpStatus.OK)
  async update(
    @CurrentUser() user: PublicUser,
    @Param('budgetId') budgetId: string,
    @Body() body: unknown,
  ) {
    assertUuid(budgetId, 'Anggaran tidak valid.');
    const input = parseInput(budgetInputSchema, body);
    return {
      budget: await this.budgets.updateBudget(
        user.id,
        budgetId.toLowerCase(),
        input,
      ),
    };
  }

  @Patch(':budgetId/status')
  @HttpCode(HttpStatus.OK)
  async setStatus(
    @CurrentUser() user: PublicUser,
    @Param('budgetId') budgetId: string,
    @Body() body: unknown,
  ) {
    assertUuid(budgetId, 'Anggaran tidak valid.');
    const input = parseInput(budgetStatusSchema, body);
    return {
      budget: await this.budgets.setBudgetStatus(
        user.id,
        budgetId.toLowerCase(),
        input.status,
      ),
    };
  }
}
