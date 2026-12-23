import { expect, test, type APIResponse } from "@playwright/test";
import { randomUUID } from "node:crypto";

test.beforeEach(async ({ request }) => {
  const response = await request.get("/api/e2e/identity");
  expect(response.ok(), "Start the e2e backend on port 8081").toBeTruthy();
  expect(await response.json()).toEqual({ profile: "e2e", database: "myrtle_trip_e2e_test" });
});

async function ok(response: APIResponse) {
  expect(response.ok(), await response.text()).toBeTruthy();
  return response;
}

test("publish an event snapshot, isolate participant links, and replace or disable access", async ({ page, request, browser }) => {
  test.setTimeout(60_000);
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const name = `Portal Test ${suffix}`;
  const updatedName = `Updated Portal ${suffix}`;
  const courseName = `Portal Course ${suffix}`;
  const setup = {
    name, tripYear: 2027, tripCode: `PORTAL_${suffix}`, entryFee: 0,
    tripStartDate: "2027-04-21", tripEndDate: "2027-04-24",
    plannedRoundCount: 1, handicapsEnabled: false, playerIds: [],
  };
  const tripId = await (await ok(await request.post("/api/trips", { data: setup }))).json() as number;
  const otherId = await (await ok(await request.post("/api/trips", {
    data: { ...setup, name: `Other ${suffix}`, tripCode: `OTHER_${suffix}` },
  }))).json() as number;
  const path = `/api/trips/${tripId}/participant-portal`;
  const publicPath = "/api/participant/event";
  const readPublic = (token: string) => request.get(publicPath, { headers: { "X-Event-Access-Token": token } });
  const course = await (await ok(await request.post("/api/admin/courses", {
    data: { courseName, location: "E2E Test", active: true },
  }))).json();
  await ok(await request.put(`/api/trips/${tripId}/planned-rounds`, {
    data: { rounds: [{ roundNumber: 1, roundDate: "2027-04-22", courseId: course.courseId,
      format: "STROKE_PLAY", includeInFourDayStandings: false }] },
  }));

  const initial = await (await ok(await request.get(path))).json();
  expect(initial).toMatchObject({ enabled: false, accessToken: null });
  expect((await request.get(publicPath)).status()).toBe(404);
  expect((await readPublic("A".repeat(43))).status()).toBe(404);

  await page.goto(`/trips/${tripId}`);
  await page.getByRole("button", { name: "Communications" }).click();
  await expect(page.getByRole("heading", { name: "Communications" })).toBeVisible();
  await page.getByRole("button", { name: "Publish Event Information", exact: true }).click();
  const linkField = page.getByLabel("Participant Link", { exact: true });
  await expect(linkField).toHaveValue(/\/participant#[A-Za-z0-9_-]{43}$/);
  const link = await linkField.inputValue();
  const token = new URL(link).hash.slice(1);
  const other = await (await ok(await request.post(`/api/trips/${otherId}/participant-portal/publish`))).json();
  expect(other.accessToken).not.toBe(token);
  expect((await (await ok(await readPublic(other.accessToken))).json()).eventName).toBe(`Other ${suffix}`);
  const first = await ok(await readPublic(token));
  expect(first.headers()["cache-control"]).toContain("no-store");
  const snapshot = await first.json();
  expect(Object.keys(snapshot).sort()).toEqual(["content", "endDate", "eventName", "publishedAt", "rounds", "startDate"]);
  expect(snapshot.eventName).toBe(name);
  expect(snapshot.content).toEqual({ roundDetails: [], standings: [] });
  expect(snapshot.rounds).toHaveLength(1);
  expect(snapshot.rounds[0]).toMatchObject({ roundNumber: 1, roundDate: "2027-04-22", courseName });
  expect(Object.keys(snapshot.rounds[0]).sort()).toEqual(["competitionLabel", "courseName", "roundDate", "roundNumber"]);

  const participant = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const viewer = await participant.newPage();
    await viewer.goto(link);
    await expect(viewer.getByRole("heading", { name })).toBeVisible();
    await expect(viewer.getByRole("heading", { name: courseName })).toBeVisible();
    await expect(viewer.getByText("Course Master", { exact: true })).toHaveCount(0);
    expect(await viewer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();

    // Draft changes do not affect the published snapshot.
    await ok(await request.put(`/api/trips/${tripId}`, { data: { ...setup, name: updatedName } }));
    expect((await (await ok(await readPublic(token))).json()).eventName).toBe(name);
    await page.reload();
    await expect(linkField).toHaveValue(link);
    await page.getByRole("button", { name: "Republish Event Information" }).click();
    await expect(page.getByRole("status")).toContainText("Event information published.");
    await expect(linkField).toHaveValue(link);
    await viewer.getByRole("button", { name: "Refresh" }).click();
    await expect(viewer.getByRole("heading", { name: updatedName })).toBeVisible();

    await page.getByRole("button", { name: "Replace Link", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Replace Link" }).click();
    await expect(linkField).not.toHaveValue(link);
    const replacement = await linkField.inputValue();
    const replacementToken = new URL(replacement).hash.slice(1);
    expect((await readPublic(token)).status()).toBe(404);
    await viewer.reload();
    await expect(viewer.getByRole("heading", { name: "Event link unavailable" })).toBeVisible();
    await viewer.goto(replacement);
    await expect(viewer.getByRole("heading", { name: updatedName })).toBeVisible();

    await ok(await request.post(`/api/trips/${tripId}/archive`));
    expect((await readPublic(replacementToken)).status()).toBe(404);
    await ok(await request.post(`/api/trips/${tripId}/restore`));
    expect((await readPublic(replacementToken)).ok()).toBeTruthy();
    await page.getByRole("button", { name: "Disable Link", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Disable Link" }).click();
    await expect(linkField).toHaveCount(0);
    expect((await readPublic(replacementToken)).status()).toBe(404);
    await page.getByRole("button", { name: "Publish Event Information", exact: true }).click();
    await expect(linkField).toHaveValue(/\/participant#[A-Za-z0-9_-]{43}$/);
    const newToken = new URL(await linkField.inputValue()).hash.slice(1);
    expect(newToken).not.toBe(replacementToken);
    expect((await readPublic(newToken)).ok()).toBeTruthy();
    expect((await readPublic(token)).status()).toBe(404);
    expect((await readPublic(replacementToken)).status()).toBe(404);
    await ok(await request.delete(`/api/trips/${tripId}`));
    expect((await readPublic(newToken)).status()).toBe(404);
  } finally {
    await participant.close();
  }
});
