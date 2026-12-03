import { execSync } from 'child_process';
import { PrismaClient } from '@prisma/client';

// Production entrypoint: create/upgrade the SQLite schema, seed demo data once, start the API.
async function main() {
  const run = (cmd: string) => execSync(cmd, { stdio: 'inherit' });

  run('npx prisma db push --skip-generate');

  const prisma = new PrismaClient();
  const users = await prisma.user.count();
  await prisma.$disconnect();
  if (users === 0) {
    console.log('Empty database, seeding demo data...');
    run('npx tsx prisma/seed.ts');
  }

  await import('./index.js');
}

main().catch((err) => {
  console.error('Startup failed:', err);
  process.exit(1);
});
