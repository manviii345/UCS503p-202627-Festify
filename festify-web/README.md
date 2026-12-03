# Festify Web — College Fest Management Platform

Festify is a full-stack, offline-capable college event management platform built for **Aurora Fest 2026**. It features a modern 3D interactive user interface, real-time ticket generation, offline PWA access, interactive venue mapping, and a multi-tenant administration portal.

---

## 🚀 Tech Stack

### Frontend
- **Framework**: React 18 + TypeScript + Vite
- **Styling**: Tailwind CSS + Custom Design System
- **Animations & 3D**: Framer Motion + Three.js (`@react-three/fiber` & `@react-three/drei`)
- **PWA & Offline**: `vite-plugin-pwa` + Web Workers + LocalStorage Caching

### Backend & Database
- **Server**: Express.js (Node.js) + TypeScript
- **ORM**: Prisma ORM
- **Database**: PostgreSQL (persistent; docker-compose for local, Neon free tier in production)
- **Security & Auth**: JWT Authentication, bcryptjs Password Hashing, RBAC Middleware

---

## 🛠️ Getting Started

### 1. Prerequisites
- Node.js (v18+ recommended)
- npm or yarn

### 2. Installation
```bash
# Navigate into web workspace
cd festify-web

# Install dependencies
npm install

# Start a local PostgreSQL (Docker) or point DATABASE_URL at your own
docker compose up -d db

# Apply schema migrations
npx prisma migrate deploy
```

Copy `.env.example` to `.env` and set `JWT_SECRET`, `ADMIN_USERNAME` and `ADMIN_PASSWORD`. The first startup creates the admin account and two sample events automatically.

### 3. Development Server
Run the full-stack development environment (Vite Frontend + Express Backend concurrently):
```bash
npm run dev
```
- **Frontend App**: `http://localhost:5173`
- **Backend API**: `http://localhost:3000`

---

## 🧪 Running Integration Tests

Festify features complete integration test suites testing authentication, event security, QR pass check-in concurrency, and venue map spatial queries. Tests run against PostgreSQL — set `DATABASE_URL` (e.g. start the compose db first):

```bash
# Run the full suite (all files in server/tests)
npm test

# Run Auth & JWT Security Tests
npm run test:auth

# Run Multi-tenant Event Security Tests
npm run test:events

# Run QR Pass & Concurrency Tests
npm run test:registration

# Run Spatial Venue Map Tests
npm run test:venue
```

---

## 📦 Production Build

```bash
# Type check and build Vite bundle
npm run build
```

The compiled assets will be output to the `dist/` directory. In production, `npm start` (server/bootstrap.ts) applies pending migrations with `prisma migrate deploy` before starting the API.

---

## 📂 Project Architecture

```
festify-web/
├── src/
│   ├── components/         # React UI components (Hero, AdminDashboard, StudentUserView, VenueMap)
│   ├── three/              # Three.js 3D WebGL Canvas models (GateScanner, RubberStamp)
│   ├── App.tsx             # Main view router & global state
│   ├── index.css           # Global Tailwind directives & custom CSS variables
│   ├── main.tsx            # Application entry point
│   ├── mockData.ts         # Static data & feature configurations
│   └── types.ts            # Shared TypeScript interfaces
├── server/
│   ├── middleware/         # Express auth & RBAC middleware
│   ├── routes/             # REST API route handlers (auth, events, venue)
│   ├── tests/              # Automated integration test suites
│   └── index.ts            # Express server entry point
├── prisma/
│   ├── schema.prisma       # Database schema & models
│   ├── migrations/         # Versioned PostgreSQL migrations
│   └── seed.ts             # Optional demo seed data (DEMO_SEED=true)
├── public/                 # PWA icons & manifest assets
├── Dockerfile              # Production image (migrations + build + start)
├── docker-compose.yml      # App + PostgreSQL 16 for local runs
└── package.json
```

---

## 🐳 Docker

```bash
# one command: PostgreSQL 16 + migrated schema + the app on :3000
cp .env.example .env   # set JWT_SECRET and ADMIN_PASSWORD
docker compose up --build
```

---

## 📄 License

Developed for UCS503P Project (2026-27). All rights reserved.
