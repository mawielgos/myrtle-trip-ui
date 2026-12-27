import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CourseTee } from "../types/courseAdmin";
import { useCourseTeeEditCommands } from "./useCourseTeeEditCommands";
import { useCourseTeeEditPageData } from "./useCourseTeeEditPageData";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  createCourseTee: vi.fn(),
  updateCourseTee: vi.fn(),
  getCourseTee: vi.fn(),
  getCourseTees: vi.fn(),
  getCourseTeeHoles: vi.fn(),
  getCourseTeeComboHoles: vi.fn(),
  saveCourseTeeHoles: vi.fn(),
  saveCourseTeeComboHoles: vi.fn(),
}));

vi.mock("react-router-dom", () => ({ useNavigate: () => mocks.navigate }));
vi.mock("../api/courseAdminApi", () => ({
  createCourseTee: mocks.createCourseTee,
  updateCourseTee: mocks.updateCourseTee,
  getCourseTee: mocks.getCourseTee,
  getCourseTees: mocks.getCourseTees,
  getCourseTeeHoles: mocks.getCourseTeeHoles,
  getCourseTeeComboHoles: mocks.getCourseTeeComboHoles,
  saveCourseTeeHoles: mocks.saveCourseTeeHoles,
  saveCourseTeeComboHoles: mocks.saveCourseTeeComboHoles,
}));

const tee: CourseTee = {
  teeId: 25, courseId: 4, teeName: "Black", teeType: "REGULAR",
  effectiveDate: "1900-01-01", retiredDate: null,
  courseRating: 72.5, slope: 139, parTotal: 72, yardageTotal: 6677,
  womenCourseRating: null, womenSlope: null, womenParTotal: null, active: true,
};
const holes = Array.from({ length: 18 }, (_, index) => ({
  holeId: index + 1, holeNumber: index + 1, par: 4, handicap: index + 1,
  yardage: 370, womenPar: null, womenHandicap: null,
}));

function backendError(message: string) {
  return Object.assign(new Error("Request failed with status code 400"), {
    response: { status: 400, data: { error: message } },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getCourseTees.mockResolvedValue([]);
  mocks.getCourseTeeHoles.mockResolvedValue(holes);
  mocks.createCourseTee.mockResolvedValue(tee);
  mocks.updateCourseTee.mockResolvedValue(tee);
  mocks.saveCourseTeeHoles.mockResolvedValue(holes);
});
afterEach(cleanup);

async function newTee() {
  const hook = renderHook(() => {
    const args = { courseId: 4, teeId: null, isNew: true };
    const data = useCourseTeeEditPageData(args);
    return { data, commands: useCourseTeeEditCommands({ ...args, data }) };
  });
  await waitFor(() => expect(hook.result.current.data.hydrationRevision).toBe(1));
  act(() => {
    hook.result.current.data.setForm(form => ({
      ...form, teeName: "Black", courseRating: "72.5", slope: "139",
    }));
  });
  return hook.result;
}

describe("Course tee save errors and retries", () => {
  it("shows the backend duplicate-version error without overwriting an existing tee", async () => {
    const result = await newTee();
    const message = "A tee version with that name and effective date already exists for this course";
    mocks.createCourseTee.mockRejectedValueOnce(backendError(message));

    await act(async () => { await result.current.commands.save(); });
    expect(result.current.data.error).toBe(message);
    expect(mocks.updateCourseTee).not.toHaveBeenCalled();
    expect(mocks.saveCourseTeeHoles).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(result.current.data.form.teeName).toBe("Black");

    act(() => {
      result.current.data.setForm(form => ({ ...form, effectiveDate: "2026-12-01" }));
    });
    mocks.createCourseTee.mockResolvedValueOnce({ ...tee, effectiveDate: "2026-12-01" });
    await act(async () => { await result.current.commands.save(); });
    expect(mocks.createCourseTee).toHaveBeenCalledTimes(2);
    expect(mocks.createCourseTee).toHaveBeenLastCalledWith(4, expect.objectContaining({ effectiveDate: "2026-12-01" }));
    expect(mocks.updateCourseTee).not.toHaveBeenCalled();
  });

  it("validates hole data before creating the tee header", async () => {
    const result = await newTee();
    act(() => {
      result.current.data.setHoles(items =>
        items.map((hole, index) => index === 1 ? { ...hole, handicap: "1" } : hole));
    });
    await act(async () => { await result.current.commands.save(); });
    expect(result.current.data.error).toMatch(/handicap/i);
    expect(mocks.createCourseTee).not.toHaveBeenCalled();
    expect(mocks.saveCourseTeeHoles).not.toHaveBeenCalled();
  });

  it("retries the same newly created tee after a failed hole save", async () => {
    const result = await newTee();
    mocks.saveCourseTeeHoles.mockRejectedValueOnce(backendError("Invalid hole data"));
    await act(async () => { await result.current.commands.save(); });
    expect(result.current.data.error).toContain("Tee details were saved");
    expect(result.current.data.error).toContain("Invalid hole data");
    expect(mocks.navigate).not.toHaveBeenCalled();

    await act(async () => { await result.current.commands.save(); });
    expect(mocks.createCourseTee).toHaveBeenCalledTimes(1);
    expect(mocks.updateCourseTee).toHaveBeenCalledWith(25, expect.objectContaining({ teeName: "Black" }));
    expect(mocks.saveCourseTeeHoles).toHaveBeenCalledTimes(2);
    expect(mocks.saveCourseTeeHoles).toHaveBeenLastCalledWith(25, expect.any(Array));
    expect(result.current.data.error).toBeNull();
    expect(mocks.navigate).toHaveBeenCalledWith("/admin/courses/4/tees/25", { replace: true });
  });

  it("starts a distinct new tee after Save & Add Another", async () => {
    const result = await newTee();
    await act(async () => { await result.current.commands.save("addAnother"); });
    expect(result.current.data.form.teeName).toBe("");
    expect(result.current.commands.saveMessage).toBe("Tee saved. Ready to add another tee.");
    act(() => {
      result.current.data.setForm(form => ({
        ...form, teeName: "White", courseRating: "70.1", slope: "129",
      }));
    });
    mocks.createCourseTee.mockResolvedValueOnce({ ...tee, teeId: 26, teeName: "White" });
    await act(async () => { await result.current.commands.save(); });
    expect(mocks.createCourseTee).toHaveBeenCalledTimes(2);
    expect(mocks.createCourseTee).toHaveBeenLastCalledWith(4, expect.objectContaining({ teeName: "White" }));
    expect(mocks.updateCourseTee).not.toHaveBeenCalled();
    expect(mocks.saveCourseTeeHoles).toHaveBeenLastCalledWith(26, expect.any(Array));
  });
});
