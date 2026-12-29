import { expect, test } from "@playwright/test";

// Self-contained browser smoke test: no Spring Boot instance or database needed.
// A later pass will add persistence tests against an isolated E2E database.
test("events page loads and opens event creation", async ({ page }) => {
  await page.route("**/api/runtime", route => route.fulfill({ json: { mode: "offline" } }));
  await page.route("**/api/trips?**", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });
  await page.route("**/api/players**", route => route.fulfill({ json: [] }));
  await page.goto("/trips");
  await expect(page.getByRole("heading", { name: "Events" })).toBeVisible();
  await expect(page.getByText("No events found. Create an event to get started.")).toBeVisible();

  await page.getByRole("button", { name: "Create Event" }).click();
  await expect(page).toHaveURL(/\/trips\/new$/);
  await expect(page.getByRole("heading", { name: "Create Event" })).toBeVisible();
});

test("the same Vite UI requires sign-in when the backend is secure", async ({ page }) => {
  let businessRequests = 0;
  await page.route("**/api/runtime", route => route.fulfill({ json: { mode: "secure" } }));
  await page.route("**/api/auth/session", route => route.fulfill({ status: 401, json: { authenticated: false } }));
  await page.route("**/api/trips**", route => {
    businessRequests++;
    return route.fulfill({ json: [] });
  });
  await page.goto("/");
  const login = page.getByRole("link", { name: "Sign in", exact: true });
  await expect(login).toBeVisible();
  await expect(login).toHaveAttribute("href", "/oauth2/authorization/cognito");
  await expect(page.getByRole("heading", { name: "Events", exact: true })).toHaveCount(0);
  expect(businessRequests).toBe(0);
});


test("secure native sign-out sends the same origin and its CSRF token", async ({ page }) => {
  await page.route("**/api/runtime", route => route.fulfill({ json: { mode: "secure" } }));
  await page.route("**/api/auth/session", route => route.fulfill({
    json: { authenticated: true, issuer: "fixture-issuer", subject: "fixture-user",
      verifiedEmail: null, mfaEvidence: "VERIFIED", mfaRequired: true },
  }));
  await page.route("**/api/auth/csrf", route => route.fulfill({
    json: { parameterName: "_csrf", headerName: "X-CSRF-TOKEN", token: "fixture-csrf" },
  }));
  // A signed-in user with no group is still allowed to sign out.
  await page.route("**/api/auth/permissions", route => route.fulfill({
    json: { authorized: true, systemAdministrator: false, authorizedGroups: [] },
  }));
  await page.route("**/logout", route => route.fulfill({
    status: 200, contentType: "text/plain", body: "Signed out fixture",
  }));
  await page.goto("/");
  const origin = new URL(page.url()).origin;
  const signOut = page.getByRole("button", { name: "Sign out", exact: true });
  await expect(signOut).toBeVisible();
  const [request] = await Promise.all([
    page.waitForRequest(r => new URL(r.url()).pathname === "/logout" && r.method() === "POST"),
    signOut.click(),
  ]);
  expect((await request.allHeaders()).origin).toBe(origin);
  expect(new URLSearchParams(request.postData() ?? "").get("_csrf")).toBe("fixture-csrf");
  await expect(page.getByText("Signed out fixture")).toBeVisible();
});
