# StudioSpace — Server

Express + MongoDB API for **StudioSpace**, a peer-to-peer creative workspace and
production studio sharing platform. The client lives in its own repository.

**Live API:** https://studiospace-server-2ysd.onrender.com

**Client repository:** https://github.com/mashrafe313/studiospace-client
**Live site:** https://studiospace-client-professionals8.vercel.app

## Features

- Studio listings CRUD stored in the MongoDB `studios` collection, with search,
  category filter, sorting and `.limit()` support for the featured section
- Bookings stored in the `bookings` collection with Pending / Confirmed /
  Completed / Cancelled statuses
- **JWT security:** mutating routes (`POST /api/studios`, `PUT/PATCH/DELETE
  /api/studios/:id`, `POST /api/bookings`, wishlist) require a JWT stored in an
  **HTTPOnly cookie** and return `401 Unauthorized` without one
- **Double-booking prevention:** new reservations are checked for time overlap
  against existing Confirmed bookings and rejected with a clear `409` message
- Owner-only update/delete and booking cancellation (`403` for other users)
- Saved-studios wishlist endpoints
- Auto-seeds a 12-studio starter catalogue into an empty database

## Tech stack

Node.js, Express.js, MongoDB (native driver), JSON Web Tokens, cookie-parser, CORS, dotenv

## Run locally

```bash
npm install
cp .env.example .env   # fill in the values below
npm run dev            # http://localhost:5000
```

Without `MONGODB_URI` the API runs in demo mode with an in-memory store seeded
with the starter catalogue (data resets on restart). For deployment, set a real
MongoDB Atlas URI.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `PORT` | Port to listen on (Render sets this automatically) |
| `MONGODB_URI` | MongoDB Atlas connection string |
| `DB_NAME` | Database name (default `studiospace`) |
| `JWT_SECRET` | Long random secret used to sign JWTs |
| `CLIENT_URL` | Deployed client origin(s), comma-separated, for CORS |
| `TOKEN_BRIDGE_SECRET` | Shared secret the Next.js server presents when minting a JWT after verifying a BetterAuth session (same value in the client env) |

## Main routes

| Method | Route | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/studios?category=&search=&limit=&sort=` | – | List / search studios |
| GET | `/api/studios/:id` | – | Studio details |
| POST | `/api/studios` | JWT cookie | Add a studio |
| PUT/PATCH | `/api/studios/:id` | JWT cookie, owner | Update a studio |
| DELETE | `/api/studios/:id` | JWT cookie, owner | Delete a studio |
| POST | `/api/bookings` | JWT cookie | Book a studio (overlap-checked) |
| GET | `/api/bookings` | JWT cookie | My bookings |
| PATCH | `/api/bookings/:id/cancel` | JWT cookie, owner | Cancel a pending booking |
| GET/POST | `/api/wishlist` | JWT cookie | List / toggle saved studios |
| POST | `/api/auth/token` | bridge secret | Mint the JWT HTTPOnly cookie |
| POST | `/api/auth/logout` | – | Clear the JWT cookie |
