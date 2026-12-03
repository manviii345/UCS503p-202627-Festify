/**
 * Live presence dots: admin calibrates to his GPS position, a student a few metres away pings,
 * and both positions arrive as map dots over Socket.IO and /crowd/people.
 */
process.env.ENABLE_CROWD_SIMULATE = 'true'; // tests use the dev-only x/y plan-coordinate path

import express from 'express';
import http from 'http';
import jwt from 'jsonwebtoken';
import { io as ClientIO } from 'socket.io-client';
import { PrismaClient } from '@prisma/client';
import venueRoutes from '../routes/venue.js';
import { initSocketServer } from '../socket.js';

const JWT_SECRET = process.env.JWT_SECRET || 'supersecret';
const prisma = new PrismaClient();
const app = express();
app.use(express.json());
app.use('/api/fests', venueRoutes);
const server = http.createServer(app);
initSocketServer(server);

const ADMIN_ID = 91;
const STUDENT_ID = 92;
const tok = (id: number, role: string, username: string) =>
  jwt.sign({ id, username, role }, JWT_SECRET, { expiresIn: '1h' });

let passed = 0;
let failed = 0;
function assert(c: boolean, m: string) {
  if (c) { console.log(`  ✅ PASS: ${m}`); passed++; } else { console.error(`  ❌ FAIL: ${m}`); failed++; }
}

async function main() {
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as any).port;
  const base = `http://localhost:${port}`;
  const call = async (method: string, path: string, token: string, body?: any) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };

  await prisma.user.upsert({ where: { id: ADMIN_ID }, update: { role: 'ADMIN' }, create: { id: ADMIN_ID, username: 'presence_admin', password: 'x', role: 'ADMIN' } });
  await prisma.user.upsert({ where: { id: STUDENT_ID }, update: {}, create: { id: STUDENT_ID, username: 'presence_student', password: 'x', role: 'STUDENT' } });
  await prisma.fest.upsert({ where: { id: ADMIN_ID }, update: {}, create: { id: ADMIN_ID, name: 'Presence Fest', ownerId: ADMIN_ID } });
  await prisma.crowdPresence.deleteMany({ where: { festId: ADMIN_ID } });
  await prisma.venueCalibration.deleteMany({ where: { festId: ADMIN_ID } });

  const adminTok = tok(ADMIN_ID, 'ADMIN', 'presence_admin');
  const studentTok = tok(STUDENT_ID, 'STUDENT', 'presence_student');

  // Admin map socket + student socket both in the fest room
  const events: any[] = [];
  const adminSock = ClientIO(base, { auth: { token: adminTok }, transports: ['websocket'] });
  const studentSock = ClientIO(base, { auth: { token: studentTok }, transports: ['websocket'] });
  const studentEvents: any[] = [];
  adminSock.on('presence_update', (d) => events.push(d));
  studentSock.on('presence_update', (d) => studentEvents.push(d));
  let calUpdates = 0;
  studentSock.on('calibration_update', () => calUpdates++);
  await new Promise<void>((r) => adminSock.on('connect', () => r()));
  await new Promise<void>((r) => studentSock.on('connect', () => r()));
  await new Promise<void>((r) => adminSock.emit('join_fest', { festId: ADMIN_ID }, () => r()));
  await new Promise<void>((r) => studentSock.emit('join_fest', { festId: ADMIN_ID }, () => r()));

  // Ping before calibration -> 409
  const pre = await call('POST', `/api/fests/${ADMIN_ID}/crowd/ping`, studentTok, { lat: 30.3530, lng: 76.3685, accuracy: 8 });
  assert(pre.status === 409, 'ping before calibration is rejected (409)');

  // Admin calibrates at his GPS point (80m x 56m)
  const LAT = 30.3530, LNG = 76.3685;
  const cal = await call('POST', `/api/fests/${ADMIN_ID}/venue/calibration`, adminTok, { type: 'center', centerLat: LAT, centerLng: LNG, widthMeters: 80, heightMeters: 56, rotationDeg: 0 });
  assert(cal.status === 200, 'admin calibration at live location saved');
  await new Promise((r) => setTimeout(r, 300));
  assert(calUpdates >= 1, 'student socket received calibration_update');

  // Admin pings from the centre; student ~10 m east, ~5 m north
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * Math.cos((LAT * Math.PI) / 180);
  const a = await call('POST', `/api/fests/${ADMIN_ID}/crowd/ping`, adminTok, { lat: LAT, lng: LNG, accuracy: 6 });
  const s = await call('POST', `/api/fests/${ADMIN_ID}/crowd/ping`, studentTok, { lat: LAT + 5 / mPerDegLat, lng: LNG + 10 / mPerDegLng, accuracy: 7 });
  assert(a.status === 200 && s.status === 200, 'admin and student pings accepted');
  await new Promise((r) => setTimeout(r, 400));

  const adminDot = events.find((e) => e.userId === ADMIN_ID);
  const studentDot = events.find((e) => e.userId === STUDENT_ID);
  assert(!!adminDot && adminDot.role === 'ADMIN', 'admin map socket got the ADMIN dot');
  assert(!!studentDot && studentDot.name === 'presence_student', 'admin map socket got the student dot with name');
  assert(Math.abs(adminDot.x - 500) < 1 && Math.abs(adminDot.y - 350) < 1, `admin dot is at map centre (got ${adminDot.x.toFixed(1)}, ${adminDot.y.toFixed(1)})`);
  // 1000 units / 80 m = 12.5 units/m -> +10 m east = +125, +5 m north = -62.5 (y down)
  assert(Math.abs(studentDot.x - 625) < 3 && Math.abs(studentDot.y - 287.5) < 3, `student dot ~10m east/5m north of admin (got ${studentDot.x.toFixed(1)}, ${studentDot.y.toFixed(1)})`);
  assert(studentEvents.some((e) => e.userId === ADMIN_ID), 'student socket also receives the admin dot');

  const adminPeople = await call('GET', `/api/fests/${ADMIN_ID}/crowd/people`, adminTok);
  assert(adminPeople.status === 200 && adminPeople.data.people.length === 2, 'GET /crowd/people (admin) returns 2 dots');
  const studentPeople = await call('GET', `/api/fests/${ADMIN_ID}/crowd/people`, studentTok);
  assert(studentPeople.data.people.length === 2, 'student sees self + admin');

  // Opt-out removes the dot
  await call('DELETE', `/api/fests/${ADMIN_ID}/crowd/ping`, studentTok);
  await new Promise((r) => setTimeout(r, 300));
  assert(events.some((e) => e.userId === STUDENT_ID && e.removed), 'opt-out broadcasts dot removal');
  const after = await call('GET', `/api/fests/${ADMIN_ID}/crowd/people`, adminTok);
  assert(after.data.people.length === 1, 'only admin dot left after student opts out');

  adminSock.disconnect(); studentSock.disconnect();
  await prisma.crowdPresence.deleteMany({ where: { festId: ADMIN_ID } });
  await prisma.$disconnect();
  server.close();
  console.log(`Results: ${passed} passed, ${failed} failed out of ${passed + failed} tests`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
