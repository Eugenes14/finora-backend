import { z } from 'zod';
import { isDateKey, isUuid } from '../../common/validation';

const nameRequired = 'Nama tagihan wajib diisi.';
const nameMax = 'Nama tagihan maksimal 60 karakter.';
const amountMessage = 'Nominal tagihan harus angka bulat lebih dari 0.';
const categoryMessage = 'Kategori tagihan harus kategori pengeluaran.';
const dueMessage = 'Tanggal jatuh tempo tidak valid.';
const accountMessage = 'Akun tidak ditemukan.';

export const billInputSchema = z.object({
  name: z
    .string({ message: nameRequired })
    .trim()
    .min(1, { message: nameRequired })
    .max(60, { message: nameMax }),
  amount: z
    .number({ message: amountMessage })
    .int({ message: amountMessage })
    .positive({ message: amountMessage }),
  categoryId: z
    .string({ message: categoryMessage })
    .min(1, { message: categoryMessage }),
  frequency: z.enum(['weekly', 'monthly', 'yearly'], {
    message: 'Frekuensi tagihan tidak valid.',
  }),
  nextDueAt: z
    .string({ message: dueMessage })
    .refine((value) => isDateKey(value) || !Number.isNaN(Date.parse(value)), {
      message: dueMessage,
    }),
  accountId: z
    .string({ message: accountMessage })
    .refine((value) => isUuid(value), { message: accountMessage })
    .nullable()
    .optional(),
  reminderEnabled: z
    .boolean({ message: 'Preferensi pengingat tagihan tidak valid.' })
    .optional(),
});

export const billPaySchema = z.object({
  paidOn: z
    .string({ message: 'Tanggal pembayaran tidak valid.' })
    .refine((value) => isDateKey(value), {
      message: 'Tanggal pembayaran tidak valid.',
    }),
  createTransaction: z
    .boolean({ message: 'Pilihan buat transaksi tidak valid.' })
    .optional()
    .default(true),
  accountId: z
    .string({ message: accountMessage })
    .refine((value) => isUuid(value), { message: accountMessage })
    .nullable()
    .optional(),
});

export const billStatusSchema = z.object({
  status: z.enum(['active', 'inactive', 'archived'], {
    message: 'Status tagihan tidak valid.',
  }),
});

export type BillInput = z.infer<typeof billInputSchema>;
export type BillPayInput = z.infer<typeof billPaySchema>;
export type BillStatusInput = z.infer<typeof billStatusSchema>;
