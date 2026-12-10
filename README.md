# FarmLink 🌱

**Making agricultural equipment easier to find, access, and share.**

FarmLink is a web platform that connects farmers who need agricultural
equipment with nearby owners who have equipment available to rent or
share. Farmers can discover listings, compare important details, send
booking requests, and communicate with equipment owners in one place.

Built for the **PromptWars x 7Blocks** hackathon challenge: making
farming equipment locally accessible by connecting farmers with
equipment owners.

> **Core idea:** Equipment should not sit unused while another farmer
> nearby is unable to find what they need.

## The problem

Agricultural equipment such as tractors, harvesters, seed drills,
tillers, trailers, and water pumps can be expensive to purchase and
maintain. Meanwhile, equipment owned by one farmer or service provider
may remain unused when it could help someone nearby.

Finding suitable equipment can involve repeated calls, uncertain prices,
unclear availability, and difficulty coordinating dates.

## The FarmLink solution

FarmLink provides a shared marketplace where:

-   **Farmers** can explore equipment, compare listings, and request
    bookings.
-   **Equipment owners** can publish and manage listings and respond to
    requests.
-   **Both sides** can communicate through account-based conversations.
-   Farmers can publish **equipment-needed posts**, helping owners
    discover demand.

The experience follows a straightforward flow: discover → compare →
request → confirm → communicate.

## Features

### Equipment marketplace

-   Browse public equipment listings.
-   View equipment details, category, condition, location, price, rental
    unit, and availability.
-   Explore agricultural equipment categories.
-   Open individual listing pages.
-   Create, edit, view, and delete your own listings.
-   Save listings on the current device.

### Search and discovery

-   Search and filter equipment listings.
-   Browse listings using pagination.
-   Load more results using a cursor to avoid repeatedly fetching
    previously displayed listings.
-   Compare availability and location information.

### Equipment-needed posts

-   Publish posts describing equipment you need.
-   Browse current equipment needs.
-   Manage and delete your own posts.

### Booking workflow

-   Send booking requests with requested dates and duration.
-   Owners can review, accept, or decline requests.
-   Farmers can view sent requests and cancel eligible pending requests.
-   Booking statuses include pending, accepted, declined, and cancelled.
-   Backend checks ownership, availability, booking dates, and duplicate
    pending requests.

### Messaging

-   Inbox-style conversations between users.
-   Start or open a conversation with another member.
-   Send and retrieve messages.
-   Conversation history is stored by the backend.
-   Conversation membership is checked before messages can be read or
    sent.

### Accounts and profiles

-   Firebase Authentication with email and password.
-   Farmer and owner profile roles.
-   Backend profile records associated with authenticated Firebase
    users.
-   Shared login state across application pages.

### Image uploads

-   Listing images are uploaded through the backend.
-   The backend validates image content and size before forwarding
    images to ImgBB.
-   The ImgBB API key stays on the server.

### Responsive and accessibility-minded interface

-   Responsive layouts for desktop and mobile screens.
-   Form labels and accessible names for important controls.
-   Keyboard-friendly authentication dialogs with focus handling and
    Escape-to-close behavior.
-   Status messages use a live region.
-   Save controls expose their state with `aria-pressed`.
-   Automated checks cover page landmarks, labels, image alternative
    text, duplicate IDs, control names, contrast against solid
    backgrounds, and narrow-screen reflow.

## Technology stack

  Layer                         Technology
  ----------------------------- -------------------------------------------
  Frontend                      HTML, CSS, JavaScript ES modules
  Authentication                Firebase Authentication
  Backend                       Python, FastAPI
  Database                      Firebase Realtime Database
  Server-side Firebase access   Firebase Admin SDK
  Image hosting                 ImgBB API
  HTTP requests                 Fetch API (frontend), Requests (backend)
  Backend tests                 Pytest, FastAPI TestClient / HTTPX
  Browser tests                 Node.js test runner, Playwright, Chromium
  Accessibility checks          Custom browser-based audit script

## Architecture

The frontend sends application data operations through the FastAPI
backend.

