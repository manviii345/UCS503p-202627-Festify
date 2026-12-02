/**
 * Geo referencing & coordinate conversion library for Festify venue maps.
 *
 * Concepts:
 * 1. Plan units (SVG 1000x700) are local coordinate units representing the architectural
 *    or graphic blueprint of the campus/venue.
 * 2. GPS coordinates (lat, lng) are spherical coordinates on WGS-84 Earth ellipsoid.
 * 3. Equirectangular projection: Converts small local areas (a few square km) from (lat, lng)
 *    to Cartesian tangent meters (xm, ym) centered at a reference origin (lat0, lng0).
 *    xm = (lng - lng0) * cos(lat0) * 111,320 meters/deg
 *    ym = (lat - lat0) * 110,540 meters/deg
 * 4. Affine transformation: A 2D transformation matrix [a, b; d, e] plus translation [c; f]
 *    that accounts for scaling, rotation, translation, and minor plan shear.
 *    x_plan = a * xm + b * ym + c
 *    y_plan = d * xm + e * ym + f
 * 5. Least Squares Fit: When >= 3 non-collinear control points are provided, we compute
 *    the optimal affine parameters that minimize the sum of squared residuals.
 */

export interface ControlPoint {
  lat: number;
  lng: number;
  x: number;
  y: number;
}

export interface AffineCalibration {
  lat0: number;
  lng0: number;
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
  scale: number; // plan units per meter
}

export interface CenterCalibrationParams {
  centerLat: number;
  centerLng: number;
  widthMeters?: number;
  heightMeters?: number;
  rotationDeg?: number;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const METERS_PER_DEG_LAT = 110540;
const METERS_PER_DEG_LNG_EQUATOR = 111320;


/**
 * Projects (lat, lng) to local tangent plane in meters relative to (lat0, lng0).
 */
export function toLocalMeters(
  lat: number,
  lng: number,
  lat0: number,
  lng0: number
): { xm: number; ym: number } {
  const lat0Rad = lat0 * DEG_TO_RAD;
  const xm = (lng - lng0) * Math.cos(lat0Rad) * METERS_PER_DEG_LNG_EQUATOR;
  const ym = (lat - lat0) * METERS_PER_DEG_LAT;
  return { xm, ym };
}

/**
 * Converts local meters back to (lat, lng) relative to (lat0, lng0).
 */
export function fromLocalMeters(
  xm: number,
  ym: number,
  lat0: number,
  lng0: number
): { lat: number; lng: number } {
  const lat0Rad = lat0 * DEG_TO_RAD;
  const cosLat = Math.cos(lat0Rad);
  const lat = lat0 + ym / METERS_PER_DEG_LAT;
  const lng = lat0Rad !== 0 && cosLat !== 0
    ? lng0 + xm / (cosLat * METERS_PER_DEG_LNG_EQUATOR)
    : lng0;
  return { lat, lng };
}

/**
 * Validates an array of control points.
 * Ensures:
 * - At least 3 points
 * - lat in [-90, 90], lng in [-180, 180]
 * - x and y are finite numbers
 * - Points are not collinear
 */
export function validateControlPoints(points: any[]): { valid: boolean; error?: string } {
  if (!Array.isArray(points) || points.length < 3) {
    return { valid: false, error: 'At least 3 control points are required' };
  }

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (
      typeof pt?.lat !== 'number' || isNaN(pt.lat) ||
      typeof pt?.lng !== 'number' || isNaN(pt.lng) ||
      typeof pt?.x !== 'number' || isNaN(pt.x) ||
      typeof pt?.y !== 'number' || isNaN(pt.y)
    ) {
      return { valid: false, error: `Control point ${i} must have numeric lat, lng, x, and y` };
    }
    if (pt.lat < -90 || pt.lat > 90) {
      return { valid: false, error: `Control point ${i} lat must be between -90 and 90` };
    }
    if (pt.lng < -180 || pt.lng > 180) {
      return { valid: false, error: `Control point ${i} lng must be between -180 and 180` };
    }
  }

  // Check collinearity in local meters
  const N = points.length;
  const lat0 = points.reduce((sum, p) => sum + p.lat, 0) / N;
  const lng0 = points.reduce((sum, p) => sum + p.lng, 0) / N;

