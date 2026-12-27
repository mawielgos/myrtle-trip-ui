import { expect, test, type APIResponse } from "@playwright/test";
import { randomUUID } from "node:crypto";

test.beforeEach(async ({ request }) => {
  test.setTimeout(120_000);
  const response = await request.get("/api/e2e/identity");
  expect(response.ok(), "Start the backend using the e2e profile on port 8081").toBeTruthy();
  expect(await response.json()).toEqual({ profile: "e2e", database: "myrtle_trip_e2e_test" });
});

async function ok(response: APIResponse) {
  expect(response.ok(), `${response.status()} ${response.url()} ${await response.text()}`).toBeTruthy();
  return response;
}

const unique = () => randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();

test("player master updates persist; inactive golfer can be found and reactivated after reload", async ({ page, request }) => {
  const token = unique();
  const data = {
    firstName: "Playwright", lastName: `Master${token}`,
    displayName: `Playwright Master${token}`, active: true, gender: "M",
    email: `e2e-${token.toLowerCase()}@example.invalid`,
  };
  const player = await (await ok(await request.post("/api/players", { data }))).json() as { playerId: number };
  expect(player.playerId).toBeGreaterThan(0);
  const path = `/api/players/${player.playerId}`;
  const revisedName = `${data.displayName} Revised`;
  await ok(await request.put(path, { data: { ...data, displayName: revisedName, gender: "F" } }));
  expect(await (await ok(await request.get(path))).json()).toMatchObject({
    playerId: player.playerId, displayName: revisedName, gender: "F", active: true, email: data.email,
  });
  await ok(await request.put(`${path}/active?active=false`));
  expect(await (await ok(await request.get(path))).json()).toMatchObject({ active: false, displayName: revisedName });

  await page.goto("/admin/players");
  const search = page.getByPlaceholder("Search players by name, gender, email, GHIN, cell, or method");
  await search.fill(token);
  await expect(page.getByText("No players match the current search.", { exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "Only Active Players" }).uncheck();
  await expect(page.getByText(revisedName, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Activate", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Activate Player" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Activate", exact: true }).click();
  await expect.poll(async () => (await (await ok(await request.get(path))).json()).active).toBe(true);
  await page.reload();
  await search.fill(token);
  await expect(page.getByRole("checkbox", { name: "Only Active Players" })).toBeChecked();
  await expect(page.getByText(revisedName, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Deactivate", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "ID", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Edit Player" });
  await expect(editor.getByRole("heading", { name: "Summary" })).toBeVisible();
  await expect(editor.getByText(/Player ID:/)).toHaveCount(0);
  await editor.getByRole("button", { name: "Close", exact: true }).click();
});

test("course master hole updates are atomic and active course and tee catalog filters persist", async ({ page, request }) => {
  const token = unique();
  const name = `Playwright Master Course ${token}`;
  const courseData = {
    legacyCourseNumber: null, courseName: name, location: "E2E Test",
    addressLine1: "", addressLine2: "", city: "", state: "", postalCode: "",
    phoneNumber: "", websiteUrl: "", active: true,
  };
  const course = await (await ok(await request.post("/api/admin/courses", { data: courseData }))).json() as { courseId: number };
  expect(course.courseId).toBeGreaterThan(0);
  const coursePath = `/api/admin/courses/${course.courseId}`;
  const revisedName = `${name} Revised`;
  await ok(await request.put(coursePath, { data: { ...courseData, courseName: revisedName, location: "Revised E2E Location" } }));
  const tee = await (await ok(await request.post(`${coursePath}/tees`, { data: {
    teeName: "E2E White", effectiveDate: null, retiredDate: null,
    courseRating: 72, slope: 113, parTotal: 72, yardageTotal: 6200, active: true,
  } }))).json() as { teeId: number };
  expect(tee.teeId).toBeGreaterThan(0);
  const teePath = `/api/admin/courses/tees/${tee.teeId}`;
  const holes = Array.from({ length: 18 }, (_, i) => ({
    holeNumber: i + 1, par: 4, handicap: i + 1, yardage: i < 10 ? 345 : 344,
    womenPar: null, womenHandicap: null,
  }));
  await ok(await request.put(`${teePath}/holes`, { data: holes }));
  const readHoles = async () => await (await ok(await request.get(`${teePath}/holes`))).json();
  const before = await readHoles();
  expect(before).toHaveLength(18);
  // Even though another row has a valid change, duplicate stroke indexes invalidate the entire save.
  const invalid = holes.map((hole, i) => i === 0 ? { ...hole, yardage: 350 } :
    i === 1 ? { ...hole, handicap: 1 } : hole);
  const rejected = await request.put(`${teePath}/holes`, { data: invalid });
  expect(rejected.ok()).toBeFalsy();
  expect(await readHoles()).toEqual(before);
  const revised = holes.map((hole, i) => i === 0 ? { ...hole, yardage: 350 } :
    i === 1 ? { ...hole, yardage: 340 } : hole);
  await ok(await request.put(`${teePath}/holes`, { data: revised }));
  expect(await readHoles()).toMatchObject(revised);

  const inTeeCatalog = async () => {
    const tees = await (await ok(await request.get(`/api/courses/${course.courseId}/tees`))).json() as { courseTeeId: number }[];
    return tees.some(t => t.courseTeeId === tee.teeId);
  };
  const inCourseCatalog = async () => {
    const courses = await (await ok(await request.get("/api/courses"))).json() as { courseId: number }[];
    return courses.some(c => c.courseId === course.courseId);
  };
  expect(await inTeeCatalog()).toBe(true);
  await ok(await request.put(`${teePath}/active?active=false`));
  expect(await inTeeCatalog()).toBe(false);
  expect(await (await ok(await request.get(teePath))).json()).toMatchObject({ teeId: tee.teeId, active: false });
  await ok(await request.put(`${teePath}/active?active=true`));
  expect(await inTeeCatalog()).toBe(true);
  expect(await readHoles()).toMatchObject(revised);

  await ok(await request.put(`${coursePath}/active?active=false`));
  expect(await inCourseCatalog()).toBe(false);
  expect(await (await ok(await request.get(coursePath))).json()).toMatchObject({
    courseName: revisedName, location: "Revised E2E Location", active: false,
  });
  await page.goto("/admin/courses");
  const search = page.getByPlaceholder("Search courses by name or location");
  await search.fill(token);
  await expect(page.getByText("No courses match the current search.", { exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "Only Active Courses" }).uncheck();
  await expect(page.getByText(revisedName, { exact: true })).toBeVisible();
  await ok(await request.put(`${coursePath}/active?active=true`));
  expect(await inCourseCatalog()).toBe(true);
  await page.reload();
  await search.fill(token);
  await expect(page.getByText(revisedName, { exact: true })).toBeVisible();
  const courseRow = page.getByRole("table", { name: "Courses", exact: true }).getByRole("row").filter({
    has: page.getByRole("cell", { name: revisedName, exact: true }),
  });
  await expect(courseRow).toHaveCount(1);
  await expect(courseRow.getByRole("cell", { name: "Revised E2E Location", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "ID", exact: true })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Course #", exact: true })).toHaveCount(0);
  await courseRow.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Course Info" })).toBeVisible();
  await expect(page.getByText("Course #", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const rating = page.locator("#courseRating");
  const slope = page.locator("#slope");
  await expect(rating).toHaveAttribute("type", "text");
  await expect(rating).toHaveAttribute("inputmode", "decimal");
  await expect(slope).toHaveAttribute("type", "text");
  await expect(slope).toHaveAttribute("inputmode", "numeric");
  await rating.fill("72.4");
  await slope.fill("129");
  await slope.fill("129.5");
  await expect(slope).toHaveValue("129");
  await slope.press("ArrowUp");
  await expect(slope).toHaveValue("129");
  await expect(rating).toHaveValue("72.4");
  await expect(page.locator('input[type="number"]')).toHaveCount(0);
});

test.describe("Responsive master data", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("phone player cards preserve search, sort, actions and desktop table", async ({ page, request }) => {
    const token = unique();
    const names = ["Alpha", "Zulu"].map(name => `Playwright ${name} ${token}`);
    for (const displayName of names) {
      await ok(await request.post("/api/players", { data: {
        firstName: "Playwright", lastName: displayName.slice("Playwright ".length),
        displayName, gender: "M", active: true,
      } }));
    }

    await page.goto("/admin/players");
    await page.getByPlaceholder("Search players by name, gender, email, GHIN, cell, or method").fill(token);
    const table = page.locator(".gem-master-table");
    const cards = table.locator("tbody tr");
    await expect(cards).toHaveCount(2);
    await expect(cards.first()).toHaveCSS("display", "grid");
    await expect(table.locator("thead")).toBeHidden();
    await expect(cards.locator(".gem-master-name strong")).toHaveText(names);
    await expect(page.getByLabel("Sort players by")).toHaveValue("name");
    await page.getByRole("button", { name: "Reverse players sort" }).tap();
    await expect(cards.locator(".gem-master-name strong")).toHaveText([...names].reverse());
    await expect(cards.first().getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    await expect(cards.first().getByRole("button", { name: "Deactivate", exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // Resizing preserves the same sort state and DOM rows, not a separate copy of the data.
    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(cards.first()).toHaveCSS("display", "grid");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(table.locator("thead")).toBeVisible();
    await expect(cards.first()).toHaveCSS("display", "table-row");
    await expect(cards.locator(".gem-master-name strong")).toHaveText([...names].reverse());
    await expect(page.getByRole("columnheader", { name: "Player" })).toHaveAttribute("aria-sort", "descending");
  });
});
