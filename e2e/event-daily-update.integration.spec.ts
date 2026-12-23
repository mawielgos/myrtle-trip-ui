import { expect, test, type APIResponse } from "@playwright/test";
import { randomUUID } from "node:crypto";

async function ok(response: APIResponse) {
  expect(response.ok(), await response.text()).toBeTruthy();
  return response;
}
test("prepare a daily email, review recipients, explicitly capture once and reject stale previews", async ({ page, request }) => {
  test.setTimeout(60_000);
  expect(await (await ok(await request.get("/api/e2e/identity"))).json()).toEqual({
    profile: "e2e", database: "myrtle_trip_e2e_test",
  });
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const email = `gem-${suffix.toLowerCase()}@example.invalid`;
  const ids: number[] = [];
  for (let i = 0; i < 2; i++) {
    const p = await (await ok(await request.post("/api/players", { data: {
      firstName: "Playwright", lastName: `Daily${suffix}${i}`,
      displayName: `Playwright Daily${suffix}${i}`, active: true, gender: "M",
      email: i === 0 ? email : null,
    } }))).json();
    ids.push(p.playerId);
  }
  const name = `Daily Email ${suffix}`;
  const tripId = await (await ok(await request.post("/api/trips", { data: {
    name, tripYear: 2027, tripCode: `DAILY_${suffix}`, entryFee: 0,
    tripStartDate: "2027-04-21", tripEndDate: "2027-04-24",
    plannedRoundCount: 1, handicapsEnabled: false, playerIds: ids,
  } }))).json() as number;
  const path = `/api/trips/${tripId}/daily-update`;
  const portal = `/api/trips/${tripId}/participant-portal`;
  try {
    const course = await (await ok(await request.post("/api/admin/courses", { data: {
      courseName: `Daily Course ${suffix}`, location: "Test", active: true,
    } }))).json();
    await ok(await request.put(`/api/trips/${tripId}/planned-rounds`, {
      data: { rounds: [{ roundNumber: 1, roundDate: "2027-04-22", courseId: course.courseId,
        format: "STROKE_PLAY", includeInFourDayStandings: false }] },
    }));
    expect((await request.get(path)).ok()).toBeFalsy();
    const published = await (await ok(await request.post(`${portal}/publish`))).json();
    const options = await (await ok(await request.get(path))).json();
    expect(options.mode).toBe("capture");
    expect(options.defaultDate).toBe("2027-04-21");
    expect(options.recipients).toEqual(expect.arrayContaining([
      expect.objectContaining({ playerId: ids[0], eligible: true, email }),
      expect.objectContaining({ playerId: ids[1], eligible: false, reason: "Missing email" }),
    ]));
    const draft = { date: options.defaultDate, subject: "Test daily update", notes: "Meet at 7:30 AM.", playerIds: [ids[0]] };
    expect((await request.post(`${path}/preview`, { data: { ...draft, playerIds: [ids[1]] } })).status()).toBe(400);
    const initial = await (await ok(await request.post(`${path}/preview`, { data: draft }))).json();
    expect(initial.addresses).toEqual([email]);
    expect(initial.html).toContain("Meet at 7:30 AM.");
    expect(initial.html).toContain(`Daily Course ${suffix}`);
    expect(initial.html).not.toContain("Today's results");
    expect(initial.html).not.toContain("Tournament standings");
    expect(initial.warnings).toEqual([]);
    expect((await request.get(`${path}/history/${initial.id}`)).status()).toBe(404);
    expect((await request.post(`${path}/send`, { data: { draft, previewId: initial.id, confirmed: false } })).status()).toBe(400);
    expect((await request.post(`${path}/send`, { data: { draft: { ...draft, notes: "Changed" }, previewId: initial.id, confirmed: true } })).status()).toBe(409);
    await ok(await request.post(`${portal}/publish`));
    expect((await request.post(`${path}/send`, { data: { draft, previewId: initial.id, confirmed: true } })).status()).toBe(409);

    await page.goto(`/trips/${tripId}`);
    await page.getByRole("button", { name: "Communications" }).click();
    await expect(page.getByRole("heading", { name: "Daily Update Email" })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: new RegExp(email.replace(".", "\\.")) })).toBeChecked();
    await expect(page.getByText("Missing email", { exact: true })).toBeVisible();
    await page.getByLabel("Subject", { exact: true }).fill(draft.subject);
    await page.getByLabel("Organizer notes").fill(draft.notes);
    await page.getByRole("button", { name: "Preview Email" }).click();
    await expect(page.frameLocator("iframe[title='Daily update email preview']").getByText("Meet at 7:30 AM.")).toBeVisible();
    const exactPreviewHtml = await page.locator("iframe[title='Daily update email preview']").getAttribute("srcdoc");
    await page.getByRole("button", { name: "Open Email Preview" }).click();
    await expect(page.getByRole("dialog", { name: "Full Email Preview" })).toBeVisible();
    await expect(page.frameLocator("iframe[title='Full daily update email preview']").getByText("Meet at 7:30 AM.")).toBeVisible();
    await page.getByRole("dialog", { name: "Full Email Preview" }).getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("dialog", { name: "Full Email Preview" })).toHaveCount(0);
    await page.getByRole("button", { name: "Capture Test Email", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Capture Test Email" }).click();
    await expect(page.getByText("Test email captured. No email was sent.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Capture Test Email", exact: true })).toBeDisabled();
    const history = await (await ok(await request.get(`${path}/history`))).json();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ status: "CAPTURED", recipientCount: 1, updateDate: draft.date, hasMessage: true });
    expect(history[0].captureFile).toMatch(/\.eml$/);
    const archivePath = `${path}/history/${history[0].id}`;
    const archivedResponse = await ok(await request.get(archivePath));
    expect(archivedResponse.headers()["cache-control"]).toContain("no-store");
    const archived = await archivedResponse.json();
    expect(archived).toMatchObject({ subject: draft.subject, addresses: [email], html: exactPreviewHtml });
    expect(archived.text).toContain(draft.notes);
    const otherTripId = await (await ok(await request.post("/api/trips", { data: {
      name: `Unrelated Daily Email ${suffix}`, tripYear: 2027, tripCode: `OTHERDAILY_${suffix}`, entryFee: 0,
      tripStartDate: "2027-04-21", tripEndDate: "2027-04-24",
      plannedRoundCount: 1, handicapsEnabled: false, playerIds: [],
    } }))).json() as number;
    try {
      expect((await request.get(`/api/trips/${otherTripId}/daily-update/history/${history[0].id}`)).status()).toBe(404);
    } finally {
      await ok(await request.delete(`/api/trips/${otherTripId}`));
    }
    expect((await request.post(`${path}/send`, { data: { draft, previewId: history[0].id, confirmed: true } })).status()).toBe(409);
    await page.reload();
    await expect(page.getByText("Test captured — not sent", { exact: true })).toBeVisible();
    const snapshot = await (await ok(await request.get("/api/participant/event", {
      headers: { "X-Event-Access-Token": published.accessToken },
    }))).text();
    expect(snapshot).not.toContain(email);
    expect(snapshot).not.toContain(draft.notes);

    // Republish after capture; the original email must remain byte-for-byte unchanged.
    await ok(await request.post(`${portal}/publish`));
    expect(await (await ok(await request.get(archivePath))).json()).toEqual(archived);
    await page.reload();
    await page.getByRole("button", { name: "View Email", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Archived Email" })).toBeVisible();
    await expect(page.frameLocator("iframe[title='Archived email body']").getByText(draft.notes)).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Archived Email" }).getByText(history[0].captureFile, { exact: false })).toBeVisible();
    await page.getByRole("dialog", { name: "Archived Email" }).getByRole("button", { name: "Close" }).click();
    // History remains accessible after participant access is disabled.
    await page.getByRole("button", { name: "Disable Link" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Disable Link" }).click();
    await expect(page.getByRole("button", { name: "View Email", exact: true })).toBeVisible();
    expect(await (await ok(await request.get(archivePath))).json()).toEqual(archived);
  } finally {
    await ok(await request.delete(`/api/trips/${tripId}`));
  }
});
