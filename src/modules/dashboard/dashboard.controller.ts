import {
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { CategoryId, PublicUser } from '../../common/contracts';
import { apiError } from '../../common/errors';
import {
  EXPENSE_CATEGORY_IDS,
  RANGE_KEYS,
  type RangeKey,
} from '../../common/finance';
import { CurrentUser } from '../auth/auth.decorators';
import { AuthGuard } from '../auth/auth.guard';
import { DashboardService } from './dashboard.service';

function parseRange(value: unknown): RangeKey {
  if (value === undefined || value === '') return '1M';
  if (typeof value !== 'string' || !RANGE_KEYS.includes(value as RangeKey)) {
    apiError('Rentang periode tidak valid.');
  }
  return value as RangeKey;
}

@Controller('api')
@UseGuards(AuthGuard)
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('dashboard')
  async getDashboard(
    @CurrentUser() user: PublicUser,
    @Query('range') rangeQuery?: string,
  ) {
    return this.dashboard.getDashboard(user.id, parseRange(rangeQuery));
  }

  @Get('analytics')
  async getAnalytics(
    @CurrentUser() user: PublicUser,
    @Query('range') rangeQuery?: string,
    @Query('categoryId') categoryQuery?: string,
  ) {
    const range = parseRange(rangeQuery);
    let categoryId: CategoryId | undefined;
    if (typeof categoryQuery === 'string' && categoryQuery.trim() !== '') {
      const trimmed = categoryQuery.trim();
      if (!EXPENSE_CATEGORY_IDS.includes(trimmed as CategoryId)) {
        apiError('Kategori tidak valid.');
      }
      categoryId = trimmed as CategoryId;
    }
    return this.dashboard.getAnalytics(user.id, range, categoryId);
  }

  @Get('snapshot')
  async getSnapshot(@CurrentUser() user: PublicUser) {
    return this.dashboard.getSnapshot(user.id);
  }
}
