import {
  advanceDueDate,
  balanceTrend,
  budgetUsage,
  buildReportCsv,
  buildReportPayload,
  cashflowBuckets,
  dateKeyInTimezone,
  expenseBreakdown,
  localDateKeyToUtc,
  monthBounds,
  monthKeyInTimezone,
  percentagesFor,
  percentChange,
  rangeWindow,
  startOfLocalDay,
  totalsInRange,
} from './finance';
import type { Report, Transaction } from './contracts';

function tx(overrides: Partial<Transaction>): Transaction {
  return {
    id: 'tx',
    userId: 'user',
    accountId: null,
    counterAccountId: null,
    providerTxnId: null,
    type: 'expense',
    categoryId: 'food',
    description: 'Transaksi',
    amount: 10_000,
    currency: 'IDR',
    occurredAt: '2026-12-10T03:00:00.000Z',
    source: 'manual',
    createdAt: '2026-12-10T03:00:00.000Z',
    updatedAt: '2026-12-10T03:00:00.000Z',
    edited: false,
    ...overrides,
  };
}

describe('perhitungan finansial Finora', () => {
  it('percentagesFor memakai metode sisa terbesar dan selalu berjumlah 100', () => {
    expect(percentagesFor([1, 1, 1])).toEqual([34, 33, 33]);
    expect(percentagesFor([0, 0])).toEqual([0, 0]);
    const random = [123_456, 654_321, 222_222, 9_999, 45_000];
    const result = percentagesFor(random);
    expect(result.reduce((sum, value) => sum + value, 0)).toBe(100);
  });

  it('expenseBreakdown hanya menghitung expense dalam rentang dan urut kategori', () => {
    const transactions = [
      tx({ id: '1', type: 'expense', categoryId: 'food', amount: 320 }),
      tx({ id: '2', type: 'expense', categoryId: 'transport', amount: 280 }),
      tx({ id: '3', type: 'expense', categoryId: 'shopping', amount: 200 }),
      tx({ id: '4', type: 'expense', categoryId: 'others', amount: 200 }),
      tx({ id: '5', type: 'income', categoryId: 'salary', amount: 5000 }),
      tx({
        id: '6',
        type: 'expense',
        categoryId: 'food',
        amount: 999,
        occurredAt: '2028-01-01T00:00:00.000Z',
      }),
    ];
    const start = new Date('2026-12-01T00:00:00.000Z');
    const end = new Date('2026-12-31T23:59:59.999Z');
    const breakdown = expenseBreakdown(transactions, start, end);
    expect(breakdown).toEqual([
      { categoryId: 'food', amount: 320, percentage: 32 },
      { categoryId: 'transport', amount: 280, percentage: 28 },
      { categoryId: 'shopping', amount: 200, percentage: 20 },
      { categoryId: 'others', amount: 200, percentage: 20 },
    ]);
    expect(
      breakdown.reduce((sum, item) => sum + item.percentage, 0),
    ).toBe(100);
  });

  it('totalsInRange menghitung income, expense, net, dan count', () => {
    const transactions = [
      tx({ id: '1', type: 'income', amount: 1000 }),
      tx({ id: '2', type: 'expense', amount: 400 }),
      tx({ id: '3', type: 'transfer', categoryId: 'transfer', amount: 300 }),
      tx({
        id: '4',
        type: 'expense',
        amount: 50,
        occurredAt: '2026-12-31T16:59:59.999Z',
      }),
    ];
    const start = new Date('2026-12-10T00:00:00.000Z');
    const end = new Date('2026-12-11T00:00:00.000Z');
    expect(totalsInRange(transactions, start, end)).toEqual({
      income: 1000,
      expense: 400,
      net: 600,
      count: 3,
    });
    expect(totalsInRange(transactions, start, new Date('2026-12-10T03:00:00.000Z'))).toEqual({
      income: 1000,
      expense: 400,
      net: 600,
      count: 3,
    });
  });

  it('budgetUsage menghitung expense sesuai periode dan kategori', () => {
    const transactions = [
      tx({ id: '1', categoryId: 'food', amount: 80_000 }),
      tx({ id: '2', categoryId: 'transport', amount: 30_000 }),
      tx({
        id: '3',
        categoryId: 'food',
        amount: 50_000,
        occurredAt: '2026-11-30T16:59:59.999Z',
      }),
    ];
    const budget = {
      categoryId: 'food' as const,
      amountLimit: 100_000,
      periodStart: '2026-11-30T17:00:00.000Z',
      periodEnd: '2026-12-31T16:59:59.999Z',
    };
    expect(budgetUsage(budget, transactions)).toEqual({
      spent: 80_000,
      remaining: 20_000,
      percent: 80,
    });
    const allUsage = budgetUsage({ ...budget, categoryId: null }, transactions);
    expect(allUsage.spent).toBe(110_000);
    expect(allUsage.remaining).toBe(-10_000);
    expect(allUsage.percent).toBeCloseTo(110);
  });

  it('percentChange dan rangeWindow mengikuti definisi frontend', () => {
    expect(percentChange(100, 80)).toBe(25);
    expect(percentChange(0, 0)).toBe(0);
    expect(percentChange(100, 0)).toBeNull();
    const now = new Date('2026-12-25T10:00:00.000Z');
    const period = rangeWindow('1M', now);
    expect(period.end.toISOString()).toBe(now.toISOString());
    expect(period.start.toISOString()).toBe('2026-11-25T10:00:00.000Z');
    expect(period.prevEnd.toISOString()).toBe(period.start.toISOString());
    expect(period.prevStart.toISOString()).toBe('2026-10-26T10:00:00.000Z');
  });

  it('helper timezone Asia/Jakarta menghitung batas bulan dan tanggal lokal', () => {
    const bounds = monthBounds(2026, 11, 'Asia/Jakarta');
    expect(bounds.start.toISOString()).toBe('2026-11-30T17:00:00.000Z');
    expect(bounds.end.toISOString()).toBe('2026-12-31T16:59:59.999Z');
    expect(
      monthKeyInTimezone('2026-12-31T16:59:59.999Z', 'Asia/Jakarta'),
    ).toBe('2026-12');
    expect(
      monthKeyInTimezone('2026-12-31T17:00:00.000Z', 'Asia/Jakarta'),
    ).toBe('2027-01');
    expect(
      dateKeyInTimezone('2026-12-31T17:00:00.000Z', 'Asia/Jakarta'),
    ).toBe('2027-01-01');
    expect(
      localDateKeyToUtc('2026-12-25', 12, 0, 'Asia/Jakarta').toISOString(),
    ).toBe('2026-12-25T05:00:00.000Z');
    expect(
      startOfLocalDay('2026-12-25T10:00:00.000Z', 'Asia/Jakarta').toISOString(),
    ).toBe('2026-12-24T17:00:00.000Z');
  });

  it('advanceDueDate mempertahankan jam lokal dan menjepit akhir bulan', () => {
    const jan31 = localDateKeyToUtc('2026-01-31', 9, 0, 'Asia/Jakarta');
    const feb = advanceDueDate(jan31, 'monthly', 'Asia/Jakarta');
    expect(dateKeyInTimezone(feb, 'Asia/Jakarta')).toBe('2026-02-28');
    expect(feb.toISOString()).toBe('2026-02-28T02:00:00.000Z');
    const leap = advanceDueDate(
      localDateKeyToUtc('2028-01-31', 9, 0, 'Asia/Jakarta'),
      'monthly',
      'Asia/Jakarta',
    );
    expect(dateKeyInTimezone(leap, 'Asia/Jakarta')).toBe('2028-02-29');
    const weekly = advanceDueDate(jan31, 'weekly', 'Asia/Jakarta');
    expect(dateKeyInTimezone(weekly, 'Asia/Jakarta')).toBe('2026-02-07');
    const yearly = advanceDueDate(
      localDateKeyToUtc('2028-02-29', 9, 0, 'Asia/Jakarta'),
      'yearly',
      'Asia/Jakarta',
    );
    expect(dateKeyInTimezone(yearly, 'Asia/Jakarta')).toBe('2029-02-28');
  });

  it('balanceTrend dan cashflowBuckets menghasilkan titik sesuai rentang', () => {
    const now = new Date('2026-12-25T10:00:00.000Z');
    const transactions = [
      tx({
        type: 'income',
        categoryId: 'salary',
        amount: 1_000_000,
        occurredAt: '2026-12-20T03:00:00.000Z',
      }),
      tx({
        type: 'expense',
        categoryId: 'food',
        amount: 250_000,
        occurredAt: '2026-12-22T03:00:00.000Z',
      }),
    ];
    const trend = balanceTrend(transactions, 2_000_000, '1M', now, 'Asia/Jakarta');
    expect(trend).toHaveLength(6);
    expect(trend[trend.length - 1].balance).toBe(2_000_000);
    expect(trend[0].balance).toBe(2_000_000 - 750_000);
    const buckets = cashflowBuckets(transactions, '1M', now, 'Asia/Jakarta');
    expect(buckets).toHaveLength(5);
    expect(buckets.reduce((sum, b) => sum + b.income, 0)).toBe(1_000_000);
    expect(buckets.reduce((sum, b) => sum + b.expense, 0)).toBe(250_000);
  });

  it('buildReportPayload dan buildReportCsv menyusun laporan bulanan', () => {
    const start = new Date('2026-12-01T00:00:00.000Z');
    const end = new Date('2026-12-25T10:00:00.000Z');
    const now = end;
    const transactions = [
      tx({
        type: 'income',
        categoryId: 'salary',
        amount: 5_000_000,
        occurredAt: '2026-12-02T03:00:00.000Z',
      }),
      tx({
        categoryId: 'food',
        amount: 300_000,
        occurredAt: '2026-12-03T03:00:00.000Z',
      }),
      tx({
        categoryId: 'transport',
        amount: 100_000,
        occurredAt: '2026-12-04T03:00:00.000Z',
      }),
    ];
    const payload = buildReportPayload(
      transactions,
      1_500_000,
      start,
      end,
      now,
      'Asia/Jakarta',
    );
    expect(payload).toMatchObject({
      totalIncome: 5_000_000,
      totalExpense: 400_000,
      netCashFlow: 4_600_000,
      transactionCount: 3,
    });
    expect(payload.categories.map((c) => c.percentage)).toEqual([75, 25]);
    expect(payload.trend).toHaveLength(4);

    const report: Report = {
      id: 'rpt',
      userId: 'user',
      periodStart: start.toISOString(),
      periodEnd: end.toISOString(),
      label: 'Desember 2026',
      payload,
      generatedAt: now.toISOString(),
    };
    const csv = buildReportCsv(report, 'Asia/Jakarta');
    expect(csv).toContain('Laporan Keuangan Finora,Desember 2026');
    expect(csv).toContain('Total pemasukan,5000000');
    expect(csv).toContain('Food & Beverage,300000,75%');
    expect(csv).toContain('Transport,100000,25%');
  });
});
