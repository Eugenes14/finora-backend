import { Prisma, PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import {
  monthBounds,
  zonedDateTimeToUtc,
  zonedParts,
} from '../common/finance';

export type PrismaDb = PrismaClient | Prisma.TransactionClient;

const TIMEZONE = 'Asia/Jakarta';
const DAY_MS = 86_400_000;

type SystemCategorySeed = {
  id: string;
  name: string;
  type: 'income' | 'expense' | 'transfer';
  color: string;
  softColor: string;
  sortOrder: number;
};

export const SYSTEM_CATEGORIES: SystemCategorySeed[] = [
  { id: 'food', name: 'Food & Beverage', type: 'expense', color: '#e57852', softColor: '#fbebe4', sortOrder: 1 },
  { id: 'transport', name: 'Transport', type: 'expense', color: '#2f6b4a', softColor: '#e7f1e9', sortOrder: 2 },
  { id: 'shopping', name: 'Shopping', type: 'expense', color: '#c9a24b', softColor: '#f7efd9', sortOrder: 3 },
  { id: 'others', name: 'Others', type: 'expense', color: '#7b93a0', softColor: '#edf2f4', sortOrder: 4 },
  { id: 'salary', name: 'Gaji', type: 'income', color: '#2f6b4a', softColor: '#e7f1e9', sortOrder: 5 },
  { id: 'freelance', name: 'Freelance', type: 'income', color: '#63836f', softColor: '#e9f0e4', sortOrder: 6 },
  { id: 'income_other', name: 'Pemasukan lain', type: 'income', color: '#7b93a0', softColor: '#edf2f4', sortOrder: 7 },
  { id: 'transfer', name: 'Transfer internal', type: 'transfer', color: '#7b93a0', softColor: '#edf2f4', sortOrder: 8 },
];

export async function seedSystemCategories(db: PrismaDb): Promise<void> {
  for (const category of SYSTEM_CATEGORIES) {
    await db.category.upsert({
      where: { id: category.id },
      create: {
        id: category.id,
        userId: null,
        name: category.name,
        type: category.type,
        color: category.color,
        softColor: category.softColor,
        isSystem: true,
        sortOrder: category.sortOrder,
      },
      update: {
        userId: null,
        name: category.name,
        type: category.type,
        color: category.color,
        softColor: category.softColor,
        isSystem: true,
        sortOrder: category.sortOrder,
      },
    });
  }
}

function localDayAt(
  now: Date,
  offsetDays: number,
  hour: number,
  minute = 0,
): Date {
  const parts = zonedParts(now, TIMEZONE);
  const base = new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day + offsetDays),
  );
  return zonedDateTimeToUtc(
    base.getUTCFullYear(),
    base.getUTCMonth() + 1,
    base.getUTCDate(),
    hour,
    minute,
    0,
    0,
    TIMEZONE,
  );
}

function monthDate(
  now: Date,
  offsetMonths: number,
  day: number,
  hour: number,
  minute: number,
): Date {
  const parts = zonedParts(now, TIMEZONE);
  const total = parts.year * 12 + (parts.month - 1) - offsetMonths;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const date = zonedDateTimeToUtc(
    year,
    month,
    Math.min(day, lastDay),
    hour,
    minute,
    0,
    0,
    TIMEZONE,
  );
  if (offsetMonths === 0 && date.getTime() > now.getTime() - 60_000) {
    const monthStart = zonedDateTimeToUtc(
      parts.year,
      parts.month,
      1,
      0,
      0,
      0,
      0,
      TIMEZONE,
    );
    return new Date(Math.max(monthStart.getTime(), now.getTime() - 60_000));
  }
  return date;
}

/**
 * Mengisi data contoh Finora untuk satu pengguna menggunakan Prisma Client
 * (dipakai seeder `prisma/seed.ts` dan endpoint reset demo).
 */
