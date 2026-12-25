import type { AccountType, CategoryId, TxType } from '../../common/contracts';

export type ProviderFeedItem = {
  providerTxnId: string;
  type: TxType;
  categoryId: CategoryId;
  description: string;
  amount: number;
  occurredAt: string;
};

export type ProviderFeed = {
  balance: number;
  items: ProviderFeedItem[];
};

type FeedTemplate = {
  type: TxType;
  categoryId: CategoryId;
  description: string;
  amount: number;
  daysBack: number;
};

const DAY_MS = 86_400_000;

/**
 * Provider sandbox deterministik (mode simulasi, bukan integrasi bank nyata).
 * Data yang sama selalu diberikan untuk akun yang sama sehingga sinkronisasi
 * berulang dapat diuji deduplikasinya.
 */
export function simulatedProviderFeed(
  accountId: string,
  accountType: AccountType,
  now: Date = new Date(),
): ProviderFeed {
  const seed = [...accountId].reduce(
    (sum, character) => sum + character.charCodeAt(0),
    0,
  );
  const isBank = accountType === 'bank';
  const templates: FeedTemplate[] = isBank
    ? [
        {
          type: 'income',
          categoryId: 'income_other',
          description: 'Bunga tabungan',
          amount: 14_000 + (seed % 3) * 2_500,
          daysBack: 0,
        },
        {
          type: 'expense',
          categoryId: 'food',
          description: 'Belanja mingguan',
          amount: 285_000 + (seed % 5) * 25_000,
          daysBack: 1,
        },
        {
          type: 'expense',
          categoryId: 'others',
          description: 'Tagihan listrik',
          amount: 215_000 + (seed % 4) * 30_000,
          daysBack: 2,
        },
      ]
    : [
        {
          type: 'income',
          categoryId: 'income_other',
          description: 'Cashback promo',
          amount: 4_500 + (seed % 3) * 1_500,
          daysBack: 0,
        },
        {
          type: 'expense',
          categoryId: 'food',
          description: 'Kopi & camilan',
          amount: 38_000 + (seed % 4) * 6_000,
          daysBack: 0,
        },
        {
          type: 'expense',
          categoryId: 'transport',
          description: 'Ojek online',
          amount: 24_000 + (seed % 3) * 5_000,
          daysBack: 1,
        },
        {
          type: 'expense',
          categoryId: 'shopping',
          description: 'Belanja online',
          amount: 112_000 + (seed % 5) * 18_000,
          daysBack: 2,
        },
      ];

  const items = templates.map((item, index) => ({
    providerTxnId: `sim_${accountId}_${index}`,
    type: item.type,
    categoryId: item.categoryId,
    description: item.description,
    amount: item.amount,
    occurredAt: new Date(
      now.getTime() - item.daysBack * DAY_MS - (index + 1) * 3_600_000,
    ).toISOString(),
  }));
  const balance = isBank
    ? 1_750_000 + (seed % 9) * 250_000
    : 185_000 + (seed % 7) * 75_000;
  return { balance, items };
}
