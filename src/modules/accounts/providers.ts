import type { AccountType, ProviderId } from '../../common/contracts';

export type ProviderMeta = {
  id: ProviderId;
  name: string;
  type: AccountType;
  mark: string;
  color: string;
  soft: string;
};

export const PROVIDER_LIST: ProviderMeta[] = [
  { id: 'bca', name: 'BCA', type: 'bank', mark: 'BCA', color: '#1d5b93', soft: '#e8f0f7' },
  { id: 'mandiri', name: 'Mandiri', type: 'bank', mark: 'MDR', color: '#1f3d6b', soft: '#e8ecf4' },
  { id: 'bri', name: 'BRI', type: 'bank', mark: 'BRI', color: '#1c4f9c', soft: '#e7eef9' },
  { id: 'bni', name: 'BNI', type: 'bank', mark: 'BNI', color: '#0d6b62', soft: '#e4f1ef' },
  { id: 'gopay', name: 'GoPay', type: 'ewallet', mark: 'GP', color: '#0a7c8a', soft: '#e3f2f3' },
  { id: 'ovo', name: 'OVO', type: 'ewallet', mark: 'OVO', color: '#5b3f97', soft: '#efeaf8' },
  { id: 'dana', name: 'DANA', type: 'ewallet', mark: 'DNA', color: '#1b5faa', soft: '#e7f0fa' },
  { id: 'shopeepay', name: 'ShopeePay', type: 'ewallet', mark: 'SPY', color: '#c2571f', soft: '#faeee6' },
];

export const PROVIDER_MAP = Object.fromEntries(
  PROVIDER_LIST.map((item) => [item.id, item]),
) as Record<ProviderId, ProviderMeta>;
