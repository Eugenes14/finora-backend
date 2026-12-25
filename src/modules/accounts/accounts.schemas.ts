import { z } from 'zod';

const PROVIDER_IDS = [
  'bca',
  'mandiri',
  'bri',
  'bni',
  'gopay',
  'ovo',
  'dana',
  'shopeepay',
] as const;

const DISPLAY_NAME_MESSAGE = 'Nama tampilan akun harus 2–60 karakter.';

export const beginConnectionSchema = z.object({
  provider: z.enum(PROVIDER_IDS, { message: 'Provider belum didukung.' }),
  displayName: z
    .string({ message: DISPLAY_NAME_MESSAGE })
    .trim()
    .min(2, { message: DISPLAY_NAME_MESSAGE })
    .max(60, { message: DISPLAY_NAME_MESSAGE }),
});

export const failConnectionSchema = z.object({
  reason: z.enum(['cancelled', 'expired', 'provider_error'], {
    message: 'Alasan kegagalan koneksi tidak valid.',
  }),
});

export type BeginConnectionInput = z.infer<typeof beginConnectionSchema>;
export type FailReason = z.infer<typeof failConnectionSchema>['reason'];
