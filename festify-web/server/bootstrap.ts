import { execSync } from 'child_process';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { IS_PROD } from './lib/config.js';

// Production entrypoint: create/upgrade the schema, create the first admin from env, start the API.
async function main() {
  const run = (cmd: string) => execSync(cmd, { stdio: 'inherit' });

  run('npx prisma migrate deploy');

  const prisma = new PrismaClient();

  // Remove leftover simulated students from the retired admin demo tool.
  const simUsers = await prisma.user.findMany({ where: { username: { startsWith: 'sim_student_' } }, select: { id: true } });
  if (simUsers.length > 0) {
    const ids = simUsers.map((u) => u.id);
    await prisma.crowdPresence.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    console.log(`Removed ${ids.length} simulated student account(s)`);
  }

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

    // Two sample events so the app never starts empty (set SEED_SAMPLE_EVENTS=false to skip).
    if (process.env.SEED_SAMPLE_EVENTS !== 'false' && (await prisma.event.count({ where: { createdById: admin.id } })) === 0) {
      const fest = await prisma.fest.findFirst({ where: { ownerId: admin.id } });
      const base = { createdById: admin.id, festId: fest?.id ?? null, status: 'Upcoming', registrationDeadline: '2026-12-04' };
      await prisma.event.create({ data: { ...base, name: 'Hackathon 24H', category: 'Technical', date: '2026-12-04', startTime: '10:00 AM', endTime: '06:00 PM',
        venue: 'CS Department, Lab 3', maxParticipants: 200, description: 'A day-long hackathon. Build, demo and win prizes.' } });
      await prisma.event.create({ data: { ...base, name: 'Battle of Bands', category: 'Cultural', date: '2026-12-05', startTime: '06:00 PM', endTime: '11:00 PM',
        venue: 'Open Air Amphitheatre', maxParticipants: 800, status: 'Upcoming', description: 'The ultimate music showdown between college bands.' } });
      console.log('Seeded 2 sample events');
    }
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
