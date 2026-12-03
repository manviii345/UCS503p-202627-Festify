import { useState, useEffect, useRef, useCallback } from 'react';
import { io as ClientIO } from 'socket.io-client';
import {
  ControlPoint,
  AffineCalibration,
  gpsToPlan,
  GpsPositionSmoother,
  planDistanceToMeters,
} from '../lib/geo';
import { apiUrl, API_BASE_URL } from '../lib/config';

export interface VenueZoneData {
  id: number;
  name: string;
  type: 'zone' | 'landmark';
  category: string;
  coordinates: number[][] | [number, number];
  color: string;
  description?: string;
  icon?: string;
}

interface VenueMapProps {
  festId: number;
  readOnly?: boolean;
}

const CATEGORIES = [
  { key: 'all', label: 'All', emoji: '🗺️' },
  { key: 'stage', label: 'Stages', emoji: '🎭' },
  { key: 'food', label: 'Food', emoji: '🍕' },
  { key: 'gate', label: 'Gates', emoji: '🚪' },
  { key: 'parking', label: 'Parking', emoji: '🅿️' },
  { key: 'restroom', label: 'Restrooms', emoji: '🚻' },
  { key: 'registration', label: 'Registration', emoji: '📋' },
  { key: 'firstaid', label: 'First Aid', emoji: '🏥' },
  { key: 'other', label: 'Info', emoji: 'ℹ️' },
];

// SVG canvas dimensions
const MAP_W = 1000;
const MAP_H = 700;

// Campus reference points for fallback 3-point calibration
const DEFAULT_CALIBRATION_POINTS: ControlPoint[] = [
  { lat: 30.3525, lng: 76.3675, x: 80, y: 80 },    // Northwest
  { lat: 30.3525, lng: 76.3695, x: 920, y: 80 },   // Northeast
  { lat: 30.3540, lng: 76.3695, x: 920, y: 620 },  // Southeast
  { lat: 30.3540, lng: 76.3675, x: 80, y: 620 },   // Southwest
];

// Walk demo waypoints simulating a festival walkthrough
const WALK_DEMO_WAYPOINTS = [
  { x: 500, y: -25, label: 'Outside Venue (Approaching)' },
  { x: 500, y: 40, label: 'North Gate (Entry)' },
  { x: 380, y: 150, label: 'Central Concourse' },
  { x: 270, y: 200, label: 'Open Air Amphitheatre' },
  { x: 200, y: 420, label: 'Food Court A' },
  { x: 450, y: 420, label: 'Food Court B' },
  { x: 710, y: 175, label: 'Indoor Auditorium' },
  { x: 800, y: 530, label: 'Parking Concourse' },
  { x: 500, y: 660, label: 'South Gate (Exit)' },
];