``` text
Browser
  |
  | Firebase Authentication
  | obtains the user's Firebase ID token
  v
Frontend (HTML / CSS / JavaScript)
  |
  | HTTPS requests + Authorization: Bearer <Firebase ID token>
  v
FastAPI backend
  |
  | verifies token with Firebase Admin SDK
  | validates input, ownership, limits and permissions
  v
Firebase Realtime Database
  |
  +-- users
  +-- equipment
  +-- needs
  +-- bookings
  +-- pending_bookings
  +-- conversations
  +-- messages

Image upload:
Browser -> FastAPI -> ImgBB -> image URL saved with listing data
```

### Backend design

-   `backed/main.py` --- FastAPI application, route registration,
    authentication dependency, CORS, and HTTP error handling.
-   `backed/logic.py` --- application rules for profiles, equipment,
    needs, bookings, conversations, messages, and image uploads.
-   `backed/core.py` --- Firebase connection and data access, token
    verification, input validation, request guards, rate limits, and
    shared error handling.

The browser supplies the Firebase ID token. The backend verifies it and
derives the user's identity from the verified token rather than trusting
a client-supplied owner ID.

## API overview

All paths below are served by the FastAPI backend.

  ---------------------------------------------------------------------------------------------------------
  Method            Endpoint                                           Purpose            Access
  ----------------- -------------------------------------------------- ------------------ -----------------
  GET               `/api/health`                                      Health check       Public

  GET               `/api/equipment`                                   Browse public      Public
                                                                       equipment, with    
                                                                       pagination         

  GET               `/api/equipment/{item_id}`                         View one listing   Public

  GET               `/api/equipment/mine`                              Get the signed-in  Authenticated
                                                                       user's listings    

  POST              `/api/equipment/create`                            Create a listing   Authenticated

  POST              `/api/equipment/edit`                              Edit an owned      Authenticated
                                                                       listing            

  DELETE            `/api/equipment/{item_id}`                         Delete an owned    Authenticated
                                                                       listing            

  GET               `/api/needs`                                       Browse             Authenticated
                                                                       equipment-needed   
                                                                       posts              

  POST              `/api/needs/create`                                Create a need post Authenticated

  DELETE            `/api/needs/{item_id}`                             Delete an owned    Authenticated
                                                                       need post          

  POST              `/api/profile/create`                              Create or update   Authenticated
                                                                       profile            

  GET               `/api/profile/me`                                  Get the current    Authenticated
                                                                       profile            

  GET               `/api/bookings`                                    List the user's    Authenticated
                                                                       bookings           

  POST              `/api/bookings/request`                            Request equipment  Authenticated

  POST              `/api/bookings/respond`                            Accept or decline  Authenticated
                                                                       a request          

  POST              `/api/bookings/cancel`                             Cancel an eligible Authenticated
                                                                       request            

  GET               `/api/messages/conversations`                      List conversations Authenticated

  POST              `/api/messages/conversations/open`                 Open or create a   Authenticated
                                                                       conversation       

  GET               `/api/messages/conversations/{item_id}/messages`   Read conversation  Authenticated
                                                                       messages           

  POST              `/api/messages/send`                               Send a message     Authenticated

  POST              `/api/uploads/image`                               Validate and       Authenticated
                                                                       upload an image    
  ---------------------------------------------------------------------------------------------------------

Authenticated routes require:

``` http
Authorization: Bearer <Firebase_ID_token>
```

Equipment browsing supports `limit` and `before` query parameters for
cursor pagination.

## Project structure

``` text
Farmlink/
├── backed/
│   ├── main.py
│   ├── logic.py
│   ├── core.py
│   ├── requirements.txt
│   ├── requirements-dev.txt
│   ├── pytest.ini
│   └── tests/
│       ├── conftest.py
│       ├── test_api.py
│       └── test_logic.py
│
└── frontend/
    ├── index.html
    ├── home.html
    ├── explore.html
    ├── equipment.html
    ├── create.html
    ├── bookings.html
    ├── messages.html
    ├── my-listings.html
    ├── my-needs.html
    ├── profile.html
    ├── common.js
    ├── app.js
    ├── home.js
    ├── explore.js
    ├── bookings.js
    ├── messages.js
    ├── index.js
    ├── a11y.css
    ├── package.json
    └── tests/
        ├── harness.mjs
        ├── frontend.test.mjs
        └── a11y-audit.mjs
```

## Run locally

### Requirements

-   Python 3.10 or newer
-   Node.js 18 or newer
-   A Firebase project with Email/Password Authentication enabled
-   Firebase Realtime Database
-   Firebase service-account credentials for the backend
-   An ImgBB API key for image uploads

