import { z } from 'zod';
import { GOAL_ICON_IDS } from '../../common/finance';
import { isDateKey } from '../../common/validation';

const nameRequired = 'Nama target wajib diisi.';
const nameMax = 'Nama target maksimal 60 karakter.';
const amountMessage = 'Nominal target harus angka bulat lebih dari 0.';

export const goalInputSchema = z.object({
  name: z
    .string({ message: nameRequired })
    .trim()
    .min(1, { message: nameRequired })
    .max(60, { message: nameMax }),
  targetAmount: z
    .number({ message: amountMessage })
    .int({ message: amountMessage })
    .positive({ message: amountMessage }),
  targetDate: z
    .string({ message: 'Tanggal target tidak valid.' })
    .refine((value) => isDateKey(value), {
      message: 'Tanggal target tidak valid.',
    })
    .nullable()
    .optional(),
  icon: z.enum(GOAL_ICON_IDS, { message: 'Ikon target tidak valid.' }),
});

export const goalProgressSchema = z.object({
  amount: z
    .number({ message: 'Nominal tabungan harus angka bulat lebih dari 0.' })
    .int({ message: 'Nominal tabungan harus angka bulat lebih dari 0.' })
    .positive({
      message: 'Nominal tabungan harus angka bulat lebih dari 0.',
    }),
});

export const goalStatusSchema = z.object({
  status: z.enum(['active', 'achieved', 'cancelled'], {
    message: 'Status target tidak valid.',
  }),
});

export type GoalInput = z.infer<typeof goalInputSchema>;
export type GoalProgressInput = z.infer<typeof goalProgressSchema>;
export type GoalStatusInput = z.infer<typeof goalStatusSchema>;
