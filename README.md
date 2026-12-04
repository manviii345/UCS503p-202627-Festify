# Festify

A multi-tenant college fest management platform: event registration, signed QR passes with gate check-in, live schedule, interactive venue map with real GPS positions, announcements and an organizer dashboard. Built for UCS503 (Software Engineering project), Thapar Institute of Engineering and Technology.

Live site: https://festify-us.onrender.com

Team: Manvi Gajrani (1024170367), Diya Garg (1024170370), Manishika Rana (1024170426). Instructor: Mr. Hardik Gujral.

## What it does

- Students sign up, browse events, register and get a JWT-signed QR pass. Passes are cached on the phone for offline use (PWA).
- Organizers create and edit events, upload a map image per event, send announcements and scan passes at the gate. Check-ins show on the dashboard live (Socket.IO).
- Each organizer only sees and changes their own fest (tenant scoping by owner).
- The venue map shows zones and, with consent, the real GPS position of phones. The map is calibrated once by the admin (center point and venue size in metres).

## Tech stack

React 18, TypeScript, Vite, Tailwind CSS, Express, Prisma, PostgreSQL, Socket.IO, vite-plugin-pwa (Workbox).

## How to start

You need Node.js 18+ and either Docker or a PostgreSQL database.

```bash
git clone https://github.com/manviii345/UCS503p-202627-Festify.git
cd UCS503p-202627-Festify/festify-web
npm install
cp .env.example .env        # set JWT_SECRET, ADMIN_USERNAME, ADMIN_PASSWORD, DATABASE_URL
docker compose up -d db     # or point DATABASE_URL at your own Postgres
npx prisma migrate deploy
npm run dev
```

- App: http://localhost:5173
- API: http://localhost:3000

The first start creates the admin account from `ADMIN_USERNAME` and `ADMIN_PASSWORD` and two sample events. Real GPS needs HTTPS, which the live site has. On localhost the browser still allows it.

## Calibrating the venue map (admin)

Venue Map, then Calibrate Map. Tap "Thapar Campus Preset (real scale)" or enter the center latitude, longitude and the width and height in metres, then save.

## Tests

```bash
cd festify-web
npm test
```

Tests run against PostgreSQL, so `DATABASE_URL` must be set.

## Project documents

`project-proposal/` has the proposal, `project-report-final/` has the final report (PDF and DOCX) and the final presentation.
- Final report: `project-report-final/Festify project final report.pdf` (DOCX copy in the same folder)
- Final presentation: `project-report-final/Festify final PPT.pptx`
- Proposal: `project-proposal/main.pdf` (LaTeX source in `project-proposal/main.tex`)
- Diagrams (use case, DFD, activity, sequence and class diagrams): `project-report-prototype-stage/SOFTWARE ENGINEERING.pdf`
