import { simulatedProviderFeed } from './simulated-provider';

describe('simulatedProviderFeed', () => {
  const now = new Date('2026-12-25T10:00:00.000Z');
  const accountId = '11111111-1111-4111-8111-111111111111';

  it('deterministik untuk akun, tipe, dan waktu yang sama', () => {
    const first = simulatedProviderFeed(accountId, 'bank', now);
    const second = simulatedProviderFeed(accountId, 'bank', now);
    expect(second).toEqual(first);
  });

  it('bank menghasilkan 3 transaksi dan saldo dalam rentang yang diharapkan', () => {
    const feed = simulatedProviderFeed(accountId, 'bank', now);
    expect(feed.items).toHaveLength(3);
    expect(feed.balance).toBeGreaterThanOrEqual(1_750_000);
    expect(feed.balance).toBeLessThanOrEqual(3_750_000);
    expect(feed.items.map((item) => item.type)).toEqual([
      'income',
      'expense',
      'expense',
    ]);
    expect(new Set(feed.items.map((item) => item.providerTxnId)).size).toBe(3);
    for (const item of feed.items) {
      expect(item.amount).toBeGreaterThan(0);
      expect(Number.isInteger(item.amount)).toBe(true);
      expect(Date.parse(item.occurredAt)).toBeLessThan(now.getTime());
      expect(item.providerTxnId).toBe(`sim_${accountId}_${feed.items.indexOf(item)}`);
    }
  });

  it('e-wallet menghasilkan 4 transaksi dengan kategori berbeda', () => {
    const feed = simulatedProviderFeed(accountId, 'ewallet', now);
    expect(feed.items).toHaveLength(4);
    expect(feed.balance).toBeGreaterThanOrEqual(185_000);
    expect(feed.balance).toBeLessThanOrEqual(635_000);
    expect(new Set(feed.items.map((item) => item.categoryId))).toEqual(
      new Set(['income_other', 'food', 'transport', 'shopping']),
    );
  });
});
