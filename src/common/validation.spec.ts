import { HttpException } from '@nestjs/common';
import { z } from 'zod';
import { assertUuid, isDateKey, parseInput } from './validation';

describe('validasi umum', () => {
  it('parseInput mengembalikan data valid', () => {
    const schema = z.object({
      name: z.string().trim().min(2, { message: 'Nama minimal 2.' }),
    });
    expect(parseInput(schema, { name: '  Finora  ' })).toEqual({
      name: 'Finora',
    });
  });

  it('parseInput melempar pesan error pertama dari zod', () => {
    const schema = z.object({
      name: z.string({ message: 'Nama wajib.' }).min(2, {
        message: 'Nama minimal 2.',
      }),
    });
    try {
      parseInput(schema, { name: 'a' });
      throw new Error('Seharusnya gagal');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      const exception = error as HttpException;
      expect(exception.getStatus()).toBe(400);
      expect(exception.getResponse()).toEqual({ error: 'Nama minimal 2.' });
    }
  });

  it('assertUuid menolak nilai non-uuid', () => {
    expect(assertUuid('11111111-1111-4111-8111-111111111111', 'x')).toBe(
      '11111111-1111-4111-8111-111111111111',
    );
    expect(() => assertUuid('bukan-uuid', 'Sesi tidak valid.')).toThrow(
      HttpException,
    );
  });

  it('isDateKey hanya menerima tanggal kalender valid', () => {
    expect(isDateKey('2026-12-25')).toBe(true);
    expect(isDateKey('2024-02-29')).toBe(true);
    expect(isDateKey('2026-02-29')).toBe(false);
    expect(isDateKey('2026-13-01')).toBe(false);
    expect(isDateKey('25-12-2026')).toBe(false);
  });
});
