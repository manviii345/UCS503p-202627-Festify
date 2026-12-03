import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { authenticateJWT, requireAdmin, AuthRequest } from '../middleware/auth.js';
import { broadcastCrowdUpdate, broadcastPresence, broadcastCalibration } from '../socket.js';
import {
  computeCalibration,
  computeCenterCalibration,
  generateCornerControlPoints,
  gpsToPlan,
  validateControlPoints,
  planDistanceToMeters,
  haversineDistance,
  AffineCalibration,
  ControlPoint,
} from '../lib/geo.js';

const router = Router({ mergeParams: true });
const prisma = new PrismaClient();

function pointInPolygon(px: number, py: number, polygon: number[][]): boolean {
  let inside = false;
  const n = polygon.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    const intersects =
      yi > py !== yj > py &&
      px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function parseCalibrationRecord(cal: any): {
  type: 'center' | 'points';
  transform: AffineCalibration;
  controlPoints: ControlPoint[];
  center: { lat: number; lng: number };
  widthMeters: number;
  heightMeters: number;
  rotationDeg: number;
} {
  const parsed = JSON.parse(cal.controlPoints);
  if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    (parsed.type === 'center' || parsed.centerLat !== undefined)
  ) {
    const transform = computeCenterCalibration(parsed);
    const controlPoints =
      parsed.controlPoints && Array.isArray(parsed.controlPoints) && parsed.controlPoints.length >= 3
        ? parsed.controlPoints
        : generateCornerControlPoints(transform);
    return {
      type: 'center',
      transform,
      controlPoints,
      center: { lat: parsed.centerLat, lng: parsed.centerLng },
      widthMeters: parsed.widthMeters || 300,
      heightMeters: parsed.heightMeters || 210,
      rotationDeg: parsed.rotationDeg || 0,
    };
  }

  // Legacy or explicit ControlPoint[] array
  const controlPoints = parsed as ControlPoint[];
  const transform = computeCalibration(controlPoints);
  return {
    type: 'points',
    transform,
    controlPoints,
    center: { lat: transform.lat0, lng: transform.lng0 },
    widthMeters: Math.round((1000 / transform.scale) * 10) / 10,
    heightMeters: Math.round((700 / transform.scale) * 10) / 10,
    rotationDeg: 0,
  };
}

const DEFAULT_VENUE_ZONES = [
  { name: 'North Gate (Main Entry)', type: 'zone', category: 'gate', color: '#EC6484', icon: '🚪', description: 'Main entry gate. Show your QR pass here. Open 8 AM – 11 PM.', coordinates: [[420, 10], [580, 10], [580, 70], [420, 70]] },
  { name: 'South Gate (Exit Only)', type: 'zone', category: 'gate', color: '#EC6484', icon: '🚪', description: 'Exit-only gate. Emergency access available.', coordinates: [[400, 630], [600, 630], [600, 695], [400, 695]] },
  { name: 'East Gate (Parking Entry)', type: 'zone', category: 'gate', color: '#EC6484', icon: '🚪', description: 'Dedicated entry for vehicles. Connect to Parking Lot.', coordinates: [[920, 280], [995, 280], [995, 420], [920, 420]] },
  { name: 'Open Air Amphitheatre', type: 'zone', category: 'stage', color: '#F06E38', icon: '🎭', description: 'Main stage for Battle of Bands, cultural performances & DJ night. Capacity 800.', coordinates: [[80, 90], [460, 90], [460, 310], [80, 310]] },
  { name: 'Indoor Auditorium', type: 'zone', category: 'stage', color: '#F06E38', icon: '🎤', description: 'Air-conditioned auditorium for talks, stand-up comedy & classical dance. Capacity 400.', coordinates: [[540, 90], [880, 90], [880, 260], [540, 260]] },
  { name: 'Food Court A', type: 'zone', category: 'food', color: '#F4C430', icon: '🍕', description: 'Fast food, beverages & desserts. Stalls: Burger King, rolls, momos.', coordinates: [[80, 340], [320, 340], [320, 500], [80, 500]] },
  { name: 'Food Court B', type: 'zone', category: 'food', color: '#F4C430', icon: '🍜', description: 'South Indian, Chinese, and North Indian thalis. Vegetarian-friendly zone.', coordinates: [[350, 340], [590, 340], [590, 500], [350, 500]] },
  { name: 'Street Food Alley', type: 'zone', category: 'food', color: '#F4C430', icon: '🌮', description: 'Chaat, pani puri, corn, juice stalls. Open till 1 AM.', coordinates: [[620, 290], [880, 290], [880, 440], [620, 440]] },
  { name: 'Parking Lot', type: 'zone', category: 'parking', color: '#9CA3AF', icon: '🅿️', description: 'Two-wheeler and four-wheeler parking. Free for registered participants.', coordinates: [[700, 470], [920, 470], [920, 620], [700, 620]] },
  { name: 'Registration Desk', type: 'landmark', category: 'registration', color: '#6366F1', icon: '📋', description: 'Collect wristbands, QR passes & event kits here. Opens 7:30 AM.', coordinates: [240, 530] },
  { name: 'First Aid Centre', type: 'landmark', category: 'firstaid', color: '#EF4444', icon: '🏥', description: '24/7 medical assistance. Staffed by MBBS doctors & paramedics.', coordinates: [500, 530] },
  { name: 'Restrooms (Block A)', type: 'landmark', category: 'restroom', color: '#06B6D4', icon: '🚻', description: 'Clean restrooms with attendants. Near food courts.', coordinates: [160, 560] },
  { name: 'Restrooms (Block B)', type: 'landmark', category: 'restroom', color: '#06B6D4', icon: '🚻', description: 'Additional restroom block near auditorium.', coordinates: [760, 190] },
  { name: 'Info & Help Booth', type: 'landmark', category: 'other', color: '#8B5CF6', icon: 'ℹ️', description: 'Volunteers available to assist. Lost & found, schedule updates.', coordinates: [500, 360] },
];