  const localPts = points.map((p) => toLocalMeters(p.lat, p.lng, lat0, lng0));
  let Sxx = 0;
  let Syy = 0;
  let Sxy = 0;

  for (const { xm, ym } of localPts) {
    Sxx += xm * xm;
    Syy += ym * ym;
    Sxy += xm * ym;
  }

  const det = Sxx * Syy - Sxy * Sxy;
  const spread = Sxx + Syy;

  // If points are coincident or collinear, det is 0 or negligible relative to spread^2
  if (spread < 1e-6 || det <= 0 || det / (spread * spread) < 1e-7) {
    return { valid: false, error: 'Control points are collinear or degenerate' };
  }

  // Also check that plan coordinates (x, y) are not degenerate/collinear
  const x0 = points.reduce((s, p) => s + p.x, 0) / N;
  const y0 = points.reduce((s, p) => s + p.y, 0) / N;
  let planSxx = 0;
  let planSyy = 0;
  let planSxy = 0;
  for (const p of points) {
    const dx = p.x - x0;
    const dy = p.y - y0;
    planSxx += dx * dx;
    planSyy += dy * dy;
    planSxy += dx * dy;
  }
  const planDet = planSxx * planSyy - planSxy * planSxy;
  const planSpread = planSxx + planSyy;
  if (planSpread < 1e-6 || planDet <= 0 || planDet / (planSpread * planSpread) < 1e-7) {
    return { valid: false, error: 'Plan coordinates (x, y) are collinear or degenerate' };
  }

  return { valid: true };
}

/**
 * Computes the least-squares affine transformation from control points.
 * Throws Error if validation fails or points are collinear.
 */
export function computeCalibration(points: ControlPoint[]): AffineCalibration {
  const validation = validateControlPoints(points);
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid control points');
  }

  const N = points.length;
  // Centroid origin
  const lat0 = points.reduce((s, p) => s + p.lat, 0) / N;
  const lng0 = points.reduce((s, p) => s + p.lng, 0) / N;
  const xPlanBar = points.reduce((s, p) => s + p.x, 0) / N;
  const yPlanBar = points.reduce((s, p) => s + p.y, 0) / N;

  const localM = points.map((p) => toLocalMeters(p.lat, p.lng, lat0, lng0));

  let Sxx = 0;
  let Syy = 0;
  let Sxy = 0;
  let SxPlanX = 0;
  let SyPlanX = 0;
  let SxPlanY = 0;
  let SyPlanY = 0;

  for (let i = 0; i < N; i++) {
    const { xm, ym } = localM[i];
    const dxPlan = points[i].x - xPlanBar;
    const dyPlan = points[i].y - yPlanBar;

    Sxx += xm * xm;
    Syy += ym * ym;
    Sxy += xm * ym;

    SxPlanX += xm * dxPlan;
    SyPlanX += ym * dxPlan;

    SxPlanY += xm * dyPlan;
    SyPlanY += ym * dyPlan;
  }

  const D = Sxx * Syy - Sxy * Sxy;
  if (Math.abs(D) < 1e-10) {
    throw new Error('Collinear or degenerate control points');
  }

  // Solves:
  // [ Sxx  Sxy ] [ a ] = [ SxPlanX ]
  // [ Sxy  Syy ] [ b ]   [ SyPlanX ]
  const a = (Syy * SxPlanX - Sxy * SyPlanX) / D;
  const b = (Sxx * SyPlanX - Sxy * SxPlanX) / D;
  const c = xPlanBar; // Because local coordinates are centered (mean xm = 0, mean ym = 0)

  // Solves for y:
  const d = (Syy * SxPlanY - Sxy * SyPlanY) / D;
  const e = (Sxx * SyPlanY - Sxy * SxPlanY) / D;
  const f = yPlanBar;

  // Scale: plan units per meter (geometric mean of x and y scaling)
  const scale = Math.sqrt((a * a + b * b + d * d + e * e) / 2);

  return {
    lat0,
    lng0,
    a,
    b,
    c,
    d,
    e,
    f,
    scale,
  };
}

/**
 * Transforms (lat, lng) to plan SVG coordinates (x, y).
 */
