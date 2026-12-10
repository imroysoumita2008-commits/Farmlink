# Testing & accessibility

## Backend (pytest)
```bash
cd backed
pip install -r requirements-dev.txt
pytest                                   # 56 logic tests + HTTP tests (tests/test_api.py)
pytest --cov=core --cov=logic --cov=main --cov-report=term-missing
```
Firebase and ImgBB are never contacted: `tests/conftest.py` swaps the database for an in-memory fake and fakes login.

## Frontend (real Chromium via Playwright, Firebase + API stubbed)
```bash
cd frontend
npm install && npx playwright install chromium
npm test                  # behaviour tests
npm run audit             # accessibility audit of every page at desktop width and 320 px
```

## Lighthouse / axe-core (run these too, they were not available when this was written)
```bash
npx lighthouse http://localhost:5500/home.html --only-categories=accessibility --view
npx @axe-core/cli http://localhost:5500/home.html http://localhost:5500/explore.html
```

## Deploying the efficiency changes
1. Publish `database.rules.json` (Firebase console > Realtime Database > Rules, or `firebase deploy --only database`).
   It adds the `.indexOn` entries the new queries need and denies direct client access (the app only uses the Admin SDK).
   **Compare with your current rules before publishing.**
2. Set `FIREBASE_SERVICE_ACCOUNT` and `FIREBASE_DATABASE_URL` on the backend to the **farmar-bdc91** project.
   The frontend config now points at that project, so the backend must too, or every login will be rejected.
3. Redeploy backend first, then frontend (the frontend calls `/api/bookings/cancel`).
