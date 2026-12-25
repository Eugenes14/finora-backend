import { z } from 'zod';
import { parseMonthKey } from '../../common/finance';

const nameRequired = 'Nama anggaran wajib diisi.';
const nameMax = 'Nama anggaran maksimal 60 karakter.';
const limitMessage = 'Batas anggaran harus angka bulat lebih dari 0.';
const categoryMessage = 'Kategori anggaran harus kategori pengeluaran.';
const periodMessage = 'Periode anggaran tidak valid.';

export const budgetInputSchema = z.object({
  name: z
    .string({ message: nameRequired })
    .trim()
    .min(1, { message: nameRequired })
    .max(60, { message: nameMax }),
  categoryId: z
    .string({ message: categoryMessage })
    .nullable()
    .optional(),
  amountLimit: z
    .number({ message: limitMessage })
    .int({ message: limitMessage })
    .positive({ message: limitMessage }),
  month: z
    .string({ message: periodMessage })
    .refine((value) => parseMonthKey(value) !== null, {
      message: periodMessage,
    }),
});

export const budgetStatusSchema = z.object({
  status: z.enum(['active', 'inactive'], {
    message: 'Status anggaran tidak valid.',
  }),
});

export type BudgetInput = z.infer<typeof budgetInputSchema>;
export type BudgetStatusInput = z.infer<typeof budgetStatusSchema>;
