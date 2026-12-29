# Golf Event Manager UI

One shared React / Vite UI. For ordinary development, start one Spring Boot App in STS (gem-offline-dev or gem-secure-dev, both on loopback port 8082). In Secure DEV set GEM_DEV_UI_MODE=vite in the local API launch configuration.

    npm run dev

Open http://localhost:5173/ in either mode. No manual builds or UI install required. Vite proxies business/auth API, Cognito login initiation and sign-out to the backend; the existing Cognito callback stays on port 8082, then returns to the Vite origin. Offline mode preserves its normal Vite hot reload; Secure DEV reloads the document automatically on source changes to preserve pinned group isolation. Refresh the browser after switching API profiles.

The running backend supplies /api/runtime. The browser cannot choose server authentication mode. No data is read if runtime verification fails. Use localhost (not 127.0.0.1) for authenticated development.

For an optional built UI preview:
    npm run build

Set GEM_DEV_UI_MODE=direct in Secure DEV for the optional built preview, then open http://localhost:8082/. The API serves the common dist; the old build:secure alias now produces that same build.

Tests: npm test, npm run test:e2e, npm run test:e2e:integration (isolated E2E API on 8081 and Vite on 5174).
