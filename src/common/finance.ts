import type {
  Account,
  BillFrequency,
  Budget,
  CategoryId,
  Report,
  Transaction,
} from './contracts';

export type RangeKey = '1M' | '3M' | '6M' | '1Y';

export const RANGE_KEYS: RangeKey[] = ['1M', '3M', '6M', '1Y'];
export const RANGE_DAYS: Record<RangeKey, number> = {
  '1M': 30,
  '3M': 90,
  '6M': 180,
  '1Y': 365,
};
export const BUCKET_COUNT: Record<RangeKey, number> = {
  '1M': 5,
  '3M': 3,
  '6M': 6,
  '1Y': 12,
};
export const EXPENSE_CATEGORY_ORDER: CategoryId[] = [
  'food',
  'transport',
  'shopping',
  'others',
];
export const GOAL_ICON_IDS = [
  'shield',
  'plane',
  'home',
  'car',
  'laptop',
  'education',
  'gift',
] as const;
export const EXPENSE_CATEGORY_IDS: CategoryId[] = [
  'food',
  'transport',
  'shopping',
  'others',
];
export const ALL_CATEGORY_IDS: CategoryId[] = [
  'food',
  'transport',
  'shopping',
  'others',
  'salary',
  'freelance',
  'income_other',
  'transfer',
];

const DAY_MS = 86_400_000;

export type TrendPoint = { label: string; date: string; balance: number };
export type CategoryBreakdownItem = {
  categoryId: CategoryId;
  amount: number;
  percentage: number;
};
export type Totals = { income: number; expense: number; net: number; count: number };
export type FlowBucket = {
  start: Date;
  end: Date;
  label: string;
  income: number;
  expense: number;
};

type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

export function zonedParts(date: Date, timezone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const values: Record<string, number> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour === 24 ? 0 : values.hour,
    minute: values.minute,
    second: values.second,
  };
}

/** Konversi komponen tanggal lokal zona waktu pengguna menjadi instant UTC. */
export function zonedDateTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  millisecond: number,
  timezone: string,
): Date {
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
  let guess = new Date(targetUtc);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = zonedParts(guess, timezone);
    const asUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
      guess.getUTCMilliseconds(),
    );
    const diff = targetUtc - asUtc;
    if (diff === 0) break;
    guess = new Date(guess.getTime() + diff);
  }
  return guess;
}

export function monthBounds(
  year: number,
  monthIndex: number,
  timezone: string,
): { start: Date; end: Date } {
  const start = zonedDateTimeToUtc(
    year,
    monthIndex + 1,
    1,
    0,
    0,
    0,
    0,
    timezone,
  );
  const nextStart = zonedDateTimeToUtc(
    year,
    monthIndex + 2,
    1,
    0,
    0,
    0,
    0,
    timezone,
  );
  return { start, end: new Date(nextStart.getTime() - 1) };
}

export function monthKeyInTimezone(
  input: Date | string,
  timezone: string,
): string {
  const parts = zonedParts(
    input instanceof Date ? input : new Date(input),
    timezone,
  );
  return `${parts.year}-${String(parts.month).padStart(2, '0')}`;
}

export function dateKeyInTimezone(
  input: Date | string,
  timezone: string,
): string {
  const parts = zonedParts(
    input instanceof Date ? input : new Date(input),
    timezone,
  );
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

export function parseMonthKey(
  month: string,
): { year: number; monthIndex: number } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return null;
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  if (monthNumber < 1 || monthNumber > 12) return null;
  return { year, monthIndex: monthNumber - 1 };
}

export function monthPeriod(
  now: Date,
  year: number,
  monthIndex: number,
  timezone: string,
): { start: Date; end: Date; label: string } {
  const bounds = monthBounds(year, monthIndex, timezone);
  const key = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
  const isCurrent = key === monthKeyInTimezone(now, timezone);
  return {
    start: bounds.start,
    end: isCurrent ? now : bounds.end,
    label: formatMonthYear(bounds.start, timezone),
  };
}

export function currentMonthWindow(
  now: Date,
  timezone: string,
): {
  start: Date;
  end: Date;
  prevStart: Date;
  prevEnd: Date;
  year: number;
  monthIndex: number;
} {
  const parts = zonedParts(now, timezone);
  const start = zonedDateTimeToUtc(
    parts.year,
    parts.month,
    1,
    0,
    0,
    0,
    0,
    timezone,
  );
  const prevYear = parts.month === 1 ? parts.year - 1 : parts.year;
  const prevMonth = parts.month === 1 ? 12 : parts.month - 1;
  const prevStart = zonedDateTimeToUtc(
    prevYear,
    prevMonth,
    1,
    0,
    0,
    0,
    0,
    timezone,
  );
  return {
    start,
    end: now,
    prevStart,
    prevEnd: start,
    year: parts.year,
    monthIndex: parts.month - 1,
  };
}

