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
  goalInputSchema,
  goalProgressSchema,
  goalStatusSchema,
} from './goals.schemas';
import { GoalsService } from './goals.service';

@Controller('api/goals')
@UseGuards(AuthGuard)
export class GoalsController {
  constructor(private readonly goals: GoalsService) {}

  @Get()
  async list(@CurrentUser() user: PublicUser) {
    return { goals: await this.goals.listGoals(user.id) };
  }

  @Post()
  async create(@CurrentUser() user: PublicUser, @Body() body: unknown) {
    const input = parseInput(goalInputSchema, body);
    return { goal: await this.goals.createGoal(user.id, input) };
  }

  @Patch(':goalId')
  @HttpCode(HttpStatus.OK)
  async update(
    @CurrentUser() user: PublicUser,
    @Param('goalId') goalId: string,
    @Body() body: unknown,
  ) {
    assertUuid(goalId, 'Target tidak valid.');
    const input = parseInput(goalInputSchema, body);
    return {
      goal: await this.goals.updateGoal(user.id, goalId.toLowerCase(), input),
    };
  }

  @Post(':goalId/progress')
  @HttpCode(HttpStatus.OK)
  async addProgress(
    @CurrentUser() user: PublicUser,
    @Param('goalId') goalId: string,
    @Body() body: unknown,
  ) {
    assertUuid(goalId, 'Target tidak valid.');
    const input = parseInput(goalProgressSchema, body);
    return {
      goal: await this.goals.addGoalProgress(
        user.id,
        goalId.toLowerCase(),
        input.amount,
      ),
    };
  }

  @Patch(':goalId/status')
  @HttpCode(HttpStatus.OK)
  async setStatus(
    @CurrentUser() user: PublicUser,
    @Param('goalId') goalId: string,
    @Body() body: unknown,
  ) {
    assertUuid(goalId, 'Target tidak valid.');
    const input = parseInput(goalStatusSchema, body);
    return {
      goal: await this.goals.setGoalStatus(
        user.id,
        goalId.toLowerCase(),
        input.status,
      ),
    };
  }
}
