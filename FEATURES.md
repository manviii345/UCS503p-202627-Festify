# Festify — Implemented Features Overview

This document summarizes all features currently implemented in the **Festify** codebase (`festify-web/`), verified directly against the server routes, Prisma schema, frontend components, and test suites on disk.

---

## 1. Authentication, Password Security & Role-Based Access Control (RBAC)
- **Student Self-Registration (`POST /api/auth/register`)**:
  - Validates username (min 3 characters, unique check returning `409`) and password (min 8 characters).
  - Blocks self-registration as `ADMIN` (`403 Forbidden`); admin accounts are provisioned via database seed only.
  - Hashes passwords with `bcryptjs` (`SALT_ROUNDS = 12`) and returns a 1-day signed JWT.
- **Login (`POST /api/auth/login`)**:
  - Verifies credentials with `bcrypt.compare()` and issues a JWT containing `{ id, username, role }`.
- **Middleware (`server/middleware/auth.ts`)**:
  - `authenticateJWT`: Validates `Authorization: Bearer <token>` headers.
  - `requireAdmin`: Restricts protected organizer routes to users with `role === 'ADMIN'`.
- **Legacy Password Rehash Utility (`prisma/rehash.ts`)**:
  - One-shot script (`npm run rehash`) to bcrypt-hash any legacy plaintext user records.
- **Frontend (`src/components/LoginModal.tsx`)**:
  - Sign-in and student registration modal storing `festify_token` and `festify_role` in `localStorage`.

---

## 2. API Rate Limiting
Configured in `server/middleware/rateLimit.ts`:
- **Auth Limiter**: 30 requests per 15 minutes on `/api/auth/login` and `/api/auth/register`.
- **Registration Limiter**: 30 requests per minute on `POST /api/events/:eventId/register`.
- **Check-In Limiter**: 100 requests per minute on check-in endpoints.
- **Global API Limiter**: 300 requests per 15 minutes across all `/api/*` routes.

---

## 3. Multi-Tenancy & Relational Data Model
Defined in `prisma/schema.prisma` (SQLite via Prisma ORM):
- **Models**: `User`, `Fest`, `Event`, `VenueZone`, `Registration`, `Notification`.
- **Tenant Isolation**:
  - Event updates/deletes (`PUT/DELETE /api/admin/events/:id`) enforce `existing.createdById === req.user.id` (`403` otherwise).
  - Venue zone creation (`POST /api/fests/:festId/venue/zones`) enforces `req.user.id === festId`.
  - Targeted notifications (`POST /api/notifications`) verify the target event belongs to the requesting admin.
  - Socket.IO `join_fest` rejects admins attempting to join another admin's fest room.

---

## 4. Event Management & Live Capacity Tracking
Implemented in `server/routes/events.ts`, `CreateEventModal.tsx`, `EventDetailsModal.tsx`, `AdminDashboardView.tsx`, and `StudentUserView.tsx`:
- **Public & Tenant Event Feeds**:
  - `GET /api/events` and `GET /api/fests/:festId/events` return events with populated `zone` relations and computed `registeredCount`, `checkedInCount`, `remainingSeats`, and `fillRate`.
- **Admin Event CRUD & Stats**:
  - `GET /api/admin/events`, `POST /api/admin/events`, `PUT /api/admin/events/:id`, `DELETE /api/admin/events/:id`.
  - Supports linking events to a `VenueZone` (`zoneId`).
  - `GET /api/admin/stats` aggregates real tenant metrics (`totalEvents`, `totalRegistrations`, `totalCheckedIn`, `totalSeats`, `overallFillRate`, and `recentRegistrations`).
- **Student Discovery & Schedule**:
  - Search by event name, filter by category, view full event rules/prizes/capacity in `EventDetailsModal`, and browse a time-sorted **Live Schedule** tab.

---

## 5. Concurrency-Safe Registration, Signed QR Passes & Gate Check-In
Implemented in `server/routes/events.ts`, `StudentUserView.tsx`, `CameraQrScanner.tsx`, and `AdminDashboardView.tsx`:
- **Atomic Registration (`POST /api/events/:eventId/register`)**:
  - Runs inside `prisma.$transaction` to check seat capacity and prevent double-registration (`@@unique([userId, eventId])`) under concurrent requests.
  - Generates a signed JWT `qrToken` encoding `{ userId, eventId, registrationId, issuedAt }`.
- **Student Pass Wallet (`GET /api/registrations/my`)**:
  - Displays active and checked-in passes with scannable QR codes rendered via `qrcode`.
- **Gate Check-In (`POST /api/registrations/scan-checkin` & `POST /api/registrations/:registrationId/checkin`)**:
  - Verifies QR JWT signature and payload match, blocks duplicate check-ins, updates status to `CHECKED_IN` with `checkedInAt`, and emits a live Socket.IO event.
  - Supports live webcam/mobile scanning (`html5-qrcode`) plus manual token paste fallback in `CameraQrScanner.tsx`, with confetti feedback in the admin terminal.