/**
 * GET /api/fests/:festId/venue
 * Public. Returns all venue zones for the given fest (admin user id).
 * Response: { festId, zones: VenueZone[] } where coordinates is parsed back to array.
 */
router.get('/:festId/venue', async (req, res) => {
  const festId = Number(req.params.festId) || 1;

  try {
    let zones = await prisma.venueZone.findMany({
      where: { festId },
      orderBy: { createdAt: 'asc' },
    });

    if (zones.length === 0) {
      for (const z of DEFAULT_VENUE_ZONES) {
        await prisma.venueZone.create({
          data: {
            name: z.name,
            type: z.type,
            category: z.category,
            color: z.color,
            icon: z.icon,
            description: z.description,
            coordinates: JSON.stringify(z.coordinates),
            festId,
          },
        });
      }
      zones = await prisma.venueZone.findMany({
        where: { festId },
        orderBy: { createdAt: 'asc' },
      });
    }

    const parsed = zones.map((z) => ({
      ...z,
      coordinates: typeof z.coordinates === 'string' ? JSON.parse(z.coordinates) : z.coordinates,
    }));

    res.json({ festId, zones: parsed });
  } catch (error) {
    console.error('GET /venue error:', error);
    res.status(500).json({ error: 'Failed to fetch venue zones' });
  }
});

/**
 * GET /api/fests/:festId/venue/calibration
 * Returns the GPS calibration for the given fest.
 */
router.get('/:festId/venue/calibration', async (req, res) => {
  const festId = Number(req.params.festId);
  if (isNaN(festId)) {
    return res.status(400).json({ error: 'Invalid festId' });
  }

  try {
    const cal = await prisma.venueCalibration.findUnique({
      where: { festId },
    });

    if (!cal) {
      return res.status(404).json({ error: 'Calibration not found', calibration: null });
    }

    const { type, transform, controlPoints, center, widthMeters, heightMeters, rotationDeg } =
      parseCalibrationRecord(cal);

    res.json({
      id: cal.id,
      festId: cal.festId,
      type,
      center,
      widthMeters,
      heightMeters,
      rotationDeg,
      controlPoints,
      transform,
      scale: transform.scale,
      createdAt: cal.createdAt,
    });
  } catch (error) {
    console.error('GET /venue/calibration error:', error);
    res.status(500).json({ error: 'Failed to fetch calibration' });
  }
});

/**
 * POST /api/fests/:festId/venue/calibration
 * Admin-only, owner-only. Sets or updates GPS calibration.
 * Supports:
 * 1. Venue centre: { centerLat, centerLng, widthMeters?, heightMeters?, rotationDeg? }
 * 2. 3-point affine: { controlPoints: [{lat, lng, x, y}, ...] }
 */