### Configure the backend

From the backend folder:

``` bash
cd backed
python -m venv .venv
```

Activate the environment:

**Windows**

``` bash
.venv\Scripts\activate
```

**macOS / Linux**

``` bash
source .venv/bin/activate
```

Install dependencies:

``` bash
pip install -r requirements.txt
```

Configure these environment variables:

  ---------------------------------------------------------------------------------
  Variable                          Required                Description
  --------------------------------- ----------------------- -----------------------
  `FIREBASE_DATABASE_URL`           Yes                     Firebase Realtime
                                                            Database URL

  `FIREBASE_SERVICE_ACCOUNT_FILE`   Yes for local setup     Path to the Firebase
                                                            service-account JSON
                                                            file

  `FIREBASE_SERVICE_ACCOUNT`        Alternative             Service-account JSON
                                                            string, useful for
                                                            hosting providers

  `IMGBB_API_KEY`                   For image uploads       ImgBB API key

  `ALLOWED_ORIGINS`                 When frontend is hosted Comma-separated allowed
                                    separately              frontend origins

  `CHECK_REVOKED`                   Optional                Defaults to `1`; set to
                                                            `0` to skip
                                                            revoked-token checks
  ---------------------------------------------------------------------------------

Use either `FIREBASE_SERVICE_ACCOUNT_FILE` or
`FIREBASE_SERVICE_ACCOUNT`. Never commit service-account credentials or
API secrets to GitHub.

Start the API from inside `backed/`:

