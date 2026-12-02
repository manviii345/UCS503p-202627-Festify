# How to Run Festify (`festify-web`)

Follow these steps to set up and run the **Festify** web application (React + Vite frontend and Express + Socket.IO + Prisma/SQLite backend).

---

## 1. Prerequisites

- **Node.js** (v18+ recommended) and **npm**
- All commands below assume you start from the repository root (`UCS503p-202627-Festify`).

---

## 2. Navigate to the App & Install Dependencies

```bash
cd festify-web
npm install
```

---

## 3. Configure Environment Variables

Ensure `festify-web/.env` exists (copy from `.env.example` if needed):

```env
PORT=3000
JWT_SECRET=your_jwt_secret_here_change_in_production
DATABASE_URL="file:./dev.db"
CLIENT_URL=http://localhost:5173
```

> At minimum, `DATABASE_URL="file:./dev.db"` is required for Prisma/SQLite (`PORT` defaults to `3000` and `JWT_SECRET` defaults to `supersecret` in development if omitted).

---

## 4. Initialize & Seed the Database

Generate the Prisma client, sync the SQLite schema, and populate initial demo data:

```bash
npx prisma generate
npx prisma db push
npx tsx prisma/seed.ts
```

*(Optional)* If you have older users with plaintext passwords in `prisma/dev.db`, hash them with:

```bash
npm run rehash
```

### Seeded Demo Accounts

| Role | Username | Password |
| :--- | :--- | :--- |
| **Admin** | `admin` | `password` |
| **Student** | `student` | `password` |

---

## 5. Run the Development Servers

Start both the **Vite frontend** and the **Express + Socket.IO backend** together:

```bash
npm run dev
```

- **Frontend (Vite):** `http://localhost:5173` (proxies `/api` requests to `http://localhost:3000`)
- **Backend API:** `http://localhost:3000`

### Alternative Run Modes

- **Expose on local network (for mobile testing on same Wi-Fi):**
  ```bash
  npm run dev:host
  ```
- **Run only the backend API server:**
  ```bash
  npm run server
  ```

---

## 6. Run Tests

Run the full integration test suite (`server/tests/runner.ts`):

```bash
npm test
```

Or run individual test suites:

```bash
npm run test:auth          # Authentication & JWT security tests
npm run test:events        # Multi-tenant event security tests
npm run test:registration  # Registration concurrency & QR check-in tests
npm run test:venue         # Spatial venue map & point-in-polygon tests
```

---

## 7. Production Build & Preview

Type-check and build the production frontend bundle into `festify-web/dist/`:

```bash
npm run build
```

Preview the production build locally:

```bash
npm run preview
```

---

## 8. (Optional) Project Documentation Site

From the **repository root** (requires `mkdocs` configured per `Makefile`):

```bash
make docs
```