router.post(
  '/:festId/venue/calibration',
  authenticateJWT,
  requireAdmin,
  async (req: AuthRequest, res) => {
    const festId = Number(req.params.festId);
    if (isNaN(festId)) {
      return res.status(400).json({ error: 'Invalid festId' });
    }

    // Tenant isolation: caller must own this fest
    const fest = await prisma.fest.findUnique({ where: { id: festId } });
    const isOwner = req.user!.id === festId || (fest && fest.ownerId === req.user!.id);
    if (!isOwner) {
      return res.status(403).json({
        error: 'Forbidden: you can only calibrate your own fest',
      });
    }

    const body = req.body || {};

    try {
      // 1. Center-based calibration
      if (body.centerLat !== undefined || body.type === 'center') {
        const centerLat = Number(body.centerLat);
        const centerLng = Number(body.centerLng);
        const widthMeters = body.widthMeters !== undefined ? Number(body.widthMeters) : 300;
        const heightMeters = body.heightMeters !== undefined ? Number(body.heightMeters) : 210;
        const rotationDeg = body.rotationDeg !== undefined ? Number(body.rotationDeg) : 0;

        if (isNaN(centerLat) || centerLat < -90 || centerLat > 90) {
          return res.status(400).json({ error: 'centerLat must be a number between -90 and 90' });
        }
        if (isNaN(centerLng) || centerLng < -180 || centerLng > 180) {
          return res.status(400).json({ error: 'centerLng must be a number between -180 and 180' });
        }
        if (isNaN(widthMeters) || widthMeters <= 0) {
          return res.status(400).json({ error: 'widthMeters must be a positive number' });
        }
        if (isNaN(heightMeters) || heightMeters <= 0) {
          return res.status(400).json({ error: 'heightMeters must be a positive number' });
        }

        const transform = computeCenterCalibration({
          centerLat,
          centerLng,
          widthMeters,
          heightMeters,
          rotationDeg,
        });

        const controlPoints = generateCornerControlPoints(transform);

        const recordPayload = {
          type: 'center',
          centerLat,
          centerLng,
          widthMeters,
          heightMeters,
          rotationDeg,
          controlPoints,
        };

        const calibration = await prisma.venueCalibration.upsert({
          where: { festId },
          update: { controlPoints: JSON.stringify(recordPayload) },
          create: { festId, controlPoints: JSON.stringify(recordPayload) },
        });

        broadcastCalibration(festId);
        return res.status(200).json({
          id: calibration.id,
          festId,
          type: 'center',
          center: { lat: centerLat, lng: centerLng },
          widthMeters,
          heightMeters,
          rotationDeg,
          controlPoints,
          transform,
          scale: transform.scale,
          createdAt: calibration.createdAt,
        });
      }

      // 2. Control points / 3-point calibration
      const { controlPoints } = body;
      const validation = validateControlPoints(controlPoints);
      if (!validation.valid) {
        return res.status(400).json({ error: validation.error });
      }

      const transform = computeCalibration(controlPoints);

      const calibration = await prisma.venueCalibration.upsert({
        where: { festId },
        update: {
          controlPoints: JSON.stringify(controlPoints),
        },
        create: {
          festId,
          controlPoints: JSON.stringify(controlPoints),
        },
      });

      broadcastCalibration(festId);
      res.status(200).json({
        id: calibration.id,
        festId,
        type: 'points',
        center: { lat: transform.lat0, lng: transform.lng0 },
        widthMeters: Math.round((1000 / transform.scale) * 10) / 10,
        heightMeters: Math.round((700 / transform.scale) * 10) / 10,
        rotationDeg: 0,
        controlPoints,
        transform,
        scale: transform.scale,
        createdAt: calibration.createdAt,
      });
    } catch (error: any) {
      console.error('POST /venue/calibration error:', error);
      res.status(400).json({ error: error.message || 'Failed to compute calibration' });
    }
  }
);


/**
 * POST /api/fests/:festId/venue/zones
 * Admin-only. Creates a new venue zone.
 * Enforces tenant isolation: the authenticated admin must own this festId (festId === req.user.id).
 *
 * Body: { name, type, category, coordinates, color?, description?, icon? }
 *   coordinates: number[][] for zones, [number, number] for landmarks
 */
router.post('/:festId/venue/zones', authenticateJWT, requireAdmin, async (req: AuthRequest, res) => {
  const festId = Number(req.params.festId);
  if (isNaN(festId)) {
    return res.status(400).json({ error: 'Invalid festId' });
  }

  const fest = await prisma.fest.findUnique({ where: { id: festId } });
  const isOwner = req.user!.id === festId || (fest && fest.ownerId === req.user!.id);
  if (!isOwner) {
    return res.status(403).json({
      error: 'Forbidden: you can only manage zones for your own fest',
    });
  }

  const { name, type = 'zone', category = 'other', coordinates, color = '#F4C430', description, icon } = req.body;

  if (!name || !coordinates || !Array.isArray(coordinates)) {
    return res.status(400).json({ error: 'name and coordinates (array) are required' });
  }

  try {
    const zone = await prisma.venueZone.create({
      data: {
        name,
        type,
        category,
        coordinates: JSON.stringify(coordinates),
        color,
        description,
        icon,
        festId,
      },
    });

    res.status(201).json({ ...zone, coordinates: JSON.parse(zone.coordinates) });
  } catch (error) {
    console.error('POST /venue/zones error:', error);
    res.status(500).json({ error: 'Failed to create venue zone' });
  }
});