export async function seedDemoDataForUser(
  db: PrismaDb,
  userId: string,
  now: Date = new Date(),
): Promise<void> {
  const existing = await db.financialAccount.count({ where: { userId } });
  if (existing > 0) return;

  const connectedAt = new Date(now.getTime() - 400 * DAY_MS);
  const lastSyncedAt = new Date(now.getTime() - 2 * 3_600_000);
  const lastSyncedMandiri = new Date(now.getTime() - 26 * 3_600_000);

  const bca = { id: randomUUID(), provider: 'bca' };
  const gopay = { id: randomUUID(), provider: 'gopay' };
  const mandiri = { id: randomUUID(), provider: 'mandiri' };

  const accounts = [
    { ...bca, ref: '•••• 4821', name: 'BCA Tabungan Utama', type: 'bank', balance: 9_850_000n, synced: lastSyncedAt },
    { ...gopay, ref: '•••• 0812', name: 'GoPay Harian', type: 'ewallet', balance: 2_150_000n, synced: lastSyncedAt },
    { ...mandiri, ref: '•••• 7730', name: 'Mandiri Payroll', type: 'bank', balance: 750_000n, synced: lastSyncedMandiri },
  ];
  await db.financialAccount.createMany({
    data: accounts.map((account) => ({
      id: account.id,
      userId,
      provider: account.provider,
      providerRef: account.ref,
      displayName: account.name,
      accountType: account.type,
      status: 'connected',
      balance: account.balance,
      currency: 'IDR',
      lastSyncedAt: account.synced,
      connectedAt,
      updatedAt: connectedAt,
    })),
  });

  let seq = 0;
  const transactions: Prisma.TransactionCreateManyInput[] = [];
  const insertTx = (
    accountId: string,
    type: 'income' | 'expense',
    categoryId: string,
    description: string,
    amount: number,
    occurred: Date,
  ) => {
    seq += 1;
    transactions.push({
      id: randomUUID(),
      userId,
      accountId,
      providerTxnId: `seed_${accountId}_${seq}`,
      type,
      categoryId,
      description,
      amount: BigInt(amount),
      currency: 'IDR',
      occurredAt: occurred,
      source: 'provider',
      edited: false,
      createdAt: occurred,
      updatedAt: occurred,
    });
  };

  const monthTx: Array<
    [typeof bca, 'income' | 'expense', string, string, number, number, number, number, number]
  > = [
    [bca, 'income', 'salary', 'Gaji bulanan', 8_500_000, 0, 1, 8, 0],
    [gopay, 'expense', 'transport', 'Tiket KRL bulanan', 350_000, 0, 2, 7, 30],
    [bca, 'expense', 'food', 'Superindo', 685_000, 0, 3, 18, 15],
    [bca, 'expense', 'shopping', 'Tokopedia', 450_000, 0, 4, 20, 10],
    [gopay, 'expense', 'food', 'Kopi Kenangan', 48_000, 0, 5, 9, 40],
    [gopay, 'expense', 'transport', 'GoPay Transport', 35_000, 0, 6, 8, 20],
    [mandiri, 'expense', 'others', 'Tagihan listrik PLN', 550_000, 0, 7, 11, 0],
    [gopay, 'expense', 'food', 'Makan siang tim', 267_000, 0, 8, 12, 30],
    [bca, 'expense', 'transport', 'Bensin Pertamina', 565_000, 0, 9, 16, 45],
    [bca, 'expense', 'others', 'Asuransi kesehatan', 400_000, 0, 10, 10, 15],
    [bca, 'expense', 'shopping', 'Uniqlo', 400_000, 0, 11, 15, 20],
    [gopay, 'expense', 'food', 'GoFood akhir pekan', 500_000, 0, 12, 19, 10],
    [bca, 'expense', 'transport', 'Tol & parkir', 300_000, 0, 13, 8, 50],
    [mandiri, 'expense', 'others', 'Internet rumah', 300_000, 0, 14, 9, 5],
    [bca, 'expense', 'food', 'Katering kantor', 500_000, 0, 15, 12, 0],
    [gopay, 'expense', 'shopping', 'Shopee', 400_000, 0, 16, 21, 15],
    [bca, 'expense', 'transport', 'Taksi bandara', 500_000, 0, 18, 6, 45],
  ];
  for (const [account, type, categoryId, description, amount, offset, day, hour, minute] of monthTx) {
    insertTx(account.id, type, categoryId, description, amount, monthDate(now, offset, day, hour, minute));
  }

  const prevTx: Array<[typeof bca, 'income' | 'expense', string, string, number, number]> = [
    [bca, 'income', 'salary', 'Gaji bulanan', 7_850_000, 1],
    [gopay, 'expense', 'transport', 'Tiket KRL bulanan', 350_000, 2],
    [bca, 'expense', 'food', 'Superindo', 1_250_000, 3],
    [bca, 'expense', 'shopping', 'Tokopedia', 950_000, 4],
    [mandiri, 'expense', 'others', 'Tagihan listrik & internet', 785_000, 7],
    [bca, 'expense', 'transport', 'Bensin & tol', 1_050_000, 9],
    [bca, 'expense', 'others', 'Asuransi kesehatan', 1_000_000, 10],
    [gopay, 'expense', 'food', 'GoFood bulanan', 350_000, 12],
    [gopay, 'expense', 'shopping', 'Shopee', 850_000, 16],
  ];
  for (const [account, type, categoryId, description, amount, day] of prevTx) {
    insertTx(account.id, type, categoryId, description, amount, monthDate(now, 1, day, day < 10 ? 8 : 12, 0));
  }

  const history: Array<[number, number, number]> = [
    [2, 7_400_000, 7_050_000],
    [3, 8_100_000, 7_300_000],
    [4, 7_600_000, 7_450_000],
    [5, 7_500_000, 7_200_000],
    [6, 7_900_000, 7_650_000],
    [7, 7_450_000, 7_500_000],
    [8, 7_700_000, 7_100_000],
    [9, 7_350_000, 7_150_000],
    [10, 7_800_000, 7_400_000],
    [11, 7_550_000, 7_250_000],
  ];
  for (const [offset, income, expense] of history) {
    insertTx(bca.id, 'income', 'salary', 'Gaji bulanan', income, monthDate(now, offset, 1, 8, 0));
    const food = Math.round((expense * 0.27) / 1000) * 1000;
    const transport = Math.round((expense * 0.22) / 1000) * 1000;
    const shopping = Math.round((expense * 0.24) / 1000) * 1000;
    const others = expense - food - transport - shopping;
    insertTx(bca.id, 'expense', 'food', 'Belanja dapur & makan', food, monthDate(now, offset, 5, 10, 0));
    insertTx(gopay.id, 'expense', 'transport', 'Transport & mobilitas', transport, monthDate(now, offset, 9, 8, 0));
    insertTx(bca.id, 'expense', 'shopping', 'Belanja online', shopping, monthDate(now, offset, 14, 20, 0));
    insertTx(mandiri.id, 'expense', 'others', 'Tagihan & lainnya', others, monthDate(now, offset, 19, 11, 0));
  }
  await db.transaction.createMany({ data: transactions });

  const syncLogs: Prisma.SyncLogCreateManyInput[] = [];
  for (const account of accounts) {
    const initialStart = new Date(connectedAt.getTime() + 60_000);
    syncLogs.push({
      id: randomUUID(),
      userId,
      accountId: account.id,
      startedAt: initialStart,
      finishedAt: new Date(initialStart.getTime() + 42_000),
      status: 'success',
      recordsReceived: seq,
      recordsImported: seq,
      recordsSkipped: 0,
      errorMessage: null,
    });
    syncLogs.push({
      id: randomUUID(),
      userId,
      accountId: account.id,
      startedAt: new Date(account.synced.getTime() - 25_000),
      finishedAt: account.synced,
      status: 'success',
      recordsReceived: seq,
      recordsImported: 0,
      recordsSkipped: seq,
      errorMessage: null,
    });
  }
  await db.syncLog.createMany({ data: syncLogs });

  const parts = zonedParts(now, TIMEZONE);
  const currentBounds = monthBounds(parts.year, parts.month - 1, TIMEZONE);
  const prevTotal = parts.year * 12 + (parts.month - 1) - 1;
  const prevBounds = monthBounds(
    Math.floor(prevTotal / 12),
    ((prevTotal % 12) + 12) % 12,
    TIMEZONE,
  );
  const budgetRows: Array<[string, string | null, number, { start: Date; end: Date }, 'active' | 'inactive']> = [
    ['Belanja harian', 'food', 2_500_000, currentBounds, 'active'],
    ['Transportasi', 'transport', 2_000_000, currentBounds, 'active'],
    ['Belanja online', 'shopping', 1_500_000, currentBounds, 'active'],
    ['Anggaran bulanan', null, 6_000_000, currentBounds, 'active'],
    ['Anggaran bulanan', null, 6_500_000, prevBounds, 'inactive'],
    ['Belanja harian', 'food', 2_000_000, prevBounds, 'inactive'],
    ['Belanja online', 'shopping', 2_000_000, prevBounds, 'inactive'],
  ];
  await db.budget.createMany({
    data: budgetRows.map(([name, categoryId, limit, bounds, status]) => ({
      id: randomUUID(),
      userId,
      name,
      categoryId,
      amountLimit: BigInt(limit),
      periodStart: bounds.start,
      periodEnd: bounds.end,
      status,
      createdAt: now,
      updatedAt: now,
    })),
  });

  const goalRows: Array<[string, number, number, string | null, string, 'active' | 'achieved' | 'cancelled']> = [
    ['Dana darurat', 10_000_000, 4_200_000, new Date(now.getTime() + 180 * DAY_MS).toISOString(), 'shield', 'active'],
    ['Liburan akhir tahun', 5_000_000, 3_100_000, new Date(now.getTime() + 150 * DAY_MS).toISOString(), 'plane', 'active'],
    ['Laptop baru', 12_000_000, 2_400_000, new Date(now.getTime() + 240 * DAY_MS).toISOString(), 'laptop', 'active'],
    ['Dana kesehatan', 2_000_000, 2_000_000, null, 'gift', 'achieved'],
    ['Renovasi kamar', 4_000_000, 1_000_000, new Date(now.getTime() + 120 * DAY_MS).toISOString(), 'home', 'cancelled'],
  ];
  await db.savingsGoal.createMany({
    data: goalRows.map(([name, target, current, targetDate, icon, status]) => ({
      id: randomUUID(),
      userId,
      name,
      targetAmount: BigInt(target),
      currentAmount: BigInt(current),
      targetDate: targetDate ? new Date(targetDate) : null,
      icon,
      status,
      createdAt: now,
      updatedAt: now,
    })),
  });

  const billRows: Array<[string, number, string, 'weekly' | 'monthly' | 'yearly', number, string | null, boolean, 'active' | 'inactive' | 'archived']> = [
    ['Internet rumah', 300_000, 'others', 'monthly', 2, mandiri.id, true, 'active'],
    ['Tagihan listrik PLN', 550_000, 'others', 'monthly', 6, mandiri.id, true, 'active'],
    ['Langganan streaming', 79_000, 'others', 'monthly', 13, bca.id, true, 'active'],
    ['Asuransi kesehatan', 400_000, 'others', 'monthly', -1, bca.id, true, 'active'],
    ['Iuran kebersihan', 50_000, 'others', 'monthly', 9, null, true, 'inactive'],
    ['Majalah digital', 30_000, 'others', 'monthly', 20, bca.id, false, 'archived'],
  ];
  let internetBillId: string | null = null;
  const bills: Prisma.RecurringBillCreateManyInput[] = billRows.map(
    ([name, amount, categoryId, frequency, dueInDays, accountId, reminder, status]) => {
      const id = randomUUID();
      if (name === 'Internet rumah') internetBillId = id;
      return {
        id,
        userId,
        name,
        amount: BigInt(amount),
        categoryId,
        frequency,
        nextDueAt: localDayAt(now, dueInDays, 9),
        accountId,
        reminderEnabled: reminder,
        status,
        createdAt: now,
        updatedAt: now,
      };
    },
  );
  await db.recurringBill.createMany({ data: bills });
  if (internetBillId) {
    await db.billPayment.create({
      data: {
        id: randomUUID(),
        userId,
        billId: internetBillId,
        amount: BigInt(300_000),
        paidAt: monthDate(now, 1, 20, 10, 5),
        transactionId: null,
      },
    });
  }
}

export async function seedDemoUser(
  db: PrismaDb,
  now: Date = new Date(),
): Promise<boolean> {
  const email = 'dev@developer.com';
  const existing = await db.user.findUnique({
    where: { email },
    select: { id: true },
  });
  if (existing) return false;
  const userId = randomUUID();
  const passwordHash = await bcrypt.hash('developer', 12);
  await db.user.create({
    data: {
      id: userId,
      displayName: 'Developer',
      email,
      passwordHash,
      emailVerifiedAt: now,
    },
  });
  await db.userPreference.create({ data: { userId } });
  await db.auditLog.create({
    data: {
      id: randomUUID(),
      userId,
      action: 'auth.registered',
      details: {},
    },
  });
  await seedDemoDataForUser(db, userId, now);
  return true;
}
