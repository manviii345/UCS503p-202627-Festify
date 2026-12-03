/** Admin-only account creation + security middleware basics. */
import express from 'express';
import http from 'http';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';
import authRoutes from '../routes/auth.js';
import { JWT_SECRET } from '../lib/config.js';

const prisma = new PrismaClient();
const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);
const server = http.createServer(app);
let passed = 0, failed = 0;
const assert = (c: boolean, m: string) => { if (c) { console.log(`  ✅ PASS: ${m}`); passed++; } else { console.error(`  ❌ FAIL: ${m}`); failed++; } };

async function main() {
  await new Promise<void>((r) => server.listen(0, r));
  const base = `http://localhost:${(server.address() as any).port}`;
  const post = async (body: any, token?: string) => {
    const r = await fetch(`${base}/api/auth/admin/create-user`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  await prisma.user.deleteMany({ where: { username: { in: ['acct_admin', 'acct_new_admin', 'acct_new_student'] } } });
  const admin = await prisma.user.create({ data: { username: 'acct_admin', password: 'x', role: 'ADMIN' } });
  const adminTok = jwt.sign({ id: admin.id, username: 'acct_admin', role: 'ADMIN' }, JWT_SECRET);
  const studTok = jwt.sign({ id: 999999, username: 's', role: 'STUDENT' }, JWT_SECRET);

  assert((await post({ username: 'acct_new_admin', password: 'longenough1', role: 'ADMIN' })).status === 401, 'no token rejected');
  assert((await post({ username: 'acct_new_admin', password: 'longenough1', role: 'ADMIN' }, studTok)).status === 403, 'student token rejected');
  assert((await post({ username: 'a', password: 'longenough1' }, adminTok)).status === 400, 'short username rejected');
  assert((await post({ username: 'acct_new_admin', password: 'short' }, adminTok)).status === 400, 'short password rejected');
  assert((await post({ username: 'acct_new_admin', password: 'longenough1', role: 'ROOT' }, adminTok)).status === 400, 'bad role rejected');
  const ok = await post({ username: 'acct_new_admin', password: 'longenough1', role: 'ADMIN' }, adminTok);
  assert(ok.status === 201 && ok.data.role === 'ADMIN', 'admin creates ADMIN account');
  const dup = await post({ username: 'acct_new_admin', password: 'longenough1' }, adminTok);
  assert(dup.status === 409, 'duplicate username rejected');
  const st = await post({ username: 'acct_new_student', password: 'longenough1' }, adminTok);
  assert(st.status === 201 && st.data.role === 'STUDENT', 'default role is STUDENT');
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'acct_new_admin', password: 'longenough1' }) });
  assert(login.status === 200, 'new admin can log in');
  const reg = await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'acct_hacker', password: 'longenough1', role: 'ADMIN' }) });
  assert(reg.status === 403, 'self-register as ADMIN still blocked');

  await prisma.fest.deleteMany({ where: { ownerId: { in: [admin.id] } } });
  await prisma.user.deleteMany({ where: { username: { in: ['acct_admin', 'acct_new_admin', 'acct_new_student'] } } });
  console.log(`Results: ${passed} passed, ${failed} failed out of ${passed + failed} tests`);
  server.close(); await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}
main();
