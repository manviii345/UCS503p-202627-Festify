// Shared input validation for events. Mirrored client-side in src/lib/validateEvent.ts.

export interface EventInput {
  name?: any; description?: any; image?: any; category?: any; date?: any;
  startTime?: any; endTime?: any; venue?: any; maxParticipants?: any;
  registrationDeadline?: any; rules?: any; prizes?: any; contact?: any; zoneId?: any;
  mapImage?: any;
}

export const MAX_CAPACITY = 100000;

/** "14:30", "2:30 PM", "02:30 pm" -> minutes since midnight, or null if invalid. */
export function parseTimeToMinutes(value: any): number | null {
  if (typeof value !== 'string') return null;
  const m = value.trim().match(/^(\d{1,2}):(\d{2})(?:\s*([AaPp][Mm]))?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const ap = m[3]?.toLowerCase();
  if (min > 59) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    if (ap === 'pm' && h !== 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
  } else if (h > 23) {
    return null;
  }
  return h * 60 + min;
}

/** "YYYY-MM-DD" real calendar date -> UTC ms, or null. */
export function parseDate(value: any): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, mo, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt.getTime();
}

function todayUtcMs(): number {
  const n = new Date();
  // Event dates are calendar days in local (IST-ish) time; allow today everywhere.
  return Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()) - 24 * 3600 * 1000;
}

const LIMITS: Record<string, number> = {
  name: 100, description: 2000, category: 50, venue: 120,
  rules: 2000, prizes: 500, contact: 200, image: 500,
};

/**
 * Validates an event payload. `full` = create (all required fields must be present);
 * for updates pass full=false and `existing` so cross-field checks use merged values.
 * Returns { error } or { data } (trimmed, whitelisted fields only).
 */
export function validateEvent(
  input: EventInput,
  opts: { full: boolean; existing?: Record<string, any> } = { full: true }
): { error?: string; data?: Record<string, any> } {
  const body = input || {};
  const merged: Record<string, any> = { ...(opts.existing || {}), ...body };
  const data: Record<string, any> = {};

  const required = ['name', 'description', 'date', 'startTime', 'endTime', 'venue', 'maxParticipants', 'registrationDeadline'];
  if (opts.full) {
    for (const f of required) {
      const v = (body as any)[f];
      if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
        return { error: `${f} is required` };
      }
    }
  }

  for (const f of ['name', 'description', 'category', 'venue', 'rules', 'prizes', 'contact', 'image']) {
    if ((body as any)[f] === undefined) continue;
    const v = (body as any)[f];
    if (v === null || v === '') {
      if (['name', 'description', 'venue'].includes(f)) return { error: `${f} cannot be empty` };
      data[f] = null;
      continue;
    }
    if (typeof v !== 'string') return { error: `${f} must be text` };
    const t = v.trim();
    if (['name', 'description', 'venue'].includes(f) && !t) return { error: `${f} cannot be empty` };
    if (t.length > LIMITS[f]) return { error: `${f} must be at most ${LIMITS[f]} characters` };
    data[f] = t;
  }
  if (data.image && !/^https?:\/\/\S+$/i.test(data.image)) {
    return { error: 'image must be a valid http(s) URL' };
  }

  // Optional per-event map: uploaded image (data URL) or http(s) URL, up to ~2.5 MB.
  if ((body as any).mapImage !== undefined) {
    const v = (body as any).mapImage;
    if (v === null || v === '') {
      data.mapImage = null;
    } else if (typeof v !== 'string') {
      return { error: 'mapImage must be text' };
    } else if (v.length > 3500000) {
      return { error: 'mapImage must be smaller than about 2.5 MB' };
    } else if (!/^(data:image\/(png|jpe?g|webp|gif);base64,|https?:\/\/\S+$)/i.test(v)) {
      return { error: 'mapImage must be an image file or a valid http(s) URL' };
    } else {
      data.mapImage = v;
    }
  }
  if (data.name !== undefined && data.name !== null && data.name.length < 3) {
    return { error: 'name must be at least 3 characters' };
  }

  if (body.maxParticipants !== undefined) {
    const n = Number(body.maxParticipants);
    if (!Number.isInteger(n) || n < 1 || n > MAX_CAPACITY) {
      return { error: `maxParticipants must be a whole number between 1 and ${MAX_CAPACITY}` };
    }
    data.maxParticipants = n;
  }

  // Dates and times
  const touched = ['date', 'startTime', 'endTime', 'registrationDeadline'].some((f) => (body as any)[f] !== undefined);
  if (touched) {
    const dateMs = parseDate(merged.date);
    if (merged.date !== undefined && dateMs === null) return { error: 'date must be a valid date (YYYY-MM-DD)' };
    const s = parseTimeToMinutes(merged.startTime);
    const e = parseTimeToMinutes(merged.endTime);
    if (merged.startTime !== undefined && s === null) return { error: 'startTime must be a valid time (HH:MM)' };
    if (merged.endTime !== undefined && e === null) return { error: 'endTime must be a valid time (HH:MM)' };
    if (s !== null && e !== null && e <= s) return { error: 'endTime must be after startTime' };
    if (merged.registrationDeadline !== undefined) {
      const dl = parseDate(merged.registrationDeadline);
      if (dl === null) return { error: 'registrationDeadline must be a valid date (YYYY-MM-DD)' };
      if (dateMs !== null && dl > dateMs) return { error: 'registrationDeadline cannot be after the event date' };
    }
    // Past-date check only when the date is being set/changed
    if (body.date !== undefined && dateMs !== null && dateMs < todayUtcMs()) {
      return { error: 'date cannot be in the past' };
    }
    for (const f of ['date', 'startTime', 'endTime', 'registrationDeadline']) {
      if ((body as any)[f] !== undefined) data[f] = String((body as any)[f]).trim();
    }
  }

  return { data };
}
