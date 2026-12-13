# Library Cabin Booking & Management System — Sharma Institute

This document covers setup, API reference, automatic 24-hour hold expiry, admin setup, and deployment for the integrated **Library Cabins** module.

---

## 1. Environment Variables

### Backend (`backend/.env`)
See `backend/.env.example`:
- `PORT` (default `5000`)
- `MONGODB_URI` (MongoDB Atlas connection string)
- `JWT_SECRET` (secret key for JWT signing)
- `FRONTEND_URL` (production frontend origin for CORS)

### Frontend (`my-project/.env`)
See `my-project/.env.example`:
- `VITE_API_URL` (`http://localhost:5000/api` for local dev, or your Render backend `/api` URL in production)

---

## 2. Local Setup & Running

### Backend
```bash
cd backend
npm install
npm run dev   # or: node server.js
```

### Frontend
```bash
cd my-project
npm install
npm run dev
```

---

## 3. MongoDB Atlas & Admin Setup

1. Ensure `MONGODB_URI` in `backend/.env` points to your MongoDB Atlas cluster and your IP is whitelisted in Atlas Network Access.
2. Indexes for `librarycabins`, `cabinbookings`, `cabinrenewals`, and `cabinactivitylogs` are created automatically on startup via `backend/config/database.js`.
3. To create or verify an admin user, run `node backend/scripts/createAdmin.js` (or log in with your existing admin account).
4. Log in as Admin → open **Admin Panel → Library Cabins** (`/admin/cabins`) → click **+ Add Seat** to add single cabins or generate seats in bulk (e.g., `Set Total = 20` creates `C-01` to `C-20`).

---

## 4. API Reference (`/api/cabins`)

### Public Endpoints (Sanitized — Zero Student PII Exposed)
- `GET /api/cabins/public` — Returns summary counts (`totalCabins`, `availableCabins`, `onHoldCabins`, `bookedCabins`), sanitized cabin list (`_id`, `cabinNumber`, `status`, `shift`), pricing plans, shift options, and library contact info.
- `POST /api/cabins/:id/hold` — Rate-limited endpoint to place a 24-hour hold on an `available` cabin using an atomic MongoDB `findOneAndUpdate` lock (`409 Conflict` if two students submit simultaneously).

### Protected Admin Endpoints (`Authorization: Bearer <admin_jwt>`)
- `GET /api/cabins/admin/dashboard?reminderDays=5` — Full admin stats (including `renewalDue` and `expiredBookings`), cabins with private student records, `allBookings`, `expiredHolds`, and `recentLogs`.
- `GET /api/cabins/admin/bookings/:bookingId` — Complete single student record with renewal and activity history.
- `POST /api/cabins/admin/cabins` — Add single cabin (`mode: 'single'`), set target total (`mode: 'set_total'`), or add batch (`mode: 'bulk_add'`).
- `PATCH /api/cabins/admin/cabins/:id` — Update custom cabin label or shift.
- `DELETE /api/cabins/admin/cabins/:id` — Safely delete an `available` cabin (blocked while `on_hold` or `booked`).
- `PATCH /api/cabins/admin/cabins/:id/status` — `confirm`, `release` / `mark_available`, `hold`, `book`, or `restore_expired_hold`.
- `PUT /api/cabins/admin/bookings/:bookingId` — Edit student details, plan, joining date, renewal date, and notes.
- `POST /api/cabins/admin/bookings/:bookingId/renew` — Record monthly renewal payment and extend `nextRenewalDate`.
- `GET /api/cabins/admin/logs` — Filtered booking and activity audit logs.

---

## 5. Automatic 24-Hour Hold Expiry & Renewal Separation

- **24-Hour Hold Expiry:** Runs via `node-cron` every minute (`* * * * *`) in `backend/utils/cronJobs.js`, on server startup, and before cabin read/write operations via `expireOverdueHolds()` (`backend/utils/cabinExpiryService.js`). Only `on_hold` cabins whose server-generated `holdExpiresAt <= now` are released atomically.
- **Monthly Renewal Tracking:** Separate from 24-hour holds. Expired monthly renewals trigger alerts (`Renewal Due Soon` / `Expired`) in the Admin Panel without ever automatically marking a `booked` cabin as `available`.

---

## 6. Deployment

- **Backend (Render):** Push changes, ensure `MONGODB_URI`, `JWT_SECRET`, and `FRONTEND_URL` are set, and redeploy `server.js`.
- **Frontend (Vercel):** Ensure `VITE_API_URL` points to your deployed Render backend `/api` URL and deploy `my-project` (`npm run build`). `my-project/vercel.json` already handles SPA rewrites.
