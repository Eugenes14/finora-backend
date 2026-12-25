import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { seedDemoUser, seedSystemCategories } from '../src/database/seed-demo';

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    await seedSystemCategories(prisma);
    console.log('Kategori sistem Finora berhasil di-seed.');
    const created = await seedDemoUser(prisma);
    console.log(
      created
        ? 'Akun demo dev@developer.com / developer dibuat beserta data contoh.'
        : 'Akun demo dev@developer.com sudah ada; seed dilewati.',
    );
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((error) => {
  console.error('Seed database gagal.', error);
  process.exitCode = 1;
});
