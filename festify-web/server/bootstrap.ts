import { execSync } from 'child_process';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { IS_PROD } from './lib/config.js';

// Production entrypoint: create/upgrade the schema, create the first admin from env, start the API.
async function main() {
  const run = (cmd: string) => execSync(cmd, { stdio: 'inherit' });

  run('npx prisma db push --skip-generate');

  const prisma = new PrismaClient();

  // Optional demo data (local/demo only): DEMO_SEED=true on an empty database.
  if (process.env.DEMO_SEED === 'true' && (await prisma.user.count()) === 0) {
    console.log('DEMO_SEED=true and empty database, seeding demo data...');
    run('npx tsx prisma/seed.ts');
  }

  // Remove known default-credential accounts in production.
  if (IS_PROD) {
    for (const name of ['admin', 'student']) {
      const u = await prisma.user.findUnique({ where: { username: name } });
      if (u && (await bcrypt.compare('password', u.password)) && name !== process.env.ADMIN_USERNAME) {
        await prisma.user.delete({ where: { id: u.id } });
        console.log(`Removed default-password account "${name}"`);
      }
    }
  }

  // First admin from env (created, or password/role synced if it already exists).
  const adminUser = process.env.ADMIN_USERNAME?.trim();
  const adminPass = process.env.ADMIN_PASSWORD;
  if (adminUser && adminPass) {
    if (adminPass.length < 8) throw new Error('ADMIN_PASSWORD must be at least 8 characters');
    const hash = await bcrypt.hash(adminPass, 12);
    const admin = await prisma.user.upsert({
      where: { username: adminUser },
      update: { password: hash, role: 'ADMIN' },
      create: { username: adminUser, password: hash, role: 'ADMIN' },
    });
    if (!(await prisma.fest.findFirst({ where: { ownerId: admin.id } }))) {
      await prisma.fest.create({ data: { name: 'Festify', ownerId: admin.id } });
    }
    console.log(`Admin account "${adminUser}" is ready`);
  } else if ((await prisma.user.count({ where: { role: 'ADMIN' } })) === 0) {
    console.warn('No admin exists. Set ADMIN_USERNAME and ADMIN_PASSWORD to create one.');
  }
  await prisma.$disconnect();

  await import('./index.js');
}

main().catch((err) => {
  console.error('Startup failed:', err);
  process.exit(1);
});
