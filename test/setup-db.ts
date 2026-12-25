import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { seedSystemCategories } from '../src/database/seed-demo';

/**
 * Menyiapkan database test memakai Prisma Migrate Deploy + seeder kategori
 * sistem (Prisma Client).
 */
export async function prepareTestDatabase(): Promise<void> {
  const prismaCli = join(
    process.cwd(),
    'node_modules',
    'prisma',
    'build',
    'index.js',
  );
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: process.cwd(),
    env: { ...process.env },
    stdio: 'pipe',
  });
  const prisma = new PrismaClient();
  try {
    await seedSystemCategories(prisma);
  } finally {
    await prisma.$disconnect();
  }
}
