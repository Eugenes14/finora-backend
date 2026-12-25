import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import type { CategoryId } from '../../common/contracts';
import type { AccountRow } from '../../common/mappers';
import {
  simulatedProviderFeed,
  type ProviderFeed,
} from './simulated-provider';

export class ProviderApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderApiError';
  }
}

export type ProviderMode = 'sandbox-dummy' | 'sandbox-http';

const feedResponseSchema = z.object({
  balance: z.number().finite(),
  transactions: z.array(
    z.object({
      providerTxnId: z.string().min(1).max(128),
      type: z.enum(['income', 'expense']),
      categoryId: z.string().min(1),
      description: z.string().min(1),
      amount: z.number().int().positive(),
      occurredAt: z.string().refine((value) => !Number.isNaN(Date.parse(value)), {
        message: 'Tanggal transaksi provider tidak valid.',
      }),
    }),
  ),
});

const KNOWN_CATEGORIES = new Set([
  'food',
  'transport',
  'shopping',
  'others',
  'salary',
  'freelance',
  'income_other',
]);

type GatewayAccount = Pick<
  AccountRow,
  'id' | 'provider' | 'provider_ref' | 'display_name' | 'account_type'
>;

function envPrefix(provider: string): string {
  return provider.toUpperCase().replace(/[^A-Z0-9]/g, '_');
}

/**
 * Gateway provider sandbox.
 * Jika <PROVIDER>_SANDBOX_BASE_URL + <PROVIDER>_SANDBOX_API_KEY diisi di .env,
 * backend memanggil HTTP sandbox provider (kontrak di README/deploy).
 * Jika belum diisi, backend memakai data dummy deterministik (mode sandbox-dummy).
 */
@Injectable()
export class ProviderGatewayService {
  private readonly logger = new Logger(ProviderGatewayService.name);

  private config(provider: string) {
    const prefix = envPrefix(provider);
    return {
      baseUrl: (process.env[`${prefix}_SANDBOX_BASE_URL`] ?? '').replace(
        /\/+$/,
        '',
      ),
      apiKey: process.env[`${prefix}_SANDBOX_API_KEY`] ?? '',
      clientId: process.env[`${prefix}_SANDBOX_CLIENT_ID`] ?? '',
      clientSecret: process.env[`${prefix}_SANDBOX_CLIENT_SECRET`] ?? '',
    };
  }

  modeFor(provider: string): ProviderMode {
    const config = this.config(provider);
    return config.baseUrl && config.apiKey ? 'sandbox-http' : 'sandbox-dummy';
  }

  async fetchFeed(
    account: GatewayAccount,
    action: 'authorize' | 'sync',
    now: Date = new Date(),
  ): Promise<ProviderFeed> {
    const config = this.config(account.provider);
    if (!config.baseUrl || !config.apiKey) {
      return simulatedProviderFeed(account.id, account.account_type, now);
    }

    const timeoutMs = Math.max(
      1000,
      Number(process.env.PROVIDER_SANDBOX_TIMEOUT_MS ?? 8000),
    );
    const url = `${config.baseUrl}/sandbox/${action === 'authorize' ? 'authorize' : 'sync'}`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
          'X-Provider': account.provider,
          'X-Client-Id': config.clientId,
          'X-Client-Secret': config.clientSecret,
        },
        body: JSON.stringify({
          provider: account.provider,
          providerRef: account.provider_ref,
          displayName: account.display_name,
          accountType: account.account_type,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      this.logger.warn(
        `Provider sandbox ${account.provider} gagal dihubungi: ${error instanceof Error ? error.message : 'kesalahan tidak diketahui'}`,
      );
      throw new ProviderApiError(
        'Provider tidak merespons. Coba lagi beberapa saat lagi.',
      );
    }

    if (!response.ok) {
      this.logger.warn(
        `Provider sandbox ${account.provider} mengembalikan HTTP ${response.status}.`,
      );
      if (response.status === 401 || response.status === 403) {
        throw new ProviderApiError(
          'Token otorisasi provider tidak valid. Hubungkan ulang akun.',
        );
      }
      throw new ProviderApiError(
        'Provider tidak merespons saat sinkronisasi. Coba lagi beberapa saat lagi.',
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ProviderApiError('Respons provider tidak valid.');
    }
    const parsed = feedResponseSchema.safeParse(payload);
    if (!parsed.success) {
      throw new ProviderApiError('Respons provider tidak valid.');
    }

    return {
      balance: Math.round(parsed.data.balance),
      items: parsed.data.transactions.map((item) => ({
        providerTxnId: item.providerTxnId,
        type: item.type,
        categoryId: (
          KNOWN_CATEGORIES.has(item.categoryId)
            ? item.categoryId
            : item.type === 'income'
              ? 'income_other'
              : 'others'
        ) as CategoryId,
        description: item.description.slice(0, 120),
        amount: item.amount,
        occurredAt: new Date(item.occurredAt).toISOString(),
      })),
    };
  }
}
