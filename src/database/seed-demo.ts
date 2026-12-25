import { randomUUID } from 'node:crypto';
import {
  monthBounds,
  zonedDateTimeToUtc,
  zonedParts,
} from '../common/finance';

type Queryable = {
  query: (
    text: string,
    values?: unknown[],
  ) => Promise<{ rows: Array<Record<string, unknown>> }>;
};

const TIMEZONE = 'Asia/Jakarta';
const DAY_MS = 86_400_000;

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
    return new Date(
      Math.max(monthStart.getTime(), now.getTime() - 60_000),
    );
  }
  return date;
}

/**
 * Mengisi data contoh Finora untuk satu pengguna (dipakai akun demo dan
 * tombol "Atur ulang data contoh" pada pengaturan).
 */
export async function seedDemoDataForUser(
  db: { query: (...args: never[]) => unknown } | object,
  userId: string,
  now: Date = new Date(),
): Promise<void> {
  const q = db as unknown as Queryable;
  const connectedAt = new Date(now.getTime() - 400 * DAY_MS).toISOString();
  const lastSyncedAt = new Date(now.getTime() - 2 * 3_600_000).toISOString();
  const lastSyncedMandiri = new Date(
    now.getTime() - 26 * 3_600_000,
  ).toISOString();

  const bca = { id: randomUUID(), provider: 'bca' };
  const gopay = { id: randomUUID(), provider: 'gopay' };
  const mandiri = { id: randomUUID(), provider: 'mandiri' };
  const accountRows = [
    {
      ...bca,
      ref: '•••• 4821',
      name: 'BCA Tabungan Utama',
      type: 'bank',
      balance: 9_850_000,
      synced: lastSyncedAt,
    },
    {
      ...gopay,
      ref: '•••• 0812',
      name: 'GoPay Harian',
      type: 'ewallet',
      balance: 2_150_000,
      synced: lastSyncedAt,
    },
    {
      ...mandiri,
      ref: '•••• 7730',
      name: 'Mandiri Payroll',
      type: 'bank',
      balance: 750_000,
      synced: lastSyncedMandiri,
    },
  ];
  for (const account of accountRows) {
    await q.query(
      `INSERT INTO financial_accounts
         (id, user_id, provider, provider_ref, display_name, account_type,
          status, balance, currency, last_synced_at, connected_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'connected', $7, 'IDR', $8, $9, $9)`,
      [
        account.id,
        userId,
        account.provider,
        account.ref,
        account.name,
        account.type,
        account.balance,
        account.synced,
        connectedAt,
      ],
    );
  }

  let seq = 0;
  const insertTx = async (
    accountId: string,
    type: 'income' | 'expense',
    categoryId: string,
    description: string,
    amount: number,
    occurred: Date,
  ) => {
    seq += 1;
    const occurredIso = occurred.toISOString();
    await q.query(
      `INSERT INTO transactions
         (id, user_id, account_id, provider_txn_id, type, category_id,
          description, amount, currency, occurred_at, source, edited,
          created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'IDR', $9, 'provider', FALSE, $9, $9)`,
      [
        randomUUID(),
        userId,
        accountId,
        `seed_${accountId}_${seq}`,
        type,
        categoryId,
        description,
        amount,
        occurredIso,
      ],
    );
  };

  const monthTx: Array<[typeof bca, 'income' | 'expense', string, string, number, number, number, number, number]> = [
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
    await insertTx(
      account.id,
      type,
      categoryId,
      description,
      amount,
      monthDate(now, offset, day, hour, minute),
    );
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
    await insertTx(
      account.id,
      type,
      categoryId,
      description,
      amount,
      monthDate(now, 1, day, day < 10 ? 8 : 12, 0),
    );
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
    await insertTx(
      bca.id,
      'income',
      'salary',
      'Gaji bulanan',
      income,
      monthDate(now, offset, 1, 8, 0),
    );
    const food = Math.round((expense * 0.27) / 1000) * 1000;
    const transport = Math.round((expense * 0.22) / 1000) * 1000;
    const shopping = Math.round((expense * 0.24) / 1000) * 1000;
    const others = expense - food - transport - shopping;
    await insertTx(
      bca.id,
      'expense',
      'food',
      'Belanja dapur & makan',
      food,
      monthDate(now, offset, 5, 10, 0),
    );
    await insertTx(
      gopay.id,
      'expense',
      'transport',
      'Transport & mobilitas',
      transport,
      monthDate(now, offset, 9, 8, 0),
    );
    await insertTx(
      bca.id,
      'expense',
      'shopping',
      'Belanja online',
      shopping,
      monthDate(now, offset, 14, 20, 0),
    );
    await insertTx(
      mandiri.id,
      'expense',
      'others',
      'Tagihan & lainnya',
      others,
      monthDate(now, offset, 19, 11, 0),
    );
  }

  for (const account of accountRows) {
    const count = seq; // jumlah longgar; log demo tidak dipakai perhitungan
    const initialStart = new Date(
      new Date(connectedAt).getTime() + 60_000,
    );
    await q.query(
      `INSERT INTO sync_logs
         (id, user_id, account_id, started_at, finished_at, status,
          records_received, records_imported, records_skipped, error_message)
       VALUES ($1, $2, $3, $4, $5, 'success', $6, $6, 0, NULL)`,
      [
        randomUUID(),
        userId,
        account.id,
        initialStart.toISOString(),
        new Date(initialStart.getTime() + 42_000).toISOString(),
        count,
      ],
    );
    const synced = new Date(account.synced);
    await q.query(
      `INSERT INTO sync_logs
         (id, user_id, account_id, started_at, finished_at, status,
          records_received, records_imported, records_skipped, error_message)
       VALUES ($1, $2, $3, $4, $5, 'success', $6, 0, $6, NULL)`,
      [
        randomUUID(),
        userId,
        account.id,
        new Date(synced.getTime() - 25_000).toISOString(),
        synced.toISOString(),
        count,
      ],
    );
  }

  const parts = zonedParts(now, TIMEZONE);
  const currentBounds = monthBounds(parts.year, parts.month - 1, TIMEZONE);
  const prevTotal = parts.year * 12 + (parts.month - 1) - 1;
  const prevBounds = monthBounds(
    Math.floor(prevTotal / 12),
    ((prevTotal % 12) + 12) % 12,
    TIMEZONE,
  );
  const budgetRows: Array<[
    string,
    string | null,
    number,
    { start: Date; end: Date },
    'active' | 'inactive',
  ]> = [
    ['Belanja harian', 'food', 2_500_000, currentBounds, 'active'],
    ['Transportasi', 'transport', 2_000_000, currentBounds, 'active'],
    ['Belanja online', 'shopping', 1_500_000, currentBounds, 'active'],
    ['Anggaran bulanan', null, 6_000_000, currentBounds, 'active'],
    ['Anggaran bulanan', null, 6_500_000, prevBounds, 'inactive'],
    ['Belanja harian', 'food', 2_000_000, prevBounds, 'inactive'],
    ['Belanja online', 'shopping', 2_000_000, prevBounds, 'inactive'],
  ];
  for (const [name, categoryId, limit, bounds, status] of budgetRows) {
    await q.query(
      `INSERT INTO budgets
         (id, user_id, name, category_id, amount_limit, period_start,
          period_end, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
      [
        randomUUID(),
        userId,
        name,
        categoryId,
        limit,
        bounds.start.toISOString(),
        bounds.end.toISOString(),
        status,
        now.toISOString(),
      ],
    );
  }

  const goalRows: Array<[
    string,
    number,
    number,
    string | null,
    string,
    'active' | 'achieved' | 'cancelled',
  ]> = [
    [
      'Dana darurat',
      10_000_000,
      4_200_000,
      new Date(now.getTime() + 180 * DAY_MS).toISOString(),
      'shield',
      'active',
    ],
    [
      'Liburan akhir tahun',
      5_000_000,
      3_100_000,
      new Date(now.getTime() + 150 * DAY_MS).toISOString(),
      'plane',
      'active',
    ],
    [
      'Laptop baru',
      12_000_000,
      2_400_000,
      new Date(now.getTime() + 240 * DAY_MS).toISOString(),
      'laptop',
      'active',
    ],
    ['Dana kesehatan', 2_000_000, 2_000_000, null, 'gift', 'achieved'],
    [
      'Renovasi kamar',
      4_000_000,
      1_000_000,
      new Date(now.getTime() + 120 * DAY_MS).toISOString(),
      'home',
      'cancelled',
    ],
  ];
  for (const [name, target, current, targetDate, icon, status] of goalRows) {
    await q.query(
      `INSERT INTO savings_goals
         (id, user_id, name, target_amount, current_amount, target_date,
          icon, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
      [
        randomUUID(),
        userId,
        name,
        target,
        current,
        targetDate,
        icon,
        status,
        now.toISOString(),
      ],
    );
  }

  const billRows: Array<[
    string,
    number,
    string,
    'weekly' | 'monthly' | 'yearly',
    number,
    string | null,
    boolean,
    'active' | 'inactive' | 'archived',
  ]> = [
    ['Internet rumah', 300_000, 'others', 'monthly', 2, mandiri.id, true, 'active'],
    [
      'Tagihan listrik PLN',
      550_000,
      'others',
      'monthly',
      6,
      mandiri.id,
      true,
      'active',
    ],
    [
      'Langganan streaming',
      79_000,
      'others',
      'monthly',
      13,
      bca.id,
      true,
      'active',
    ],
    [
      'Asuransi kesehatan',
      400_000,
      'others',
      'monthly',
      -1,
      bca.id,
      true,
      'active',
    ],
    ['Iuran kebersihan', 50_000, 'others', 'monthly', 9, null, true, 'inactive'],
    [
      'Majalah digital',
      30_000,
      'others',
      'monthly',
      20,
      bca.id,
      false,
      'archived',
    ],
  ];
  let internetBillId: string | null = null;
  for (const [name, amount, categoryId, frequency, dueInDays, accountId, reminder, status] of billRows) {
    const id = randomUUID();
    if (name === 'Internet rumah') internetBillId = id;
    await q.query(
      `INSERT INTO recurring_bills
         (id, user_id, name, amount, category_id, frequency, next_due_at,
          account_id, reminder_enabled, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)`,
      [
        id,
        userId,
        name,
        amount,
        categoryId,
        frequency,
        localDayAt(now, dueInDays, 9).toISOString(),
        accountId,
        reminder,
        status,
        now.toISOString(),
      ],
    );
  }
  if (internetBillId) {
    const paidAt = monthDate(now, 1, 20, 10, 5);
    await q.query(
      `INSERT INTO bill_payments
         (id, user_id, bill_id, amount, paid_at, transaction_id)
       VALUES ($1, $2, $3, $4, $5, NULL)`,
      [randomUUID(), userId, internetBillId, 300_000, paidAt.toISOString()],
    );
  }
}
