import { z } from 'zod';

const TIMEZONES = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'] as const;

const newPasswordField = (message: string) =>
  z
    .string({ message })
    .min(8, { message })
    .max(72, { message })
    .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, {
      message,
    });

export const registerSchema = z.object({
  displayName: z
    .string({ message: 'Nama tampilan harus 2–80 karakter.' })
    .trim()
    .min(2, { message: 'Nama tampilan harus 2–80 karakter.' })
    .max(80, { message: 'Nama tampilan harus 2–80 karakter.' }),
  email: z
    .string({ message: 'Format email belum sesuai.' })
    .trim()
    .email({ message: 'Format email belum sesuai.' })
    .max(254, { message: 'Format email belum sesuai.' }),
  password: newPasswordField('Kata sandi harus 8–72 karakter.'),
});

export const loginSchema = z.object({
  email: z
    .string({ message: 'Format email belum sesuai.' })
    .trim()
    .email({ message: 'Format email belum sesuai.' })
    .max(254, { message: 'Format email belum sesuai.' }),
  password: newPasswordField('Kata sandi harus 8–72 karakter.'),
});

export const updateProfileSchema = z.object({
  displayName: z
    .string({ message: 'Nama tampilan harus 2–80 karakter.' })
    .trim()
    .min(2, { message: 'Nama tampilan harus 2–80 karakter.' })
    .max(80, { message: 'Nama tampilan harus 2–80 karakter.' }),
});

export const changePasswordSchema = z.object({
  currentPassword: z
    .string({ message: 'Kata sandi saat ini belum sesuai.' })
    .min(1, { message: 'Kata sandi saat ini belum sesuai.' })
    .max(72, { message: 'Kata sandi saat ini belum sesuai.' }),
  newPassword: newPasswordField('Kata sandi baru harus 8–72 karakter.'),
});

export const updatePreferencesSchema = z.object({
  timezone: z
    .enum(TIMEZONES, { message: 'Zona waktu tidak valid.' })
    .optional(),
  theme: z
    .enum(['light', 'dark'], { message: 'Tema tidak valid.' })
    .optional(),
  notifyBudget: z
    .boolean({
      message: 'Preferensi notifikasi anggaran tidak valid.',
    })
    .optional(),
  notifyBills: z
    .boolean({ message: 'Preferensi notifikasi tagihan tidak valid.' })
    .optional(),
  notifyGoals: z
    .boolean({ message: 'Preferensi notifikasi target tidak valid.' })
    .optional(),
  notifySync: z
    .boolean({ message: 'Preferensi notifikasi sinkronisasi tidak valid.' })
    .optional(),
  notifyEmail: z
    .boolean({ message: 'Preferensi notifikasi email tidak valid.' })
    .optional(),
  summaryFrequency: z
    .enum(['off', 'daily', 'weekly', 'monthly'], {
      message: 'Frekuensi ringkasan tidak valid.',
    })
    .optional(),
  billReminderDays: z
    .number({
      message: 'Pengingat tagihan harus 1–14 hari sebelum jatuh tempo.',
    })
    .int({ message: 'Pengingat tagihan harus 1–14 hari sebelum jatuh tempo.' })
    .min(1, {
      message: 'Pengingat tagihan harus 1–14 hari sebelum jatuh tempo.',
    })
    .max(14, {
      message: 'Pengingat tagihan harus 1–14 hari sebelum jatuh tempo.',
    })
    .optional(),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;

const resetTokenMessage = 'Tautan pemulihan tidak valid atau sudah kedaluwarsa.';

export const verifyEmailSchema = z.object({
  token: z
    .string({ message: 'Token verifikasi tidak valid.' })
    .trim()
    .min(1, { message: 'Token verifikasi tidak valid.' })
    .max(256, { message: 'Token verifikasi tidak valid.' }),
});

export const forgotPasswordSchema = z.object({
  email: z
    .string({ message: 'Format email belum sesuai.' })
    .trim()
    .email({ message: 'Format email belum sesuai.' })
    .max(254, { message: 'Format email belum sesuai.' }),
});

export const resetPasswordSchema = z.object({
  token: z
    .string({ message: resetTokenMessage })
    .trim()
    .min(1, { message: resetTokenMessage })
    .max(256, { message: resetTokenMessage }),
  newPassword: newPasswordField('Kata sandi baru harus 8–72 karakter.'),
});