``` bash
uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

Health check:

``` text
http://127.0.0.1:8000/api/health
```

Expected response:

``` json
{"status":"ok"}
```

### Configure the frontend

The shared frontend configuration is in `frontend/common.js`. The
backend base URL is controlled by `DEFAULT_API`.

For local development, set the API URL before the shared module loads:

``` javascript
window.FARMLINK_API = "http://127.0.0.1:8000";
```

Alternatively, set the browser's local-storage override:

``` javascript
localStorage.setItem("fl_api", "http://127.0.0.1:8000");
```

For a permanent deployment change, update `DEFAULT_API` in
`frontend/common.js` to the deployed backend URL. The shared `request()`
helper is used by the application pages, so the API base URL is
configured in one place.

Serve the frontend through a local HTTP server rather than opening HTML
files directly. From `frontend/`:

``` bash
python -m http.server 5500
```

Open:

``` text
http://127.0.0.1:5500
```

Make sure the frontend origin is included in the backend's
`ALLOWED_ORIGINS` setting when required.

### Firebase setup notes

1.  Enable Email/Password in Firebase Authentication.
2.  Create or enable a Firebase Realtime Database.
3.  Configure the Firebase client settings in `frontend/common.js` for
    your own Firebase project.
4.  Configure the backend service account and database URL using
    environment variables.
5.  Review and deploy Realtime Database security rules and the indexes
    needed by the queries used in `backed/core.py`.

The frontend Firebase configuration identifies the client project; it is
not a substitute for database security rules. Keep privileged
service-account credentials exclusively on the backend.

## Tests

FarmLink includes backend unit/business-logic tests, HTTP-level API
tests, browser behavior tests, and a lightweight accessibility audit.

### Backend tests

Install development dependencies:

``` bash
cd backed
pip install -r requirements-dev.txt
pytest
```

The backend test suite covers areas including:

-   Listing validation, ownership, editing, deletion, and pagination.
-   Profile role validation and profile recovery.
-   Booking validation and lifecycle transitions.
-   Prevention of duplicate pending booking requests.
-   Concurrent booking request and response scenarios.
-   Authorization checks for booking actions.
-   Conversation membership and message permissions.
-   Message validation, pagination, unread counts, and rate limits.
-   Image validation and upload error handling.
-   API authentication, response codes, headers, request validation, and
    public/private caching behavior.

### Frontend browser tests

``` bash
cd frontend
npm install
npx playwright install chromium
npm test
```

The browser tests use a local test harness with stubbed Firebase and API
responses. They exercise UI behavior such as:

-   Home listing requests and rendering.
-   Accessible save buttons and their pressed state.
-   Login and signup form behavior.
-   Authentication dialog focus management and keyboard handling.
-   Explore pagination, search debounce, and retry behavior.
-   Booking actions and request status updates.

These tests validate frontend behavior against controlled test
responses; they are not a substitute for end-to-end testing against a
live Firebase project and deployed backend.

### Accessibility audit

Run:

``` bash
cd frontend
npm run audit
```

The audit checks the application's pages at desktop and 320px viewport
widths. It checks document language and title, main landmarks, skip
links, headings, accessible names, form labels, image alt attributes,
duplicate IDs, some contrast cases, and horizontal overflow.

**Accessibility note:** This is a project-level automated audit, not a
declaration of WCAG conformance. The audit itself flags gradient-backed
text for manual contrast review. A complete accessibility review should
also include keyboard-only use across every flow, screen-reader testing,
zoom/reflow checks, and tools such as axe-core or Lighthouse.

## Security and reliability practices

The current backend implementation includes several protections:

-   Firebase ID-token verification through the Firebase Admin SDK.
-   User identity and ownership derived on the server, not trusted from
    browser-supplied owner fields.
-   Validation and normalization of user input.
-   Validation of Firebase database paths and record identifiers.
-   Request body and image upload size limits.
-   Content-type checks and image validation.
-   Per-user and per-action rate limits, plus a best-effort IP limit.
-   Authorization checks for listing ownership, booking actions, and
    conversation membership.
-   Generic client-facing error messages with server-side logging for
    unexpected failures.
-   Security response headers and request IDs.
-   CORS allow-list configuration for deployed frontend origins.
-   Short public caching for public equipment listings and no-store
    behavior for private responses.

Rate-limit counters held in process memory are best-effort and are not a
distributed rate-limiting system across multiple serverless instances.
Production deployments should account for that limitation.

## Performance considerations

-   Shared frontend API utilities avoid repeating request and
    authentication logic across pages.
-   Equipment listings use cursor-based pagination.
-   The backend supports indexed Firebase queries with a fallback scan
    when an index is unavailable.
-   Related Firebase reads can be batched or performed in parallel to
    reduce sequential database round trips.
-   Public equipment listings use a short cache; private user data is
    not publicly cached.
-   Listing images use lazy loading and asynchronous decoding.
-   Search input is debounced to avoid rebuilding results on every
    keystroke.

For larger deployments, configure the relevant Firebase indexes and
monitor query behavior so fallback full-node scans do not become the
normal path.

## Hackathon challenge alignment

The PromptWars x 7Blocks challenge focuses on making agricultural
equipment locally accessible by connecting farmers and equipment owners.

  -----------------------------------------------------------------------
  Challenge need                      FarmLink implementation
  ----------------------------------- -----------------------------------
  Different user roles                Farmer and owner profiles

  Publish available equipment         Equipment listing creation and
                                      management

  Show useful listing information     Category, condition, price,
                                      location, availability, and images

  Discover equipment                  Explore page, search, filters, and
                                      pagination

  Express unmet demand                Equipment-needed posts

  Request a rental                    Booking request workflow

  Owner decision                      Accept or decline booking requests

  Manage requests                     Booking list and cancellation flow

  Coordinate with another user        Account-based inbox and messaging

  Protect user actions                Verified Firebase tokens and
                                      backend authorization
  -----------------------------------------------------------------------

The project also addresses engineering qualities important to a
dependable marketplace: input validation, access control, efficient data
access, automated tests, responsive layouts, and accessibility checks.

## Current scope and limitations

-   The project is a hackathon prototype, not a production-certified
    rental or payment platform.
-   FarmLink does not process rental payments.
-   Location-based discovery currently relies on listing location
    information and search/filter behavior; it should not be described
    as live GPS-distance matching.
-   The accessibility script is a lightweight automated check and does
    not establish WCAG compliance.
-   Browser tests use stubbed services. A live deployment should also be
    tested end-to-end with real Firebase Authentication, Realtime
    Database rules, image uploads, and the deployed API.
-   Rate limiting is process-local/best-effort and should be replaced or
    backed by shared infrastructure for horizontally scaled production
    use.

## Project links

-   **Repository:** https://github.com/imroysoumita2008-commits/Farmlink
-   **Frontend:** `frontend/`
-   **Backend:** `backed/`

## Vision

FarmLink aims to make access to agricultural equipment simpler and more
practical---so farmers can find the tools they need, equipment owners
can make better use of what they have, and local agricultural
communities can support one another.

**FarmLink --- Share equipment. Support farmers. Grow together.**
