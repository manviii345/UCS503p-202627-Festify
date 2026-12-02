import assert from 'node:assert/strict';
import {
  computeCalibration,
  computeCenterCalibration,
  generateCornerControlPoints,
  gpsToPlan,
  planToGps,
  validateControlPoints,
  haversineDistance,
  planDistanceToMeters,
  ControlPoint,
} from '../lib/geo.js';

console.log('\n🧪 Running Geo Math & Affine Transform Unit Tests...\n');

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.message}`);
    failed++;
  }
}

// ── Test 1: Known control points map back to plan coordinates (within 0.5 unit) ──
test('Known control points map back to plan coordinates within 0.5 unit', () => {
  const points: ControlPoint[] = [
    { lat: 28.6139, lng: 77.2090, x: 100, y: 150 },
    { lat: 28.6145, lng: 77.2105, x: 800, y: 200 },
    { lat: 28.6130, lng: 77.2100, x: 600, y: 650 },
  ];

  const cal = computeCalibration(points);
  assert.ok(cal.scale > 0, 'Scale must be positive');

  for (const pt of points) {
    const plan = gpsToPlan(pt.lat, pt.lng, cal);
    const errX = Math.abs(plan.x - pt.x);
    const errY = Math.abs(plan.y - pt.y);
    assert.ok(errX < 0.5, `X error ${errX} should be < 0.5 for pt (${pt.x}, ${pt.y})`);
    assert.ok(errY < 0.5, `Y error ${errY} should be < 0.5 for pt (${pt.x}, ${pt.y})`);

    // Also verify inverse transform
    const gps = planToGps(pt.x, pt.y, cal);
    assert.ok(Math.abs(gps.lat - pt.lat) < 1e-5, `Inverse lat error should be tiny`);
    assert.ok(Math.abs(gps.lng - pt.lng) < 1e-5, `Inverse lng error should be tiny`);
  }
});

// ── Test 2: Overdetermined 4-point calibration ──────────────────────────────────
test('Overdetermined 4 control points fit with low residual error (< 0.5 unit)', () => {
  // Parallelogram in lat/lng and plan units
  const p1 = { lat: 28.6130, lng: 77.2090, x: 100, y: 150 };
  const p2 = { lat: 28.6140, lng: 77.2090, x: 100, y: 550 };
  const p3 = { lat: 28.6140, lng: 77.2105, x: 700, y: 550 };
  const p4 = { lat: 28.6130, lng: 77.2105, x: 700, y: 150 };
  const points: ControlPoint[] = [p1, p2, p3, p4];

  const cal = computeCalibration(points);
  for (const pt of points) {
    const plan = gpsToPlan(pt.lat, pt.lng, cal);
    const err = Math.sqrt((plan.x - pt.x) ** 2 + (plan.y - pt.y) ** 2);
    assert.ok(err < 0.5, `Residual error ${err} should be < 0.5 for point (${pt.x}, ${pt.y})`);
  }
});

// ── Test 3: Collinear points are rejected ───────────────────────────────────────
test('Collinear control points are rejected', () => {
  // Straight line in lat/lng
  const collinearPoints: ControlPoint[] = [
    { lat: 28.6100, lng: 77.2000, x: 100, y: 100 },
    { lat: 28.6200, lng: 77.2100, x: 200, y: 200 },
    { lat: 28.6300, lng: 77.2200, x: 300, y: 300 },
  ];

  const validation = validateControlPoints(collinearPoints);
  assert.equal(validation.valid, false, 'Validation must fail for collinear points');
  assert.match(validation.error || '', /collinear/i);

  assert.throws(() => {
    computeCalibration(collinearPoints);
  }, /collinear/i);
});

// ── Test 4: Less than 3 points rejected ─────────────────────────────────────────
test('Less than 3 control points rejected', () => {
  const twoPoints = [
    { lat: 28.6139, lng: 77.2090, x: 100, y: 150 },
    { lat: 28.6145, lng: 77.2105, x: 800, y: 200 },
  ];
  const validation = validateControlPoints(twoPoints);
  assert.equal(validation.valid, false);
  assert.throws(() => computeCalibration(twoPoints as any));
});

// ── Test 5: Invalid coordinates rejected ───────────────────────────────────────
test('Invalid latitude/longitude ranges rejected', () => {
  const invalidPoints = [
    { lat: 95.0, lng: 77.2090, x: 100, y: 150 },
    { lat: 28.6145, lng: 77.2105, x: 800, y: 200 },
    { lat: 28.6130, lng: 77.2100, x: 600, y: 650 },
  ];
  const validation = validateControlPoints(invalidPoints);
  assert.equal(validation.valid, false);
});

// ── Test 6: Distance calculations ──────────────────────────────────────────────
test('Haversine and plan distance functions calculate plausible distances', () => {
  // ~111 meters for 0.001 deg lat at equator
  const dMeters = haversineDistance(0, 0, 0.001, 0);
  assert.ok(Math.abs(dMeters - 111.2) < 2.0, `Expected ~111m, got ${dMeters}`);

  const pDist = planDistanceToMeters(0, 0, 100, 0, 2); // 100 units / 2 units per meter = 50m
  assert.equal(pDist, 50);
});

// ── Test 7: Center-based calibration round-trip (< 0.5 unit error) ──────────────
test('Center-based calibration round trip (lat/lng -> x/y -> lat/lng) within 0.5 unit', () => {
  const centerParams = {
    centerLat: 30.3530, // Patiala
    centerLng: 76.3685,
    widthMeters: 300,
    heightMeters: 210,
    rotationDeg: 15,
  };

  const cal = computeCenterCalibration(centerParams);

  // Center (lat0, lng0) must map exactly to (500, 350)
  const centerPlan = gpsToPlan(centerParams.centerLat, centerParams.centerLng, cal);
  assert.ok(Math.abs(centerPlan.x - 500) < 0.1, `Center X should be 500, got ${centerPlan.x}`);
  assert.ok(Math.abs(centerPlan.y - 350) < 0.1, `Center Y should be 350, got ${centerPlan.y}`);

  // Inverse must map (500, 350) back to center lat/lng
  const centerGps = planToGps(500, 350, cal);
  assert.ok(Math.abs(centerGps.lat - centerParams.centerLat) < 1e-6);
  assert.ok(Math.abs(centerGps.lng - centerParams.centerLng) < 1e-6);

  // Test multiple arbitrary points around the campus
  const testCoords = [
    { x: 100, y: 100 },
    { x: 900, y: 100 },
    { x: 900, y: 600 },
    { x: 100, y: 600 },
    { x: 270, y: 200 },
  ];

  for (const pt of testCoords) {
    const gps = planToGps(pt.x, pt.y, cal);
    const plan = gpsToPlan(gps.lat, gps.lng, cal);
    assert.ok(Math.abs(plan.x - pt.x) < 0.5, `Round-trip error X should be < 0.5 for (${pt.x}, ${pt.y})`);
    assert.ok(Math.abs(plan.y - pt.y) < 0.5, `Round-trip error Y should be < 0.5 for (${pt.x}, ${pt.y})`);
  }

  // Corner control points generation
  const corners = generateCornerControlPoints(cal);
  assert.equal(corners.length, 4, 'Should generate 4 corner control points');
});

console.log(`\n──────────────────────────────────────────────────`);
console.log(`Results: ${passed} passed, ${failed} failed out of ${passed + failed} tests`);
if (failed > 0) {
  process.exit(1);
} else {
  console.log('🎉 All Geo unit tests passed!\n');
}