---

## 6. Real-Time Socket.IO Push Engine
Implemented in `server/socket.ts`:
- **Authenticated Handshake**: Verifies JWT via `socket.handshake.auth.token` or `Authorization` header.
- **Fest Rooms**: Auto-joins `fest_<id>` and supports `join_fest` with cross-tenant admin rejection.
- **Broadcast Helpers**: `broadcastCheckIn` (`checkin_update`), `broadcastNotification` (`notification_broadcast`), `broadcastScheduleUpdate` (`schedule_update`), and `broadcastCrowdUpdate` (`crowd_update` / `density_update`).

---

## 7. Targeted & Fest-Wide Notifications
Implemented in `server/routes/notifications.ts`:
- **Dispatch (`POST /api/notifications`, Admin-only)**:
  - Supports `targetType: 'fest'` (all students) or `'event'` (only students registered for `targetEventId`).
  - Persists to `Notification` and pushes live via `broadcastNotification`.
- **Inbox (`GET /api/notifications`)**:
  - Admins see all alerts for their fest; students receive fest-wide alerts plus targeted alerts only for events they registered for.
  - Rendered in `StudentUserView.tsx` as a live broadcast banner and triggered via the Broadcast Modal in `AdminDashboardView.tsx`.

---

## 8. Interactive 2D Campus Venue Map
Implemented in `server/routes/venue.ts` and `src/components/VenueMap.tsx`:
- **Venue Zones & Landmarks (`GET /api/fests/:festId/venue`, `POST /api/fests/:festId/venue/zones`)**:
  - Auto-seeds 14 default campus polygon zones and point landmarks (gates, stages, food courts, parking, registration, first aid, restrooms, info booth) if empty.
- **Spatial Point-in-Polygon Locate (`POST /api/fests/:festId/venue/locate`)**:
  - Uses ray-casting (`pointInPolygon`) for polygon zones and 30-unit Euclidean radius matching for landmarks.
- **Interactive SVG Canvas (`1000 × 700`)**:
  - Drag-to-pan, mouse-wheel zoom, reset view, category filter chips, hover/selection highlighting, and a detail inspector panel with **Focus On This Zone** centering.

---

## 9. 3D Visuals, Landing Page & PWA Offline Support
- **3D WebGL Components** (`three`, `@react-three/fiber`, `@react-three/drei`):
  - `src/three/GateScannerCanvas.tsx`: 3D gate scanner animation in the admin check-in terminal.
  - `src/three/RubberStamp3D.tsx` & `src/components/InteractivePassModal.tsx`: Interactive 3D digital pass experience for students.
- **Landing & Branding UI**:
  - `LandingPage.tsx`, `Hero.tsx`, `PhotoCardSection.tsx`, `SponsorMarquee.tsx`, `GroovyRainbowArches.tsx`, `StampCard.tsx`, `StatsStrip.tsx`, `OrganizerFeatures.tsx`, `LandingFooter.tsx`.
- **PWA & Offline Caching (`vite.config.ts`, `PwaInstallPrompt.tsx`, `StudentUserView.tsx`)**:
  - `vite-plugin-pwa` generates a Workbox service worker (`NetworkFirst` runtime caching for `/api/events`, `/api/fests/*/venue`, and `/api/registrations/my`; `CacheFirst` for Google Fonts).
  - `StudentUserView.tsx` also caches events and passes in `localStorage` (`festify_cached_events`, `festify_cached_passes`) so QR passes remain viewable offline.

---

## 10. Automated Integration Tests
Located in `festify-web/server/tests/` and orchestrated by `runner.ts` (`npm test`):
- `auth.test.ts` — Signup validation, bcrypt hashing, login, JWT & RBAC middleware.
- `events.test.ts` — Event CRUD and cross-tenant write rejection (`403`).
- `registration.test.ts` — Capacity tracking, concurrent last-seat race condition safety, QR check-in, duplicate check-in rejection.
- `venue.test.ts` — Zone creation, tenant isolation, and ray-casting `pointInPolygon` locate.
- `phase1.test.ts` — Event-zone linking, targeted notifications, and cross-tenant isolation.
- `phase2.test.ts` — Socket.IO JWT auth, cross-tenant room rejection, and real-time notification broadcast.

---

## 11. Notes on Unwired / Partial UI Hooks in Current Checkout
- **AI Assistant (`src/components/AssistantPanel.tsx` & AI Draft button in `AdminDashboardView.tsx`)**: Frontend UI calls `/api/assistant/chat` and `/api/assistant/draft-announcement`, which are not mounted in `server/index.ts` in the current commit.
- **Live Crowd Telemetry Widget (`AdminDashboardView.tsx`)**: Contains UI polling and a simulation button calling `/api/fests/:festId/crowd` and `/api/fests/:festId/crowd/simulate`; matching backend crowd routes are not present in `server/routes/venue.ts` on this commit.