/**
 * Shared helper to resolve coordinates (lat/lng or x/y) against venue calibration and zones.
 * Reused by both POST /venue/locate and POST /crowd/ping to ensure 100% DRY consistency.
 */
export interface LocateCoordinatesInput {
  x?: number;
  y?: number;
  lat?: number;
  lng?: number;
  accuracy?: number;
}

export interface ResolvedLocation {
  targetX: number;
  targetY: number;
  scale: number;
  distanceFromCenter: number;
  insideVenue: boolean;
  matchedZone: any | null;
  nearestLandmark: any | null;
  nearestGate: any | null;
  distanceMeters: number;
  accuracy: number | null;
}

export async function resolveVenueCoordinates(
  festId: number,
  coords: LocateCoordinatesInput,
  options: { requireCalibration?: boolean } = {}
): Promise<{ error?: string; status?: number; data?: ResolvedLocation }> {
  const { x, y, lat, lng, accuracy } = coords;
  const targetAccuracy = typeof accuracy === 'number' ? accuracy : null;

  const calibrationRecord = await prisma.venueCalibration.findUnique({
    where: { festId },
  });

  if (options.requireCalibration && !calibrationRecord) {
    return {
      error: 'Venue has not been calibrated with GPS coordinates yet. Please calibrate the map first.',
      status: 409,
    };
  }

  let targetX: number;
  let targetY: number;
  let scale = 1.0;
  let distanceFromCenter = 0;

  if (typeof lat === 'number' && typeof lng === 'number') {
    if (!calibrationRecord) {
      return {
        error: 'Venue has not been calibrated with GPS coordinates yet. Please calibrate the map first.',
        status: 409,
      };
    }

    const { transform } = parseCalibrationRecord(calibrationRecord);
    const planPt = gpsToPlan(lat, lng, transform);
    targetX = planPt.x;
    targetY = planPt.y;
    scale = transform.scale;
    distanceFromCenter = Math.round(haversineDistance(lat, lng, transform.lat0, transform.lng0) * 10) / 10;
  } else if (typeof x === 'number' && typeof y === 'number') {
    // Direct plan coordinates are a dev/test escape hatch only. In production the
    // map must reflect real device GPS, so x/y bodies are rejected unless the
    // simulate flag is explicitly enabled.
    if (process.env.ENABLE_CROWD_SIMULATE !== 'true') {
      return {
        error: 'Body must include real device GPS coordinates { lat: number, lng: number }',
        status: 400,
      };
    }
    targetX = x;
    targetY = y;
    if (calibrationRecord) {
      try {
        const { transform } = parseCalibrationRecord(calibrationRecord);
        scale = transform.scale;
      } catch {
        scale = 1.0;
      }
    }
    distanceFromCenter = Math.round(planDistanceToMeters(targetX, targetY, 500, 350, scale) * 10) / 10;
  } else {
    return {
      error: 'Body must include either { lat: number, lng: number } or { x: number, y: number }',
      status: 400,
    };
  }

  // Check plan boundaries (1000 x 700)
  const insideVenue = targetX >= 0 && targetX <= 1000 && targetY >= 0 && targetY <= 700;

  const zones = await prisma.venueZone.findMany({ where: { festId } });

  let matchedZone: (typeof zones[number] & { coordinates: any }) | null = null;
  let nearestLandmark: (typeof zones[number] & { coordinates: any }) | null = null;
  let nearestGate: (typeof zones[number] & { coordinates: any }) | null = null;
  let minLandmarkDist = Infinity;
  let minGateDist = Infinity;

  // 1. Ray-cast point-in-polygon for zones
  if (insideVenue) {
    for (const z of zones) {
      const parsedCoords = JSON.parse(z.coordinates);
      if (z.type === 'zone') {
        if (pointInPolygon(targetX, targetY, parsedCoords as number[][])) {
          matchedZone = { ...z, coordinates: parsedCoords };
          break;
        }
      }
    }
  }

  // 2. Find nearest landmark and nearest gate
  for (const z of zones) {
    const parsedCoords = JSON.parse(z.coordinates);
    if (z.type === 'landmark') {
      const [lx, ly] = parsedCoords as [number, number];
      const dist = Math.sqrt((targetX - lx) ** 2 + (targetY - ly) ** 2);
      if (dist < minLandmarkDist) {
        minLandmarkDist = dist;
        nearestLandmark = { ...z, coordinates: parsedCoords };
      }
    }
    if (z.category === 'gate') {
      let gx = 500, gy = 350;
      if (z.type === 'landmark') {
        [gx, gy] = parsedCoords as [number, number];
      } else if (Array.isArray(parsedCoords) && parsedCoords.length > 0) {
        gx = parsedCoords.reduce((s: number, p: number[]) => s + p[0], 0) / parsedCoords.length;
        gy = parsedCoords.reduce((s: number, p: number[]) => s + p[1], 0) / parsedCoords.length;
      }
      const gDist = Math.sqrt((targetX - gx) ** 2 + (targetY - gy) ** 2);
      if (gDist < minGateDist) {
        minGateDist = gDist;
        nearestGate = { ...z, coordinates: parsedCoords };
      }
    }
  }

  // Distance to nearest landmark in meters
  let landmarkDistanceMeters: number | null = null;
  if (nearestLandmark && scale > 0) {
    landmarkDistanceMeters = planDistanceToMeters(
      targetX,
      targetY,
      nearestLandmark.coordinates[0],
      nearestLandmark.coordinates[1],
      scale
    );
    landmarkDistanceMeters = Math.round(landmarkDistanceMeters * 10) / 10;
  }

  const distanceMeters = insideVenue ? (landmarkDistanceMeters ?? distanceFromCenter) : distanceFromCenter;

  return {
    data: {
      targetX,
      targetY,
      scale,
      distanceFromCenter,
      insideVenue,
      matchedZone,
      nearestLandmark,
      nearestGate,
      distanceMeters,
      accuracy: targetAccuracy,
    },
  };
}