export function gpsToPlan(
  lat: number,
  lng: number,
  calibration: AffineCalibration
): { x: number; y: number } {
  const { lat0, lng0, a, b, c, d, e, f } = calibration;
  const { xm, ym } = toLocalMeters(lat, lng, lat0, lng0);
  const x = a * xm + b * ym + c;
  const y = d * xm + e * ym + f;
  return { x, y };
}

/**
 * Inverse transforms plan SVG coordinates (x, y) to (lat, lng).
 */
export function planToGps(
  x: number,
  y: number,
  calibration: AffineCalibration
): { lat: number; lng: number } {
  const { lat0, lng0, a, b, c, d, e, f } = calibration;
  const det = a * e - b * d;
  if (Math.abs(det) < 1e-12) {
    throw new Error('Singular affine matrix cannot be inverted');
  }

  const dx = x - c;
  const dy = y - f;
  const xm = (e * dx - b * dy) / det;
  const ym = (-d * dx + a * dy) / det;

  return fromLocalMeters(xm, ym, lat0, lng0);
}

/**
 * Great-circle distance between two GPS points in meters (Haversine formula).
 */
export function haversineDistance(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLng = (lng2 - lng1) * DEG_TO_RAD;
  const lat1Rad = lat1 * DEG_TO_RAD;
  const lat2Rad = lat2 * DEG_TO_RAD;

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1Rad) * Math.cos(lat2Rad) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const R = 6371000; // Earth mean radius in meters
  return R * c;
}

/**
 * Converts plan Euclidean distance to real-world meters using calibration scale.
 */
export function planDistanceToMeters(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  scale: number
): number {
  if (scale <= 0) return 0;
  const distUnits = Math.sqrt((x1 - x2) ** 2 + (y1 - y2) ** 2);
  return distUnits / scale;
}

/**
 * Computes an AffineCalibration directly from a venue centre (lat0, lng0),
 * real-world width/height in meters, and optional rotation in degrees clockwise from North.
 * Maps plan boundaries (1000 x 700) centered at (500, 350) to the given physical area.
 */
export function computeCenterCalibration(params: CenterCalibrationParams): AffineCalibration {
  const {
    centerLat,
    centerLng,
    widthMeters = 300,
    heightMeters = 210,
    rotationDeg = 0,
  } = params;

  if (typeof centerLat !== 'number' || isNaN(centerLat) || centerLat < -90 || centerLat > 90) {
    throw new Error('Center latitude must be a number between -90 and 90');
  }
  if (typeof centerLng !== 'number' || isNaN(centerLng) || centerLng < -180 || centerLng > 180) {
    throw new Error('Center longitude must be a number between -180 and 180');
  }
  if (typeof widthMeters !== 'number' || isNaN(widthMeters) || widthMeters <= 0) {
    throw new Error('Width in meters must be a positive number');
  }
  if (typeof heightMeters !== 'number' || isNaN(heightMeters) || heightMeters <= 0) {
    throw new Error('Height in meters must be a positive number');
  }

  const theta = (rotationDeg * Math.PI) / 180;
  const scaleX = 1000 / widthMeters;
  const scaleY = 700 / heightMeters;

  // Affine matrix mapping local meters (xm, ym) relative to center to plan (x, y):
  // When theta = 0: East (xm) -> +x, North (ym) -> -y (SVG y is downward)
  const a = scaleX * Math.cos(theta);
  const b = scaleX * Math.sin(theta);
  const c = 500;
  const d = scaleY * Math.sin(theta);
  const e = -scaleY * Math.cos(theta);
  const f = 350;

  const scale = Math.sqrt((a * a + b * b + d * d + e * e) / 2);

  return {
    lat0: centerLat,
    lng0: centerLng,
    a,
    b,
    c,
    d,
    e,
    f,
    scale,
  };
}

/**
 * Generates reference corner control points (in lat/lng) for an affine calibration.
 */
export function generateCornerControlPoints(cal: AffineCalibration): ControlPoint[] {
  const corners = [
    { x: 80, y: 80 },
    { x: 920, y: 80 },
    { x: 920, y: 620 },
    { x: 80, y: 620 },
  ];
  return corners.map((p) => {
    const gps = planToGps(p.x, p.y, cal);
    return {
      lat: Math.round(gps.lat * 1e7) / 1e7,
      lng: Math.round(gps.lng * 1e7) / 1e7,
      x: p.x,
      y: p.y,
    };
  });
}