export default function VenueMap({ festId, readOnly = false }: VenueMapProps) {
  const [zones, setZones] = useState<VenueZoneData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState('all');
  const [selectedZone, setSelectedZone] = useState<VenueZoneData | null>(null);
  const [hoveredId, setHoveredId] = useState<number | null>(null);

  // Calibration state
  const [calibration, setCalibration] = useState<{
    type: 'center' | 'points';
    center: { lat: number; lng: number };
    widthMeters: number;
    heightMeters: number;
    rotationDeg: number;
    controlPoints: ControlPoint[];
    transform: AffineCalibration;
    scale: number;
  } | null>(null);

  const [showCalibrateModal, setShowCalibrateModal] = useState(false);
  const [calibrationTab, setCalibrationTab] = useState<'center' | 'points'>('center');
  const [calibratePoints, setCalibratePoints] = useState<ControlPoint[]>(DEFAULT_CALIBRATION_POINTS);
  const [centerForm, setCenterForm] = useState({
    centerLat: 30.3530,
    centerLng: 76.3685,
    widthMeters: 300,
    heightMeters: 210,
    rotationDeg: 0,
  });
  const [capturingGps, setCapturingGps] = useState(false);
  const [calibratingSaving, setCalibratingSaving] = useState(false);
  const [calibrationFeedback, setCalibrationFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [activeControlPointIndex, setActiveControlPointIndex] = useState<number | null>(null);

  // Real-time GPS & Location state
  const [isLocating, setIsLocating] = useState(false);
  const [simulateMode, setSimulateMode] = useState(false);
  const [isWalkingDemo, setIsWalkingDemo] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [geoWarning, setGeoWarning] = useState<string | null>(null);
  const [userLocation, setUserLocation] = useState<{
    x: number;
    y: number;
    accuracy: number;
    lat?: number;
    lng?: number;
    insideVenue: boolean;
    isSimulated?: boolean;
    timestamp?: string;
  } | null>(null);

  const [currentLocationInfo, setCurrentLocationInfo] = useState<{
    zone: VenueZoneData | null;
    nearestLandmark: VenueZoneData | null;
    nearestGate: VenueZoneData | null;
    distanceMeters: number | null;
    distanceFromCenter: number | null;
  } | null>(null);

  // Debug HUD overlay (?debug=1 or toggle button)
  const [showDebug, setShowDebug] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('debug') === '1';
  });

  const watchIdRef = useRef<number | null>(null);
  const lastServerLocateTimeRef = useRef<number>(0);
  const smootherRef = useRef<GpsPositionSmoother>(new GpsPositionSmoother(4, 50, 300));
  const walkDemoIntervalRef = useRef<any>(null);

  // Pan & zoom state
  const svgRef = useRef<SVGSVGElement>(null);
  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; tx: number; ty: number }>({
    active: false, startX: 0, startY: 0, tx: 0, ty: 0,
  });

  // Admin detection
  const isAdmin = (() => {
    if (readOnly) return false;
    try {
      const token = localStorage.getItem('festify_token');
      if (!token) return false;
      const payload = JSON.parse(atob(token.split('.')[1]));
      return payload.role === 'ADMIN';
    } catch {
      return false;
    }
  })();

  // Crowd Telemetry & Real-Time Presence State
  const [shareCrowdLocation, setShareCrowdLocation] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('festify_share_crowd') === 'true';
    } catch {
      return false;
    }
  });

  const [crowdData, setCrowdData] = useState<{
    festId: number;
    total: number;
    outsideVenue: number;
    zones: Array<{
      zoneId: number;
      name: string;
      count: number;
      capacity: number;
      percentFull: number;
      level: 'low' | 'medium' | 'high';
    }>;
  } | null>(null);

  const [simulatingStudents, setSimulatingStudents] = useState(false);
  const [simulateToast, setSimulateToast] = useState<string | null>(null);

  const fetchVenueDataRef = useRef<null | (() => void)>(null);
  const userLocationRef = useRef(userLocation);
  userLocationRef.current = userLocation;

  // Live presence dots (other users sharing their location)
  type LivePerson = { userId: number; role: string; name: string; x: number; y: number; at: number };
  const [people, setPeople] = useState<LivePerson[]>([]);
  const calibrationRef = useRef(calibration);
  calibrationRef.current = calibration;
  const myUserId: number | null = (() => {
    try {
      const t = localStorage.getItem('festify_token');
      return t ? JSON.parse(atob(t.split('.')[1])).id ?? null : null;
    } catch {
      return null;
    }
  })();

  const fetchPeople = useCallback(async () => {
    const token = localStorage.getItem('festify_token');
    if (!token) return;
    try {
      const res = await fetch(apiUrl(`/api/fests/${festId || 1}/crowd/people`), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setPeople(
          (data.people || []).map((p: any) => ({ ...p, at: new Date(p.at).getTime() }))
        );
      }
    } catch {}
  }, [festId]);

  useEffect(() => {
    fetchPeople();
    const iv = setInterval(fetchPeople, 8000);
    return () => clearInterval(iv);
  }, [fetchPeople]);

  // Drop dots that stopped updating (user left / closed the page)
  useEffect(() => {
    const iv = setInterval(() => {
      setPeople((prev) => prev.filter((p) => Date.now() - p.at < 45000));
    }, 5000);
    return () => clearInterval(iv);
  }, []);

  // Fetch crowd levels / admin counts
  const fetchCrowdData = useCallback(async () => {
    const targetFestId = festId || 1;
    const token = localStorage.getItem('festify_token');
    if (isAdmin && token) {
      try {
        const res = await fetch(apiUrl(`/api/fests/${targetFestId}/crowd`), {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = await res.json();
          setCrowdData(data);
        }
      } catch {}
    } else {
      try {
        const res = await fetch(apiUrl(`/api/fests/${targetFestId}/crowd/levels`));
        if (res.ok) {
          const data = await res.json();
          if (data.enabled && Array.isArray(data.zones)) {
            setCrowdData({
              festId: targetFestId,
              total: 0,
              outsideVenue: 0,
              zones: data.zones.map((z: any) => ({
                ...z,
                count: 0,
                capacity: 0,
                percentFull: 0,
              })),
            });
          }
        }
      } catch {}
    }
  }, [festId, isAdmin]);

  // Poll crowd telemetry every 5s
  useEffect(() => {
    fetchCrowdData();
    const interval = setInterval(fetchCrowdData, 5000);
    return () => clearInterval(interval);
  }, [fetchCrowdData]);

  // Real-time socket sync
  useEffect(() => {
    const token = localStorage.getItem('festify_token');
    if (!token) return;
    try {
      const socket = ClientIO(API_BASE_URL || undefined, {
        auth: { token },
        transports: ['websocket', 'polling'],
        reconnection: true,
      });
      socket.emit('join_fest', { festId: festId || 1 });
      socket.on('crowd_update', () => fetchCrowdData());
      socket.on('density_update', () => fetchCrowdData());
      socket.on('presence_update', (d: any) => {
        if (!d || typeof d.userId !== 'number') return;
        if (d.removed) {
          setPeople((prev) => prev.filter((p) => p.userId !== d.userId));
          return;
        }
        setPeople((prev) => {
          const rest = prev.filter((p) => p.userId !== d.userId);
          return [...rest, { userId: d.userId, role: d.role, name: d.name, x: d.x, y: d.y, at: Date.now() }];
        });
      });
      socket.on('calibration_update', () => fetchVenueDataRef.current && fetchVenueDataRef.current());
      return () => {
        socket.disconnect();
      };
    } catch {}
  }, [festId, fetchCrowdData]);

  // Send 10s crowd ping using smoothed position
  const sendCrowdPing = useCallback(async () => {
    const loc = userLocationRef.current;
    if (!loc) return;
    const token = localStorage.getItem('festify_token');
    if (!token) return;

    const body =
      loc.lat !== undefined && loc.lng !== undefined
        ? { lat: loc.lat, lng: loc.lng, accuracy: loc.accuracy }
        : { x: loc.x, y: loc.y, accuracy: loc.accuracy };

    try {
      await fetch(apiUrl(`/api/fests/${festId || 1}/crowd/ping`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
    } catch (err) {
      console.error('Crowd ping error:', err);
    }
  }, [festId]);

  useEffect(() => {
    if (!shareCrowdLocation) return;
    if (!isLocating && !simulateMode && !isWalkingDemo) return;

    sendCrowdPing();
    const interval = setInterval(sendCrowdPing, 3000);
    return () => clearInterval(interval);
  }, [shareCrowdLocation, isLocating, simulateMode, isWalkingDemo, sendCrowdPing]);

  const handleToggleShareCrowd = async (checked: boolean) => {
    setShareCrowdLocation(checked);
    try {
      sessionStorage.setItem('festify_share_crowd', checked ? 'true' : 'false');
    } catch {}

    if (!checked) {
      const token = localStorage.getItem('festify_token');
      if (token) {
        try {
          await fetch(apiUrl(`/api/fests/${festId || 1}/crowd/ping`), {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          });
          if (isAdmin) fetchCrowdData();
        } catch (err) {
          console.error('Opt-out error:', err);
        }
      }
    } else {
      if (isLocating || simulateMode || isWalkingDemo) {
        sendCrowdPing();
      }
    }
  };

  useEffect(() => {
    return () => {
      if (shareCrowdLocation) {
        const token = localStorage.getItem('festify_token');
        if (token) {
          fetch(apiUrl(`/api/fests/${festId || 1}/crowd/ping`), {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          }).catch(() => {});
        }
      }
    };
  }, [shareCrowdLocation, festId]);

  const handleSimulateStudents = async (count = 25) => {
    setSimulatingStudents(true);
    setSimulateToast(null);
    const token = localStorage.getItem('festify_token');
    if (!token) return;
    try {
      const res = await fetch(apiUrl(`/api/fests/${festId || 1}/crowd/simulate`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ count }),
      });
      if (res.ok) {
        setSimulateToast(`Simulated ${count} students across zones! (Expires in 60s)`);
        await fetchCrowdData();
        setTimeout(() => setSimulateToast(null), 4000);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSimulatingStudents(false);
    }
  };

  // 1. Fetch Venue Zones & Calibration
  const fetchVenueData = useCallback(() => {
    const targetFestId = festId || 1;
    setLoading(true);
    Promise.all([
      fetch(apiUrl(`/api/fests/${targetFestId}/venue`)).then((r) => r.json()),
      fetch(apiUrl(`/api/fests/${targetFestId}/venue/calibration`)).then((r) => {
        if (r.ok) return r.json();
        return null;
      }),
    ])
      .then(([venueData, calData]) => {
        setZones(venueData.zones || []);
        if (calData && calData.transform) {
          setCalibration({
            type: calData.type || 'points',
            center: calData.center || { lat: calData.transform.lat0, lng: calData.transform.lng0 },
            widthMeters: calData.widthMeters || Math.round((1000 / calData.scale) * 10) / 10,
            heightMeters: calData.heightMeters || Math.round((700 / calData.scale) * 10) / 10,
            rotationDeg: calData.rotationDeg || 0,
            controlPoints: calData.controlPoints || [],
            transform: calData.transform,
            scale: calData.scale,
          });
          if (calData.controlPoints) {
            setCalibratePoints(calData.controlPoints);
          }
          if (calData.center) {
            setCenterForm({
              centerLat: calData.center.lat,
              centerLng: calData.center.lng,
              widthMeters: calData.widthMeters || 300,
              heightMeters: calData.heightMeters || 210,
              rotationDeg: calData.rotationDeg || 0,
            });
          }
        } else {
          setCalibration(null);
        }
        setLoading(false);
      })
      .catch(() => {
        setError('Failed to load venue map. Please refresh.');
        setLoading(false);
      });
  }, [festId]);

  fetchVenueDataRef.current = fetchVenueData;
  useEffect(() => {
    fetchVenueData();
  }, [fetchVenueData]);

  // Clean up geolocation watch & walk demo timer on unmount
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      if (walkDemoIntervalRef.current) {
        clearInterval(walkDemoIntervalRef.current);
      }
    };
  }, []);

  // 2. Locate API query (throttled to max 1 per 3s unless forced)
  const queryLocateServer = useCallback(
    async (
      coords: { x?: number; y?: number; lat?: number; lng?: number; accuracy?: number },
      force = false
    ) => {
      const now = Date.now();
      if (!force && now - lastServerLocateTimeRef.current < 3000) {
        return;
      }
      lastServerLocateTimeRef.current = now;

      const targetFestId = festId || 1;
      const token = localStorage.getItem('festify_token');

      try {
        const res = await fetch(apiUrl(`/api/fests/${targetFestId}/venue/locate`), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(coords),
        });

        if (res.status === 409) {
          setGeoError('Venue has not been calibrated with GPS yet. An admin must set the venue location first.');
          return;
        }

        if (res.ok) {
          const data = await res.json();
          setCurrentLocationInfo({
            zone: data.zone,
            nearestLandmark: data.nearestLandmark,
            nearestGate: data.nearestGate,
            distanceMeters: data.distanceMeters,
            distanceFromCenter: data.distanceFromCenter,
          });

          // Sync insideVenue state from authoritative server response if needed
          setUserLocation((prev) => (prev ? { ...prev, insideVenue: data.insideVenue } : null));

          if (data.zone && !selectedZone) {
            setSelectedZone(data.zone);
          }
        }
      } catch {
        // Network/silent catch during background updates
      }
    },
    [festId, selectedZone]
  );

  // 3. Start / Stop GPS Tracking
  const toggleGpsTracking = () => {
    if (isLocating) {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setIsLocating(false);
      setGeoError(null);
      setGeoWarning(null);
      return;
    }

    // Secure context check
    if (
      typeof window !== 'undefined' &&
      !window.isSecureContext &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1'
    ) {
      setGeoError(
        'Insecure Context: Geolocation strictly requires HTTPS or localhost. If opening from a phone, use an HTTPS tunnel (e.g. ngrok/cloudflared) or enable Simulate Mode below.'
      );
      return;
    }

    if (!navigator.geolocation) {
      setGeoError('Geolocation is not supported by your browser.');
      return;
    }

    setShareCrowdLocation(true);
    try { sessionStorage.setItem('festify_share_crowd', 'true'); } catch {}
    setSimulateMode(false);
    setIsWalkingDemo(false);
    if (walkDemoIntervalRef.current) clearInterval(walkDemoIntervalRef.current);
    setGeoError(null);
    setGeoWarning(null);
    setIsLocating(true);
    smootherRef.current.reset();

    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;

        if (accuracy > 50) {
          setGeoWarning(`Low GPS accuracy (±${Math.round(accuracy)}m). Reading may be a coarse Wi-Fi/IP estimate.`);
        } else {
          setGeoWarning(null);
        }

        let planX = 500;
        let planY = 350;
        let inside = true;

        if (calibrationRef.current) {
          const pt = gpsToPlan(latitude, longitude, calibrationRef.current.transform);
          const smoothed = smootherRef.current.update(pt.x, pt.y, accuracy);
          planX = smoothed.x;
          planY = smoothed.y;
          inside = planX >= 0 && planX <= MAP_W && planY >= 0 && planY <= MAP_H;
        } else {
          setGeoError('Venue is not calibrated yet. Admin must set the venue location before GPS can be mapped.');
        }

        setUserLocation({
          x: planX,
          y: planY,
          accuracy,
          lat: latitude,
          lng: longitude,
          insideVenue: inside,
          isSimulated: false,
          timestamp: new Date(pos.timestamp).toLocaleTimeString(),
        });

        queryLocateServer({ lat: latitude, lng: longitude, accuracy }, false);
      },
      (err) => {
        let msg = 'Failed to obtain GPS position.';
        if (err.code === 1) {
          msg = 'Permission denied. To re-enable: click the lock/tune icon in your browser address bar -> Permissions -> Reset Location to "Allow", then reload.';
        } else if (err.code === 2) {
          msg = 'Location unavailable. Poor GPS reception or device location service is disabled.';
        } else if (err.code === 3) {
          msg = 'Location request timed out. Weak satellite signal.';
        }
        setGeoError(msg);
        setIsLocating(false);
        if (watchIdRef.current !== null) {
          navigator.geolocation.clearWatch(watchIdRef.current);
          watchIdRef.current = null;
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 1000,
      }
    );

    watchIdRef.current = id;
  };

  // 4. Click-to-locate handler for Simulate mode or Admin Calibration
  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const rawX = e.clientX - rect.left;
    const rawY = e.clientY - rect.top;

    const clickX = Math.round(((rawX - transform.x) / transform.scale) * (MAP_W / rect.width));
    const clickY = Math.round(((rawY - transform.y) / transform.scale) * (MAP_H / rect.height));

    if (showCalibrateModal && activeControlPointIndex !== null) {
      const updated = [...calibratePoints];
      updated[activeControlPointIndex] = {
        ...updated[activeControlPointIndex],
        x: Math.max(0, Math.min(MAP_W, clickX)),
        y: Math.max(0, Math.min(MAP_H, clickY)),
      };
      setCalibratePoints(updated);
      return;
    }

    if (simulateMode && !isWalkingDemo) {
      const clampedX = Math.max(0, Math.min(MAP_W, clickX));
      const clampedY = Math.max(0, Math.min(MAP_H, clickY));

      setUserLocation({
        x: clampedX,
        y: clampedY,
        accuracy: 5,
        insideVenue: true,
        isSimulated: true,
        timestamp: new Date().toLocaleTimeString(),
      });

      queryLocateServer({ x: clampedX, y: clampedY, accuracy: 5 }, true);
    }
  };

  // 5. Save Calibration (Admin - Center or Points)
  const handleSaveCenterCalibration = async () => {
    setCalibratingSaving(true);
    setCalibrationFeedback(null);
    const targetFestId = festId || 1;
    const token = localStorage.getItem('festify_token');

    try {
      const res = await fetch(apiUrl(`/api/fests/${targetFestId}/venue/calibration`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          type: 'center',
          centerLat: centerForm.centerLat,
          centerLng: centerForm.centerLng,
          widthMeters: centerForm.widthMeters,
          heightMeters: centerForm.heightMeters,
          rotationDeg: centerForm.rotationDeg,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setCalibrationFeedback({ type: 'error', msg: data.error || 'Calibration failed' });
      } else {
        setCalibration({
          type: 'center',
          center: data.center,
          widthMeters: data.widthMeters,
          heightMeters: data.heightMeters,
          rotationDeg: data.rotationDeg,
          controlPoints: data.controlPoints,
          transform: data.transform,
          scale: data.scale,
        });
        setCalibrationFeedback({ type: 'success', msg: 'Venue centre calibrated successfully!' });
        setTimeout(() => {
          setShowCalibrateModal(false);
          setCalibrationFeedback(null);
        }, 1200);
      }
    } catch {
      setCalibrationFeedback({ type: 'error', msg: 'Network error saving calibration' });
    } finally {
      setCalibratingSaving(false);
    }
  };

  // One tap: admin's live GPS becomes the map centre (tight scale), then start live tracking
  const handleCalibrateHere = () => {
    if (!navigator.geolocation) {
      alert('Geolocation not supported in this browser');
      return;
    }
    setCapturingGps(true);
    setCalibrationFeedback(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const targetFestId = festId || 1;
        const token = localStorage.getItem('festify_token');
        try {
          const res = await fetch(apiUrl(`/api/fests/${targetFestId}/venue/calibration`), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({
              type: 'center',
              centerLat: parseFloat(pos.coords.latitude.toFixed(6)),
              centerLng: parseFloat(pos.coords.longitude.toFixed(6)),
              widthMeters: 80,
              heightMeters: 56,
              rotationDeg: 0,
            }),
          });
          const data = await res.json();
          if (!res.ok) {
            alert(data.error || 'Calibration failed');
          } else {
            const cal = {
              type: 'center' as const,
              center: data.center,
              widthMeters: data.widthMeters,
              heightMeters: data.heightMeters,
              rotationDeg: data.rotationDeg,
              controlPoints: data.controlPoints,
              transform: data.transform,
              scale: data.scale,
            };
            calibrationRef.current = cal;
            setCalibration(cal);
            if (!isLocating) toggleGpsTracking();
          }
        } catch {
          alert('Network error saving calibration');
        } finally {
          setCapturingGps(false);
        }
      },
      (err) => {
        alert(`Could not read GPS: ${err.message}`);
        setCapturingGps(false);
      },
      { enableHighAccuracy: true, timeout: 15000 }
    );
  };

  const handleSavePointsCalibration = async () => {
    setCalibratingSaving(true);
    setCalibrationFeedback(null);
    const targetFestId = festId || 1;
    const token = localStorage.getItem('festify_token');

    try {
      const res = await fetch(apiUrl(`/api/fests/${targetFestId}/venue/calibration`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ controlPoints: calibratePoints }),
      });

      const data = await res.json();
      if (!res.ok) {
        setCalibrationFeedback({ type: 'error', msg: data.error || 'Calibration failed' });
      } else {
        setCalibration({
          type: 'points',
          center: data.center,
          widthMeters: data.widthMeters,
          heightMeters: data.heightMeters,
          rotationDeg: data.rotationDeg,
          controlPoints: data.controlPoints,
          transform: data.transform,
          scale: data.scale,
        });
        setCalibrationFeedback({ type: 'success', msg: '3-point calibration saved successfully!' });
        setTimeout(() => {
          setShowCalibrateModal(false);
          setCalibrationFeedback(null);
        }, 1200);
      }
    } catch {
      setCalibrationFeedback({ type: 'error', msg: 'Network error saving calibration' });
    } finally {
      setCalibratingSaving(false);
    }
  };

  // Capture current GPS position for Center form
  const handleCaptureCurrentLocationForCenter = () => {
    if (!navigator.geolocation) {
      alert('Geolocation not supported in this browser');
      return;
    }
    setCapturingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCenterForm((f) => ({
          ...f,
          centerLat: parseFloat(pos.coords.latitude.toFixed(6)),
          centerLng: parseFloat(pos.coords.longitude.toFixed(6)),
        }));
        setCapturingGps(false);
      },
      (err) => {
        alert(`Could not read GPS: ${err.message}`);
        setCapturingGps(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  // 6. Walk Demo Animation
  const startWalkDemo = () => {
    if (isLocating) toggleGpsTracking();
    setSimulateMode(true);
    setIsWalkingDemo(true);
    let stepIndex = 0;
    let t = 0;

    if (walkDemoIntervalRef.current) clearInterval(walkDemoIntervalRef.current);

    walkDemoIntervalRef.current = setInterval(() => {
      const curr = WALK_DEMO_WAYPOINTS[stepIndex];
      const next = WALK_DEMO_WAYPOINTS[(stepIndex + 1) % WALK_DEMO_WAYPOINTS.length];

      t += 0.05;
      if (t >= 1) {
        t = 0;
        stepIndex = (stepIndex + 1) % WALK_DEMO_WAYPOINTS.length;
      }

      const interpX = Math.round(curr.x + (next.x - curr.x) * t);
      const interpY = Math.round(curr.y + (next.y - curr.y) * t);
      const inside = interpX >= 0 && interpX <= MAP_W && interpY >= 0 && interpY <= MAP_H;

      setUserLocation({
        x: interpX,
        y: interpY,
        accuracy: 4,
        insideVenue: inside,
        isSimulated: true,
        timestamp: new Date().toLocaleTimeString(),
      });

      queryLocateServer({ x: interpX, y: interpY, accuracy: 4 }, false);
    }, 120);
  };

  const stopWalkDemo = () => {
    setIsWalkingDemo(false);
    if (walkDemoIntervalRef.current) {
      clearInterval(walkDemoIntervalRef.current);
      walkDemoIntervalRef.current = null;
    }
  };

  // Pan & Zoom mouse handlers
  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if ((e.target as Element).closest('[data-zone]')) return;
      if (showCalibrateModal || simulateMode) return;
      dragRef.current = { active: true, startX: e.clientX, startY: e.clientY, tx: transform.x, ty: transform.y };
    },
    [transform, showCalibrateModal, simulateMode]
  );

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!dragRef.current.active) return;
    setTransform((t) => ({
      ...t,
      x: dragRef.current.tx + (e.clientX - dragRef.current.startX),
      y: dragRef.current.ty + (e.clientY - dragRef.current.startY),
    }));
  }, []);

  const handleMouseUp = useCallback(() => {
    dragRef.current.active = false;
  }, []);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    setTransform((t) => {
      const newScale = Math.min(4, Math.max(0.4, t.scale * factor));
      return { ...t, scale: newScale };
    });
  }, []);

  const resetView = () => setTransform({ x: 0, y: 0, scale: 1 });

  const visible = zones.filter((z) => activeCategory === 'all' || z.category === activeCategory);
  const polygonPoints = (coords: number[][]) => coords.map(([x, y]) => `${x},${y}`).join(' ');

  const centroid = (coords: number[][]): [number, number] => {
    const cx = coords.reduce((s, [x]) => s + x, 0) / coords.length;
    const cy = coords.reduce((s, [, y]) => s + y, 0) / coords.length;
    return [cx, cy];
  };

  // Format distance helper
  const formatDistance = (meters: number | null | undefined): string => {
    if (meters === null || meters === undefined) return '0 m';
    if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
    return `${Math.round(meters)} m`;
  };

  // Compute accuracy circle radius in plan SVG units
  const accuracyRadius = userLocation
    ? Math.min(100, Math.max(12, userLocation.accuracy * (calibration?.scale || 1.2)))
    : 15;

  // Clamped edge point for outside-venue indicator
  const clampedEdge = (() => {
    if (!userLocation || userLocation.insideVenue) return null;
    const margin = 28;
    const cx = Math.max(margin, Math.min(MAP_W - margin, userLocation.x));
    const cy = Math.max(margin, Math.min(MAP_H - margin, userLocation.y));
    const angle = (Math.atan2(350 - cy, 500 - cx) * 180) / Math.PI;
    return { x: cx, y: cy, angle };
  })();

  return (
    <div className="flex flex-col gap-4 h-full relative">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-mono text-[#F06E38] font-bold uppercase tracking-wider">
              Interactive Campus Map
            </span>
            {calibration ? (
              <span
                className="text-[10px] px-2 py-0.5 bg-green-100 text-green-800 font-bold rounded-full border border-green-300"
                id="venue-calibration-badge"
              >
                ✓ Calibrated ({calibration.center.lat.toFixed(4)}, {calibration.center.lng.toFixed(4)} · {calibration.widthMeters}m × {calibration.heightMeters}m)
              </span>
            ) : (
              <span
                className="text-[10px] px-2 py-0.5 bg-amber-100 text-amber-800 font-bold rounded-full border border-amber-300 animate-pulse"
                id="venue-calibration-badge"
              >
                ⚠ Not Calibrated (GPS disabled until calibrated)
              </span>
            )}
          </div>
          <h2 className="text-xl font-black text-[#1A1A1A]">Festify Venue & Real-Time Dispatch Map</h2>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Real GPS Locate Button */}
          <button
            onClick={toggleGpsTracking}
            className={`px-4 py-2 font-bold text-xs rounded-xl border-2 border-[#1A1A1A] shadow-[2px_2px_0px_#1A1A1A] transition-all flex items-center gap-1.5 ${
              isLocating
                ? 'bg-[#EF4444] text-white animate-pulse'
                : 'bg-[#3B82F6] text-white hover:bg-[#2563EB]'
            }`}
            id="venue-locate-btn"
          >
            {isLocating ? '🔴 Stop GPS' : '📍 Locate Me'}
          </button>

          {/* Simulate Location Toggle */}
          <button
            onClick={() => {
              setSimulateMode((v) => !v);
              if (isLocating) toggleGpsTracking();
              if (isWalkingDemo) stopWalkDemo();
            }}
            className={`px-3 py-2 font-bold text-xs rounded-xl border-2 border-[#1A1A1A] shadow-[2px_2px_0px_#1A1A1A] transition-colors ${
              simulateMode
                ? 'bg-[#F4C430] text-[#1A1A1A]'
                : 'bg-[#EFE8D8] text-[#1A1A1A] hover:bg-[#F4C430]'
            }`}
            id="venue-simulate-btn"
          >
            {simulateMode ? '✓ Simulating' : '🎮 Simulate Location'}
          </button>

          {/* Walk Demo Button */}
          <button
            onClick={isWalkingDemo ? stopWalkDemo : startWalkDemo}
            className={`px-3 py-2 font-bold text-xs rounded-xl border-2 border-[#1A1A1A] shadow-[2px_2px_0px_#1A1A1A] transition-colors ${
              isWalkingDemo
                ? 'bg-purple-600 text-white animate-pulse'
                : 'bg-[#8B5CF6] text-white hover:bg-purple-700'
            }`}
            id="venue-walk-demo-btn"
          >
            {isWalkingDemo ? '⏹ Stop Walk' : '🚶 Walk Demo'}
          </button>

          {/* Admin Calibrate Map button */}
          {isAdmin && (
            <button
              onClick={() => setShowCalibrateModal((v) => !v)}
              className="px-3 py-2 bg-[#6366F1] text-white font-bold text-xs rounded-xl border-2 border-[#1A1A1A] shadow-[2px_2px_0px_#1A1A1A] hover:bg-[#4F46E5] transition-colors"
              id="venue-calibrate-btn"
            >
              📐 Calibrate Map
            </button>
          )}

          {/* Debug Panel Toggle */}
          <button
            onClick={() => setShowDebug((v) => !v)}
            className={`px-2.5 py-2 font-bold text-xs rounded-xl border-2 border-[#1A1A1A] shadow-[2px_2px_0px_#1A1A1A] transition-colors ${
              showDebug ? 'bg-[#10B981] text-white' : 'bg-[#EFE8D8] text-[#1A1A1A] hover:bg-emerald-100'
            }`}
            id="venue-debug-toggle-btn"
            title="Toggle Live Debug HUD (?debug=1)"
          >
            🐞 Debug
          </button>

          <button
            onClick={resetView}
            className="px-4 py-2 bg-[#EFE8D8] text-[#1A1A1A] font-bold text-xs rounded-xl border-2 border-[#1A1A1A] shadow-[2px_2px_0px_#1A1A1A] hover:bg-[#F4C430] transition-colors"
            id="venue-reset-view-btn"
          >
            ↺ Reset
          </button>

          {isAdmin && (
            <button
              onClick={handleCalibrateHere}
              disabled={capturingGps}
              className="px-3.5 py-2 font-bold text-xs bg-[#F06E38] text-white border-2 border-[#1A1A1A] rounded-xl shadow-[2px_2px_0px_#1A1A1A] hover:bg-[#EA580C] transition-colors disabled:opacity-50"
              id="venue-calibrate-here-btn"
              title="Use this device's live GPS as the map centre and start live tracking"
            >
              {capturingGps ? '📡 Reading GPS...' : '🎯 Calibrate to my location'}
            </button>
          )}

          {/* Student Location Sharing Toggle */}
          <label
            className={`flex items-center gap-2 px-3 py-2 border-2 border-[#1A1A1A] rounded-xl text-xs font-bold transition-all cursor-pointer shadow-[2px_2px_0px_#1A1A1A] ${
              shareCrowdLocation
                ? 'bg-emerald-200 text-emerald-950 border-[#1A1A1A]'
                : 'bg-[#EFE8D8] text-[#1A1A1A] hover:bg-[#F4C430]/30'
            }`}
            title="Share your zone anonymously as a count to show crowd levels (10s pings, no history kept)"
          >
            <input
              type="checkbox"
              checked={shareCrowdLocation}
              onChange={(e) => handleToggleShareCrowd(e.target.checked)}
              className="w-4 h-4 accent-[#F06E38] rounded cursor-pointer"
              id="venue-crowd-share-toggle"
            />
            <span>Share my location to show crowd levels</span>
            {shareCrowdLocation && (
              <span className="w-2 h-2 rounded-full bg-emerald-600 animate-ping" title="Active 10s telemetry pings" />
            )}
          </label>

          {/* Admin Dev Simulate Students Button */}
          {isAdmin && (
            <button
              onClick={() => handleSimulateStudents(25)}
              disabled={simulatingStudents}
              className="px-3.5 py-2 font-bold text-xs bg-indigo-100 text-indigo-950 border-2 border-[#1A1A1A] rounded-xl shadow-[2px_2px_0px_#1A1A1A] hover:bg-indigo-200 transition-colors flex items-center gap-1.5 disabled:opacity-50"
              title="Admin Demo: Spread 25 fake attendees across zones (auto-expires in 60s)"
              id="venue-simulate-crowd-btn"
            >
              👥 {simulatingStudents ? 'Simulating...' : 'Simulate 25 Students'}
            </button>
          )}
        </div>
      </div>

      {/* Simulate Feedback Toast */}
      {simulateToast && (
        <div className="bg-emerald-100 border-2 border-[#1A1A1A] text-emerald-900 px-3.5 py-2 rounded-xl text-xs font-bold shadow-[2px_2px_0px_#1A1A1A] flex items-center gap-2">
          <span>👥</span>
          <span>{simulateToast}</span>
        </div>
      )}

      {/* Geolocation Feedback Alert */}
      {geoError && (
        <div
          className="bg-red-50 border-2 border-red-500 text-red-700 px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between shadow-[2px_2px_0px_#DC2626]"
          id="venue-geo-error"
        >
          <div className="flex items-center gap-2">
            <span className="text-base">⚠️</span>
            <span>{geoError}</span>
          </div>
          <div className="flex items-center gap-2">
            {!calibration && isAdmin && (
              <button
                onClick={() => setShowCalibrateModal(true)}
                className="px-2 py-1 bg-red-600 text-white text-[11px] font-bold rounded-lg hover:bg-red-700"
              >
                Calibrate Now
              </button>
            )}
            <button
              onClick={() => setGeoError(null)}
              className="text-red-900 font-bold text-sm px-1.5 hover:bg-red-200 rounded"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Low Accuracy Warning */}
      {geoWarning && (
        <div className="bg-amber-50 border-2 border-amber-500 text-amber-800 px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between shadow-[2px_2px_0px_#F59E0B]">
          <div className="flex items-center gap-2">
            <span>📡</span>
            <span>{geoWarning}</span>
          </div>
          <button
            onClick={() => setGeoWarning(null)}
            className="text-amber-900 font-bold text-sm px-1.5 hover:bg-amber-200 rounded"
          >
            ✕
          </button>
        </div>
      )}

      {/* Outside Venue Banner with Nearest Gate Focus */}
      {userLocation && !userLocation.insideVenue && (
        <div
          className="bg-orange-50 border-2 border-orange-500 text-orange-950 px-3.5 py-2.5 rounded-xl text-xs font-bold flex flex-wrap items-center justify-between gap-2 shadow-[2px_2px_0px_#EA580C]"
          id="venue-outside-banner"
        >
          <div className="flex items-center gap-2">
            <span className="text-base">📍</span>
            <span>
              You are ~{formatDistance(currentLocationInfo?.distanceFromCenter || currentLocationInfo?.distanceMeters)} from the venue.
              {currentLocationInfo?.nearestGate && (
                <span> Nearest entry gate: <strong>{currentLocationInfo.nearestGate.name}</strong></span>
              )}
            </span>
          </div>
          {currentLocationInfo?.nearestGate && (
            <button
              onClick={() => setSelectedZone(currentLocationInfo.nearestGate)}
              className="px-3 py-1 bg-orange-600 text-white rounded-lg text-xs font-bold hover:bg-orange-700 transition-colors shadow"
              id="venue-focus-gate-btn"
            >
              🚪 Show Nearest Gate
            </button>
          )}
        </div>
      )}

      {/* Simulate Mode Banner */}
      {simulateMode && (
        <div className="bg-[#FEF3C7] border-2 border-[#F59E0B] text-[#92400E] px-3 py-2 rounded-xl text-xs font-bold flex flex-wrap items-center justify-between gap-2 shadow-[2px_2px_0px_#F59E0B]">
          <span>
            📍 <strong>Simulate Mode:</strong> {isWalkingDemo ? 'Walking path demo active...' : 'Tap anywhere on the map to place virtual position.'}
          </span>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] uppercase font-mono">Quick Teleport:</span>
            <button
              onClick={() => {
                setUserLocation({ x: 270, y: 200, accuracy: 5, insideVenue: true, isSimulated: true, timestamp: new Date().toLocaleTimeString() });
                queryLocateServer({ x: 270, y: 200, accuracy: 5 }, true);
              }}
              className="px-2 py-0.5 bg-white border border-[#92400E] rounded text-[11px] hover:bg-amber-100"
            >
              Amphitheatre
            </button>
            <button
              onClick={() => {
                setUserLocation({ x: 200, y: 420, accuracy: 5, insideVenue: true, isSimulated: true, timestamp: new Date().toLocaleTimeString() });
                queryLocateServer({ x: 200, y: 420, accuracy: 5 }, true);
              }}
              className="px-2 py-0.5 bg-white border border-[#92400E] rounded text-[11px] hover:bg-amber-100"
            >
              Food Court A
            </button>
            <button
              onClick={() => {
                setUserLocation({ x: 500, y: 40, accuracy: 5, insideVenue: true, isSimulated: true, timestamp: new Date().toLocaleTimeString() });
                queryLocateServer({ x: 500, y: 40, accuracy: 5 }, true);
              }}
              className="px-2 py-0.5 bg-white border border-[#92400E] rounded text-[11px] hover:bg-amber-100"
            >
              North Gate
            </button>
            <button
              onClick={() => {
                // Outside venue test coordinate
                setUserLocation({ x: 500, y: -80, accuracy: 20, insideVenue: false, isSimulated: true, timestamp: new Date().toLocaleTimeString() });
                queryLocateServer({ x: 500, y: -80, accuracy: 20 }, true);
              }}
              className="px-2 py-0.5 bg-red-100 border border-red-500 text-red-900 rounded text-[11px] hover:bg-red-200"
            >
              Outside Venue (~150m)
            </button>
          </div>
        </div>
      )}

      {/* Category filters */}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Category filters">
        {CATEGORIES.map((cat) => (
          <button
            key={cat.key}
            id={`venue-filter-${cat.key}`}
            onClick={() => setActiveCategory(cat.key)}
            className={`px-3 py-1.5 text-xs font-bold rounded-xl border-2 border-[#1A1A1A] transition-all ${
              activeCategory === cat.key
                ? 'bg-[#1E1E1E] text-white shadow-[2px_2px_0px_#EC6484]'
                : 'bg-[#EFE8D8] text-[#1A1A1A] hover:bg-[#F4C430]'
            }`}
          >
            {cat.emoji} {cat.label}
          </button>
        ))}
      </div>

      {/* Main content: Map + Detail Panel */}
      <div className="flex flex-col lg:flex-row gap-4 flex-1 min-h-0">
        {/* SVG Map container */}
        <div
          className={`flex-1 dashboard-card overflow-hidden relative select-none h-[520px] min-h-[480px] ${
            simulateMode || (showCalibrateModal && activeControlPointIndex !== null)
              ? 'cursor-crosshair'
              : 'cursor-grab active:cursor-grabbing'
          }`}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onWheel={handleWheel}
        >
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="text-center">
                <div className="w-10 h-10 border-4 border-[#F06E38] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
                <p className="text-xs font-bold text-[#1A1A1A]/60">Loading venue map…</p>
              </div>
            </div>
          )}
          {error && (
            <div className="absolute inset-0 flex items-center justify-center">
              <p className="text-xs font-bold text-red-500">{error}</p>
            </div>
          )}

          {!loading && !error && (
            <svg
              ref={svgRef}
              viewBox={`0 0 ${MAP_W} ${MAP_H}`}
              preserveAspectRatio="none"
              className="w-full h-full absolute inset-0"
              style={{ display: 'block' }}
              onClick={handleSvgClick}
              id="venue-svg-map"
            >
              <defs>
                <pattern id="grid" width="50" height="50" patternUnits="userSpaceOnUse">
                  <path d="M 50 0 L 0 0 0 50" fill="none" stroke="#1A1A1A" strokeWidth="0.3" opacity="0.15" />
                </pattern>
                <filter id="shadow" x="-10%" y="-10%" width="120%" height="120%">
                  <feDropShadow dx="3" dy="3" stdDeviation="3" floodColor="#1A1A1A" floodOpacity="0.25" />
                </filter>
                <filter id="shadowHover" x="-10%" y="-10%" width="120%" height="120%">
                  <feDropShadow dx="5" dy="5" stdDeviation="5" floodColor="#1A1A1A" floodOpacity="0.4" />
                </filter>
                <filter id="blueGlow" x="-50%" y="-50%" width="200%" height="200%">
                  <feGaussianBlur stdDeviation="4" result="coloredBlur" />
                  <feMerge>
                    <feMergeNode in="coloredBlur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              <g transform={`translate(${transform.x} ${transform.y}) scale(${transform.scale})`}>
                {/* Campus background */}
                <rect x="0" y="0" width={MAP_W} height={MAP_H} rx="12" fill="#EFE8D8" />
                <rect x="0" y="0" width={MAP_W} height={MAP_H} rx="12" fill="url(#grid)" />
                {/* Campus boundary */}
                <rect
                  x="2"
                  y="2"
                  width={MAP_W - 4}
                  height={MAP_H - 4}
                  rx="10"
                  fill="none"
                  stroke="#1A1A1A"
                  strokeWidth="3"
                  opacity="0.5"
                />

                {/* Perimeter walkway */}
                <rect
                  x="30"
                  y="30"
                  width={MAP_W - 60}
                  height={MAP_H - 60}
                  rx="8"
                  fill="none"
                  stroke="#1A1A1A"
                  strokeWidth="1"
                  strokeDasharray="8 6"
                  opacity="0.2"
                />

                {/* Internal path / road */}
                <path d="M 500 10 L 500 690" stroke="#1A1A1A" strokeWidth="2" strokeDasharray="12 8" opacity="0.12" />
                <path d="M 10 340 L 990 340" stroke="#1A1A1A" strokeWidth="2" strokeDasharray="12 8" opacity="0.12" />

                {/* ── Render polygon zones ── */}
                {visible
                  .filter((z) => z.type === 'zone')
                  .map((z) => {
                    const pts = polygonPoints(z.coordinates as number[][]);
                    const isSelected = selectedZone?.id === z.id;
                    const isHovered = hoveredId === z.id;
                    const isUserInThisZone = currentLocationInfo?.zone?.id === z.id;
                    const [cx, cy] = centroid(z.coordinates as number[][]);

                    const zoneCrowd = crowdData?.zones?.find((cz) => cz.zoneId === z.id);
                    const crowdColor = zoneCrowd
                      ? zoneCrowd.level === 'high'
                        ? '#EF4444' // red
                        : zoneCrowd.level === 'medium'
                        ? '#F59E0B' // amber
                        : '#10B981' // green
                      : null;
                    const effectiveFill = isAdmin && crowdColor ? crowdColor : z.color;

                    return (
                      <g key={z.id} data-zone={z.id}>
                        <polygon
                          points={pts}
                          fill={effectiveFill}
                          fillOpacity={isUserInThisZone ? 0.9 : isSelected ? 0.85 : isHovered ? 0.75 : 0.6}
                          stroke={isUserInThisZone ? '#2563EB' : '#1A1A1A'}
                          strokeWidth={isUserInThisZone ? 3.5 : isSelected ? 3 : 2}
                          strokeDasharray={isUserInThisZone ? '6 3' : undefined}
                          filter={isSelected || isHovered ? 'url(#shadowHover)' : 'url(#shadow)'}
                          style={{ cursor: 'pointer', transition: 'fill-opacity 0.2s, stroke-width 0.15s, fill 0.3s' }}
                          onClick={() => setSelectedZone(isSelected ? null : z)}
                          onMouseEnter={() => setHoveredId(z.id)}
                          onMouseLeave={() => setHoveredId(null)}
                          id={`venue-zone-${z.id}`}
                        />
                        <text
                          x={cx}
                          y={cy - 8}
                          textAnchor="middle"
                          fontSize={isSelected ? 13 : 11}
                          fontWeight="bold"
                          fontFamily="Fredoka, sans-serif"
                          fill="#1A1A1A"
                          style={{ pointerEvents: 'none', userSelect: 'none' }}
                        >
                          {z.icon} {z.name.length > 18 ? z.name.slice(0, 17) + '…' : z.name}
                        </text>
                        {zoneCrowd && (
                          <g transform={`translate(${cx}, ${cy + (isUserInThisZone ? 24 : 10)})`}>
                            <rect
                              x={-34}
                              y={-8}
                              width={68}
                              height={16}
                              rx={5}
                              fill="#1A1A1A"
                              fillOpacity={0.85}
                            />
                            <text
                              x={0}
                              y={3.5}
                              textAnchor="middle"
                              fontSize={9}
                              fontWeight="900"
                              fontFamily="monospace"
                              fill={
                                zoneCrowd.level === 'high'
                                  ? '#FCA5A5'
                                  : zoneCrowd.level === 'medium'
                                  ? '#FDE68A'
                                  : '#6EE7B7'
                              }
                              style={{ pointerEvents: 'none', userSelect: 'none' }}
                            >
                              {isAdmin ? `${zoneCrowd.count} (${zoneCrowd.level.toUpperCase()})` : zoneCrowd.level.toUpperCase()}
                            </text>
                          </g>
                        )}
                        {isUserInThisZone && (
                          <text
                            x={cx}
                            y={cy + (zoneCrowd ? 40 : 12)}
                            textAnchor="middle"
                            fontSize={10}
                            fontWeight="bold"
                            fill="#1D4ED8"
                            fontFamily="Fredoka, sans-serif"
                            style={{ pointerEvents: 'none' }}
                          >
                            📍 YOU ARE HERE
                          </text>
                        )}
                        {!isUserInThisZone && isSelected && !zoneCrowd && (
                          <text
                            x={cx}
                            y={cy + 10}
                            textAnchor="middle"
                            fontSize={9}
                            fill="#1A1A1A"
                            opacity={0.7}
                            fontFamily="Fredoka, sans-serif"
                            style={{ pointerEvents: 'none' }}
                          >
                            {z.category.toUpperCase()}
                          </text>
                        )}
                      </g>
                    );
                  })}

                {/* ── Render landmark points ── */}
                {visible
                  .filter((z) => z.type === 'landmark')
                  .map((z) => {
                    const [lx, ly] = z.coordinates as [number, number];
                    const isSelected = selectedZone?.id === z.id;
                    const isHovered = hoveredId === z.id;
                    const isNearest = currentLocationInfo?.nearestLandmark?.id === z.id;
                    const r = isSelected ? 22 : isHovered ? 20 : 17;

                    return (
                      <g
                        key={z.id}
                        data-zone={z.id}
                        style={{ cursor: 'pointer' }}
                        onClick={() => setSelectedZone(isSelected ? null : z)}
                        onMouseEnter={() => setHoveredId(z.id)}
                        onMouseLeave={() => setHoveredId(null)}
                        id={`venue-landmark-${z.id}`}
                      >
                        {isNearest && (
                          <circle
                            cx={lx}
                            cy={ly}
                            r={r + 8}
                            fill="none"
                            stroke="#3B82F6"
                            strokeWidth={2}
                            strokeDasharray="4 2"
                            className="animate-spin"
                            style={{ transformOrigin: `${lx}px ${ly}px` }}
                          />
                        )}
                        <circle
                          cx={lx}
                          cy={ly}
                          r={r + 4}
                          fill="#1A1A1A"
                          opacity={0.3}
                          filter="url(#shadow)"
                          style={{ transition: 'r 0.15s' }}
                        />
                        <circle
                          cx={lx}
                          cy={ly}
                          r={r}
                          fill={z.color}
                          stroke={isNearest ? '#2563EB' : '#1A1A1A'}
                          strokeWidth={isNearest ? 3 : isSelected ? 3 : 2}
                          style={{ transition: 'r 0.15s' }}
                        />
                        <text
                          x={lx}
                          y={ly + 5}
                          textAnchor="middle"
                          fontSize={r * 0.9}
                          style={{ pointerEvents: 'none', userSelect: 'none' }}
                        >
                          {z.icon}
                        </text>
                        {(isHovered || isSelected || isNearest) && (
                          <text
                            x={lx}
                            y={ly + r + 14}
                            textAnchor="middle"
                            fontSize={10}
                            fontWeight="bold"
                            fontFamily="Fredoka, sans-serif"
                            fill="#1A1A1A"
                            style={{ pointerEvents: 'none' }}
                          >
                            {z.name.length > 16 ? z.name.slice(0, 15) + '…' : z.name}
                            {isNearest && ' 🎯'}
                          </text>
                        )}
                      </g>
                    );
                  })}

                {/* ── Calibration Control Point Pins (Admin Mode) ── */}
                {showCalibrateModal &&
                  calibrationTab === 'points' &&
                  calibratePoints.map((pt, idx) => (
                    <g
                      key={`cp-${idx}`}
                      transform={`translate(${pt.x}, ${pt.y})`}
                      style={{ cursor: 'pointer' }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveControlPointIndex(idx);
                      }}
                    >
                      <circle
                        cx={0}
                        cy={0}
                        r={14}
                        fill={activeControlPointIndex === idx ? '#EF4444' : '#6366F1'}
                        stroke="#1A1A1A"
                        strokeWidth={2}
                        filter="url(#shadow)"
                      />
                      <text
                        x={0}
                        y={4}
                        textAnchor="middle"
                        fontSize={11}
                        fontWeight="bold"
                        fill="#FFFFFF"
                        style={{ pointerEvents: 'none' }}
                      >
                        {idx + 1}
                      </text>
                    </g>
                  ))}

                {/* ── Dynamic Target Line ── */}
                {userLocation && selectedZone && userLocation.insideVenue && (
                  (() => {
                    let targetX = 0;
                    let targetY = 0;
                    if (selectedZone.type === 'landmark') {
                      const [lx, ly] = selectedZone.coordinates as [number, number];
                      targetX = lx;
                      targetY = ly;
                    } else {
                      const [cx, cy] = centroid(selectedZone.coordinates as number[][]);
                      targetX = cx;
                      targetY = cy;
                    }
                    return (
                      <g style={{ pointerEvents: 'none' }}>
                        <line
                          x1={userLocation.x}
                          y1={userLocation.y}
                          x2={targetX}
                          y2={targetY}
                          stroke="#2563EB"
                          strokeWidth={2.5}
                          strokeDasharray="6 4"
                          opacity={0.8}
                        />
                      </g>
                    );
                  })()
                )}

                {/* ── Live User Dot (When INSIDE Venue) ── */}
                {userLocation && userLocation.insideVenue && (
                  <g
                    transform={`translate(${userLocation.x}, ${userLocation.y})`}
                    style={{ pointerEvents: 'none' }}
                    id="venue-user-blue-dot"
                  >
                    <circle
                      cx={0}
                      cy={0}
                      r={accuracyRadius}
                      fill="#3B82F6"
                      fillOpacity={0.16}
                      stroke="#2563EB"
                      strokeWidth={1.5}
                      strokeDasharray="4 2"
                    />
                    <circle
                      cx={0}
                      cy={0}
                      r={14}
                      fill="#3B82F6"
                      opacity={0.4}
                      filter="url(#blueGlow)"
                    />
                    <circle
                      cx={0}
                      cy={0}
                      r={7.5}
                      fill="#1D4ED8"
                      stroke="#FFFFFF"
                      strokeWidth={2.5}
                      filter="url(#shadow)"
                    />
                    <circle cx={0} cy={0} r={2.5} fill="#FFFFFF" />
                    <rect
                      x={-42}
                      y={-32}
                      width={84}
                      height={18}
                      rx={6}
                      fill="#1A1A1A"
                      stroke="#FFFFFF"
                      strokeWidth={1}
                      opacity={0.9}
                    />
                    <text
                      x={0}
                      y={-20}
                      textAnchor="middle"
                      fontSize={9}
                      fontWeight="bold"
                      fontFamily="Fredoka, sans-serif"
                      fill="#FFFFFF"
                    >
                      {userLocation.isSimulated ? '🎮 YOU (SIM)' : '📍 YOU ARE HERE'}
                    </text>
                  </g>
                )}

                {/* ── Outside Venue Edge Marker (NEVER An Invisible Dot) ── */}
                {clampedEdge && (
                  <g
                    transform={`translate(${clampedEdge.x}, ${clampedEdge.y})`}
                    style={{ pointerEvents: 'none' }}
                    id="venue-outside-edge-indicator"
                  >
                    {/* Directional arrow pointing into venue */}
                    <g transform={`rotate(${clampedEdge.angle})`}>
                      <polygon points="12,0 -4,-8 0,0 -4,8" fill="#EA580C" stroke="#FFFFFF" strokeWidth={1.5} />
                    </g>
                    {/* Pulsing ring */}
                    <circle cx={0} cy={0} r={16} fill="#EA580C" opacity={0.3} className="animate-ping" />
                    <circle cx={0} cy={0} r={10} fill="#EA580C" stroke="#FFFFFF" strokeWidth={2.5} filter="url(#shadow)" />
                    <circle cx={0} cy={0} r={3} fill="#FFFFFF" />
                    {/* Badge */}
                    <rect x={-55} y={-32} width={110} height={18} rx={6} fill="#7C2D12" stroke="#FFFFFF" strokeWidth={1} />
                    <text x={0} y={-20} textAnchor="middle" fontSize={8.5} fontWeight="bold" fill="#FFFFFF">
                      YOU ({formatDistance(currentLocationInfo?.distanceFromCenter || currentLocationInfo?.distanceMeters)})
                    </text>
                  </g>
                )}

                {/* ── Live people (admin + students sharing location) ── */}
                {people
                  .filter((p) => p.userId !== myUserId)
                  .map((p) => {
                    const isAdm = p.role === 'ADMIN';
                    const color = isAdm ? '#EA580C' : '#16A34A';
                    const label = isAdm ? 'ADMIN' : p.name;
                    return (
                      <g key={`person-${p.userId}`} transform={`translate(${p.x}, ${p.y})`} style={{ pointerEvents: 'none' }}>
                        <circle cx={0} cy={0} r={16} fill={color} opacity={0.3} className="animate-ping" />
                        <circle cx={0} cy={0} r={9} fill={color} stroke="#FFFFFF" strokeWidth={3} filter="url(#shadow)" />
                        <rect x={-34} y={-34} width={68} height={17} rx={6} fill="#1A1A1A" opacity={0.9} />
                        <text x={0} y={-22} textAnchor="middle" fontSize={9} fontWeight="bold" fill="#FFFFFF">
                          {label.length > 10 ? label.slice(0, 10) : label}
                        </text>
                      </g>
                    );
                  })}

                {/* North compass */}
                <g transform="translate(950, 650)">
                  <circle cx={0} cy={0} r={20} fill="#EFE8D8" stroke="#1A1A1A" strokeWidth={1.5} />
                  <text
                    x={0}
                    y={5}
                    textAnchor="middle"
                    fontSize={12}
                    fontWeight="bold"
                    fontFamily="Fredoka, sans-serif"
                    fill="#1A1A1A"
                  >
                    N
                  </text>
                  <path d="M0,-16 L4,-4 L0,4 L-4,-4 Z" fill="#F06E38" />
                </g>

                {/* Scale bar */}
                <g transform="translate(30, 665)">
                  <line x1={0} y1={0} x2={80} y2={0} stroke="#1A1A1A" strokeWidth={2} />
                  <line x1={0} y1={-5} x2={0} y2={5} stroke="#1A1A1A" strokeWidth={2} />
                  <line x1={80} y1={-5} x2={80} y2={5} stroke="#1A1A1A" strokeWidth={2} />
                  <text
                    x={40}
                    y={-8}
                    textAnchor="middle"
                    fontSize={9}
                    fontFamily="Fredoka, sans-serif"
                    fill="#1A1A1A"
                    opacity={0.6}
                  >
                    {calibration ? `${Math.round(planDistanceToMeters(0, 0, 80, 0, calibration.scale))}m` : '100m'}
                  </text>
                </g>
              </g>
            </svg>
          )}

          {/* Zoom controls overlay */}
          <div className="absolute bottom-3 right-3 flex flex-col gap-1">
            <button
              onClick={() => setTransform((t) => ({ ...t, scale: Math.min(4, t.scale * 1.2) }))}
              className="w-8 h-8 bg-[#F7F2E7] border-2 border-[#1A1A1A] rounded-lg text-sm font-black hover:bg-[#F4C430] transition-colors flex items-center justify-center shadow"
              id="venue-zoom-in"
            >
              +
            </button>
            <button
              onClick={() => setTransform((t) => ({ ...t, scale: Math.max(0.4, t.scale * 0.83) }))}
              className="w-8 h-8 bg-[#F7F2E7] border-2 border-[#1A1A1A] rounded-lg text-sm font-black hover:bg-[#F4C430] transition-colors flex items-center justify-center shadow"
              id="venue-zoom-out"
            >
              −
            </button>
          </div>

          {/* Live Status Hint Badge */}
          {!loading && (
            <div className="absolute top-3 left-3 px-2.5 py-1.5 bg-[#1A1A1A]/85 rounded-lg text-[10px] text-white font-semibold backdrop-blur-sm flex items-center gap-2">
              {isLocating ? (
                <span className="flex items-center gap-1.5 text-blue-300">
                  <span className="w-2 h-2 rounded-full bg-blue-400 animate-ping" />
                  Live GPS (±{userLocation?.accuracy ? Math.round(userLocation.accuracy) : 0}m)
                </span>
              ) : isWalkingDemo ? (
                <span className="flex items-center gap-1.5 text-purple-300">
                  <span className="w-2 h-2 rounded-full bg-purple-400 animate-ping" />
                  Walking Path Simulation Active
                </span>
              ) : simulateMode ? (
                <span className="text-amber-300">🎮 Simulation: Click map to place location</span>
              ) : (
                <span>Drag to pan · Scroll to zoom · Click zone for details</span>
              )}
            </div>
          )}

          {/* Live Debug HUD Overlay (?debug=1) */}
          {showDebug && (
            <div
              className="absolute top-12 left-3 p-3 bg-black/85 text-emerald-400 rounded-xl text-[10px] font-mono border border-emerald-500/40 shadow-2xl backdrop-blur-md max-w-xs z-30 select-text"
              id="venue-debug-panel"
            >
              <div className="flex items-center justify-between pb-1 border-b border-emerald-800 mb-1.5">
                <span className="font-bold uppercase tracking-wider text-white">🐞 Location Debug HUD</span>
                <button onClick={() => setShowDebug(false)} className="text-gray-400 hover:text-white">✕</button>
              </div>
              <div className="space-y-0.5">
                <div><span className="text-gray-400">Raw GPS:</span> {userLocation?.lat?.toFixed(6) ?? 'none'}, {userLocation?.lng?.toFixed(6) ?? 'none'}</div>
                <div><span className="text-gray-400">Accuracy:</span> ±{userLocation?.accuracy ?? 0}m</div>
                <div><span className="text-gray-400">Timestamp:</span> {userLocation?.timestamp ?? 'n/a'}</div>
                <div><span className="text-gray-400">Plan (X, Y):</span> {userLocation ? `${userLocation.x}, ${userLocation.y}` : 'none'}</div>
                <div><span className="text-gray-400">insideVenue:</span> <span className={userLocation?.insideVenue ? 'text-green-400' : 'text-red-400 font-bold'}>{String(userLocation?.insideVenue ?? false)}</span></div>
                <div><span className="text-gray-400">Zone:</span> {currentLocationInfo?.zone?.name || 'none'}</div>
                <div><span className="text-gray-400">Landmark:</span> {currentLocationInfo?.nearestLandmark?.name || 'none'} ({currentLocationInfo?.distanceMeters ?? 0}m)</div>
                <div><span className="text-gray-400">Nearest Gate:</span> {currentLocationInfo?.nearestGate?.name || 'none'}</div>
                <div><span className="text-gray-400">Dist to Centre:</span> {currentLocationInfo?.distanceFromCenter ?? 0}m</div>
                <div><span className="text-gray-400">Calibration:</span> {calibration ? `${calibration.center.lat.toFixed(4)}, ${calibration.center.lng.toFixed(4)} (${calibration.widthMeters}x${calibration.heightMeters}m)` : 'NOT CALIBRATED'}</div>
                <div><span className="text-gray-400">API Base:</span> {API_BASE_URL || '(relative /api)'}</div>
                <div><span className="text-gray-400">Auth:</span> {isAdmin ? 'ADMIN' : (localStorage.getItem('festify_token') ? 'LOGGED_IN' : 'ANONYMOUS')}</div>
                <div><span className="text-gray-400">Last Error:</span> <span className="text-amber-300">{geoError || 'none'}</span></div>
              </div>
            </div>
          )}
        </div>

        {/* Detail Panel */}
        <div
          className="lg:w-80 dashboard-card p-5 flex flex-col gap-4 transition-all duration-300"
          id="venue-detail-panel"
        >
          {/* User Location Status Box */}
          {userLocation ? (
            <div className={`p-3.5 rounded-xl border-2 flex flex-col gap-2 ${
              userLocation.insideVenue
                ? 'bg-blue-50 border-blue-400'
                : 'bg-orange-50 border-orange-400'
            }`}>
              <div className="flex items-center justify-between">
                <span className={`text-[10px] font-mono uppercase font-black tracking-wider flex items-center gap-1 ${
                  userLocation.insideVenue ? 'text-blue-700' : 'text-orange-800'
                }`}>
                  <span className={`w-2 h-2 rounded-full animate-pulse ${
                    userLocation.insideVenue ? 'bg-blue-600' : 'bg-orange-600'
                  }`} />
                  Your Location {userLocation.isSimulated && '(Simulated)'}
                </span>
                <span className="text-[10px] font-bold text-blue-900 bg-blue-200/70 px-2 py-0.5 rounded-full">
                  ±{Math.round(userLocation.accuracy)}m accuracy
                </span>
              </div>

              {/* Zone containment */}
              <div>
                <p className="text-xs text-blue-900/70 font-semibold">Status:</p>
                <p className="text-sm font-black text-blue-950">
                  {currentLocationInfo?.zone ? (
                    <span>
                      {currentLocationInfo.zone.icon || '📍'} {currentLocationInfo.zone.name}
                    </span>
                  ) : userLocation.insideVenue ? (
                    <span className="text-blue-800">In open venue concourse</span>
                  ) : (
                    <span className="text-orange-900 font-bold">
                      ⚠️ Outside venue ({formatDistance(currentLocationInfo?.distanceFromCenter || currentLocationInfo?.distanceMeters)} away)
                    </span>
                  )}
                </p>
              </div>

              {/* Nearest Gate (if outside or for orientation) */}
              {currentLocationInfo?.nearestGate && (
                <div className="pt-2 border-t border-blue-200 text-xs">
                  <p className="text-blue-900/70 font-semibold">Nearest Gate:</p>
                  <p className="font-bold text-blue-950 flex items-center justify-between">
                    <span>🚪 {currentLocationInfo.nearestGate.name}</span>
                    <button
                      onClick={() => setSelectedZone(currentLocationInfo.nearestGate)}
                      className="text-[10px] text-blue-600 hover:underline"
                    >
                      View
                    </button>
                  </p>
                </div>
              )}

              {/* Nearest Landmark */}
              {currentLocationInfo?.nearestLandmark && (
                <div className="pt-2 border-t border-blue-200 text-xs">
                  <p className="text-blue-900/70 font-semibold">Nearest Landmark:</p>
                  <p className="font-bold text-blue-950">
                    {currentLocationInfo.nearestLandmark.icon || '🏛️'}{' '}
                    {currentLocationInfo.nearestLandmark.name}{' '}
                    <span className="text-blue-700 text-[11px] font-mono">
                      ({formatDistance(currentLocationInfo.distanceMeters)})
                    </span>
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="p-3 bg-[#EFE8D8] border border-[#1A1A1A]/20 rounded-xl text-center">
              <p className="text-xs font-bold text-[#1A1A1A]/70">
                Tap <strong>📍 Locate Me</strong> to see your live position, active zone & nearest gate.
              </p>
            </div>
          )}

          {/* Selected Zone or Landmark detail */}
          {selectedZone ? (
            <>
              <div className="flex items-start justify-between gap-2">
                <div
                  className="w-12 h-12 rounded-xl flex items-center justify-center text-2xl border-2 border-[#1A1A1A] shadow-[2px_2px_0px_#1A1A1A] shrink-0"
                  style={{ backgroundColor: selectedZone.color }}
                >
                  {selectedZone.icon ?? '📍'}
                </div>
                <button
                  onClick={() => setSelectedZone(null)}
                  className="w-7 h-7 rounded-full border-2 border-[#1A1A1A] flex items-center justify-center text-xs font-bold hover:bg-[#EC6484] hover:text-white transition-colors"
                  id="venue-close-detail"
                >
                  ✕
                </button>
              </div>

              <div>
                <span
                  className="inline-block px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-widest rounded-full border border-[#1A1A1A] mb-2"
                  style={{ backgroundColor: selectedZone.color + '40' }}
                >
                  {selectedZone.category} · {selectedZone.type}
                </span>
                <h3 className="text-lg font-black text-[#1A1A1A] leading-tight">{selectedZone.name}</h3>
              </div>

              {selectedZone.description && (
                <p className="text-xs text-[#1A1A1A]/70 font-medium leading-relaxed">
                  {selectedZone.description}
                </p>
              )}

              {/* Live Crowd Details for Selected Zone */}
              {(() => {
                const zoneCrowd = crowdData?.zones?.find((cz) => cz.zoneId === selectedZone.id);
                if (!zoneCrowd) return null;
                const badgeClass =
                  zoneCrowd.level === 'high'
                    ? 'bg-rose-100 text-rose-800 border-rose-300'
                    : zoneCrowd.level === 'medium'
                    ? 'bg-amber-100 text-amber-800 border-amber-300'
                    : 'bg-emerald-100 text-emerald-800 border-emerald-300';
                const barColor =
                  zoneCrowd.level === 'high' ? 'bg-rose-500' : zoneCrowd.level === 'medium' ? 'bg-amber-500' : 'bg-emerald-500';

                return (
                  <div className="p-3 bg-white border border-[#1A1A1A] rounded-xl shadow-sm space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-mono font-bold text-[#1A1A1A]/60 uppercase">
                        Live Crowd Level
                      </span>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase border ${badgeClass}`}>
                        {zoneCrowd.level} density
                      </span>
                    </div>
                    {isAdmin && (
                      <div className="flex items-baseline justify-between">
                        <span className="text-xl font-black text-[#1A1A1A]">
                          {zoneCrowd.count} <span className="text-xs font-normal text-[#1A1A1A]/60">people</span>
                        </span>
                        <span className="text-xs font-bold text-[#1A1A1A]/70">
                          {zoneCrowd.percentFull}% of {zoneCrowd.capacity}
                        </span>
                      </div>
                    )}
                    {isAdmin && (
                      <div className="w-full bg-[#1A1A1A]/10 rounded-full h-1.5 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                          style={{ width: `${Math.min(zoneCrowd.percentFull, 100)}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Target navigation button */}
              <button
                onClick={() => {
                  let tx = 500;
                  let ty = 350;
                  if (selectedZone.type === 'landmark') {
                    const [lx, ly] = selectedZone.coordinates as [number, number];
                    tx = lx;
                    ty = ly;
                  } else {
                    const [cx, cy] = centroid(selectedZone.coordinates as number[][]);
                    tx = cx;
                    ty = cy;
                  }
                  setTransform({
                    x: -(tx * 1.5 - MAP_W / 2),
                    y: -(ty * 1.5 - MAP_H / 2),
                    scale: 1.5,
                  });
                }}
                className="mt-1 px-3 py-2 bg-[#1A1A1A] text-white font-bold text-xs rounded-xl hover:bg-[#333333] transition-colors flex items-center justify-center gap-1.5"
              >
                🎯 Focus On This Zone
              </button>

              <div className="mt-auto pt-3 border-t border-[#1A1A1A]/10 text-[10px] font-mono text-[#1A1A1A]/40 uppercase">
                Zone #{selectedZone.id} · Fest #{festId}
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 py-6">
              <div className="text-4xl">🗺️</div>
              <p className="text-xs font-bold text-[#1A1A1A]/50">
                Click any zone, stage, or gate on the map to view info & center the view
              </p>
            </div>
          )}

          {/* Privacy Note */}
          <div className="mt-auto pt-3 border-t border-[#1A1A1A]/10 text-[10px] text-[#1A1A1A]/60 flex items-start gap-1.5">
            <span className="shrink-0">🔒</span>
            <p>
              <strong>Privacy Guaranteed:</strong>{' '}
              {shareCrowdLocation
                ? 'Your zone is shared anonymously as a count with organisers; nothing is kept after 60 s.'
                : 'Location is processed locally in your browser. Coordinates are not stored on any server.'}
            </p>
          </div>
        </div>
      </div>

      {/* Admin Calibration Modal */}
      {showCalibrateModal && isAdmin && (
        <div className="dashboard-card p-5 bg-[#FDFBF7] border-2 border-[#1A1A1A] shadow-[4px_4px_0px_#1A1A1A]">
          <div className="flex items-center justify-between pb-3 border-b border-[#1A1A1A]/15 mb-3">
            <div>
              <h3 className="text-sm font-black text-[#1A1A1A] uppercase tracking-wide flex items-center gap-2">
                📐 Calibrate Venue Georeferencing
              </h3>
              <p className="text-xs text-[#1A1A1A]/70">
                Anchor the 1000×700 campus plan to physical Earth coordinates.
              </p>
            </div>
            <button
              onClick={() => setShowCalibrateModal(false)}
              className="text-xs font-bold px-2 py-1 bg-[#EFE8D8] border border-[#1A1A1A] rounded-lg hover:bg-red-100"
            >
              ✕ Close
            </button>
          </div>

          {/* Mode Switcher Tabs */}
          <div className="flex items-center gap-2 mb-4">
            <button
              onClick={() => setCalibrationTab('center')}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg border border-[#1A1A1A] transition-colors ${
                calibrationTab === 'center' ? 'bg-[#6366F1] text-white' : 'bg-[#EFE8D8] text-[#1A1A1A]'
              }`}
            >
              📍 Set Venue Centre (1-Click Recommended)
            </button>
            <button
              onClick={() => setCalibrationTab('points')}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg border border-[#1A1A1A] transition-colors ${
                calibrationTab === 'points' ? 'bg-[#6366F1] text-white' : 'bg-[#EFE8D8] text-[#1A1A1A]'
              }`}
            >
              📐 Advanced: 3-Point Control
            </button>
          </div>

          {calibrationFeedback && (
            <div
              className={`mb-3 p-2 rounded-lg text-xs font-bold ${
                calibrationFeedback.type === 'success'
                  ? 'bg-green-100 text-green-800 border border-green-400'
                  : 'bg-red-100 text-red-800 border border-red-400'
              }`}
            >
              {calibrationFeedback.msg}
            </div>
          )}

          {/* Tab 1: Center-based calibration */}
          {calibrationTab === 'center' && (
            <div className="space-y-4">
              <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-indigo-950">Quick Setup from Current Device Location</p>
                  <p className="text-[11px] text-indigo-800">
                    Stand in the center of the festival grounds and click the button to set coordinates.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleCaptureCurrentLocationForCenter}
                    disabled={capturingGps}
                    className="px-3 py-1.5 bg-[#3B82F6] text-white font-bold text-xs rounded-lg hover:bg-[#2563EB] transition-colors shadow"
                    id="venue-capture-center-gps"
                  >
                    {capturingGps ? '📡 Reading GPS...' : '📍 Use My Current Location'}
                  </button>
                  <button
                    onClick={() =>
                      setCenterForm({
                        centerLat: 30.3530,
                        centerLng: 76.3685,
                        widthMeters: 300,
                        heightMeters: 210,
                        rotationDeg: 0,
                      })
                    }
                    className="px-2.5 py-1.5 bg-white text-indigo-900 border border-indigo-300 font-bold text-xs rounded-lg hover:bg-indigo-100"
                    title="Thapar University campus coordinates"
                  >
                    🏫 Patiala Campus Preset
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#1A1A1A]/70 mb-1">Center Lat</label>
                  <input
                    type="number"
                    step="any"
                    value={centerForm.centerLat}
                    onChange={(e) => setCenterForm({ ...centerForm, centerLat: parseFloat(e.target.value) || 0 })}
                    className="w-full border border-[#1A1A1A]/30 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                    id="venue-cal-lat"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#1A1A1A]/70 mb-1">Center Lng</label>
                  <input
                    type="number"
                    step="any"
                    value={centerForm.centerLng}
                    onChange={(e) => setCenterForm({ ...centerForm, centerLng: parseFloat(e.target.value) || 0 })}
                    className="w-full border border-[#1A1A1A]/30 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                    id="venue-cal-lng"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#1A1A1A]/70 mb-1">Width (Meters)</label>
                  <input
                    type="number"
                    value={centerForm.widthMeters}
                    onChange={(e) => setCenterForm({ ...centerForm, widthMeters: Math.max(10, parseFloat(e.target.value) || 300) })}
                    className="w-full border border-[#1A1A1A]/30 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                    id="venue-cal-width"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#1A1A1A]/70 mb-1">Height (Meters)</label>
                  <input
                    type="number"
                    value={centerForm.heightMeters}
                    onChange={(e) => setCenterForm({ ...centerForm, heightMeters: Math.max(10, parseFloat(e.target.value) || 210) })}
                    className="w-full border border-[#1A1A1A]/30 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                    id="venue-cal-height"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#1A1A1A]/70 mb-1">Rotation (Deg)</label>
                  <input
                    type="number"
                    value={centerForm.rotationDeg}
                    onChange={(e) => setCenterForm({ ...centerForm, rotationDeg: parseFloat(e.target.value) || 0 })}
                    className="w-full border border-[#1A1A1A]/30 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                    id="venue-cal-rotation"
                  />
                </div>
              </div>

              <div className="flex justify-end pt-2 border-t border-[#1A1A1A]/10">
                <button
                  onClick={handleSaveCenterCalibration}
                  disabled={calibratingSaving}
                  className="px-5 py-2 bg-[#6366F1] text-white font-bold text-xs rounded-xl border-2 border-[#1A1A1A] shadow-[2px_2px_0px_#1A1A1A] hover:bg-[#4F46E5] disabled:opacity-50"
                  id="venue-save-center-btn"
                >
                  {calibratingSaving ? 'Saving...' : '💾 Save Venue Centre Calibration'}
                </button>
              </div>
            </div>
          )}

          {/* Tab 2: 3-point calibration */}
          {calibrationTab === 'points' && (
            <div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4 max-h-60 overflow-y-auto">
                {calibratePoints.map((pt, index) => (
                  <div
                    key={index}
                    className={`p-3 rounded-xl border-2 transition-all ${
                      activeControlPointIndex === index
                        ? 'border-[#6366F1] bg-[#EEF2FF]'
                        : 'border-[#1A1A1A]/20 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-black text-[#1A1A1A]">Point #{index + 1}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() =>
                            setActiveControlPointIndex(activeControlPointIndex === index ? null : index)
                          }
                          className="px-2 py-0.5 text-[10px] font-bold rounded bg-[#EFE8D8] border border-[#1A1A1A] hover:bg-[#F4C430]"
                        >
                          {activeControlPointIndex === index ? 'Click map to place' : 'Tap on map'}
                        </button>
                        {calibratePoints.length > 3 && (
                          <button
                            onClick={() =>
                              setCalibratePoints((pts) => pts.filter((_, i) => i !== index))
                            }
                            className="text-red-500 font-bold text-xs px-1 hover:bg-red-100 rounded"
                          >
                            ✕
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-2 text-[11px]">
                      <div>
                        <label className="block text-[9px] uppercase font-bold text-[#1A1A1A]/60">Lat</label>
                        <input
                          type="number"
                          step="any"
                          value={pt.lat}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            const copy = [...calibratePoints];
                            copy[index] = { ...copy[index], lat: isNaN(val) ? 0 : val };
                            setCalibratePoints(copy);
                          }}
                          className="w-full border border-[#1A1A1A]/30 rounded px-1.5 py-0.5 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] uppercase font-bold text-[#1A1A1A]/60">Lng</label>
                        <input
                          type="number"
                          step="any"
                          value={pt.lng}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            const copy = [...calibratePoints];
                            copy[index] = { ...copy[index], lng: isNaN(val) ? 0 : val };
                            setCalibratePoints(copy);
                          }}
                          className="w-full border border-[#1A1A1A]/30 rounded px-1.5 py-0.5 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] uppercase font-bold text-[#1A1A1A]/60">Plan X</label>
                        <input
                          type="number"
                          value={pt.x}
                          onChange={(e) => {
                            const val = parseInt(e.target.value);
                            const copy = [...calibratePoints];
                            copy[index] = { ...copy[index], x: isNaN(val) ? 0 : val };
                            setCalibratePoints(copy);
                          }}
                          className="w-full border border-[#1A1A1A]/30 rounded px-1.5 py-0.5 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] uppercase font-bold text-[#1A1A1A]/60">Plan Y</label>
                        <input
                          type="number"
                          value={pt.y}
                          onChange={(e) => {
                            const val = parseInt(e.target.value);
                            const copy = [...calibratePoints];
                            copy[index] = { ...copy[index], y: isNaN(val) ? 0 : val };
                            setCalibratePoints(copy);
                          }}
                          className="w-full border border-[#1A1A1A]/30 rounded px-1.5 py-0.5 font-mono"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1A1A1A]/10">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() =>
                      setCalibratePoints((pts) => [
                        ...pts,
                        { lat: 30.3530, lng: 76.3685, x: 500, y: 350 },
                      ])
                    }
                    className="px-3 py-1.5 bg-[#EFE8D8] text-[#1A1A1A] font-bold text-xs rounded-lg border border-[#1A1A1A] hover:bg-[#F4C430]"
                  >
                    + Add Point
                  </button>
                  <button
                    onClick={() => setCalibratePoints(DEFAULT_CALIBRATION_POINTS)}
                    className="px-3 py-1.5 bg-[#EFE8D8] text-[#1A1A1A] font-bold text-xs rounded-lg border border-[#1A1A1A] hover:bg-amber-200"
                  >
                    Reset to Preset
                  </button>
                </div>

                <button
                  onClick={handleSavePointsCalibration}
                  disabled={calibratingSaving || calibratePoints.length < 3}
                  className="px-5 py-2 bg-[#6366F1] text-white font-bold text-xs rounded-xl border-2 border-[#1A1A1A] shadow-[2px_2px_0px_#1A1A1A] hover:bg-[#4F46E5] disabled:opacity-50"
                  id="venue-save-points-btn"
                >
                  {calibratingSaving ? 'Saving...' : '💾 Save 3-Point Calibration'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Legend row */}
      <div className="flex flex-wrap gap-3 text-[10px] font-bold uppercase tracking-widest">
        {[
          { color: '#F06E38', label: 'Stage' },
          { color: '#F4C430', label: 'Food' },
          { color: '#EC6484', label: 'Gate' },
          { color: '#9CA3AF', label: 'Parking' },
          { color: '#06B6D4', label: 'Restroom' },
          { color: '#6366F1', label: 'Registration' },
          { color: '#EF4444', label: 'First Aid' },
          { color: '#8B5CF6', label: 'Info' },
        ].map((l) => (
          <span key={l.label} className="flex items-center gap-1.5">
            <span
              className="w-3 h-3 rounded-sm border border-[#1A1A1A]"
              style={{ backgroundColor: l.color }}
            />
            {l.label}
          </span>
        ))}
      </div>
    </div>
  );
}