/**
 * POST /api/fests/:festId/venue/locate
 * Public. Accepts either:
 *   1. GPS: { lat: number, lng: number, accuracy?: number }
 *   2. Plan units: { x: number, y: number, accuracy?: number }
 *
 * Converts GPS coordinates via the fest's VenueCalibration (center-based or 3-point affine).
 * Returns { x, y, zone, nearestLandmark, nearestGate, distanceMeters, distanceFromCenter, accuracy, insideVenue }.
 * If lat/lng given but no calibration exists -> 409 Conflict.
 * If point falls outside plan bounds (0..1000 x 0..700) -> insideVenue=false.
 */
router.post('/:festId/venue/locate', async (req, res) => {
  const festId = Number(req.params.festId);
  if (isNaN(festId)) {
    return res.status(400).json({ error: 'Invalid festId' });
  }

  try {
    const result = await resolveVenueCoordinates(festId, req.body, { requireCalibration: false });
    if (result.error) {
      return res.status(result.status || 400).json({ error: result.error });
    }

    const { targetX, targetY, matchedZone, nearestLandmark, nearestGate, distanceMeters, distanceFromCenter, accuracy, insideVenue } = result.data!;

    // Legacy compatibility: If no zone matched, but near a landmark within 30 units
    let minLandmarkDist = Infinity;
    if (nearestLandmark) {
      minLandmarkDist = Math.sqrt((targetX - nearestLandmark.coordinates[0]) ** 2 + (targetY - nearestLandmark.coordinates[1]) ** 2);
    }
    const finalZone = matchedZone || (minLandmarkDist <= 30 && insideVenue ? nearestLandmark : null);

    res.json({
      x: Math.round(targetX * 10) / 10,
      y: Math.round(targetY * 10) / 10,
      zone: finalZone,
      nearestLandmark,
      nearestGate,
      distanceMeters,
      distanceFromCenter,
      accuracy,
      insideVenue,
    });
  } catch (error) {
    console.error('POST /venue/locate error:', error);
    res.status(500).json({ error: 'Failed to locate position on venue map' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// CROWD PRESENCE & GPS TELEMETRY ROUTES
// ─────────────────────────────────────────────────────────────────────────────

/**
 * POST /api/fests/:festId/crowd/ping
 * Student JWT required.
 * Accepts: { lat, lng, accuracy } from the device GPS. { x, y } plan coordinates are dev/test only (ENABLE_CROWD_SIMULATE).
 * - Reuses calibration + pointInPolygon logic from resolveVenueCoordinates.
 * - 409 if venue is not calibrated.
 * - Ignores accuracy > 50 m.
 * - Upserts CrowdPresence (exactly one row per user, zero history).
 */
router.post('/:festId/crowd/ping', authenticateJWT, async (req: AuthRequest, res) => {
  const festId = Number(req.params.festId);
  if (isNaN(festId)) {
    return res.status(400).json({ error: 'Invalid festId' });
  }

  try {
    // 1. Verify venue calibration first -> 409 if uncalibrated
    const calibrationRecord = await prisma.venueCalibration.findUnique({
      where: { festId },
    });
    if (!calibrationRecord) {
      return res.status(409).json({
        error: 'Venue has not been calibrated with GPS coordinates yet. Please calibrate the map first.',
      });
    }

    // 2. Accuracy check: ignore accuracy > 50 m
    const accuracy = typeof req.body.accuracy === 'number' ? req.body.accuracy : 5;
    if (accuracy > 50) {
      return res.json({
        ignored: true,
        reason: 'Low accuracy (> 50m) ignored for crowd counting',
      });
    }

    // 3. Resolve position and zone containment
    const result = await resolveVenueCoordinates(festId, req.body, { requireCalibration: true });
    if (result.error) {
      return res.status(result.status || 400).json({ error: result.error });
    }

    const { targetX, targetY, matchedZone, insideVenue } = result.data!;
    const zoneId = matchedZone ? matchedZone.id : null;

    // 4. Upsert single row per user (no historical trail)
    const presence = await prisma.crowdPresence.upsert({
      where: { userId: req.user!.id },
      create: {
        userId: req.user!.id,
        festId,
        zoneId,
        x: targetX,
        y: targetY,
        accuracy,
      },
      update: {
        festId,
        zoneId,
        x: targetX,
        y: targetY,
        accuracy,
        updatedAt: new Date(),
      },
    });

    // 5a. Live presence dot (role + name + map position) for the map
    broadcastPresence(festId, {
      userId: req.user!.id,
      role: req.user!.role,
      name: req.user!.username,
      x: targetX,
      y: targetY,
      zoneId,
      insideVenue,
      at: new Date().toISOString(),
    });

    // 5. Broadcast real-time push update to Socket.IO room
    broadcastCrowdUpdate(festId, {
      userId: req.user!.id,
      zoneId,
      insideVenue,
      at: new Date().toISOString(),
    });

    res.json({
      success: true,
      zoneId: presence.zoneId,
      insideVenue,
      updatedAt: presence.updatedAt,
    });
  } catch (error) {
    console.error('POST /crowd/ping error:', error);
    res.status(500).json({ error: 'Failed to record crowd presence' });
  }
});

/**
 * DELETE /api/fests/:festId/crowd/ping
 * Opt-out: deletes the caller's row immediately.
 */
router.delete('/:festId/crowd/ping', authenticateJWT, async (req: AuthRequest, res) => {
  const festId = Number(req.params.festId);
  if (isNaN(festId)) {
    return res.status(400).json({ error: 'Invalid festId' });
  }

  try {
    await prisma.crowdPresence.deleteMany({
      where: { userId: req.user!.id },
    });

    broadcastPresence(festId, { userId: req.user!.id, removed: true });
    broadcastCrowdUpdate(festId, {
      userId: req.user!.id,
      optedOut: true,
      at: new Date().toISOString(),
    });

    res.json({
      success: true,
      message: 'Opted out of crowd location sharing',
    });
  } catch (error) {
    console.error('DELETE /crowd/ping error:', error);
    res.status(500).json({ error: 'Failed to remove crowd presence' });
  }
});

/**
 * GET /api/fests/:festId/crowd/people
 * Live dots: users currently sharing their location (updated in the last 60s).
 * Admin (fest owner) sees everyone; a student sees only themselves and the admin.
 */
router.get('/:festId/crowd/people', authenticateJWT, async (req: AuthRequest, res) => {
  const festId = Number(req.params.festId);
  if (isNaN(festId)) return res.status(400).json({ error: 'Invalid festId' });
  try {
    const since = new Date(Date.now() - 60 * 1000);
    const rows = await prisma.crowdPresence.findMany({
      where: { festId, updatedAt: { gte: since } },
    });
    const users = await prisma.user.findMany({
      where: { id: { in: rows.map((r) => r.userId) } },
      select: { id: true, username: true, role: true },
    });
    const byId = Object.fromEntries(users.map((u) => [u.id, u]));
    const isAdminCaller = req.user!.role === 'ADMIN';
    const people = rows
      .map((r) => ({
        userId: r.userId,
        role: byId[r.userId]?.role || 'STUDENT',
        name: byId[r.userId]?.username || 'user',
        x: r.x,
        y: r.y,
        zoneId: r.zoneId,
        at: r.updatedAt,
      }))
      .filter((p) => isAdminCaller || p.userId === req.user!.id || p.role === 'ADMIN');
    res.json({ festId, people });
  } catch (error) {
    console.error('GET /crowd/people error:', error);
    res.status(500).json({ error: 'Failed to fetch live people' });
  }
});

/**
 * GET /api/fests/:festId/crowd
 * ADMIN, owner-only (403 otherwise).
 * Returns:
 *   per zone: { zoneId, name, count, capacity, percentFull, level: 'low' | 'medium' | 'high' }
 *   total: total active in last 60s
 *   outsideVenue / "outside venue": count outside venue bounds
 *
 * Deletes stale rows (> 60s) on read. Anonymous counts only (zero usernames/IDs in output).
 */
router.get('/:festId/crowd', authenticateJWT, requireAdmin, async (req: AuthRequest, res) => {
  const festId = Number(req.params.festId);
  if (isNaN(festId)) {
    return res.status(400).json({ error: 'Invalid festId' });
  }

  try {
    const fest = await prisma.fest.findUnique({ where: { id: festId } });
    if (!fest) {
      return res.status(404).json({ error: 'Fest not found' });
    }

    // Tenant isolation: only the fest owner admin can view real crowd counts
    const isOwner = req.user!.id === festId || fest.ownerId === req.user!.id;
    if (!isOwner) {
      return res.status(403).json({ error: 'Forbidden: Cross-tenant access rejected' });
    }

    // Delete stale rows on read (> 60s)
    const staleThreshold = new Date(Date.now() - 60 * 1000);
    await prisma.crowdPresence.deleteMany({
      where: {
        festId,
        updatedAt: { lt: staleThreshold },
      },
    });

    // Query active presences
    const presences = await prisma.crowdPresence.findMany({
      where: {
        festId,
        updatedAt: { gte: staleThreshold },
      },
    });

    // Query polygon zones for this fest
    const zones = await prisma.venueZone.findMany({
      where: { festId, type: 'zone' },
    });

    const total = presences.length;
    let outsideVenue = 0;
    const countByZone: Record<number, number> = {};

    for (const p of presences) {
      if (p.x < 0 || p.x > 1000 || p.y < 0 || p.y > 700) {
        outsideVenue++;
      } else if (p.zoneId) {
        countByZone[p.zoneId] = (countByZone[p.zoneId] || 0) + 1;
      }
    }

    const zoneResults = zones.map((z) => {
      const count = countByZone[z.id] || 0;
      let capacity = 500;
      const match = z.description?.match(/capacity\s*(\d+)/i);
      if (match) {
        capacity = parseInt(match[1], 10);
      }
      const percentFull = capacity > 0 ? Math.round((count / capacity) * 100) : 0;
      let level: 'low' | 'medium' | 'high' = 'low';
      if (percentFull >= 80) level = 'high';
      else if (percentFull >= 40) level = 'medium';

      return {
        zoneId: z.id,
        name: z.name,
        count,
        capacity,
        percentFull,
        level,
      };
    });

    res.json({
      festId,
      total,
      outsideVenue,
      'outside venue': outsideVenue,
      zones: zoneResults,
    });
  } catch (error) {
    console.error('GET /crowd error:', error);
    res.status(500).json({ error: 'Failed to fetch crowd data' });
  }
});

/**
 * GET /api/fests/:festId/crowd/levels
 * Optional read-only version for students: levels only, no exact counts.
 * Default off (controlled by fest.branding setting).
 */
router.get('/:festId/crowd/levels', async (req, res) => {
  const festId = Number(req.params.festId);
  if (isNaN(festId)) {
    return res.status(400).json({ error: 'Invalid festId' });
  }

  try {
    const fest = await prisma.fest.findUnique({ where: { id: festId } });
    if (!fest) {
      return res.status(404).json({ error: 'Fest not found' });
    }

    let enabled = false;
    if (fest.branding) {
      try {
        const parsed = JSON.parse(fest.branding);
        enabled = Boolean(parsed.showCrowdLevels);
      } catch {
        enabled = fest.branding.includes('showCrowdLevels');
      }
    }

    if (!enabled) {
      return res.json({ enabled: false, zones: [] });
    }

    // Delete stale rows on read (> 60s)
    const staleThreshold = new Date(Date.now() - 60 * 1000);
    await prisma.crowdPresence.deleteMany({
      where: {
        festId,
        updatedAt: { lt: staleThreshold },
      },
    });

    const presences = await prisma.crowdPresence.findMany({
      where: {
        festId,
        updatedAt: { gte: staleThreshold },
      },
    });

    const zones = await prisma.venueZone.findMany({
      where: { festId, type: 'zone' },
    });

    const countByZone: Record<number, number> = {};
    for (const p of presences) {
      if (p.zoneId) {
        countByZone[p.zoneId] = (countByZone[p.zoneId] || 0) + 1;
      }
    }

    const levels = zones.map((z) => {
      const count = countByZone[z.id] || 0;
      let capacity = 500;
      const match = z.description?.match(/capacity\s*(\d+)/i);
      if (match) {
        capacity = parseInt(match[1], 10);
      }
      const percentFull = capacity > 0 ? Math.round((count / capacity) * 100) : 0;
      let level: 'low' | 'medium' | 'high' = 'low';
      if (percentFull >= 80) level = 'high';
      else if (percentFull >= 40) level = 'medium';

      return {
        zoneId: z.id,
        name: z.name,
        level,
      };
    });

    res.json({
      enabled: true,
      zones: levels,
    });
  } catch (error) {
    console.error('GET /crowd/levels error:', error);
    res.status(500).json({ error: 'Failed to fetch crowd levels' });
  }
});

/**
 * POST /api/fests/:festId/crowd/settings
 * Admin owner-only: configure student crowd visibility flag.
 */
router.post('/:festId/crowd/settings', authenticateJWT, requireAdmin, async (req: AuthRequest, res) => {
  const festId = Number(req.params.festId);
  if (isNaN(festId)) return res.status(400).json({ error: 'Invalid festId' });

  const fest = await prisma.fest.findUnique({ where: { id: festId } });
  if (!fest) return res.status(404).json({ error: 'Fest not found' });
  const isOwner = req.user!.id === festId || fest.ownerId === req.user!.id;
  if (!isOwner) return res.status(403).json({ error: 'Forbidden: you can only update your own fest' });

  const showCrowdLevels = Boolean(req.body.showCrowdLevels);
  let brandingObj: any = {};
  if (fest.branding) {
    try {
      brandingObj = JSON.parse(fest.branding);
    } catch {
      brandingObj = { theme: fest.branding };
    }
  }
  brandingObj.showCrowdLevels = showCrowdLevels;

  await prisma.fest.update({
    where: { id: festId },
    data: { branding: JSON.stringify(brandingObj) },
  });

  res.json({ success: true, showCrowdLevels });
});

/**
 * POST /api/fests/:festId/crowd/simulate
 * Admin dev tool: inserts N fake student presences spread across zones.
 * Clearly marked as simulated and auto-expiring after 60s.
 */
router.post('/:festId/crowd/simulate', authenticateJWT, requireAdmin, async (req: AuthRequest, res) => {
  // Disabled in production: the live map must only ever show real people.
  // Enable explicitly for local dev/tests with ENABLE_CROWD_SIMULATE=true.
  if (process.env.ENABLE_CROWD_SIMULATE !== 'true') {
    return res.status(404).json({ error: 'Not found' });
  }

  const festId = Number(req.params.festId);
  if (isNaN(festId)) return res.status(400).json({ error: 'Invalid festId' });

  const fest = await prisma.fest.findUnique({ where: { id: festId } });
  if (!fest) return res.status(404).json({ error: 'Fest not found' });
  const isOwner = req.user!.id === festId || fest.ownerId === req.user!.id;
  if (!isOwner) return res.status(403).json({ error: 'Forbidden: you can only simulate crowd for your own fest' });

  const count = Math.min(Math.max(Number(req.body.count) || 25, 1), 200);

  const zones = await prisma.venueZone.findMany({
    where: { festId, type: 'zone' },
  });

  const createdPresences = [];

  for (let i = 1; i <= count; i++) {
    const simUsername = `sim_student_${festId}_${i}`;
    const simUser = await prisma.user.upsert({
      where: { username: simUsername },
      update: {},
      create: {
        username: simUsername,
        password: '$2a$10$N9qo8uLOICKgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy', // dummy bcrypt
        role: 'STUDENT',
      },
    });

    // 15% chance outside venue, otherwise distribute among polygon zones
    const isOutside = Math.random() < 0.15 || zones.length === 0;
    let targetX = 500;
    let targetY = 350;
    let chosenZoneId: number | null = null;

    if (isOutside) {
      targetX = Math.random() < 0.5 ? -35 : 1035;
      targetY = Math.round(Math.random() * 700);
    } else {
      const z = zones[Math.floor(Math.random() * zones.length)];
      chosenZoneId = z.id;
      const coords = JSON.parse(z.coordinates) as number[][];
      if (Array.isArray(coords) && coords.length > 0) {
        const cx = coords.reduce((acc, p) => acc + p[0], 0) / coords.length;
        const cy = coords.reduce((acc, p) => acc + p[1], 0) / coords.length;
        targetX = Math.round(cx + (Math.random() - 0.5) * 40);
        targetY = Math.round(cy + (Math.random() - 0.5) * 40);
      }
    }

    const presence = await prisma.crowdPresence.upsert({
      where: { userId: simUser.id },
      create: {
        userId: simUser.id,
        festId,
        zoneId: chosenZoneId,
        x: targetX,
        y: targetY,
        accuracy: 5,
        updatedAt: new Date(),
      },
      update: {
        festId,
        zoneId: chosenZoneId,
        x: targetX,
        y: targetY,
        accuracy: 5,
        updatedAt: new Date(),
      },
    });

    createdPresences.push(presence);
  }

  broadcastCrowdUpdate(festId, {
    simulated: true,
    count: createdPresences.length,
    at: new Date().toISOString(),
  });

  res.json({
    success: true,
    simulated: true,
    count: createdPresences.length,
    expiresInSeconds: 60,
    message: `Simulated ${createdPresences.length} students across zones (auto-expiring in 60s)`,
  });
});

export default router;