export function startOfLocalDay(
  input: Date | string,
  timezone: string,
): Date {
  const parts = zonedParts(
    input instanceof Date ? input : new Date(input),
    timezone,
  );
  return zonedDateTimeToUtc(
    parts.year,
    parts.month,
    parts.day,
    0,
    0,
    0,
    0,
    timezone,
  );
}

export function localDateKeyToUtc(
  dateKey: string,
  hour: number,
  minute: number,
  timezone: string,
): Date {
  const [year, month, day] = dateKey.split('-').map(Number);
  return zonedDateTimeToUtc(
    year,
    month,
    day,
    hour,
    minute,
    0,
    0,
    timezone,
  );
}

export function localWeekday(input: Date, timezone: string): number {
  const parts = zonedParts(input, timezone);
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

export function advanceDueDate(
  input: Date | string,
  frequency: BillFrequency,
  timezone: string,
): Date {
  const date = input instanceof Date ? input : new Date(input);
  if (frequency === 'weekly') {
    return new Date(date.getTime() + 7 * DAY_MS);
  }
  const parts = zonedParts(date, timezone);
  const months = frequency === 'monthly' ? 1 : 12;
  const totalMonths = parts.year * 12 + (parts.month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const lastDay = new Date(
    Date.UTC(targetYear, targetMonth, 0),
  ).getUTCDate();
  const day = Math.min(parts.day, lastDay);
  return zonedDateTimeToUtc(
    targetYear,
    targetMonth,
    day,
    parts.hour,
    parts.minute,
    parts.second,
    date.getUTCMilliseconds(),
    timezone,
  );
}

export function formatIDR(value: number): string {
  const sign = value < 0 ? '-' : '';
  return `${sign}Rp${new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 0,
  }).format(Math.abs(value))}`;
}

export function formatSignedIDR(value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}Rp${new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 0,
  }).format(Math.abs(value))}`;
}

export function formatPercent(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return `${rounded.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`;
}

export function formatDateLong(input: Date | string, timezone: string): string {
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: timezone,
  }).format(input instanceof Date ? input : new Date(input));
}

export function formatDateShort(input: Date | string, timezone: string): string {
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: timezone,
  }).format(input instanceof Date ? input : new Date(input));
}

export function formatShortDay(input: Date | string, timezone: string): string {
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    timeZone: timezone,
  }).format(input instanceof Date ? input : new Date(input));
}

export function formatMonthYear(input: Date | string, timezone: string): string {
  return new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
    timeZone: timezone,
  }).format(input instanceof Date ? input : new Date(input));
}

export function formatMonthShort(
  input: Date | string,
  timezone: string,
): string {
  return new Intl.DateTimeFormat('id-ID', {
    month: 'short',
    timeZone: timezone,
  }).format(input instanceof Date ? input : new Date(input));
}

export function formatTime(input: Date | string, timezone: string): string {
  return new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone,
  }).format(input instanceof Date ? input : new Date(input));
}

export function formatDateTime(input: Date | string, timezone: string): string {
  return `${formatDateShort(input, timezone)} · ${formatTime(input, timezone)}`;
}

function inWindow(
  iso: string,
  start: Date,
  end: Date,
  endExclusive: boolean,
): boolean {
  const ms = new Date(iso).getTime();
  return (
    ms >= start.getTime() && (endExclusive ? ms < end.getTime() : ms <= end.getTime())
  );
}

export function totalsInRange(
  transactions: Transaction[],
  start: Date,
  end: Date,
  endExclusive = false,
): Totals {
  let income = 0;
  let expense = 0;
  let count = 0;
  for (const tx of transactions) {
    if (!inWindow(tx.occurredAt, start, end, endExclusive)) continue;
    count += 1;
    if (tx.type === 'income') income += tx.amount;
    else if (tx.type === 'expense') expense += tx.amount;
  }
  return { income, expense, net: income - expense, count };
}

/** Bulatkan persentase ke bilangan bulat dengan metode sisa terbesar agar total 100. */
export function percentagesFor(amounts: number[]): number[] {
  const total = amounts.reduce((sum, amount) => sum + amount, 0);
  if (total <= 0) return amounts.map(() => 0);
  const exact = amounts.map((amount) => (amount / total) * 100);
  const floors = exact.map(Math.floor);
  let remaining = 100 - floors.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, fraction: value - floors[index] }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  const result = [...floors];
  let cursor = 0;
  while (remaining > 0) {
    result[order[cursor % order.length].index] += 1;
    cursor += 1;
    remaining -= 1;
  }
  return result;
}

export function expenseBreakdown(
  transactions: Transaction[],
  start: Date,
  end: Date,
  endExclusive = false,
): CategoryBreakdownItem[] {
  const sums = new Map<CategoryId, number>();
  for (const tx of transactions) {
    if (tx.type !== 'expense') continue;
    if (!inWindow(tx.occurredAt, start, end, endExclusive)) continue;
    sums.set(tx.categoryId, (sums.get(tx.categoryId) ?? 0) + tx.amount);
  }
  const active = EXPENSE_CATEGORY_ORDER.map((categoryId) => ({
    categoryId,
    amount: sums.get(categoryId) ?? 0,
  }));
  const extraIds = [...sums.keys()]
    .filter((categoryId) => !EXPENSE_CATEGORY_ORDER.includes(categoryId as CategoryId))
    .sort();
  for (const categoryId of extraIds) {
    active.push({ categoryId: categoryId as CategoryId, amount: sums.get(categoryId) ?? 0 });
  }
  const nonEmpty = active.filter((item) => item.amount > 0);
  const percentages = percentagesFor(nonEmpty.map((item) => item.amount));
  return nonEmpty.map((item, index) => ({
    ...item,
    percentage: percentages[index],
  }));
}

export type PeriodWindow = {
  range: RangeKey;
  start: Date;
  end: Date;
  prevStart: Date;
  prevEnd: Date;
};

export function rangeWindow(
  range: RangeKey,
  now: Date = new Date(),
): PeriodWindow {
  const end = new Date(now);
  const duration = RANGE_DAYS[range] * DAY_MS;
  const start = new Date(end.getTime() - duration);
  return {
    range,
    start,
    end,
    prevStart: new Date(start.getTime() - duration),
    prevEnd: start,
  };
}

export function percentChange(
  current: number,
  previous: number,
): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / previous) * 100;
}

function bucketRange(
  index: number,
  count: number,
  start: Date,
  end: Date,
): { start: Date; end: Date } {
  const span = end.getTime() - start.getTime();
  return {
    start: new Date(start.getTime() + (span * index) / count),
    end: new Date(
      index === count - 1
        ? end.getTime()
        : start.getTime() + (span * (index + 1)) / count,
    ),
  };
}

function shortBucketLabel(
  date: Date,
  range: RangeKey,
  timezone: string,
): string {
  return range === '1M'
    ? formatShortDay(date, timezone)
    : formatMonthShort(date, timezone);
}

export function cashflowBuckets(
  transactions: Transaction[],
  range: RangeKey,
  now: Date,
  timezone: string,
): FlowBucket[] {
  const { start, end } = rangeWindow(range, now);
  const count = BUCKET_COUNT[range];
  const span = end.getTime() - start.getTime();
  const buckets: FlowBucket[] = [];
  for (let index = 0; index < count; index += 1) {
    const bounds = bucketRange(index, count, start, end);
    buckets.push({
      ...bounds,
      label: shortBucketLabel(bounds.start, range, timezone),
      income: 0,
      expense: 0,
    });
  }
  for (const tx of transactions) {
    const ms = new Date(tx.occurredAt).getTime();
    if (ms < start.getTime() || ms > end.getTime()) continue;
    if (tx.type === 'transfer') continue;
    let index = Math.floor(((ms - start.getTime()) / span) * count);
    if (index >= count) index = count - 1;
    if (index < 0) index = 0;
    if (tx.type === 'income') buckets[index].income += tx.amount;
    else buckets[index].expense += tx.amount;
  }
  return buckets;
}

export function balanceTrend(
  transactions: Transaction[],
  totalBalance: number,
  range: RangeKey,
  now: Date,
  timezone: string,
): TrendPoint[] {
  const { start, end } = rangeWindow(range, now);
  const bucketCount = BUCKET_COUNT[range];
  const pointCount = bucketCount + 1;
  const span = end.getTime() - start.getTime();
  const endMs = end.getTime();
  const flows = transactions
    .map((tx) => ({
      ms: new Date(tx.occurredAt).getTime(),
      net:
        tx.type === 'income'
          ? tx.amount
          : tx.type === 'expense'
            ? -tx.amount
            : 0,
    }))
    .filter((item) => item.ms <= endMs && item.net !== 0);
  const points: TrendPoint[] = [];
  for (let index = 0; index < pointCount; index += 1) {
    const time = start.getTime() + (span * index) / bucketCount;
    const after = flows
      .filter((item) => item.ms > time)
      .reduce((sum, item) => sum + item.net, 0);
    const date = new Date(time);
    points.push({
      label: shortBucketLabel(date, range, timezone),
      date: date.toISOString(),
      balance: Math.round(totalBalance - after),
    });
  }
  return points;
}

export function sumConnectedBalance(accounts: Account[]): number {
  return accounts.reduce(
    (sum, account) =>
      account.status === 'connected' && account.balance !== null
        ? sum + account.balance
        : sum,
    0,
  );
}

export function budgetUsage(
  budget: Pick<
    Budget,
    'categoryId' | 'amountLimit' | 'periodStart' | 'periodEnd'
  >,
  transactions: Transaction[],
): { spent: number; remaining: number; percent: number } {
  const start = new Date(budget.periodStart);
  const end = new Date(budget.periodEnd);
  let spent = 0;
  for (const tx of transactions) {
    if (tx.type !== 'expense') continue;
    if (!inWindow(tx.occurredAt, start, end, false)) continue;
    if (budget.categoryId && tx.categoryId !== budget.categoryId) continue;
    spent += tx.amount;
  }
  const percent =
    budget.amountLimit > 0 ? (spent / budget.amountLimit) * 100 : 0;
  return { spent, remaining: budget.amountLimit - spent, percent };
}

export function buildReportPayload(
  transactions: Transaction[],
  totalBalance: number,
  periodStart: Date,
  periodEnd: Date,
  now: Date,
  timezone: string,
): Report['payload'] {
  const totals = totalsInRange(transactions, periodStart, periodEnd);
  const categories = expenseBreakdown(transactions, periodStart, periodEnd);
  const span = Math.max(1, periodEnd.getTime() - periodStart.getTime());
  const flows = transactions
    .map((tx) => ({
      ms: new Date(tx.occurredAt).getTime(),
      net:
        tx.type === 'income'
          ? tx.amount
          : tx.type === 'expense'
            ? -tx.amount
            : 0,
    }))
    .filter((item) => item.ms <= now.getTime() && item.net !== 0);
  const trend: TrendPoint[] = [];
  for (let index = 1; index <= 4; index += 1) {
    const time = periodStart.getTime() + (span * index) / 4;
    const after = flows
      .filter((item) => item.ms > time)
      .reduce((sum, item) => sum + item.net, 0);
    const date = new Date(Math.min(time, periodEnd.getTime()));
    trend.push({
      label: formatShortDay(date, timezone),
      date: date.toISOString(),
      balance: Math.round(totalBalance - after),
    });
  }
  return {
    totalIncome: totals.income,
    totalExpense: totals.expense,
    netCashFlow: totals.net,
    transactionCount: totals.count,
    categories,
    trend,
  };
}

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const CSV_CATEGORY_LABELS: Record<string, string> = {
  food: 'Food & Beverage',
  transport: 'Transport',
  shopping: 'Shopping',
  others: 'Others',
  salary: 'Gaji',
  freelance: 'Freelance',
  income_other: 'Pemasukan lain',
  transfer: 'Transfer internal',
};

export function buildReportCsv(
  report: Report,
  timezone: string,
  categoryLabels: Record<string, string> = {},
): string {
  const rows: Array<Array<string | number>> = [
    ['Laporan Keuangan Finora', report.label],
    [
      'Periode',
      `${formatDateLong(report.periodStart, timezone)} - ${formatDateLong(report.periodEnd, timezone)}`,
    ],
    ['Dibuat', formatDateTime(report.generatedAt, timezone)],
    [],
    ['Ringkasan'],
    ['Metrik', 'Nilai'],
    ['Total pemasukan', report.payload.totalIncome],
    ['Total pengeluaran', report.payload.totalExpense],
    ['Arus kas bersih', report.payload.netCashFlow],
    ['Jumlah transaksi', report.payload.transactionCount],
    [],
    ['Kategori pengeluaran'],
    ['Kategori', 'Nominal', 'Persentase'],
    ...report.payload.categories.map((item) => [
      categoryLabels[item.categoryId] ??
        CSV_CATEGORY_LABELS[item.categoryId] ??
        item.categoryId,
      item.amount,
      `${item.percentage}%`,
    ]),
    [],
    ['Tren saldo'],
    ['Tanggal', 'Saldo'],
    ...report.payload.trend.map((point) => [
      formatDateShort(point.date, timezone),
      point.balance,
    ]),
  ];
  return rows.map((row) => row.map(csvCell).join(',')).join('\n');
}

export type RangeSummary = {
  range: RangeKey;
  period: PeriodWindow;
  totals: Totals;
  previousTotals: Totals;
  incomeChange: number | null;
  expenseChange: number | null;
  netDiff: number;
};

export function rangeSummary(
  transactions: Transaction[],
  range: RangeKey,
  now: Date,
): RangeSummary {
  const period = rangeWindow(range, now);
  const totals = totalsInRange(transactions, period.start, period.end);
  const previousTotals = totalsInRange(
    transactions,
    period.prevStart,
    period.prevEnd,
    true,
  );
  return {
    range,
    period,
    totals,
    previousTotals,
    incomeChange: percentChange(totals.income, previousTotals.income),
    expenseChange: percentChange(totals.expense, previousTotals.expense),
    netDiff: totals.net - previousTotals.net,
  };
}
