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
  Query,
  UseGuards,
} from '@nestjs/common';
import type { CategoryId, PublicUser, TxType } from '../../common/contracts';
import { apiError } from '../../common/errors';
import { assertUuid, isDateKey, isUuid, parseInput } from '../../common/validation';
import { CurrentUser } from '../auth/auth.decorators';
import { AuthGuard } from '../auth/auth.guard';
import {
  createCategorySchema,
  createTransactionSchema,
  updateCategorySchema,
  updateTransactionSchema,
} from './transactions.schemas';
import {
  TransactionsService,
  type ListTransactionsFilters,
} from './transactions.service';

const TX_TYPES: TxType[] = ['income', 'expense', 'transfer'];
const CATEGORY_IDS: CategoryId[] = [
  'food',
  'transport',
  'shopping',
  'others',
  'salary',
  'freelance',
  'income_other',
  'transfer',
];

function singleQuery(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function parseListFilters(
  query: Record<string, unknown>,
): ListTransactionsFilters {
  const filters: ListTransactionsFilters = { limit: 20, offset: 0 };

  const search = singleQuery(query.search);
  if (search) {
    if (search.length > 120) {
      apiError('Kata kunci pencarian maksimal 120 karakter.');
    }
    filters.search = search;
  }

  const type = singleQuery(query.type);
  if (type) {
    if (!TX_TYPES.includes(type as TxType)) {
      apiError('Tipe transaksi tidak valid.');
    }
    filters.type = type as TxType;
  }

  const accountId = singleQuery(query.accountId);
  if (accountId) {
    if (accountId === 'all') {
      // Semua akun: tidak menambah filter.
    } else if (accountId === 'none') {
      filters.accountId = 'none';
    } else if (isUuid(accountId)) {
      filters.accountId = accountId.toLowerCase();
    } else {
      apiError('Akun tidak valid.');
    }
  }

  const categoryId = singleQuery(query.categoryId);
  if (categoryId && categoryId !== 'all') {
    if (!CATEGORY_IDS.includes(categoryId as CategoryId)) {
      apiError('Kategori tidak valid.');
    }
    filters.categoryId = categoryId as CategoryId;
  }

  const from = singleQuery(query.from);
  if (from) {
    if (!isDateKey(from)) apiError('Tanggal filter tidak valid.');
    filters.from = from;
  }
  const to = singleQuery(query.to);
  if (to) {
    if (!isDateKey(to)) apiError('Tanggal filter tidak valid.');
    filters.to = to;
  }
  if (filters.from && filters.to && filters.from > filters.to) {
    apiError('Rentang tanggal tidak valid.');
  }

  const minAmount = singleQuery(query.minAmount);
  if (minAmount) {
    if (!/^\d+$/.test(minAmount)) apiError('Nominal filter tidak valid.');
    filters.minAmount = Number(minAmount);
  }
  const maxAmount = singleQuery(query.maxAmount);
  if (maxAmount) {
    if (!/^\d+$/.test(maxAmount)) apiError('Nominal filter tidak valid.');
    filters.maxAmount = Number(maxAmount);
  }

  const limit = singleQuery(query.limit);
  if (limit) {
    if (!/^\d+$/.test(limit)) apiError('Parameter limit tidak valid.');
    const parsed = Number(limit);
    if (parsed < 1 || parsed > 100) {
      apiError('Parameter limit tidak valid.');
    }
    filters.limit = parsed;
  }
  const offset = singleQuery(query.offset);
  if (offset) {
    if (!/^\d+$/.test(offset)) apiError('Parameter offset tidak valid.');
    filters.offset = Number(offset);
  }

  return filters;
}

@Controller('api')
@UseGuards(AuthGuard)
export class TransactionsController {
  constructor(private readonly transactions: TransactionsService) {}

  @Get('categories')
  async listCategories(@CurrentUser() user: PublicUser) {
    return {
      categories: await this.transactions.listCategories(user.id),
    };
  }

  @Post('categories')
  async createCategory(
    @CurrentUser() user: PublicUser,
    @Body() body: unknown,
  ) {
    const input = parseInput(createCategorySchema, body);
    return {
      category: await this.transactions.createCategory(user.id, input),
    };
  }

  @Patch('categories/:categoryId')
  @HttpCode(HttpStatus.OK)
  async updateCategory(
    @CurrentUser() user: PublicUser,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ) {
    if (categoryId.length > 32) apiError('Kategori tidak valid.');
    const input = parseInput(updateCategorySchema, body);
    return {
      category: await this.transactions.updateCategory(
        user.id,
        categoryId,
        input,
      ),
    };
  }

  @Delete('categories/:categoryId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteCategory(
    @CurrentUser() user: PublicUser,
    @Param('categoryId') categoryId: string,
  ): Promise<void> {
    if (categoryId.length > 32) apiError('Kategori tidak valid.');
    await this.transactions.deleteCategory(user.id, categoryId);
  }

  @Get('transactions')
  async listTransactions(
    @CurrentUser() user: PublicUser,
    @Query() query: Record<string, unknown>,
  ) {
    const filters = parseListFilters(query);
    return this.transactions.listTransactions(user.id, filters);
  }

  @Get('transactions/:transactionId')
  async getTransaction(
    @CurrentUser() user: PublicUser,
    @Param('transactionId') transactionId: string,
  ) {
    assertUuid(transactionId, 'Transaksi tidak valid.');
    return this.transactions.getTransaction(
      user.id,
      transactionId.toLowerCase(),
    );
  }

  @Get('transactions/:transactionId/audits')
  async listAudits(
    @CurrentUser() user: PublicUser,
    @Param('transactionId') transactionId: string,
  ) {
    assertUuid(transactionId, 'Transaksi tidak valid.');
    return {
      audits: await this.transactions.listTransactionAudits(
        user.id,
        transactionId.toLowerCase(),
      ),
    };
  }

  @Post('transactions')
  async createTransaction(
    @CurrentUser() user: PublicUser,
    @Body() body: unknown,
  ) {
    const input = parseInput(createTransactionSchema, body);
    return {
      transaction: await this.transactions.createTransaction(user.id, input),
    };
  }

  @Patch('transactions/:transactionId')
  @HttpCode(HttpStatus.OK)
  async updateTransaction(
    @CurrentUser() user: PublicUser,
    @Param('transactionId') transactionId: string,
    @Body() body: unknown,
  ) {
    assertUuid(transactionId, 'Transaksi tidak valid.');
    const input = parseInput(updateTransactionSchema, body);
    return {
      transaction: await this.transactions.updateTransaction(
        user.id,
        transactionId.toLowerCase(),
        input,
      ),
    };
  }
}
