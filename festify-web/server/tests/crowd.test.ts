/**
 * Crowd Presence & Real-Time GPS Counting Integration Tests
 *
 * Verifies:
 * 1. Unauthenticated ping returns 401
 * 2. Ping with no calibration returns 409
 * 3. Ping upserts (no duplicate rows per user, 1 row max)
 * 4. Low-accuracy pings (> 50m) are ignored
 * 5. Opt-out DELETE immediately deletes the user's presence row
 * 6. Counts per zone are correct for 3 users placed in 2 zones
 * 7. Stale rows (> 60s) are excluded and deleted on read
 * 8. Cross-tenant admin gets 403 on crowd read
 * 9. Student cannot read admin crowd counts (403)
 * 10. Student read-only levels endpoint returns levels without exact counts
 * 11. Admin simulate mode generates auto-expiring presences
 */

process.env.ENABLE_CROWD_SIMULATE = 'true'; // tests exercise the dev-only simulate endpoint

import express from 'express';
import http from 'http';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import venueRoutes from '../routes/venue.js';

const JWT_SECRET = process.env.JWT_SECRET || 'supersecret';
const TEST_PORT = 0;

function makeToken(id: number, username: string, role = 'STUDENT'): string {
  return jwt.sign({ id, username, role }, JWT_SECRET, { expiresIn: '1h' });
}

