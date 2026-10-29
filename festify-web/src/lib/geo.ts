/**
 * Client-side Geo utilities for Festify Venue Map.
 * Provides client-side GPS projection, smoothing filter, and distance calculations.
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
  scale: number;
}

export interface CenterCalibrationParams {
  centerLat: number;
  centerLng: number;
  widthMeters?: number;
  heightMeters?: number;
  rotationDeg?: number;
}

const DEG_TO_RAD = Math.PI / 180;
const METERS_PER_DEG_LAT = 110540;
const METERS_PER_DEG_LNG_EQUATOR = 111320;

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
  const R = 6371000;
  return R * c;
}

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
 * Moving Average (SMA) filter to smooth GPS jitter in plan coordinates.
 * Filters readings with accuracy > maxAccuracyMeters (default 50m) and suppresses unnatural teleport jumps.
 */
export class GpsPositionSmoother {
  private history: { x: number; y: number; time: number }[] = [];
  private windowSize: number;
  private maxAccuracy: number;
  private maxJumpUnitsPerSec: number;

  constructor(windowSize = 4, maxAccuracyMeters = 50, maxJumpUnitsPerSec = 300) {
    this.windowSize = windowSize;
    this.maxAccuracy = maxAccuracyMeters;
    this.maxJumpUnitsPerSec = maxJumpUnitsPerSec;
  }

  public update(
    x: number,
    y: number,
    accuracy: number
  ): { x: number; y: number; accepted: boolean } {
    const now = Date.now();

    // Accuracy threshold check: if accuracy is too low and we have previous position, keep last
    if (accuracy > this.maxAccuracy && this.history.length > 0) {
      const last = this.getSmoothed();
      return { x: last.x, y: last.y, accepted: false };
    }

    // Teleport jump check: if jump is implausibly fast within < 2 seconds, ignore jump
    if (this.history.length > 0) {
      const prev = this.history[this.history.length - 1];
      const dt = Math.max(0.1, (now - prev.time) / 1000);
      const dist = Math.hypot(x - prev.x, y - prev.y);
      if (dist / dt > this.maxJumpUnitsPerSec && dt < 2.5) {
        const last = this.getSmoothed();
        return { x: last.x, y: last.y, accepted: false };
      }
    }

    this.history.push({ x, y, time: now });
    if (this.history.length > this.windowSize) {
      this.history.shift();
    }

    const smoothed = this.getSmoothed();
    return { x: smoothed.x, y: smoothed.y, accepted: true };
  }

  public reset(): void {
    this.history = [];
  }

  private getSmoothed(): { x: number; y: number } {
    if (this.history.length === 0) return { x: 500, y: 350 };
    const avgX = this.history.reduce((s, p) => s + p.x, 0) / this.history.length;
    const avgY = this.history.reduce((s, p) => s + p.y, 0) / this.history.length;
    return { x: Math.round(avgX * 10) / 10, y: Math.round(avgY * 10) / 10 };
  }
}
