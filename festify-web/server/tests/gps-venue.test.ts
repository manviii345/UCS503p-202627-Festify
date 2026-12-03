/**
 * GPS & Calibration Integration Tests
 *
 * Covers:
 * 1. Calibration endpoint:
 *    - Admin owner OK (200)
 *    - Other admin 403
 *    - Student 403
 *    - Invalid input 400 (fewer than 3 points, collinear, out of bounds lat/lng)
 *    - GET calibration (200 when calibrated, 404 when not)
 * 2. Locate with lat/lng:
 *    - No calibration returns 409
 *    - Inside a zone returns matched zone & insideVenue=true
 *    - Near a landmark returns nearestLandmark & distanceMeters
 *    - Far outside venue returns insideVenue=false and zone=null
 */

process.env.ENABLE_CROWD_SIMULATE = 'true'; // tests use the dev-only x/y plan-coordinate path

import express from 'express';
import http from 'http';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import venueRoutes from '../routes/venue.js';
import { ControlPoint, planToGps, computeCalibration } from '../lib/geo.js';

const JWT_SECRET = process.env.JWT_SECRET || 'supersecret';
const TEST_PORT = 0;

function makeToken(id: number, role = 'ADMIN'): string {
  return jwt.sign({ id, username: `user${id}`, role }, JWT_SECRET, { expiresIn: '1h' });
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
  const data = await res.json();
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
  const FEST_A = 1;
  const FEST_B = 2;
  const STUDENT_ID = 99;

  const tokenAdminA = makeToken(FEST_A, 'ADMIN');
  const tokenAdminB = makeToken(FEST_B, 'ADMIN');
  const tokenStudent = makeToken(STUDENT_ID, 'STUDENT');

  await prisma.user.upsert({
    where: { id: FEST_A },
    update: {},
    create: { id: FEST_A, username: 'gps_admin_a', password: 'password', role: 'ADMIN' },
  });
  await prisma.user.upsert({
    where: { id: FEST_B },
    update: {},
    create: { id: FEST_B, username: 'gps_admin_b', password: 'password', role: 'ADMIN' },
  });
  await prisma.user.upsert({
    where: { id: STUDENT_ID },
    update: {},
    create: { id: STUDENT_ID, username: 'gps_student', password: 'password', role: 'STUDENT' },
  });

  if ((prisma as any).fest) {
    await (prisma as any).fest.upsert({
      where: { id: FEST_A },
      update: {},
      create: { id: FEST_A, name: 'GPS Fest A', ownerId: FEST_A },
    });
    await (prisma as any).fest.upsert({
      where: { id: FEST_B },
      update: {},
      create: { id: FEST_B, name: 'GPS Fest B', ownerId: FEST_B },
    });
  }

  // Clean existing test calibrations and zones
  await prisma.venueCalibration.deleteMany({ where: { festId: { in: [FEST_A, FEST_B] } } });
  await prisma.venueZone.deleteMany({ where: { festId: { in: [FEST_A, FEST_B] } } });

  await new Promise<void>((resolve) => server.listen(TEST_PORT, resolve));
  const port = getPort(server);
  console.log(`\n🧪 GPS & Calibration Test server running on port ${port}\n`);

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

  // ── Reference Control Points for Fest A ─────────────────────────────────────
  // Coordinates mapping campus 1000x700
  const validPoints: ControlPoint[] = [
    { lat: 28.6130, lng: 77.2090, x: 100, y: 100 },
    { lat: 28.6130, lng: 77.2110, x: 900, y: 100 },
    { lat: 28.6145, lng: 77.2110, x: 900, y: 600 },
    { lat: 28.6145, lng: 77.2090, x: 100, y: 600 },
  ];
  const calExpected = computeCalibration(validPoints);

  // ── Seed a test zone and a test landmark for Fest A ────────────────────────
  await prisma.venueZone.create({
    data: {
      name: 'Main Stage Ground',
      type: 'zone',
      category: 'stage',
      coordinates: JSON.stringify([[200, 200], [500, 200], [500, 450], [200, 450]]),
      festId: FEST_A,
    },
  });

  await prisma.venueZone.create({
    data: {
      name: 'Central Information Booth',
      type: 'landmark',
      category: 'other',
      coordinates: JSON.stringify([750, 350]),
      festId: FEST_A,
    },
  });

  // ── Test 1: Locate before calibration returns 409 ──────────────────────────
  await test('POST /venue/locate with lat/lng returns 409 when no calibration exists', async () => {
    const r = await req(port, 'POST', `/api/fests/${FEST_A}/venue/locate`, {
      lat: 28.6135,
      lng: 77.2095,
    });
    assert.equal(r.status, 409, `Expected 409 Conflict, got ${r.status}`);
    assert.match(r.body.error, /calibrated/i);
  });

  // ── Test 2: Calibration endpoint - Student 403 ─────────────────────────────
  await test('POST /venue/calibration — student rejected with 403', async () => {
    const r = await req(
      port,
      'POST',
      `/api/fests/${FEST_A}/venue/calibration`,
      { controlPoints: validPoints },
      tokenStudent
    );
    assert.equal(r.status, 403, `Expected 403, got ${r.status}`);
  });

  // ── Test 3: Calibration endpoint - Other Admin 403 ─────────────────────────
  await test('POST /venue/calibration — other admin rejected with 403', async () => {
    const r = await req(
      port,
      'POST',
      `/api/fests/${FEST_A}/venue/calibration`,
      { controlPoints: validPoints },
      tokenAdminB
    );
    assert.equal(r.status, 403, `Expected 403, got ${r.status}`);
  });

  // ── Test 4: Calibration endpoint - Invalid input 400 (collinear) ───────────
  await test('POST /venue/calibration — collinear points rejected with 400', async () => {
    const collinear = [
      { lat: 28.6100, lng: 77.2000, x: 100, y: 100 },
      { lat: 28.6200, lng: 77.2100, x: 200, y: 200 },
      { lat: 28.6300, lng: 77.2200, x: 300, y: 300 },
    ];
    const r = await req(
      port,
      'POST',
      `/api/fests/${FEST_A}/venue/calibration`,
      { controlPoints: collinear },
      tokenAdminA
    );
    assert.equal(r.status, 400, `Expected 400, got ${r.status}`);
    assert.match(r.body.error, /collinear/i);
  });

  // ── Test 5: Calibration endpoint - Invalid input 400 (< 3 points) ─────────
  await test('POST /venue/calibration — less than 3 points rejected with 400', async () => {
    const r = await req(
      port,
      'POST',
      `/api/fests/${FEST_A}/venue/calibration`,
      { controlPoints: [validPoints[0], validPoints[1]] },
      tokenAdminA
    );
    assert.equal(r.status, 400, `Expected 400, got ${r.status}`);
  });

  // ── Test 6: Calibration endpoint - Admin Owner OK ──────────────────────────
  await test('POST /venue/calibration — admin owner succeeds (200/201)', async () => {
    const r = await req(
      port,
      'POST',
      `/api/fests/${FEST_A}/venue/calibration`,
      { controlPoints: validPoints },
      tokenAdminA
    );
    assert.equal(r.status, 200, `Expected 200, got ${r.status}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.festId, FEST_A);
    assert.ok(r.body.scale > 0, 'Expected positive scale factor');
    assert.ok(r.body.transform, 'Expected transform parameters in response');
  });

  // ── Test 7: GET /venue/calibration ─────────────────────────────────────────
  await test('GET /venue/calibration returns saved calibration', async () => {
    const r = await req(port, 'GET', `/api/fests/${FEST_A}/venue/calibration`);
    assert.equal(r.status, 200);
    assert.equal(r.body.festId, FEST_A);
    assert.equal(r.body.controlPoints.length, 4);
    assert.ok(r.body.scale > 0);
  });

  // ── Test 8: Locate by GPS - Inside a zone ──────────────────────────────────
  await test('POST /venue/locate with lat/lng — inside a zone', async () => {
    // Stage zone is around x: 350, y: 325
    const stageGps = planToGps(350, 325, calExpected);
    const r = await req(port, 'POST', `/api/fests/${FEST_A}/venue/locate`, {
      lat: stageGps.lat,
      lng: stageGps.lng,
      accuracy: 8.5,
    });
    assert.equal(r.status, 200, `Expected 200, got ${r.status}`);
    assert.equal(r.body.insideVenue, true);
    assert.ok(r.body.zone, 'Expected matched zone');
    assert.equal(r.body.zone.name, 'Main Stage Ground');
    assert.ok(Math.abs(r.body.x - 350) < 5, `Expected x near 350, got ${r.body.x}`);
    assert.ok(Math.abs(r.body.y - 325) < 5, `Expected y near 325, got ${r.body.y}`);
    assert.equal(r.body.accuracy, 8.5);
  });

  // ── Test 9: Locate by GPS - Near a landmark ────────────────────────────────
  await test('POST /venue/locate with lat/lng — near a landmark', async () => {
    // Landmark is at x: 750, y: 350. Stand 5 plan units away (~2 meters)
    const landmarkGps = planToGps(755, 350, calExpected);
    const r = await req(port, 'POST', `/api/fests/${FEST_A}/venue/locate`, {
      lat: landmarkGps.lat,
      lng: landmarkGps.lng,
      accuracy: 5.0,
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.insideVenue, true);
    assert.ok(r.body.nearestLandmark, 'Expected nearestLandmark');
    assert.equal(r.body.nearestLandmark.name, 'Central Information Booth');
    assert.ok(r.body.distanceMeters !== null && r.body.distanceMeters < 15, `Expected small distance to landmark, got ${r.body.distanceMeters}m`);
  });

  // ── Test 10: Locate by GPS - Far outside venue ─────────────────────────────
  await test('POST /venue/locate with lat/lng — far outside venue', async () => {
    // London coordinates (thousands of km away)
    const r = await req(port, 'POST', `/api/fests/${FEST_A}/venue/locate`, {
      lat: 51.5074,
      lng: -0.1278,
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.insideVenue, false, 'Expected insideVenue=false for faraway point');
    assert.equal(r.body.zone, null, 'Expected zone=null when outside venue');
    assert.ok(r.body.distanceFromCenter > 100000, `Expected large distance from center, got ${r.body.distanceFromCenter}m`);
    assert.ok(r.body.distanceMeters > 100000, `Expected distanceMeters > 100km when outside, got ${r.body.distanceMeters}`);
  });

  // ── Test 11: Venue Centre Calibration (1-Click Setup) ───────────────────────
  await test('POST /venue/calibration with venue centre parameters succeeds (200)', async () => {
    const centerPayload = {
      centerLat: 30.3530, // Patiala
      centerLng: 76.3685,
      widthMeters: 300,
      heightMeters: 210,
      rotationDeg: 10,
    };
    const r = await req(
      port,
      'POST',
      `/api/fests/${FEST_A}/venue/calibration`,
      centerPayload,
      tokenAdminA
    );
    assert.equal(r.status, 200);
    assert.equal(r.body.type, 'center');
    assert.equal(r.body.center.lat, 30.3530);
    assert.equal(r.body.center.lng, 76.3685);
    assert.equal(r.body.widthMeters, 300);
    assert.equal(r.body.heightMeters, 210);
    assert.ok(r.body.scale > 0);
    assert.ok(Array.isArray(r.body.controlPoints) && r.body.controlPoints.length === 4);
  });

  // ── Test 12: Venue Centre Calibration with Invalid Inputs (400) ─────────────
  await test('POST /venue/calibration with invalid center inputs rejected with 400', async () => {
    // Invalid lat (> 90)
    const r1 = await req(
      port,
      'POST',
      `/api/fests/${FEST_A}/venue/calibration`,
      { centerLat: 99.0, centerLng: 76.3685, widthMeters: 300, heightMeters: 210 },
      tokenAdminA
    );
    assert.equal(r1.status, 400);

    // Negative width
    const r2 = await req(
      port,
      'POST',
      `/api/fests/${FEST_A}/venue/calibration`,
      { centerLat: 30.3530, centerLng: 76.3685, widthMeters: -50, heightMeters: 210 },
      tokenAdminA
    );
    assert.equal(r2.status, 400);
  });

  // ── Test 13: Scripted Simulate-Mode Walk Path ───────────────────────────────
  await test('Scripted simulate-mode test: walk path coordinates match zones and landmarks', async () => {
    // Step 1: Walk to Main Stage Ground zone (inside [200, 200] to [500, 450])
    const r1 = await req(port, 'POST', `/api/fests/${FEST_A}/venue/locate`, {
      x: 350,
      y: 300,
      accuracy: 5,
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.body.insideVenue, true);
    assert.ok(r1.body.zone);
    assert.equal(r1.body.zone.name, 'Main Stage Ground');

    // Step 2: Walk to Central Information Booth landmark (at [750, 350])
    const r2 = await req(port, 'POST', `/api/fests/${FEST_A}/venue/locate`, {
      x: 752,
      y: 351,
      accuracy: 5,
    });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.insideVenue, true);
    assert.ok(r2.body.nearestLandmark);
    assert.equal(r2.body.nearestLandmark.name, 'Central Information Booth');
    assert.ok(r2.body.distanceMeters < 5, 'Near landmark distance should be < 5m');

    // Step 3: Outside venue bounds (e.g. x: 500, y: -50)
    const r3 = await req(port, 'POST', `/api/fests/${FEST_A}/venue/locate`, {
      x: 500,
      y: -50,
      accuracy: 10,
    });
    assert.equal(r3.status, 200);
    assert.equal(r3.body.insideVenue, false);
    assert.equal(r3.body.zone, null);
    assert.ok(r3.body.distanceFromCenter > 0);
  });


  // ── Cleanup ────────────────────────────────────────────────────────────────
  await prisma.venueCalibration.deleteMany({ where: { festId: { in: [FEST_A, FEST_B] } } });
  await prisma.venueZone.deleteMany({ where: { festId: { in: [FEST_A, FEST_B] } } });
  await prisma.$disconnect();
  server.close();

  console.log(`\n${'─'.repeat(50)}`);
  console.log(`Results: ${passed} passed, ${failed} failed out of ${passed + failed} tests`);
  if (failed > 0) {
    process.exit(1);
  } else {
    console.log('🎉 All GPS & Calibration tests passed!\n');
  }
}

runTests().catch((e) => {
  console.error('GPS test runner crashed:', e);
  process.exit(1);
});