async function req(
  port: number,
  method: string,
  path: string,
  body?: object,
  token?: string
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`http://localhost:${port}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, body: data };
}

const app = express();
app.use(express.json());
app.use('/api/fests', venueRoutes);

const server = http.createServer(app);
const prisma = new PrismaClient();

function getPort(srv: http.Server): number {
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('No port');
  return addr.port;
}

async function runTests() {
  const suffix = Date.now();
  const FEST_A = 701;
  const FEST_B = 702;
  const FEST_UNCAL = 703;

  const ADMIN_A_ID = 801;
  const ADMIN_B_ID = 802;
  const STUDENT_1_ID = 811;
  const STUDENT_2_ID = 812;
  const STUDENT_3_ID = 813;

  const tokenAdminA = makeToken(ADMIN_A_ID, `crowd_admin_a_${suffix}`, 'ADMIN');
  const tokenAdminB = makeToken(ADMIN_B_ID, `crowd_admin_b_${suffix}`, 'ADMIN');
  const tokenStudent1 = makeToken(STUDENT_1_ID, `crowd_stu1_${suffix}`, 'STUDENT');
  const tokenStudent2 = makeToken(STUDENT_2_ID, `crowd_stu2_${suffix}`, 'STUDENT');
  const tokenStudent3 = makeToken(STUDENT_3_ID, `crowd_stu3_${suffix}`, 'STUDENT');

  // Setup Admin Users
  await prisma.user.upsert({
    where: { id: ADMIN_A_ID },
    update: {},
    create: { id: ADMIN_A_ID, username: `crowd_admin_a_${suffix}`, password: 'password', role: 'ADMIN' },
  });
  await prisma.user.upsert({
    where: { id: ADMIN_B_ID },
    update: {},
    create: { id: ADMIN_B_ID, username: `crowd_admin_b_${suffix}`, password: 'password', role: 'ADMIN' },
  });

  // Setup Student Users
  await prisma.user.upsert({
    where: { id: STUDENT_1_ID },
    update: {},
    create: { id: STUDENT_1_ID, username: `crowd_stu1_${suffix}`, password: 'password', role: 'STUDENT' },
  });
  await prisma.user.upsert({
    where: { id: STUDENT_2_ID },
    update: {},
    create: { id: STUDENT_2_ID, username: `crowd_stu2_${suffix}`, password: 'password', role: 'STUDENT' },
  });
  await prisma.user.upsert({
    where: { id: STUDENT_3_ID },
    update: {},
    create: { id: STUDENT_3_ID, username: `crowd_stu3_${suffix}`, password: 'password', role: 'STUDENT' },
  });

  // Setup Fests
  await prisma.fest.upsert({
    where: { id: FEST_A },
    update: {},
    create: { id: FEST_A, name: `Crowd Fest A ${suffix}`, ownerId: ADMIN_A_ID },
  });
  await prisma.fest.upsert({
    where: { id: FEST_B },
    update: {},
    create: { id: FEST_B, name: `Crowd Fest B ${suffix}`, ownerId: ADMIN_B_ID },
  });
  await prisma.fest.upsert({
    where: { id: FEST_UNCAL },
    update: {},
    create: { id: FEST_UNCAL, name: `Uncalibrated Fest ${suffix}`, ownerId: ADMIN_A_ID },
  });

  // Clean existing presence, zones, calibrations for these fests
  await prisma.crowdPresence.deleteMany({
    where: { festId: { in: [FEST_A, FEST_B, FEST_UNCAL] } },
  });
  await prisma.venueZone.deleteMany({
    where: { festId: { in: [FEST_A, FEST_B, FEST_UNCAL] } },
  });
  await prisma.venueCalibration.deleteMany({
    where: { festId: { in: [FEST_A, FEST_B, FEST_UNCAL] } },
  });

  // Seed calibration for FEST_A
  await prisma.venueCalibration.create({
    data: {
      festId: FEST_A,
      controlPoints: JSON.stringify({
        type: 'center',
        centerLat: 30.3530,
        centerLng: 76.3685,
        widthMeters: 300,
        heightMeters: 210,
        rotationDeg: 0,
      }),
    },
  });

  // Seed two polygon zones for FEST_A
  // Zone 1: Amphitheatre [80..460, 90..310]
  const zone1 = await prisma.venueZone.create({
    data: {
      festId: FEST_A,
      name: 'Amphitheatre',
      type: 'zone',
      category: 'stage',
      color: '#F06E38',
      description: 'Main open air stage. Capacity 500.',
      coordinates: JSON.stringify([[80, 90], [460, 90], [460, 310], [80, 310]]),
    },
  });

  // Zone 2: Indoor Auditorium [540..880, 90..260]
  const zone2 = await prisma.venueZone.create({
    data: {
      festId: FEST_A,
      name: 'Indoor Auditorium',
      type: 'zone',
      category: 'stage',
      color: '#3B82F6',
      description: 'Indoor hall. Capacity 300.',
      coordinates: JSON.stringify([[540, 90], [880, 90], [880, 260], [540, 260]]),
    },
  });

  await new Promise<void>((resolve) => server.listen(TEST_PORT, resolve));
  const port = getPort(server);
  console.log(`\n🧪 Crowd Telemetry Test server running on port ${port}\n`);

  let passed = 0;
  let failed = 0;

  async function test(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      console.log(`  ✅ PASS: ${name}`);
      passed++;
    } catch (e: any) {
      console.error(`  ❌ FAIL: ${name}\n     ${e.message}`);
      failed++;
    }
  }

  try {
    // ─── Test 1: Unauthenticated ping returns 401 ──────────────────────────────
    await test('Unauthenticated ping returns 401', async () => {
      const res = await req(port, 'POST', `/api/fests/${FEST_A}/crowd/ping`, { x: 200, y: 200 });
      assert.equal(res.status, 401, 'Expected 401 Unauthorized for missing token');
    });

    // ─── Test 2: Ping with no calibration returns 409 ──────────────────────────
    await test('Ping with no calibration returns 409', async () => {
      const res = await req(port, 'POST', `/api/fests/${FEST_UNCAL}/crowd/ping`, { x: 200, y: 200 }, tokenStudent1);
      assert.equal(res.status, 409, 'Expected 409 Conflict when venue has no calibration');
      assert.match(res.body.error, /not been calibrated/i);
    });

    // ─── Test 3: Ping upserts with no duplicate rows per user ──────────────────
    await test('Ping upserts (no duplicate rows per user)', async () => {
      const ping1 = await req(port, 'POST', `/api/fests/${FEST_A}/crowd/ping`, { x: 200, y: 200, accuracy: 5 }, tokenStudent1);
      assert.equal(ping1.status, 200);
      assert.equal(ping1.body.zoneId, zone1.id, 'Ping 1 placed in zone 1');

      // Second ping from same user with different coordinates
      const ping2 = await req(port, 'POST', `/api/fests/${FEST_A}/crowd/ping`, { x: 220, y: 210, accuracy: 4 }, tokenStudent1);
      assert.equal(ping2.status, 200);

      const count = await prisma.crowdPresence.count({ where: { userId: STUDENT_1_ID } });
      assert.equal(count, 1, 'Exactly one CrowdPresence row must exist for student 1');

      const row = await prisma.crowdPresence.findUnique({ where: { userId: STUDENT_1_ID } });
      assert.equal(row?.x, 220, 'Row was updated with latest x coordinate');
      assert.equal(row?.y, 210, 'Row was updated with latest y coordinate');
    });

    // ─── Test 4: Low-accuracy pings (> 50m) are ignored ────────────────────────
    await test('Low-accuracy pings are ignored', async () => {
      const res = await req(port, 'POST', `/api/fests/${FEST_A}/crowd/ping`, { x: 999, y: 999, accuracy: 75 }, tokenStudent1);
      assert.equal(res.status, 200);
      assert.equal(res.body.ignored, true, 'Accuracy > 50m must be ignored');

      const row = await prisma.crowdPresence.findUnique({ where: { userId: STUDENT_1_ID } });
      assert.equal(row?.x, 220, 'Existing coordinates remained untouched after ignored ping');
    });

    // ─── Test 5: Opt-out deletes the row immediately ───────────────────────────
    await test('Opt-out deletes the row', async () => {
      const del = await req(port, 'DELETE', `/api/fests/${FEST_A}/crowd/ping`, undefined, tokenStudent1);
      assert.equal(del.status, 200);
      assert.equal(del.body.success, true);

      const row = await prisma.crowdPresence.findUnique({ where: { userId: STUDENT_1_ID } });
      assert.equal(row, null, 'User row must be completely removed upon opt-out');
    });

    // ─── Test 6: Counts per zone are correct for 3 users in 2 zones ───────────
    await test('Counts per zone are correct for 3 users placed in 2 zones', async () => {
      // User 1 in Zone 1 (Amphitheatre: 80..460, 90..310)
      const r1 = await req(port, 'POST', `/api/fests/${FEST_A}/crowd/ping`, { x: 200, y: 200, accuracy: 5 }, tokenStudent1);
      assert.equal(r1.body.zoneId, zone1.id);

      // User 2 in Zone 1 (Amphitheatre)
      const r2 = await req(port, 'POST', `/api/fests/${FEST_A}/crowd/ping`, { x: 300, y: 200, accuracy: 5 }, tokenStudent2);
      assert.equal(r2.body.zoneId, zone1.id);

      // User 3 in Zone 2 (Indoor Auditorium: 540..880, 90..260)
      const r3 = await req(port, 'POST', `/api/fests/${FEST_A}/crowd/ping`, { x: 600, y: 150, accuracy: 5 }, tokenStudent3);
      assert.equal(r3.body.zoneId, zone2.id);

      // Admin A queries real-time crowd
      const crowdRes = await req(port, 'GET', `/api/fests/${FEST_A}/crowd`, undefined, tokenAdminA);
      assert.equal(crowdRes.status, 200);
      assert.equal(crowdRes.body.total, 3, 'Total active attendees on site');
      assert.equal(crowdRes.body.outsideVenue, 0, 'No attendees outside venue bounds');

      const z1 = crowdRes.body.zones.find((z: any) => z.zoneId === zone1.id);
      const z2 = crowdRes.body.zones.find((z: any) => z.zoneId === zone2.id);

      assert.equal(z1?.count, 2, 'Zone 1 (Amphitheatre) count should be 2');
      assert.equal(z2?.count, 1, 'Zone 2 (Auditorium) count should be 1');
      assert.equal(z1?.capacity, 500, 'Zone 1 capacity parsed correctly');
      assert.equal(z1?.level, 'low', '2/500 is low density');
    });

    // ─── Test 7: Stale rows (> 60s) are excluded and deleted on read ───────────
    await test('Stale rows (> 60s) are excluded', async () => {
      // Manually age student 3's row to 75 seconds ago
      const staleTime = new Date(Date.now() - 75 * 1000);
      await prisma.crowdPresence.update({
        where: { userId: STUDENT_3_ID },
        data: { updatedAt: staleTime },
      });

      // Admin A queries crowd -> read deletes stale rows
      const crowdRes = await req(port, 'GET', `/api/fests/${FEST_A}/crowd`, undefined, tokenAdminA);
      assert.equal(crowdRes.status, 200);
      assert.equal(crowdRes.body.total, 2, 'Total active count excludes stale user');

      const z2 = crowdRes.body.zones.find((z: any) => z.zoneId === zone2.id);
      assert.equal(z2?.count, 0, 'Zone 2 count should drop to 0 after stale eviction');

      const deletedRow = await prisma.crowdPresence.findUnique({ where: { userId: STUDENT_3_ID } });
      assert.equal(deletedRow, null, 'Stale row was deleted from database on read');
    });

    // ─── Test 8: Cross-tenant admin gets 403 ──────────────────────────────────
    await test('Cross-tenant admin gets 403', async () => {
      const res = await req(port, 'GET', `/api/fests/${FEST_A}/crowd`, undefined, tokenAdminB);
      assert.equal(res.status, 403, 'Admin B must not access Fest A crowd metrics');
    });

    // ─── Test 9: Student cannot read admin counts ──────────────────────────────
    await test("Student can't read the admin counts", async () => {
      const res = await req(port, 'GET', `/api/fests/${FEST_A}/crowd`, undefined, tokenStudent1);
      assert.equal(res.status, 403, 'Student token must be rejected with 403 from admin crowd endpoint');
    });

    // ─── Test 10: Student read-only crowd levels (no exact counts) ─────────────
    await test('Optional read-only version for students: levels only, no exact counts', async () => {
      // By default flag is off -> returns enabled: false
      const offRes = await req(port, 'GET', `/api/fests/${FEST_A}/crowd/levels`, undefined, tokenStudent1);
      assert.equal(offRes.status, 200);
      assert.equal(offRes.body.enabled, false);

      // Admin enables student crowd visibility
      await req(port, 'POST', `/api/fests/${FEST_A}/crowd/settings`, { showCrowdLevels: true }, tokenAdminA);

      const onRes = await req(port, 'GET', `/api/fests/${FEST_A}/crowd/levels`, undefined, tokenStudent1);
      assert.equal(onRes.status, 200);
      assert.equal(onRes.body.enabled, true);
      assert.ok(Array.isArray(onRes.body.zones), 'Zones array returned');
      const z1 = onRes.body.zones.find((z: any) => z.zoneId === zone1.id);
      assert.ok(z1, 'Zone 1 returned in levels array');
      assert.equal(z1.level, 'low');
      assert.equal(z1.count, undefined, 'Exact count must NOT be exposed to students');
      assert.equal(z1.capacity, undefined, 'Capacity must NOT be exposed to students');
    });

    // ─── Test 11: Admin simulate mode generates auto-expiring presences ────────
    await test('Simulate mode generates fake student presences', async () => {
      const simRes = await req(port, 'POST', `/api/fests/${FEST_A}/crowd/simulate`, { count: 15 }, tokenAdminA);
      assert.equal(simRes.status, 200);
      assert.equal(simRes.body.simulated, true);
      assert.equal(simRes.body.count, 15);
      assert.equal(simRes.body.expiresInSeconds, 60);

      // Verify crowd count reflects the 15 simulated students (+ the 2 existing active students)
      const crowdRes = await req(port, 'GET', `/api/fests/${FEST_A}/crowd`, undefined, tokenAdminA);
      assert.equal(crowdRes.body.total, 17, 'Total active attendees includes simulated students');
    });

  } finally {
    server.close();
    // Clean up test records
    await prisma.crowdPresence.deleteMany({
      where: { festId: { in: [FEST_A, FEST_B, FEST_UNCAL] } },
    });
    await prisma.venueZone.deleteMany({
      where: { festId: { in: [FEST_A, FEST_B, FEST_UNCAL] } },
    });
    await prisma.venueCalibration.deleteMany({
      where: { festId: { in: [FEST_A, FEST_B, FEST_UNCAL] } },
    });
    await prisma.$disconnect();
  }

  console.log(`\n──────────────────────────────────────────────────`);
  console.log(`Results: ${passed} passed, ${failed} failed out of ${passed + failed} tests`);
  if (failed === 0) {
    console.log(`🎉 All Crowd Telemetry tests passed!\n`);
  } else {
    process.exit(1);
  }
}

runTests();
