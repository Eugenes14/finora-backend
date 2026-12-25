import { z } from 'zod';
import { isUuid } from '../../common/validation';

const amountMessage = 'Nominal harus berupa angka bulat lebih dari 0.';
const descriptionMinMessage = 'Deskripsi transaksi minimal 2 karakter.';
const descriptionMaxMessage = 'Deskripsi transaksi maksimal 120 karakter.';
const categoryMessage = 'Kategori tidak sesuai dengan tipe transaksi.';

const occurredAtField = z
  .string({ message: 'Tanggal transaksi tidak valid.' })
  .refine((value) => !Number.isNaN(Date.parse(value)), {
    message: 'Tanggal transaksi tidak valid.',
  });

const accountIdField = z
  .string({ message: 'Akun tidak ditemukan.' })
  .refine((value) => isUuid(value), { message: 'Akun tidak ditemukan.' })
  .nullable()
  .optional();

export const createTransactionSchema = z.object({
  type: z.enum(['income', 'expense', 'transfer'], {
    message: 'Tipe transaksi tidak valid.',
  }),
  amount: z
    .number({ message: amountMessage })
    .int({ message: amountMessage })
    .positive({ message: amountMessage }),
  categoryId: z
    .string({ message: categoryMessage })
    .min(1, { message: categoryMessage })
    .optional(),
  description: z
    .string({ message: descriptionMinMessage })
    .trim()
    .min(2, { message: descriptionMinMessage })
    .max(120, { message: descriptionMaxMessage }),
  occurredAt: occurredAtField,
  accountId: accountIdField,
  counterAccountId: accountIdField,
});

export const updateTransactionSchema = z.object({
  categoryId: z
    .string({ message: categoryMessage })
    .min(1, { message: categoryMessage }),
  description: z
    .string({ message: descriptionMinMessage })
    .trim()
    .min(2, { message: descriptionMinMessage })
    .max(120, { message: descriptionMaxMessage }),
});

export type CreateTransactionInput = z.infer<typeof createTransactionSchema>;
export type UpdateTransactionInput = z.infer<typeof updateTransactionSchema>;
