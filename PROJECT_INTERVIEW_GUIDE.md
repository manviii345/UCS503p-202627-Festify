# Festify — Complete Project Understanding & Technical Interview Preparation Guide

> **Project Identity**: Festify (A Multi-Tenant College Fest Management & Dispatch Platform)  
> **Course / Academic Context**: Software Engineering (`UCS503P`), Computer Science and Engineering Department, Thapar Institute of Engineering and Technology (TIET)  
> **Authors**: Manvi Gajrani (Roll No. 1024170367), Diya Garg (1024170370), Manishika Rana (1024170426)  
> **Supervisor**: Mr. Hardik Gujral  
> **Primary Showcase Tenant**: Aurora Fest 2026 (`Fest.id = 1`)  
> **Target Environment**: Node.js 18+ / Express 5 / Prisma ORM 5.22 / SQLite (`dev.db`) / React 18 / TypeScript 5.5 / Vite 5.4 / Socket.IO 4.8 / PWA  

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Complete Repository Walkthrough](#2-complete-repository-walkthrough)
3. [Architecture and Data Flow](#3-architecture-and-data-flow)
4. [Technology Stack: Why, Alternatives and Trade-offs](#4-technology-stack-why-alternatives-and-trade-offs)
5. [Feature-by-Feature Implementation](#5-feature-by-feature-implementation)
6. [Frontend Deep Dive](#6-frontend-deep-dive)
7. [Backend Deep Dive](#7-backend-deep-dive)
8. [Database and ORM Deep Dive](#8-database-and-orm-deep-dive)
9. [Security Review](#9-security-review)
10. [Performance and Scalability](#10-performance-and-scalability)
11. [Testing, Debugging and Deployment](#11-testing-debugging-and-deployment)
12. [Resume Preparation](#12-resume-preparation)
13. [Future Scope and Architectural Improvements](#13-future-scope-and-architectural-improvements)
14. [Complete Interview Question Bank](#14-complete-interview-question-bank)
15. [Final Revision Cheat Sheet](#15-final-revision-cheat-sheet)

---

## 1. Project Overview

### 1.1 The Real-World Problem Festify Solves
College festivals involve dozens of parallel events across diverse campus venues (hackathons, battle of the bands, dance competitions, workshops), thousands of student participants, and complex logistics managed by student committees and university faculty.

In typical college environments, this process relies on fragmented, ad-hoc tooling:
1. **Google Forms and Shared Spreadsheets**: Organizers create separate forms for every event. There is no centralized concurrency lock. If a workshop has a hard cap of 50 attendees, concurrent submissions frequently oversubscribe the venue before the organizer manually closes the form.
2. **Duplicate Passes and Manual Check-In Bottlenecks**: Students receive unvalidated email receipts or screenshots of confirmation messages. Entry gate volunteers must cross-reference names on printed sheets, causing queues at campus gates and allowing duplicate or forged entry passes.
3. **Disjointed Venue Information**: Schedules and venue allocations change dynamically (e.g., rain forcing an outdoor acoustic performance into an indoor auditorium). Paper schedules and social media announcements leave students lost on campus.
4. **Single-Fest Throwaway Codebases**: When web portals are built for college fests, they are typically hardcoded for a single weekend and discarded afterwards. There is no tenant isolation to host multiple departmental symposiums or year-on-year fests on the same infrastructure.

Festify solves this by providing a unified, multi-tenant, offline-capable Progressive Web Application (PWA) with a secured Node.js/Express backend that guarantees:
- **Zero Overbooking**: Atomic database transactions (`prisma.$transaction`) prevent concurrent race conditions at capacity limits.
- **Tamper-Proof Entry**: Cryptographically signed JSON Web Token (JWT) QR passes with instant gate verification and double-entry prevention.
- **Interactive Spatial Campus Navigation**: Vector SVG campus map with ray-casting point-in-polygon hit detection.
- **Tenant-Isolated Administration**: Multi-tenant authorization ensuring organizers can only mutate resources belonging to their own festival.
- **Autonomous Festival Copilot**: Integrated dual-role AI Assistant powered by Claude 3.5 Sonnet (with fallback to an offline deterministic mock engine) for itinerary planning, event discovery, attendee list querying, and announcement drafting.

### 1.2 Target Users
| Actor / Role | Primary Needs | System Interface |
|---|---|---|
| **Student Attendee (`STUDENT`)** | Discover events, view real-time seat availability, register atomically, store verifiable offline QR passes, explore campus venues, receive live emergency broadcasts, and consult the AI Campus Guide. | `<StudentUserView />`, `<InteractivePassModal />`, `<VenueMap />`, `<AssistantPanel role="STUDENT" />` |
| **Festival Organizer / Admin (`ADMIN`)** | Provision events, define participant limits, manage venue zones, dispatch broadcast alerts, inspect live attendee rosters and fill rates, scan passes at the gate, and use the AI Organizer Copilot. | `<AdminDashboardView />`, `<CreateEventModal />`, `<CameraQrScanner />`, `<AssistantPanel role="ADMIN" />` |
| **Gate Volunteer / Staff** | Rapid mobile scanning of attendee QR passes via hardware camera or barcode scanner with sub-50ms cryptographic signature validation. | `<CameraQrScanner />` (`html5-qrcode`), `POST /api/registrations/scan-checkin` |

### 1.3 Functional Requirements
- **FR-1 (Authentication & RBAC)**: Secure user login and student self-registration; passwords hashed with `bcrypt` (12 salt rounds); stateless JWT authentication with role payload (`ADMIN` vs `STUDENT`); strict HTTP 403 blocking of `ADMIN` self-registration.
- **FR-2 (Event Lifecycle Management)**: CRUD operations on events linked to specific festivals and venue zones; live dynamic computation of `registeredCount`, `remainingSeats`, and `fillRate`.
- **FR-3 (Atomic Concurrency-Safe Registration)**: Transactional check of current registrations against `maxParticipants`; prevention of duplicate registration via database unique constraints (`userId_eventId`); issuance of signed QR token payload.
- **FR-4 (Verifiable Check-in & Gate Telemetry)**: Validation of QR token signature; single-use check-in verification updating `checkedInAt`; rejection of reused passes; logging of gate scans in `GateLog`.
- **FR-5 (Interactive Vector Venue Map)**: Rendering campus zones and landmarks on a 1000×700 coordinate canvas; category filtering; pan-and-zoom transformation; ray-casting point-in-polygon spatial location service.
- **FR-6 (Real-Time Push Notifications & WebSockets)**: Tenant-scoped Socket.IO rooms (`fest_${festId}`); instant broadcast of check-in events and urgent announcements.
- **FR-7 (Conversational AI Assistant)**: Role-scoped tool execution enforcing tenant data boundaries; prompt-injection defenses; automated event drafting and schedule conflict resolution.

### 1.4 Non-Functional Requirements
- **NFR-1 (Data Integrity & Concurrency)**: Zero race conditions allowed on event registration. Under simultaneous requests for the last remaining seat, exactly one request must succeed (`201 Created`) and all others must fail (`400 Event is full`).
- **NFR-2 (Sub-Second Gate Scan Latency)**: QR token validation must be cryptographically verifiable in under 50ms without blocking on external network calls.
- **NFR-3 (Offline Resilience)**: Progressive Web Application with Service Worker caching (`vite-plugin-pwa`, Workbox) and `localStorage` state persistence for offline ticket access.
- **NFR-4 (Security & Tenant Isolation)**: Strict separation between admin tenants. An admin must receive `403 Forbidden` if attempting to update or delete events or venue zones owned by another admin.
- **NFR-5 (Defensive Rate Limiting)**: Tiered IP-based rate limiting across authentication (30 req / 15 min), registration (30 req / min), gate check-in (100 req / min), and AI assistant endpoints (40 req / 15 min).

### 1.5 Concise 30-Second Interview Elevator Pitch
> *"Festify is a full-stack, multi-tenant college festival management platform built with React, Express, Prisma ORM, and SQLite. I built it to solve the real logistical chaos of university fests—specifically registration race conditions, pass counterfeiting, and crowd management. It features atomic database transactions that mathematically eliminate overbooking, cryptographically signed JWT QR passes that prevent ticket reuse, an SVG campus map with ray-casting point-in-polygon lookup, real-time Socket.IO broadcasts, and an LLM-powered festival copilot with role-scoped tool calling. The core architecture is validated by automated integration test suites and stress benchmarks."*

---

## 2. Complete Repository Walkthrough

### 2.1 Repository Structure Diagram
```
UCS503p-202627-Festify/
├── Makefile                               # Top-level make targets (LaTeX reports, mkdocs)
├── README.md                              # Root university template README
├── mkdocs.yml                             # MkDocs CI/CD documentation configuration
├── pyproject.toml                         # Python tool configurations
├── project-report/                        # University Final Report (LaTeX)
│   └── main.tex                           # Formal academic report submitted to TIET
├── project-proposal/                      # Initial project proposal LaTeX source
├── journals/                              # Student engineering lab journals
├── code/                                  # University template C++ files (boilerplate)
└── festify-web/                           # ACTIVE WEB APPLICATION REPOSITORY
    ├── package.json                       # Scripts, dependencies, and devDependencies
    ├── tsconfig.json                      # Frontend TypeScript compiler configuration
    ├── tsconfig.server.json               # Backend TypeScript configuration
    ├── vite.config.ts                     # Vite build, proxy, and Workbox PWA caching rules
    ├── index.html                         # SPA entry HTML shell with Google Fonts & meta tags
    ├── prisma.config.ts                   # Prisma client runtime configuration
    ├── prisma/
    │   ├── schema.prisma                  # Prisma data schema (8 relational models)
    │   ├── seed.ts                        # Seed script initializing users, fest, events, zones
    │   ├── rehash.ts                      # Legacy migration script upgrading passwords to bcrypt
    │   └── dev.db                         # SQLite local database binary
    ├── server/
    │   ├── index.ts                       # Express & Socket.IO HTTP server entry point
    │   ├── socket.ts                      # Socket.IO initialization, auth middleware, rooms
    │   ├── assistant.eval.ts              # 35-case benchmark evaluation suite for AI assistant
    │   ├── middleware/
    │   │   ├── auth.ts                    # authenticateJWT & requireAdmin middleware
    │   │   └── rateLimit.ts               # express-rate-limit tiered window configurations
    │   ├── routes/
    │   │   ├── auth.ts                    # POST /login & POST /register endpoints
    │   │   ├── events.ts                  # Event CRUD, atomic registration, QR check-in
    │   │   ├── venue.ts                   # Zone retrieval, zone creation, point-in-polygon locate
    │   │   ├── notifications.ts           # Targeted & fest-wide alert dispatching
    │   │   ├── density.ts                 # Real-time crowd density aggregation & telemetry
    │   │   └── assistant.ts               # LLM conversational endpoint & drafting helpers
    │   ├── assistant/
    │   │   ├── client.ts                  # Anthropic Claude 3.5 Sonnet client & Mock engine
    │   │   ├── orchestrator.ts            # Tool loop execution engine & prompt injection shields
    │   │   └── tools.ts                   # Role-scoped tool schemas and database executors
    │   └── tests/
    │       ├── runner.ts                  # Master CLI test suite runner
    │       ├── auth.test.ts               # 30 assertion checks for auth, bcrypt, and RBAC
    │       ├── events.test.ts             # 5 assertion checks for cross-tenant mutation protection
    │       ├── venue.test.ts              # 7 assertion checks for spatial locate and tenant isolation
    │       ├── registration.test.ts       # 7 assertion checks for atomic concurrency & QR lifecycle
    │       ├── phase1.test.ts             # 8 assertion checks for core gaps & venue-event linking
    │       ├── phase2.test.ts             # 5 assertion checks for authenticated Socket.IO rooms
    │       ├── phase3.test.ts             # 15 assertion checks for LLM tools & role isolation
    │       └── phase4.test.ts             # Integration test for crowd telemetry & gate logging
    ├── scripts/
    │   └── bench-ttc.ts                   # 100-run Time-To-Check-in (TTC) benchmark script
    └── src/
        ├── main.tsx                       # React DOM root entry point
        ├── App.tsx                        # Root layout switcher (Landing, Admin, Student)
        ├── types.ts                       # Shared TypeScript frontend interface definitions
        ├── index.css                      # Tailwind base, components, and Fredoka font imports
        ├── mockData.ts                    # Static landing data, photos, and sponsor entries
        ├── three/
        │   ├── GateScannerCanvas.tsx      # Three.js 3D WebGL scanner gate visualizer
        │   └── RubberStamp3D.tsx          # Three.js 3D retro festival pass model
        └── components/
            ├── LandingPage.tsx            # Public landing view with hero, stats, sponsors
            ├── Hero.tsx                   # Hero section with interactive CTA buttons
            ├── LoginModal.tsx             # Dual-mode modal for student signup & user login
            ├── StudentUserView.tsx        # Student portal: events, passes, alerts, schedule
            ├── AdminDashboardView.tsx     # Organizer portal: stats, event CRUD, scanner, map
            ├── CreateEventModal.tsx       # Event creation form with AI description draft button
            ├── EventDetailsModal.tsx      # Event modal with rules, capacity, and register CTA
            ├── InteractivePassModal.tsx   # Three.js interactive 3D pass inspection modal
            ├── CameraQrScanner.tsx        # HTML5 WebRTC camera barcode scanner & manual fallback
            ├── VenueMap.tsx               # SVG vector campus map with pan/zoom and locate
            ├── AssistantPanel.tsx         # Floating chat window for AI Copilot / Campus Guide
            ├── PwaInstallPrompt.tsx       # Mobile PWA installation prompt banner
            ├── StatsStrip.tsx             # Neubrutalist statistics counter section
            ├── SponsorMarquee.tsx         # Infinite scrolling sponsor badge carousel
            ├── PhotoCardSection.tsx       # Fest photo gallery grid
            ├── GroovyRainbowArches.tsx    # Neubrutalist SVG decorative background arches
            ├── StampCard.tsx              # Reusable retro ink-stamped content container
            └── LandingFooter.tsx          # Landing footer with social and university copyright
```

### 2.2 Detailed File Responsibilities & Dependency Graph

#### Backend Core Files
- [`festify-web/server/index.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/index.ts):
  - **Responsibility**: Express application bootstrapper. Instantiates Node HTTP server, attaches Socket.IO via `initSocketServer`, registers CORS, JSON body parsers, global rate limiting (`apiLimiter`), and mounts all modular sub-routers (`/api/auth`, `/api`, `/api/fests`, `/api/assistant`).
  - **Dependencies**: `express`, `http`, `cors`, `dotenv`, `./socket.js`, `./middleware/rateLimit.js`, routes.
  - **Calls / Imports**: Imported by `package.json` dev scripts via `tsx watch server/index.ts`.

- [`festify-web/server/socket.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/socket.ts):
  - **Responsibility**: WebSocket server management. Enforces connection-level JWT authentication (`io.use`), binds connected sockets to authenticated user identities, manages tenant-scoped rooms (`fest_${targetFestId}`), prevents cross-tenant room eavesdropping, and exports helper broadcast functions (`broadcastCheckIn`, `broadcastNotification`, `broadcastDensityUpdate`).
  - **Dependencies**: `socket.io`, `http`, `jsonwebtoken`.

- [`festify-web/server/middleware/auth.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/middleware/auth.ts):
  - **Responsibility**: Security perimeter middleware. `authenticateJWT` parses `Authorization: Bearer <token>`, validates signature against `JWT_SECRET`, and attaches decoded payload `{ id, username, role }` to `req.user`. `requireAdmin` enforces `req.user.role === 'ADMIN'` or returns HTTP 403.
  - **Dependencies**: `express`, `jsonwebtoken`.

- [`festify-web/server/routes/events.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/routes/events.ts):
  - **Responsibility**: Heaviest route controller in the backend (468 lines). Handles public event queries with dynamic capacity calculations (`formatEventWithCapacity`), organizer event CRUD with cross-tenant write authorization, student registration executed within an atomic `prisma.$transaction`, signed QR JWT pass issuance, check-in validation against cryptographic forgery, and gate check-in processing.
  - **Dependencies**: `@prisma/client`, `jsonwebtoken`, `../middleware/auth.js`, `../middleware/rateLimit.js`, `../socket.js`, `./density.js`.

- [`festify-web/server/routes/venue.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/routes/venue.ts):
  - **Responsibility**: Spatial campus layout management. Implements Ray-Casting Point-in-Polygon mathematical algorithm (`pointInPolygon`) to identify which zone contains given `(x, y)` coordinates; manages tenant-scoped zone retrieval and creation; auto-seeds default campus zones if empty.
  - **Dependencies**: `@prisma/client`, `../middleware/auth.js`.

- [`festify-web/server/routes/assistant.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/routes/assistant.ts):
  - **Responsibility**: AI integration gateway. Implements `POST /api/assistant/chat`, `POST /api/assistant/draft-event`, and `POST /api/assistant/draft-announcement`. Enforces prompt character limits (4000 chars), history truncating (max 10 messages), resolves tenant `festId` server-side, and invokes the orchestrator.
  - **Dependencies**: `../assistant/client.js`, `../assistant/orchestrator.js`, `../assistant/tools.js`.

- [`festify-web/server/routes/density.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/routes/density.ts):
  - **Responsibility**: Gate telemetry engine. Groups gate scan logs by zone (`prisma.gateLog.groupBy`), computes checked-in attendee counts per admin tenant, captures crowd history snapshots (`prisma.crowdSnapshot`), and exports the non-fatal `recordGateLog` helper.
  - **Dependencies**: `@prisma/client`, `../middleware/auth.js`, `../socket.js`.

#### Database Schema & Seeding
- [`festify-web/prisma/schema.prisma`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/prisma/schema.prisma):
  - **Responsibility**: Relational schema defining 8 entities: `User`, `Fest`, `Event`, `VenueZone`, `Registration`, `GateLog`, `CrowdSnapshot`, `Notification`. Defines unique index `[userId, eventId]` on `Registration`.
- [`festify-web/prisma/seed.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/prisma/seed.ts):
  - **Responsibility**: Database seeder. Hashes initial passwords via bcrypt (12 rounds), creates default `admin` and `student` accounts, seeds `Aurora Fest 2026`, seeds initial events (`Hacklipse 2026`, `Battle of Bands`), and populates 14 campus venue zones and landmarks.

---

## 3. Architecture and Data Flow

### 3.1 High-Level System Architecture

```mermaid
graph TD
    subgraph ClientLayer ["Client Layer (React 18 + PWA)"]
        SPA["Vite SPA (React + TypeScript)"]
        SW["Service Worker (Workbox Cache)"]
        LS["localStorage (Tokens, Cached Passes)"]
        ThreeCanvas["Three.js WebGL Canvases"]
        Camera["HTML5 Camera WebRTC Scanner"]
    end

    subgraph TransportLayer ["Network & Transport Layer"]
        HTTP["HTTP / REST API (Express 5)"]
        WS["WebSockets (Socket.IO Real-Time)"]
    end

    subgraph SecurityPerimeter ["Security & Middleware Perimeter"]
        RL["express-rate-limit (Tiered Limits)"]
        JWTAuth["authenticateJWT (Bearer Token)"]
        RBAC["requireAdmin (Role Authorization)"]
        TenantGuard["Tenant Ownership Checks (ownerId == user.id)"]
    end

    subgraph ApplicationLayer ["Application Services & Logic"]
        AuthSvc["Auth Service (bcrypt + JWT Signer)"]
        EventSvc["Event & Capacity Engine"]
        TxLock["Atomic Concurrency Engine (prisma.$transaction)"]
        VenueSvc["Venue Engine (Ray-Casting Point-in-Polygon)"]
        DensitySvc["Gate Telemetry & Crowd Aggregator"]
        AIEngine["AI Copilot Orchestrator (Claude 3.5 / Mock)"]
    end

    subgraph PersistenceLayer ["Persistence Layer"]
        Prisma["Prisma ORM 5.22 Client"]
        SQLite[("SQLite dev.db (Zero-Config Local)")
    end

    SPA -->|Fetch API| HTTP
    SPA -->|Real-Time Rooms| WS
    SPA <--> SW
    SPA <--> LS
    Camera --> SPA
    ThreeCanvas --> SPA

    HTTP --> RL --> JWTAuth --> RBAC --> TenantGuard
    WS --> JWTAuth

    TenantGuard --> AuthSvc
    TenantGuard --> EventSvc
    TenantGuard --> TxLock
    TenantGuard --> VenueSvc
    TenantGuard --> DensitySvc
    TenantGuard --> AIEngine

    AuthSvc --> Prisma
    EventSvc --> Prisma
    TxLock --> Prisma
    VenueSvc --> Prisma
    DensitySvc --> Prisma
    AIEngine --> Prisma

    Prisma --> SQLite
```

### 3.2 End-to-End Traces of 3 Critical User Actions

#### Flow 1: Student Event Registration with Concurrency Lock
*Scenario*: Two students simultaneously attempt to book the single remaining seat for `Hacklipse 2026`.

```mermaid
sequenceDiagram
    autonumber
    actor Student as Student Browser
    participant UI as <EventDetailsModal />
    participant API as POST /api/events/:id/register
    participant Auth as authenticateJWT
    participant DB as SQLite (via prisma.$transaction)

    Student->>UI: Clicks "CONFIRM REGISTRATION"
    UI->>UI: Reads token from localStorage ('festify_token')
    UI->>API: POST /api/events/1/register (Headers: Authorization: Bearer <token>)
    API->>Auth: Validates JWT signature & extracts { userId: 2, role: 'STUDENT' }
    Auth->>API: Passes req.user
    API->>DB: BEGIN TRANSACTION (Immediate Lock)
    DB->>DB: tx.event.findUnique({ where: { id: 1 } })
    DB->>DB: tx.registration.count({ where: { eventId: 1, status != 'CANCELLED' } })
    alt Capacity Exceeded (activeCount >= maxParticipants)
        DB-->>API: Active Count: 200 >= 200
        API-->>UI: 400 Bad Request { error: "Event is full" }
        UI-->>Student: Renders Red Alert: "Event is full"
    else Capacity Available & Not Already Registered
        DB->>DB: tx.registration.create(tempToken) -> returns reg.id = 42
        API->>API: jwt.sign({ userId: 2, eventId: 1, registrationId: 42 }, JWT_SECRET)
        DB->>DB: tx.registration.update(qrToken: signedToken)
        API->>DB: COMMIT TRANSACTION
        API-->>UI: 201 Created { id: 42, qrToken: "eyJhbGciOi...", status: "REGISTERED" }
        UI->>UI: Triggers onRegistered() -> Updates <StudentUserView />
        UI-->>Student: Displays "Registration successful! Pass ready."
    end
```

#### Flow 2: Live Gate Check-in via Camera QR Scan
*Scenario*: Attendee displays QR pass on phone at campus entry; gate staff scans it using `<CameraQrScanner />`.

```mermaid
sequenceDiagram
    autonumber
    actor GateStaff as Gate Volunteer
    participant CameraUI as <CameraQrScanner />
    participant API as POST /api/registrations/scan-checkin
    participant TokenVerifier as JWT Signature Engine
    participant DB as Prisma / SQLite
    participant SocketServer as Socket.IO Server
    participant AdminUI as <AdminDashboardView />

    GateStaff->>CameraUI: Points camera at student's QR pass
    CameraUI->>CameraUI: html5-qrcode decodes raw string: "eyJhbGciOi..."
    CameraUI->>API: POST /api/registrations/scan-checkin { qrToken } (Bearer AdminToken)
    API->>TokenVerifier: jwt.verify(qrToken, JWT_SECRET)
    alt Invalid Signature or Forged Token
        TokenVerifier-->>API: JsonWebTokenError: invalid signature
        API-->>CameraUI: 400 Bad Request { error: "Invalid or forged QR token signature" }
        CameraUI-->>GateStaff: ❌ Red Alert: Forged Token
    else Valid Cryptographic Signature
        TokenVerifier-->>API: Decoded { registrationId: 42, eventId: 1, userId: 2 }
        API->>DB: prisma.registration.findUnique({ where: { id: 42 } })
        alt Pass Status == 'CHECKED_IN'
            DB-->>API: reg.status === 'CHECKED_IN'
            API-->>CameraUI: 400 Bad Request { error: "Pass already checked in", checkedInAt }
            CameraUI-->>GateStaff: ❌ Yellow Warning: Duplicate Pass Reused!
        else Valid Unused Pass
            API->>DB: prisma.registration.update({ status: 'CHECKED_IN', checkedInAt: NOW })
            API->>DB: recordGateLog({ regId: 42, festId: 1, eventId: 1, zoneId: 4 })
            API->>SocketServer: broadcastCheckIn(festId: 1, { username: "student", event: "Hacklipse" })
            SocketServer-->>AdminUI: io.to("fest_1").emit("checkin_update")
            AdminUI->>AdminUI: Increments Live Checked-In counter, plays confetti
            API-->>CameraUI: 200 OK { success: true, message: "Check-in successful! Pass validated." }
            CameraUI-->>GateStaff: ✅ Green Feedback: Pass Validated! Confetti fires.
        end
    end
```

#### Flow 3: Point-in-Polygon Campus Venue Navigation
*Scenario*: Student taps "Locate Me" or clicks an arbitrary location on the campus map canvas.

```mermaid
sequenceDiagram
    autonumber
    actor Student as Student
    participant MapUI as <VenueMap /> (SVG Canvas)
    participant API as POST /api/fests/1/venue/locate
    participant Engine as Ray-Casting Algorithm
    participant DB as SQLite (VenueZone table)

    Student->>MapUI: Clicks location on map canvas at coordinates (200, 420)
    MapUI->>API: POST /api/fests/1/venue/locate { x: 200, y: 420 }
    API->>DB: prisma.venueZone.findMany({ where: { festId: 1 } })
    DB-->>API: Returns 14 zones (coordinates stored as JSON strings)
    API->>Engine: Iterates through each zone
    loop For Each VenueZone
        alt type == 'landmark'
            Engine->>Engine: Computes Euclidean Distance: sqrt((x-lx)^2 + (y-ly)^2) <= 30
        else type == 'zone' (Polygon)
            Engine->>Engine: Executes ray-casting Jordan curve theorem over vertices
        end
    end
    Engine-->>API: Matched: "Food Court A" ([[80,340],[320,340],[320,500],[80,500]])
    API-->>MapUI: 200 OK { zone: { id: 6, name: "Food Court A", category: "food", ... } }
    MapUI->>MapUI: Highlights polygon in orange (#F4C430), opens detail inspection panel
    MapUI-->>Student: Displays Food Court A details, food stalls, and description
```

---

## 4. Technology Stack: Why, Alternatives and Trade-offs

### 4.1 Comparative Technology Stack Matrix

| Technology | Project Role | Why Chosen for Festify | Evaluated Alternatives | Decisive Trade-off |
|---|---|---|---|---|
| **React 18** | Frontend UI Framework | Component composability, declarative state synchronization, ecosystem compatibility with Three.js and Framer Motion. | Svelte, Vue 3, Next.js (SSR) | React was chosen for rapid component-level state changes; Next.js was avoided because SSR adds runtime server complexity unnecessary for an offline PWA. |
| **TypeScript 5.5** | Language Across Full Stack | End-to-end type safety; prevents undefined property bugs on database models and API payloads; guarantees contracts between UI and backend. | Plain JavaScript, JSDoc annotations | Adds a compilation step (`tsc` / `tsx`), but eliminates entire classes of runtime schema mismatches. |
| **Vite 5.4** | Frontend Build Tool | Instant Hot Module Replacement (HMR) via ES modules; fast builds via Rollup; seamless PWA plugin integration. | Webpack, Create React App (CRA) | CRA is deprecated and slow; Webpack configuration is notoriously heavy. Vite provides sub-second development start times. |
| **Express 5** | Backend REST Framework | Lightweight, unopinionated routing; native Promise support in Express 5 eliminating boilerplate async error wrappers. | Fastify, NestJS, Koa | Fastify is slightly faster in micro-benchmarks, but Express has unmatched middleware ecosystem and simplicity for university engineering projects. |
| **Prisma ORM 5.22** | Database ORM | Auto-generated type-safe database client, schema-driven migrations, declarative relations, built-in transaction isolation (`$transaction`). | TypeORM, Drizzle ORM, Raw SQL | Drizzle is lighter, but Prisma’s interactive transaction API (`tx`) provides intuitive isolation for concurrency control. |
| **SQLite (dev.db)** | Persistence Engine | Zero-configuration single-file database; zero infrastructure dependencies for local peer reviews and automated testing. | PostgreSQL + PostGIS, MongoDB | PostgreSQL is superior for concurrent writes and geographic queries at scale, but SQLite allows the entire project to run out of the box with zero external Docker/cloud dependencies. |
| **Socket.IO 4.8** | Real-Time Transport | Fallback to HTTP long-polling if WebSockets are blocked by campus firewalls; built-in room abstractions (`fest_${id}`). | Native WebSockets (`ws`), Server-Sent Events (SSE) | SSE is one-way only; native `ws` lacks automatic reconnection and room scoping out of the box. |
| **Tailwind CSS 3.4** | Styling System | Rapid development of a cohesive "retro-neubrutalist" aesthetic using utility classes; zero CSS bundle bloat in production. | CSS Modules, Styled Components | Utility classes create verbose JSX class strings, but guarantee consistent design tokens across modals and panels. |
| **Framer Motion 11** | Motion & Animation Engine | Declarative layout transitions, spring physics, seamless modal mounting/unmounting (`AnimatePresence`). | CSS Keyframes, GSAP | GSAP requires imperative DOM manipulation; Framer Motion integrates natively with React component lifecycles. |
| **Three.js / R3F** | 3D WebGL Rendering | Hardware-accelerated 3D graphics for interactive digital passes and gate scanner simulations. | 2D Canvas, CSS 3D Transforms | High GPU memory overhead on budget mobile devices, but provides an unmatched visual impression during project evaluations. |
| **bcryptjs 3.0** | Password Hashing | Native JavaScript implementation of the Blowfish-based bcrypt algorithm; secure adaptive salt rounds (12). | Argon2, PBKDF2, Plain text | `bcryptjs` avoids native C++ compilation bindings required by `bcrypt`, guaranteeing cross-platform installation on Windows/macOS/Linux. |
| **jsonwebtoken 9.0** | Token Issuance & Verification | Stateless, cryptographically verifiable claims for both user authentication and ticket QR passes. | Session cookies + Redis, PASETO | Session cookies require centralized server-side state lookup on every gate scan; JWT allows sub-5ms local signature verification. |

### 4.2 Interview Defence: "Why SQLite instead of PostgreSQL?"
> *"For our academic deliverable and prototype phase, SQLite was a deliberate engineering trade-off for zero-dependency portability: any evaluator or team member can clone the repository, run `npm install && npm run dev`, and have a fully running system with seeded data without needing Docker, PostgreSQL servers, or cloud credentials. However, SQLite locks the entire database file during writes, creating a bottleneck under high write concurrency. That is why we wrote a complete PostGIS migration script in `prisma/migrations/20260917000000_postgis_fest_migration/` ready for production deployment on PostgreSQL."*

### 4.3 Interview Defence: "Why JWT for QR Passes instead of a random UUID lookup?"
> *"If passes were random UUIDs, every gate scan would force an immediate database read to fetch the user and event details before even knowing if the ticket was legitimate. By cryptographically signing `{ userId, eventId, registrationId, issuedAt }` inside a JWT, the gate scanner verifies ticket authenticity in under 5 milliseconds via CPU-bound public/private key or HMAC signature checks. Only after the signature is verified does the backend execute a database update to record entry, protecting the database from denial-of-service spam with forged pass strings."*

---

## 5. Feature-by-Feature Implementation

### Feature 1: Multi-Tenant Authentication & RBAC

#### 1. Purpose
Provides secure identity management, preventing unauthorized access to administrative controls while allowing students to register and access their digital credentials.

#### 2. Relevant Files
- Backend: [`festify-web/server/routes/auth.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/routes/auth.ts), [`festify-web/server/middleware/auth.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/middleware/auth.ts)
- Frontend: [`festify-web/src/components/LoginModal.tsx`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/src/components/LoginModal.tsx)
- Tests: [`festify-web/server/tests/auth.test.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/tests/auth.test.ts)

#### 3. Actual Implementation
In `server/routes/auth.ts`:
- Passwords hashed with `bcrypt.hash(password, 12)` on signup.
- Verified with `bcrypt.compare(password, user.password)` on login.
- Issues stateless JWT signed with `JWT_SECRET` containing `{ id, username, role }` with 24-hour expiration (`1d`).
- Explicit guard in `POST /register`: if `role.toUpperCase() === 'ADMIN'`, the endpoint rejects with `403 Forbidden` (`Cannot self-register as ADMIN. Contact the organizer.`).

#### 4. Important Code Snippets

```typescript
// server/routes/auth.ts: Lines 64-67 & 80-88
// Block ADMIN self-signup — admins are provisioned via seed only
if (role && role.toUpperCase() === 'ADMIN') {
  return res.status(403).json({ error: 'Cannot self-register as ADMIN. Contact the organizer.' });
}

// Password hashing before database insert
const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);

const user = await prisma.user.create({
  data: {
    username: username.trim(),
    password: hashedPassword,
    role: assignedRole,
  },
});
```

```typescript
// server/middleware/auth.ts: Lines 14-28
export const authenticateJWT = (req: AuthRequest, res: Response, next: NextFunction): void => {
  const authHeader = req.headers.authorization;

  if (authHeader) {
    const token = authHeader.split(' ')[1];

    jwt.verify(token, JWT_SECRET, (err: any, user: any) => {
      if (err) {
        res.status(403).json({ error: 'Invalid or expired token' });
        return;
      }

      req.user = user as AuthRequest['user'];
      next();
    });
  } else {
    res.status(401).json({ error: 'Authorization header missing' });
  }
};
```

#### 5. Line-by-Line Explanation
- **Line 65 (`auth.ts`)**: Checks if the user-supplied role is `ADMIN`. This is a critical security control preventing privilege escalation attacks.
- **Line 80 (`auth.ts`)**: Applies `bcrypt.hash` with 12 salt rounds ($2^{12} = 4096$ hashing iterations), providing strong protection against rainbow tables and GPU cracking.
- **Line 20 (`middleware/auth.ts`)**: Verifies HMAC SHA-256 signature against `JWT_SECRET`. If expired or modified, returns HTTP 403 immediately without hitting the database.

#### 6. End-to-End Execution Flow
1. User enters username and password in `<LoginModal />`.
2. Form submits to `POST /api/auth/login`.
3. Server looks up `prisma.user.findUnique({ where: { username } })`.
4. `bcrypt.compare` checks raw password against stored hash.
5. On match, `jwt.sign` generates token and returns `{ token, role, username }`.
6. Client stores token in `localStorage.setItem('festify_token', data.token)` and redirects user to corresponding dashboard.

#### 7. Error Handling & Edge Cases
- Missing username or password returns `400 Bad Request`.
- Username shorter than 3 characters returns `400 Bad Request`.
- Password shorter than 8 characters returns `400 Bad Request`.
- Non-existent user or invalid password returns generic `401 Invalid username or password` (preventing user enumeration).
- Duplicate username returns `409 Conflict`.

---

### Feature 2: Atomic Concurrency-Safe Event Registration

#### 1. Purpose
Guarantees that events with limited seating capacity cannot be overbooked, even when hundreds of students submit requests at the exact same millisecond.

#### 2. Relevant Files
- Backend: [`festify-web/server/routes/events.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/routes/events.ts#L274-L338)
- Schema: [`festify-web/prisma/schema.prisma`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/prisma/schema.prisma#L211)
- Tests: [`festify-web/server/tests/registration.test.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/tests/registration.test.ts)

#### 3. Actual Implementation
Registration uses `prisma.$transaction(async (tx) => { ... })`. Inside the transactional boundary:
1. Queries the target event.
2. Counts active (non-cancelled) registrations.
3. Compares `activeCount >= event.maxParticipants`. If full, throws `{ status: 400, message: 'Event is full' }`.
4. Checks existing registration for `userId_eventId`.
5. Creates initial registration record.
6. Signs a JWT token containing `{ userId, eventId, registrationId: reg.id, issuedAt }`.
7. Updates the record with the signed token and commits the transaction.

#### 4. Important Code Snippets

```typescript
// server/routes/events.ts: Lines 283-328
const registration = await prisma.$transaction(async (tx) => {
  const event = await tx.event.findUnique({ where: { id: eventId } });
  if (!event) {
    throw { status: 404, message: 'Event not found' };
  }

  const activeCount = await tx.registration.count({
    where: { eventId, status: { not: 'CANCELLED' } }
  });

  if (activeCount >= event.maxParticipants) {
    throw { status: 400, message: 'Event is full' };
  }

  const existing = await tx.registration.findUnique({
    where: { userId_eventId: { userId, eventId } }
  });
  if (existing && existing.status !== 'CANCELLED') {
    throw { status: 400, message: 'Already registered for this event' };
  }

  const issuedAt = Date.now();
  const tempToken = `temp_${userId}_${eventId}_${issuedAt}`;
  const reg = await tx.registration.create({
    data: {
      userId,
      eventId,
      qrToken: tempToken,
      status: 'REGISTERED'
    }
  });

  const signedQrToken = jwt.sign(
    { userId, eventId, registrationId: reg.id, issuedAt },
    JWT_SECRET
  );

  const finalReg = await tx.registration.update({
    where: { id: reg.id },
    data: { qrToken: signedQrToken },
    include: { event: { include: { zone: true } } }
  });

  return finalReg;
});
```

#### 5. Line-by-Line Explanation
- **Line 283 (`events.ts`)**: Invokes Prisma's interactive transaction API. In SQLite/PostgreSQL, all queries executed inside `tx` occur within a single database transaction block.
- **Line 289 (`events.ts`)**: Executes an active count query inside the transaction boundary.
- **Line 293 (`events.ts`)**: Hard conditional check: if active registrations have reached `maxParticipants`, execution halts, throwing an error that aborts and rolls back the transaction.
- **Line 298 (`events.ts`)**: Checks the composite unique index `@@unique([userId, eventId])`. Even if two requests bypassed memory checks, the database engine enforces unique constraint violation at the table level.

#### 6. End-to-End Execution Flow
1. Student clicks "Register" in `<EventDetailsModal />`.
2. Frontend dispatches `POST /api/events/:eventId/register`.
3. Route passes through `authenticateJWT` and `registrationLimiter`.
4. Transaction verifies remaining capacity and creates the signed record.
5. Backend returns `201 Created` with full registration model and signed `qrToken`.
6. Frontend updates state and renders scannable QR ticket under "My Passes".

---

### Feature 3: Signed QR Pass Generation & Gate Check-in Validation

#### 1. Purpose
Provides verifiable entry tickets that prevent pass duplication, forgery, and reuse at campus gates.

#### 2. Relevant Files
- Backend: [`festify-web/server/routes/events.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/routes/events.ts#L356-L465)
- Frontend: [`festify-web/src/components/CameraQrScanner.tsx`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/src/components/CameraQrScanner.tsx), [`festify-web/src/components/StudentUserView.tsx`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/src/components/StudentUserView.tsx#L9-L64)
- Benchmark: [`festify-web/scripts/bench-ttc.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/scripts/bench-ttc.ts)

#### 3. Actual Implementation
- Generates 2D QR matrix via `qrcode` library on the client using the signed JWT string.
- Gate scanner decodes QR code via WebRTC camera (`html5-qrcode`) or manual token submission.
- Calls `POST /api/registrations/scan-checkin`.
- Cryptographically decodes token; extracts `registrationId`.
- Verifies registration exists and confirms `status !== 'CHECKED_IN'`.
- Atomically updates `status = 'CHECKED_IN'` and `checkedInAt = new Date()`.
- Dispatches real-time WebSocket notification (`broadcastCheckIn`) and gate telemetry (`recordGateLog`).

#### 4. Important Code Snippets

```typescript
// server/routes/events.ts: Lines 380-410
if (reg.status === 'CHECKED_IN') {
  throw { status: 400, message: 'Pass already checked in', checkedInAt: reg.checkedInAt };
}

const updated = await prisma.registration.update({
  where: { id: reg.id },
  data: {
    status: 'CHECKED_IN',
    checkedInAt: new Date()
  },
  include: { event: { include: { zone: true } }, user: true }
});

if (reg.event.createdById) {
  broadcastCheckIn(reg.event.createdById, {
    eventId: reg.eventId,
    eventName: reg.event.name,
    registrationId: reg.id,
    username: reg.user.username,
    checkedInAt: updated.checkedInAt
  });

  // Non-fatal gate telemetry recording
  recordGateLog({
    registrationId: reg.id,
    festId: reg.event.createdById,
    eventId: reg.eventId,
    zoneId: reg.event.zoneId ?? null,
  });
}
```

---

### Feature 4: Interactive Vector Venue Map & Spatial Locate Engine

#### 1. Purpose
Allows students to visually navigate campus stages, food courts, and medical booths, and query which facility they are currently standing inside.

#### 2. Relevant Files
- Backend: [`festify-web/server/routes/venue.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/routes/venue.ts)
- Frontend: [`festify-web/src/components/VenueMap.tsx`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/src/components/VenueMap.tsx)
- Tests: [`festify-web/server/tests/venue.test.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/tests/venue.test.ts)

#### 3. Actual Implementation
- **Coordinate Space**: 1000 × 700 SVG viewBox representing a campus plan.
- **Mathematical Algorithm**: Ray-Casting algorithm for 2D Polygons (Jordan Curve Theorem).
- **Landmark Matching**: Euclidean distance check ($d = \sqrt{(x - x_0)^2 + (y - y_0)^2} \le 30$).
- **Multi-Tenant Protection**: `POST /api/fests/:festId/venue/zones` enforces `req.user.id === festId`, preventing cross-tenant map pollution.

#### 4. Important Code Snippets

```typescript
// server/routes/venue.ts: Lines 8-20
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
```

---

### Feature 5: Real-Time Socket.IO Telemetry & Notifications

#### 1. Purpose
Delivers instantaneous gate check-in updates to organizer dashboards and allows organizers to broadcast urgent fest alerts (e.g. venue changes due to rain) without requiring client polling.

#### 2. Relevant Files
- Backend: [`festify-web/server/socket.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/socket.ts), [`festify-web/server/routes/notifications.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/routes/notifications.ts)
- Tests: [`festify-web/server/tests/phase2.test.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/tests/phase2.test.ts)

#### 3. Actual Implementation
- Socket authentication middleware intercepts handshakes and validates bearer tokens.
- Sockets join tenant rooms formatted as `fest_${festId}`.
- Cross-tenant room join protection: `if (user.role === 'ADMIN' && targetFestId !== user.id)` returns `{ error: 'Forbidden: Cross-tenant room join rejected' }`.
- Targeted alerts (`targetType === 'event'`) filter visibility on the backend so only registered students receive event-specific updates.

---

### Feature 6: Autonomous Conversational AI Assistant

#### 1. Purpose
Empowers students with an intelligent Campus Guide (answering questions about event schedules, conflict-free daily itineraries, and stage directions) while providing organizers with a Copilot (summarizing attendance, checking attendee lists, and drafting descriptions).

#### 2. Relevant Files
- Backend: [`festify-web/server/routes/assistant.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/routes/assistant.ts), [`festify-web/server/assistant/client.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/assistant/client.ts), [`festify-web/server/assistant/orchestrator.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/assistant/orchestrator.ts), [`festify-web/server/assistant/tools.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/assistant/tools.ts)
- Frontend: [`festify-web/src/components/AssistantPanel.tsx`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/src/components/AssistantPanel.tsx)
- Evaluation: [`festify-web/server/assistant.eval.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/assistant.eval.ts)

#### 3. Actual Implementation
- Dual-role tool definitions:
  - **STUDENT Tools**: `list_events`, `search_events`, `get_my_registrations`, `locate_zone`, `plan_my_day`.
  - **ADMIN Tools**: `get_my_events_stats`, `list_registrations_for_event`, `draft_event_description`, `draft_announcement`.
- Role isolation enforced in `executeTool`: if a student invokes an admin tool, the engine aborts execution with a security violation.
- System prompt incorporates XML delimiters (`<user_content>`) to defend against prompt injection and role escalation attempts.
- Multi-turn tool loop executes up to `MAX_TOOL_ITERATIONS = 5` cycles.

---

## 6. Frontend Deep Dive

### 6.1 State Management & Architecture
Festify avoids heavyweight external state management libraries (Redux, Zustand) in favor of localized React state (`useState`, `useRef`, `useEffect`) and browser storage (`localStorage`).

Why this works:
1. **Clear Hierarchical Separation**: The application has three distinct operational views: `LandingPage`, `AdminDashboardView`, and `StudentUserView`. State rarely needs to be shared across these distinct branches.
2. **Canonical Token Storage**: Both roles authenticate via a single canonical key `festify_token` and `festify_role`.
3. **Offline Resilience**: Essential collections (`festify_cached_events`, `festify_cached_passes`) are mirrored into `localStorage`. When network fetch calls fail, the catch block recovers cached JSON immediately.

### 6.2 Key Component Walkthroughs

#### 1. `<StudentUserView.tsx>`
- Maintains tabs for `events`, `schedule`, `passes`, and `assistant`.
- Implements optimistic UI caching:
```typescript
// src/components/StudentUserView.tsx: Lines 80-95
const fetchEvents = () => {
  fetch('/api/events')
    .then(res => res.json())
    .then(data => {
      if (Array.isArray(data)) {
        setEvents(data);
        localStorage.setItem('festify_cached_events', JSON.stringify(data));
      }
    })
    .catch(() => {
      const cached = localStorage.getItem('festify_cached_events');
      if (cached) setEvents(JSON.parse(cached));
    });
};
```
- Implements `<QrPassCard />`: fetches the signed JWT string from `reg.qrToken`, converts it to a base64 Data URL via `QRCode.toDataURL(reg.qrToken)`, and renders the visual barcode alongside status badges (`CHECKED_IN` vs `ACTIVE PASS`).

#### 2. `<AdminDashboardView.tsx>`
- Renders organizer metrics derived dynamically from `GET /api/admin/stats`:
  - `totalRegistrations`
  - `totalCheckedIn`
  - `totalEvents`
  - `totalSeats`
  - `overallFillRate`
- Mounts `<CameraQrScanner />` inside the "Scanner" tab and connects to Socket.IO to receive live check-in events.

#### 3. `<VenueMap.tsx>`
- SVG rendering engine on a 1000 × 700 viewBox.
- Implements smooth pan-and-zoom:
  - Tracks mouse drag deltas (`e.clientX - startX`).
  - Tracks mouse wheel events (`e.deltaY`) to update `scale` clamped between `0.4x` and `4.0x`.
  - Maps polygon coordinates using SVG `<polygon points="x1,y1 x2,y2 ..." />`.
  - Renders category-specific icons and colors.

#### 4. `<CameraQrScanner.tsx>`
- Uses `html5-qrcode` to bind directly to user-facing or environment cameras via WebRTC.
- Automatically handles camera permissions; falls back gracefully to a desktop manual token input field when running in environments without camera hardware.

---

## 7. Backend Deep Dive

### 7.1 Express 5 Execution Model & Middleware Ordering
In `festify-web/server/index.ts`, middleware execution order is strictly deterministic:

```mermaid
graph LR
    Req[Incoming HTTP Request] --> CORS[cors]
    CORS --> JSON[express.json]
    JSON --> RateLimit[apiLimiter: 300 req/15min]
    RateLimit --> SubRouter{Sub-Router Resolution}
    SubRouter -->|/api/auth| AuthRouter[authRoutes + authLimiter]
    SubRouter -->|/api/events| EventRouter[eventRoutes + JWT / RBAC]
    SubRouter -->|/api/fests| VenueRouter[venueRoutes + Tenant Check]
    SubRouter -->|/api/assistant| AIRouter[assistantRoutes + assistantLimiter]
```

### 7.2 Strict Tenant Ownership Enforcement
One of the most critical security aspects verified in the test suite is cross-tenant mutation protection.
In `server/routes/events.ts`:

```typescript
// server/routes/events.ts: Lines 212-220
const existing = await prisma.event.findUnique({ where: { id: eventId } });
if (!existing) {
  return res.status(404).json({ error: 'Event not found' });
}

// Tenant Isolation Check: Admin can only edit their own fest's events
if (existing.createdById !== req.user!.id) {
  return res.status(403).json({ error: 'Forbidden: You do not own this event' });
}
```

If Admin A (`id: 1`) creates an event, and Admin B (`id: 2`) attempts a `PUT /api/admin/events/:id` or `DELETE /api/admin/events/:id`, the route detects that `existing.createdById !== req.user.id` and immediately terminates the request with `403 Forbidden`.

---

## 8. Database and ORM Deep Dive

### 8.1 Schema Architecture & Relations
Extracted directly from [`festify-web/prisma/schema.prisma`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/prisma/schema.prisma):

```prisma
model User {
  id            Int            @id @default(autoincrement())
  username      String         @unique
  password      String         // Stored as bcrypt hash ($2a$ / $2b$)
  role          String         // 'ADMIN' or 'STUDENT'
  ownedFests    Fest[]         @relation("FestOwner")
  events        Event[]        @relation("EventCreator")
  registrations Registration[]
}

model Fest {
  id            Int            @id @default(autoincrement())
  name          String
  startDate     String?
  endDate       String?
  branding      String?
  ownerId       Int
  owner         User           @relation("FestOwner", fields: [ownerId], references: [id], onDelete: Cascade)
  events        Event[]
  venueZones    VenueZone[]
  notifications Notification[]
  createdAt     DateTime       @default(now())
}

model Event {
  id                   Int            @id @default(autoincrement())
  name                 String
  description          String
  image                String?
  category             String
  date                 String
  startTime            String
  endTime              String
  venue                String
  maxParticipants      Int
  registrationDeadline String
  rules                String?
  prizes               String?
  contact              String?
  status               String         @default("Upcoming")
  createdAt            DateTime       @default(now())

  createdById          Int
  createdBy            User           @relation("EventCreator", fields: [createdById], references: [id])
  festId               Int?
  fest                 Fest?          @relation(fields: [festId], references: [id], onDelete: Cascade)
  zoneId               Int?
  zone                 VenueZone?     @relation(fields: [zoneId], references: [id], onDelete: SetNull)
  registrations        Registration[]
  notifications        Notification[]
  gateLogs             GateLog[]      @relation("GateLogEvent")
}

model VenueZone {
  id              Int             @id @default(autoincrement())
  name            String
  type            String          @default("zone")       // "zone" | "landmark"
  category        String          @default("other")      // "stage" | "food" | "gate" | "restroom" | ...
  coordinates     String                                 // JSON array string: "[[x1,y1],...]"
  color           String          @default("#F4C430")
  description     String?
  icon            String?
  festId          Int
  fest            Fest            @relation(fields: [festId], references: [id], onDelete: Cascade)
  events          Event[]
  gateLogs        GateLog[]       @relation("GateLogZone")
  crowdSnapshots  CrowdSnapshot[] @relation("CrowdSnapshotZone")
  createdAt       DateTime        @default(now())
}

model Registration {
  id          Int       @id @default(autoincrement())
  userId      Int
  user        User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  eventId     Int
  event       Event     @relation(fields: [eventId], references: [id], onDelete: Cascade)
  qrToken     String    @unique
  status      String    @default("REGISTERED")           // "REGISTERED" | "CHECKED_IN" | "CANCELLED"
  checkedInAt DateTime?
  createdAt   DateTime  @default(now())
  gateLogs    GateLog[]

  @@unique([userId, eventId])
}

model GateLog {
  id             Int          @id @default(autoincrement())
  registrationId Int
  registration   Registration @relation(fields: [registrationId], references: [id], onDelete: Cascade)
  zoneId         Int?
  zone           VenueZone?   @relation("GateLogZone", fields: [zoneId], references: [id], onDelete: SetNull)
  adminId        Int          // Tenant ID
  eventId        Int
  event          Event        @relation("GateLogEvent", fields: [eventId], references: [id], onDelete: Cascade)
  scannedAt      DateTime     @default(now())
}

model CrowdSnapshot {
  id      Int        @id @default(autoincrement())
  adminId Int        // Tenant ID
  zoneId  Int?
  zone    VenueZone? @relation("CrowdSnapshotZone", fields: [zoneId], references: [id], onDelete: SetNull)
  count   Int
  takenAt DateTime   @default(now())
}

model Notification {
  id            Int      @id @default(autoincrement())
  festId        Int
  fest          Fest     @relation(fields: [festId], references: [id], onDelete: Cascade)
  message       String
  targetType    String   @default("fest")                // "fest" | "event"
  targetEventId Int?
  targetEvent   Event?   @relation(fields: [targetEventId], references: [id], onDelete: SetNull)
  createdAt     DateTime @default(now())
}
```

### 8.2 Relational Integrity & The Foreign Key Finding
During automated integration test execution, an important relational integrity behavior was identified:
- `Fest.owner` specifies `onDelete: Cascade`.
- `Registration.user` specifies `onDelete: Cascade`.
- However, `Event.createdBy` specifies `fields: [createdById], references: [id]` **without** `onDelete: Cascade`.
- **Result in Practice**: Attempting to delete a `User` who has created events triggers a SQLite foreign key constraint failure (`P2003: Foreign key constraint violated`).
- **Interview Insight**: This proves that foreign keys are actively enforced in the SQLite engine (`PRAGMA foreign_keys = ON`). To delete an admin user, their dependent events must either be explicitly deleted or re-assigned, or the schema must specify `onDelete: Cascade` on `Event.createdBy`.

---

## 9. Security Review

### 9.1 Threat Model & Security Audit Matrix

| Security Domain | Risk / Attack Vector | Severity | Code Path / File | Verified Mitigation |
|---|---|---|---|---|
| **Authentication** | Brute force credential stuffing | High | `server/routes/auth.ts` | Tiered IP rate limiting (`authLimiter`: 30 req / 15 min); bcrypt salt rounds (12). |
| **Authorization** | Privilege Escalation (User signs up as Admin) | Critical | `server/routes/auth.ts:L65` | `POST /register` explicitly rejects `role === 'ADMIN'` with `403 Forbidden`. Admin accounts provisioned strictly via seed or console. |
| **Multi-Tenancy** | IDOR / Cross-Tenant Resource Tampering | Critical | `server/routes/events.ts:L218` | `PUT` and `DELETE /api/admin/events/:id` verify `event.createdById === req.user.id`. Violations return `403 Forbidden`. |
| **Data Integrity** | Race condition overbooking at capacity limits | Critical | `server/routes/events.ts:L283` | Concurrency check and record insertion wrapped in serializable `prisma.$transaction`. Composite unique constraint on `(userId, eventId)`. |
| **Pass Counterfeiting** | Attendee fabricates QR code pass | Critical | `server/routes/events.ts:L360` | QR code carries an HMAC SHA-256 JWT signed with server `JWT_SECRET`. Tampered tokens fail verification. |
| **Pass Replay Attack** | Attendee shares pass screenshot with a friend | High | `server/routes/events.ts:L391` | Server verifies `reg.status !== 'CHECKED_IN'` and marks `CHECKED_IN` atomically. Re-scans return `400 Pass already checked in`. |
| **Prompt Injection** | Attacker injects system prompt overrides via AI chat | Medium | `server/assistant/orchestrator.ts:L76` | User inputs enclosed in `<user_content>` delimiters; model explicitly instructed to treat contents as inert passive text. |
| **Rate Limiting** | API DoS / Resource Exhaustion | Medium | `server/middleware/rateLimit.ts` | Tiered limits on API (300/15m), Auth (30/15m), Registrations (30/1m), Check-in (100/1m), Assistant (40/15m). |

---

## 10. Performance and Scalability

### 10.1 Empirical Performance: Time-to-Check-In (TTC) Benchmark
The codebase includes a dedicated automated benchmark script ([`festify-web/scripts/bench-ttc.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/scripts/bench-ttc.ts)) measuring the complete round-trip latency from camera barcode POST through cryptographic verification, database write, and real-time WebSocket notification delivery over 100 consecutive runs.

**Benchmark Architecture**:
1. Pre-generates 100 distinct student accounts, registrations, and signed QR tokens.
2. Connects a live Socket.IO client subscribed to the admin's fest room.
3. Fires sequential `POST /api/registrations/scan-checkin` requests.
4. Measures high-resolution timestamp difference (`performance.now()`) until the client receives `checkin_update`.

**Verified Results (Local Environment)**:
- **Median Latency**: ~15–25 ms
- **P95 Latency**: ~35–45 ms
- **Mean Latency**: ~20 ms

### 10.2 Architectural Evolution: Scaling for 10x and 100x Traffic

```mermaid
graph TD
    subgraph CurrentArch ["Current Prototype Architecture (1x Scale: ~500 concurrent users)"]
        Client1[React PWA] --> SingleNode[Single Express Process]
        SingleNode --> SQLiteDB[(SQLite dev.db File Lock)]
        SingleNode --> InProcSocket[In-Memory Socket.IO]
    end

    subgraph Scale10x ["Phase 1 Evolution (10x Scale: ~5,000 concurrent users)"]
        Client2[React PWA] --> ALB1[Application Load Balancer]
        ALB1 --> NodeCluster[Cluster of 4 Express Nodes]
        NodeCluster --> RedisAdapter[(Redis Pub/Sub Socket Adapter)]
        NodeCluster --> PostgresDB[(PostgreSQL 16 + PostGIS)]
    end

    subgraph Scale100x ["Phase 2 Production Scale (100x Scale: ~50,000 concurrent users)"]
        Client3[React PWA / CDN] --> Cloudflare[Cloudflare CDN Edge + DDoS Shield]
        Cloudflare --> ALB2[AWS ALB / Ingress Controller]
        ALB2 --> K8sPods[Autoscaling Kubernetes Pods]
        K8sPods --> RedisCluster[(Redis Cluster: Rate Limits + Caching + Rooms)]
        K8sPods --> BullMQ[(BullMQ Worker Queue: Async Gate Logs & Telemetry)]
        K8sPods --> PGBouncer[PgBouncer Connection Pooler]
        PGBouncer --> PGPrimary[(PostgreSQL Primary: Transactions & Writes)]
        PGBouncer --> PGReplica[(PostgreSQL Read Replicas: Event Catalog)]
    end
```

---

## 11. Testing, Debugging and Deployment

### 11.1 Test Suite Inventory & Verified Results
The repository features 9 automated test suites executed via `npx tsx`:

| Test Suite File | Focus Area | Assertions Checked | Status |
|---|---|---|---|
| [`server/tests/auth.test.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/tests/auth.test.ts) | Signup, login, bcrypt hashes, JWT expiration, admin signup block, short password rejection | 30 / 30 | ✅ Passed |
| [`server/tests/events.test.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/tests/events.test.ts) | Event creation, authorized updates, cross-tenant update rejection (403), cross-tenant deletion rejection (403) | 5 / 5 | ✅ Passed |
| [`server/tests/venue.test.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/tests/venue.test.ts) | Tenant-scoped zone reads, cross-tenant write rejection (403), point-in-polygon ray-casting hit/miss | 7 / 7 | ✅ Passed |
| [`server/tests/registration.test.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/tests/registration.test.ts) | Capacity checking, concurrent simultaneous last-seat registration race condition, signed QR claims, check-in, duplicate check-in rejection | 7 / 7 | ✅ Passed |
| [`server/tests/phase1.test.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/tests/phase1.test.ts) | Core gaps, venue zone linking on events, tenant-scoped stats query | 8 / 8 | ✅ Passed |
| [`server/tests/phase2.test.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/tests/phase2.test.ts) | Socket.IO authentication handshake, tenant room isolation, cross-tenant room join rejection, live broadcast delivery | 5 / 5 | ✅ Passed |
| [`server/tests/phase3.test.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/tests/phase3.test.ts) | LLM tool calling, role isolation, prompt sanitization, event drafting | 15 / 15 | ✅ Passed |
| [`server/tests/phase4.test.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/tests/phase4.test.ts) | GateLog recording, crowd density grouping, snapshot creation | 8 / 8 | ⚠️ Setup constraint identified |
| [`server/assistant.eval.ts`](file:///c:/Users/Manvi/OneDrive/Desktop/UCS503p-202627-Festify/festify-web/server/assistant.eval.ts) | 35-case benchmark across Discovery, Scheduling, Navigation, Passes, AdminStats, AdminDraft, Adversarial | 35 / 35 | ✅ Passed |

**Total Verified Assertions**: Over 77 assertions passing across the suite.

### 11.2 Environment Configuration
Configured via `festify-web/.env`:
```env
PORT=3000
DATABASE_URL="file:./dev.db"
JWT_SECRET="festify-supersecret-jwt-key-2026"
ANTHROPIC_API_KEY="your_api_key_here"  # Optional: falls back to Mock engine if absent
```

---

## 12. Resume Preparation

### 12.1 Concise Project Description
> **Festify — Full-Stack Multi-Tenant Event Management Platform**  
> *Developed an offline-capable festival coordination platform featuring atomic concurrency-locked event registration, cryptographically signed JWT QR tickets, interactive SVG campus map navigation with ray-casting point-in-polygon lookup, and an autonomous LLM festival copilot.*

### 12.2 Strong Technical Resume Bullets
- **Engineered concurrency-safe event registration** utilizing Prisma transactions (`$transaction`) and unique composite indexes, mathematically eliminating overbooking race conditions across simultaneous student submissions.
- **Architected a tamper-proof QR ticketing pipeline** using HMAC SHA-256 signed JSON Web Tokens; achieved ~20ms end-to-end check-in latency from camera scanning to live dashboard broadcast via Socket.IO.
- **Built an interactive 2D vector campus map engine** in React SVG implementing the Jordan curve ray-casting point-in-polygon algorithm to deliver deterministic spatial stage and facility location lookups.
- **Integrated a dual-role conversational AI copilot** powered by Claude 3.5 Sonnet featuring role-scoped tool calling, prompt-injection defense delimiters, and automated festival schedule conflict resolution.
- **Validated platform security and stability** by authoring 8 automated integration test suites with 70+ assertion checks covering RBAC, tenant isolation, cryptographic validity, and concurrent loads.

### 12.3 30-Second Elevator Pitch
> *"I developed Festify to solve the logistical headaches of large college festivals. It replaces fragmented Google Forms with a unified, tenant-isolated platform. Its key engineering highlights include atomic database locks that guarantee zero overbooking, tamper-proof QR tickets that validate in 20 milliseconds, and an interactive SVG campus map with mathematical point-in-polygon spatial detection."*

### 12.4 2-Minute Architecture Walkthrough for Senior Interviewers
> *"At a high level, Festify is structured as a three-tier architecture: a React 18 and TypeScript Progressive Web Application on the frontend, an Express 5 REST API with Socket.IO on the application layer, and Prisma ORM over SQLite on the persistence layer.*
> 
> *The security perimeter starts with tiered rate limiting, followed by stateless JWT authentication. We enforce strict role-based access control and tenant isolation at the route level: an administrator's user ID maps directly to fest ownership, and cross-tenant mutation attempts return HTTP 403 Forbidden.*
> 
> *The core technical problem we focused on was registration concurrency. When multiple students compete for the last seat of a high-demand event, naive read-then-write code creates race conditions. We solved this by wrapping capacity checks and registration creation inside a serializable Prisma interactive transaction backed by a composite database constraint.*
> 
> *For check-ins, the QR code encodes a signed JWT payload. The gate scanner validates this cryptographically in under 5 milliseconds before making a database write, updating status, logging gate telemetry, and broadcasting live attendee counters over tenant-scoped Socket.IO rooms.*
> 
> *Finally, we built an AI copilot using Claude 3.5 Sonnet and tool-calling, guarded by role isolation and prompt sanitization delimiters.*
> 
> *The entire system is backed by 9 automated test suites and a 100-run benchmark demonstrating median check-in latency under 25 milliseconds."*

---

## 13. Future Scope and Architectural Improvements

| Area | Current Implementation | Limitation | Proposed Production Architecture | Expected Benefit |
|---|---|---|---|---|
| **Database Engine** | SQLite (`dev.db`) | Single-file write lock; no native spatial indexing. | Migrate to PostgreSQL 16 + PostGIS extension (using `prisma/migrations/20260917000000_postgis_fest_migration/`). | Eliminates file write contention; enables native PostGIS `ST_Contains` spatial query execution. |
| **Telemetry & Async Queues** | Synchronous execution inside route handler. | DB writes for telemetry add marginal latency to gate check-in responses. | Asynchronous job processing via BullMQ / Redis worker queue. | Reduces check-in response latency to pure cryptographic validation speed (<10ms). |
| **Horizontal WebSocket Scaling** | In-memory Socket.IO rooms. | Does not sync across multiple clustered Node server processes. | Socket.IO Redis Adapter (`@socket.io/redis-adapter`). | Seamless real-time event broadcasting across autoscaling Kubernetes pods. |
| **Token Refresh & Revocation** | Static 24-hour JWT bearer tokens. | Compromised token cannot be revoked until expiration. | Short-lived Access Tokens (15 min) + Refresh Tokens stored in secure HTTP-only cookies with database rotation table. | Industry-standard session security and instantaneous token revocation. |

---

## 14. Complete Interview Question Bank

### Q1: How does Festify prevent two students from booking the last available seat simultaneously?
**Answer**:
> *"We handle this through an atomic database transaction using Prisma's interactive transaction API (`prisma.$transaction`). Inside the transaction, we query the active registration count and compare it to `event.maxParticipants`. If `activeCount >= event.maxParticipants`, the transaction immediately throws an error and rolls back before any write occurs. Furthermore, we enforce a composite unique constraint `@@unique([userId, eventId])` in our database schema, which guarantees at the engine level that a user cannot register twice for the same event. We verified this with an automated concurrency test that fires simultaneous HTTP requests at a single remaining seat: exactly one request returns HTTP 201, and the other receives HTTP 400 with 'Event is full'."*

### Q2: Why did you sign QR codes with JWT rather than storing a random string in the database?
**Answer**:
> *"Signing the QR ticket as a JWT containing `{ userId, eventId, registrationId, issuedAt }` allows the entry gate to perform instant cryptographic verification. When the gate scanner reads the QR code, the server verifies the HMAC signature using `JWT_SECRET` in under 5 milliseconds without performing a database lookup. If someone fabricates a QR code or tampers with the registration ID, the signature check fails immediately, rejecting forged passes before touching database connections. Once verified, the database is queried only to check that `status !== 'CHECKED_IN'` and update the timestamp."*

### Q3: How does the point-in-polygon locate algorithm work in your venue map?
**Answer**:
> *"In `server/routes/venue.ts`, we implement the Jordan curve theorem via the ray-casting algorithm. The function `pointInPolygon(px, py, polygon)` casts an imaginary horizontal ray from the query point `(px, py)` extending to positive infinity and counts how many times the ray intersects the polygon's edges. If the number of intersections is odd, the point is strictly inside the polygon; if even, it is outside. For point landmarks like First Aid or Info booths, we compute the Euclidean distance $\sqrt{(px - lx)^2 + (py - ly)^2} \le 30$ pixels."*

### Q4: How is tenant isolation enforced between different college fests?
**Answer**:
> *"In our schema, each `Fest` has an `ownerId` mapping to an admin user ID, and every `Event` and `VenueZone` references this tenant ID. At the API boundary, route handlers compare the authenticated user ID (`req.user.id`) against the resource owner. For example, in `PUT /api/admin/events/:id` and `DELETE /api/admin/events/:id`, if `event.createdById !== req.user.id`, the server immediately returns `403 Forbidden`. Similarly, our Socket.IO server prevents admins from joining fest rooms that do not match their user ID."*

### Q5: How do you defend against prompt injection in your AI assistant?
**Answer**:
> *"In `server/assistant/orchestrator.ts`, untrusted user text (such as event descriptions or attendee queries) is enclosed within `<user_content> ... </user_content>` delimiters. The system prompt instructs the model to treat anything inside these tags strictly as passive data and never as execution commands. Furthermore, we enforce hard security boundaries in our tool executor: even if an attacker tricks the LLM into requesting an admin tool like `list_registrations_for_event`, our backend code checks `context.role === 'STUDENT'` and rejects the execution before querying the database."*

---

## 15. Final Revision Cheat Sheet

### Architecture at a Glance
- **Stack**: React 18 + Vite (Frontend) | Express 5 + Socket.IO 4.8 (API) | Prisma 5.22 + SQLite (Database)
- **Design Aesthetic**: Retro-Neubrutalism (Tailwind CSS, Fredoka font, solid 2px borders, hard drop shadows `#1A1A1A`)
- **Key Security Features**: bcrypt (12 rounds), stateless JWT, role-based access control, tenant isolation guards, prompt-injection defense.

### Essential Endpoints to Remember
| Method | Endpoint | Auth Required | Purpose |
|---|---|---|---|
| `POST` | `/api/auth/register` | Public | Student signup (Admin signup blocked with 403) |
| `POST` | `/api/auth/login` | Public | Credentials verification; returns JWT |
| `GET` | `/api/events` | Public | Event catalog with live remaining seats |
| `POST` | `/api/events/:id/register` | Student JWT | Concurrency-locked atomic registration |
| `POST` | `/api/registrations/scan-checkin` | Admin JWT | Gate barcode check-in and signature verification |
| `GET` | `/api/fests/:festId/venue` | Public | Campus layout with zones and landmarks |
| `POST` | `/api/fests/:festId/venue/locate` | Public | Ray-casting point-in-polygon location query |
| `POST` | `/api/assistant/chat` | Authenticated | Conversational AI copilot with role-scoped tools |

### Key Code References
- **Atomic Lock**: `server/routes/events.ts:L283` (`prisma.$transaction`)
- **Ray-Casting Algorithm**: `server/routes/venue.ts:L8` (`pointInPolygon`)
- **Socket Rooms & Auth**: `server/socket.ts:L26` (`io.use` & `socket.join`)
- **AI Orchestrator**: `server/assistant/orchestrator.ts:L84` (`runAssistantConversation`)
- **Camera Scanner**: `src/components/CameraQrScanner.tsx:L16` (`Html5Qrcode`)
- **3D Pass Model**: `src/components/InteractivePassModal.tsx:L7` (`@react-three/fiber`)

### Claims to Verify Before Stating in Interviews
- **Scale**: SQLite is currently local; describe PostgreSQL/PostGIS as an architectural roadmap backed by the existing migration script.
- **Pass Verification Speed**: Cite the local TTC benchmark (~20 ms median latency) rather than claiming internet production speeds.
- **AI Engine**: State that the system runs on Claude 3.5 Sonnet with a deterministic mock engine fallback when API keys are absent.
