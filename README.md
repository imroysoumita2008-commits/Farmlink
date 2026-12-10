# FarmLink

**Farming is better when we work together.**

FarmLink is a live web platform that connects **farmers** who need equipment with **equipment owners** who have tractors, tools, vehicles, and supplies available nearby. It solves the everyday problem of finding and renting local farming resources without middlemen, phone books, or word-of-mouth only.

- **Frontend (live):** [https://farmlink-frontend-psi.vercel.app](https://farmlink-frontend-psi.vercel.app)
- **Backend API (live):** [https://farmlink-blush-two.vercel.app](https://farmlink-blush-two.vercel.app)
- **Health check:** `GET /api/health` → `{"status":"ok"}`

Everything described below is implemented and running in production.

---

## The problem it solves

Farmers often need a tractor, harvester, pump, trailer, or materials for a short period. Owners of that equipment frequently have idle capacity. Traditional discovery is slow, local, and unreliable.

FarmLink gives both sides a simple, shared place to:

- Browse real listings by category and location
- Post equipment for rent (with photo, price per day, condition)
- Post “needs” (what a farmer is looking for)
- Request bookings with start date + duration
- Message the other person directly
- Manage their own listings, needs, and booking requests

Guests can explore freely. Account creation is only required when you want to list, book, or message.

---

## How it works (user flow)

1. **Discover or post**  
   Browse equipment on Home / Explore, or publish a listing / need.

2. **Connect**  
   Open a listing → request a booking or start a conversation with the owner.

3. **Make it happen**  
   Owner accepts or declines the booking. Both sides coordinate via messages.

Roles (chosen at signup):

- **Farmer** – find & rent equipment, post needs, send booking requests
- **Owner** – list equipment, receive & respond to booking requests

The same account can do both; the role is mainly for the initial experience.

---

## Architecture

```
Browser (static HTML + ES modules)
        │  Firebase Auth (email/password)
        │  Bearer ID token on every API call
        ▼
FastAPI backend (Vercel serverless)
        │  Guard middleware (size, rate limits, security headers)
        │  Token verification (Firebase Admin)
        │  Strict input validation
        ▼
Firebase Realtime Database  +  ImgBB (image hosting)
```

### Frontend

- Plain HTML pages + ES modules (no React/Vue/build step for the UI itself)
- **One shared file does most of the work:** `frontend/common.js`
  - Firebase Auth setup
  - API helper (`request()`) that attaches the Bearer token
  - Auth modal (login / signup)
  - Session state, header updates, toast, modal, XSS-safe helpers
  - Equipment card rendering, saved-items (localStorage)
  - Category & condition lists (kept in sync with the backend)
- Page-specific logic lives in small files (`home.js`, `explore.js`, `bookings.js`, `messages.js`, `app.js`, …)
- `app.js` handles the account-heavy pages: equipment detail, create/edit, my listings, my needs, profile
- Styles are self-contained in each HTML file (or minimal shared patterns)
- Images are uploaded through the backend → ImgBB; only HTTPS URLs are stored

Most pages import from `common.js` instead of duplicating auth, API, or UI helpers. Changing something in `common.js` updates every page that uses it.

### Backend (`backed/`)

Three clear files:

| File       | Responsibility |
|-----------|----------------|
| `main.py` | FastAPI app, routes, CORS, exception handlers |
| `core.py` | Settings, validation, rate limits, Firebase connection, token check, **Guard** middleware |
| `logic.py`| Business logic for every endpoint (pure functions: store + user + data → response) |

Key design rules visible in the code:

- The browser is never trusted. Every field is validated server-side.
- The server decides `uid`, `owner_id`, timestamps, and status. Extra client fields are ignored.
- No OpenAPI/docs pages are exposed (`docs_url=None`, etc.).
- All errors become a single clear JSON sentence: `{"detail": "..."}`.

#### Main API surface

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET    | `/api/equipment` | public | Latest listings |
| GET    | `/api/equipment/{id}` | public | Single listing |
| GET    | `/api/equipment/mine` | yes | Current user’s listings |
| POST   | `/api/equipment/create` | yes | New listing |
| POST   | `/api/equipment/edit` | yes | Edit own listing |
| DELETE | `/api/equipment/{id}` | yes | Delete own listing |
| GET    | `/api/needs` | yes | Current user’s needs |
| POST   | `/api/needs/create` | yes | Post a need |
| DELETE | `/api/needs/{id}` | yes | Delete own need |
| GET    | `/api/profile/me` | yes | Current profile (auto-heals missing profile) |
| POST   | `/api/profile/create` | yes | Create / update profile |
| GET    | `/api/bookings` | yes | Sent + received bookings |
| POST   | `/api/bookings/request` | yes | Request a booking |
| POST   | `/api/bookings/respond` | yes | Accept / decline (owner only) |
| GET    | `/api/messages/conversations` | yes | Conversation list |
| POST   | `/api/messages/conversations/open` | yes | Start or open a conversation |
| GET    | `/api/messages/conversations/{id}/messages` | yes | Messages (marks unread = 0) |
| POST   | `/api/messages/send` | yes | Send a message |
| POST   | `/api/uploads/image` | yes | Upload image (ImgBB) |
| GET    | `/api/health` | public | Liveness |

Categories and conditions are defined once in both `core.py` and `common.js` so forms and filters stay consistent.

---

## Backend internals – how requests are handled

1. **Guard** (ASGI middleware in `core.py`) runs first on every request:
   - Per-IP rate limit (best-effort in-memory)
   - Content-Type enforcement (`application/json` or `multipart/form-data` for uploads)
   - Body size limits (16 KB JSON, 4 MB images)
   - Security headers on every response
   - Request ID on every response
   - Unhandled exceptions → generic 500 with a reference id (full traceback only in logs)

2. **Auth** (for protected routes):
   - `Authorization: Bearer <Firebase ID token>`
   - Verified with Firebase Admin (`check_revoked` enabled by default)
   - Disabled or revoked tokens are rejected cleanly

3. **Rate limits** (per user, stored in the database so they work across serverless instances):
   - Different buckets for read / post / edit / delete / booking / message / upload / etc.
   - Exceeding a limit returns `429` with `Retry-After`

4. **Logic layer**:
   - Ownership checks (you can only edit/delete your own posts, only the owner can respond to a booking, etc.)
   - Business rules (cannot book your own equipment, cannot have two pending requests for the same item, dates cannot be in the past, …)
   - Atomic multi-path updates where needed (bookings, conversations)

5. **Database access**:
   - Thin `Store` wrapper around Firebase Realtime Database
   - Path validation (only safe characters)
   - Queries fall back to a full scan + filter if `.indexOn` is missing (avoids silent empty results)
   - Any Firebase failure becomes a clean `503`

6. **Image upload**:
   - Magic-byte check (JPG / PNG / GIF / WEBP)
   - Size limit
   - Uploaded to ImgBB; only the resulting HTTPS URL is stored

---

## Error handling

- Every expected failure is an `ApiError(status, message)`.
- Handlers convert them (and FastAPI validation / HTTP errors) into:

  ```json
  {"detail": "One clear sentence for the user."}
  ```

- Unexpected crashes are logged with a request id; the client only sees a generic message plus that id.
- Frontend `request()` turns non-OK responses into thrown `Error`s with the same `detail` text, so toasts and UI can show the exact server message.
- Common cases covered: missing/expired token, ownership violations, already-responded bookings, rate limits, invalid dates/prices/categories, empty or oversized images, disabled accounts, etc.

---

## Security measures

- **Never trust the client** – all validation and ownership decisions happen on the server.
- Firebase ID tokens verified on every protected request (revocation check on by default).
- Strict path / id / text / price / date sanitisation (control characters, invisible Unicode, length limits).
- Rate limiting both per IP and per user (multiple time windows).
- Body size and content-type enforcement.
- Security headers on every response:
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: no-referrer`
  - `Cache-Control: no-store`
  - `Strict-Transport-Security`
  - Tight `Content-Security-Policy`
- CORS restricted to configured origins + localhost (safe because auth is Bearer-token based, not cookies).
- No public OpenAPI / docs endpoints.
- Image upload limited to real image formats and 4 MB.
- Sensitive errors never leak internal details or API keys.
- Frontend escapes user content before inserting into the DOM (`safe()` helper).

---

## Tech stack

| Layer        | Choice |
|-------------|--------|
| Frontend    | HTML + vanilla ES modules, Firebase JS SDK |
| Auth        | Firebase Authentication (email/password) |
| Backend     | FastAPI + Uvicorn (Python) |
| Database    | Firebase Realtime Database |
| Images      | ImgBB |
| Hosting     | Vercel (frontend static + backend serverless) |

Dependencies (`backed/requirements.txt`):

```
fastapi
uvicorn
firebase-admin
requests
python-multipart
```

---

## Local development

### Backend

```bash
cd backed
python -m venv .venv
source .venv/bin/activate   # or Windows equivalent
pip install -r requirements.txt

# Required environment variables
export FIREBASE_SERVICE_ACCOUNT='...'          # full service-account JSON
export FIREBASE_DATABASE_URL='https://....firebaseio.com'
export IMGBB_API_KEY='...'                     # for image upload
export ALLOWED_ORIGINS='http://localhost:5500' # optional; localhost is always allowed
# optional: CHECK_REVOKED=0 to skip revocation checks while testing

uvicorn main:app --reload --port 8000
```

### Frontend

Serve the `frontend/` folder with any static server (or open the files directly).  
To point at a local backend:

```js
// in browser console, or set before common.js loads
localStorage.setItem("fl_api", "http://localhost:8000");
// or
window.FARMLINK_API = "http://localhost:8000";
```

Then reload. `common.js` reads this value automatically.

---

## Project layout

```
Farmlink/
├── frontend/
│   ├── common.js          ← shared auth, API, UI helpers (used by almost every page)
│   ├── app.js             ← equipment detail, create/edit, my-listings, my-needs, profile
│   ├── home.js / explore.js / bookings.js / messages.js / index.js …
│   ├── index.html         ← landing page
│   ├── home.html          ← main feed
│   ├── explore.html
│   ├── equipment.html
│   ├── create.html
│   ├── bookings.html
│   ├── messages.html
│   ├── my-listings.html
│   ├── my-needs.html
│   └── profile.html
├── backed/
│   ├── main.py            ← FastAPI entry + routes
│   ├── core.py            ← Guard, validation, rate limits, Firebase, tokens
│   ├── logic.py           ← business logic for every endpoint
│   └── requirements.txt
└── README.md
```

---

## Status

The application is **live and working**:

- Frontend: https://farmlink-frontend-psi.vercel.app  
- Backend: https://farmlink-blush-two.vercel.app  
- Health endpoint returns `{"status":"ok"}`

No placeholder or demo-only data is required; real listings, bookings, and messages flow through the production Firebase project and the live API.
