import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createPrismaClient } from '../src';
import { seedDemo } from './demo';

async function main() {
  const envFile = resolve(__dirname, '../../../.env');
  if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  const prisma = createPrismaClient(process.env.DATABASE_URL);
  try {
    if ((await prisma.company.count()) > 0) {
      console.log('The database already has data, so the seed did nothing.');
      return;
    }
    await seedDemo(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
