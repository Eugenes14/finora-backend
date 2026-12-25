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

const categoryNameRequired = 'Nama kategori wajib diisi.';
const categoryNameMax = 'Nama kategori maksimal 60 karakter.';
const categoryTypeMessage = 'Tipe kategori tidak valid.';
const categoryColorMessage = 'Warna kategori tidak valid.';
const colorField = z
  .string({ message: categoryColorMessage })
  .regex(/^#[0-9a-fA-F]{6}$/, { message: categoryColorMessage });

const categoryNameField = z
  .string({ message: categoryNameRequired })
  .trim()
  .min(1, { message: categoryNameRequired })
  .max(60, { message: categoryNameMax });

export const createCategorySchema = z.object({
  name: categoryNameField,
  type: z.enum(['income', 'expense'], { message: categoryTypeMessage }),
  color: colorField.optional(),
  soft: colorField.optional(),
});

export const updateCategorySchema = z
  .object({
    name: categoryNameField.optional(),
    type: z.enum(['income', 'expense'], { message: categoryTypeMessage }).optional(),
    color: colorField.optional(),
    soft: colorField.optional(),
  })
  .refine(
    (value) => Object.values(value).some((item) => item !== undefined),
    { message: 'Tidak ada perubahan kategori.' },
  );

export type CreateTransactionInput = z.infer<typeof createTransactionSchema>;
export type UpdateTransactionInput = z.infer<typeof updateTransactionSchema>;
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
