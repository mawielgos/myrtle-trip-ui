import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  createCourseTee,
  getCourseTeeHoles,
  saveCourseTeeComboHoles,
  saveCourseTeeHoles,
  updateCourseTee,
} from "../api/courseAdminApi";
import type { CourseHole } from "../types/courseAdmin";
import {
  buildComboHolePayload,
  buildHolePayload,
  buildTeePayload,
  formatCourseRatingInput,
  holesForSave,
  holesFromResponse,
  type TeeForm,
} from "./courseTeeEditLogic";
import type { CourseTeeEditPageData } from "./useCourseTeeEditPageData";

interface UseCourseTeeEditCommandsArgs {
  courseId: number | null;
  teeId: number | null;
  isNew: boolean;
  data: CourseTeeEditPageData;
  onReadyForAnother?: () => void;
}

function teeSaveErrorMessage(error: unknown): string {
  const response = (error as { response?: { data?: unknown } } | null)?.response?.data;
  if (typeof response === "string" && response.trim()) return response;
  if (response && typeof response === "object") {
    const fields = response as { error?: unknown; message?: unknown };
    for (const value of [fields.error, fields.message]) {
      if (typeof value === "string" && value.trim()) return value;
    }
  }
  return error instanceof Error && error.message.trim() ? error.message : "Unable to save tee.";
}

export function useCourseTeeEditCommands({
  courseId,
  teeId,
  isNew,
  data,
  onReadyForAnother,
}: UseCourseTeeEditCommandsArgs) {
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  // Only reuse an ID returned by our own successful create, never an unrelated
  // existing tee found by name. Scope it to the currently hydrated new form.
  const createdTee = useRef<{ courseId: number; hydrationRevision: number; teeId: number } | null>(null);

  async function resetForAnotherNewTee(): Promise<void> {
    const hydrated = await data.hydrateNewTeeDefaults();
    if (!hydrated) {
      return;
    }

    createdTee.current = null;
    setSaveMessage("Tee saved. Ready to add another tee.");
    onReadyForAnother?.();
  }

  async function save(afterSave: "stay" | "return" | "addAnother" = "stay"): Promise<void> {
    if (!courseId || !Number.isFinite(courseId)) {
      data.setError("Invalid course id.");
      return;
    }

    if (!isNew && (!teeId || !Number.isFinite(teeId))) {
      data.setError("Invalid tee id.");
      return;
    }

    if (data.teeBuildMode === "COMBO") {
      if (!data.comboSourceTeeIds[0] || !data.comboSourceTeeIds[1]) {
        data.setError("Combo tees require two source tees.");
        return;
      }

      if (data.comboSourceTeeIds[0] === data.comboSourceTeeIds[1]) {
        data.setError("Combo tee source 1 and source 2 must be different tees.");
        return;
      }

      for (let index = 0; index < 18; index += 1) {
        if (!data.comboHoleSourceIds[index]) {
          data.setError(`Hole ${index + 1}: select a source tee.`);
          return;
        }
      }
    }

    setSaving(true);
    data.setError(null);
    setSaveMessage(null);

    const pendingTeeId = isNew &&
      createdTee.current?.courseId === courseId &&
      createdTee.current?.hydrationRevision === data.hydrationRevision
      ? createdTee.current.teeId : null;
    let detailsSaved = false;
    let holesCompleted = false;

    try {
      const preparedHoles = holesForSave(data.holes, data.hasMenData, data.hasWomenData);
      const teePayload = buildTeePayload(
        data.form,
        preparedHoles,
        data.teeBuildMode,
        data.hasMenData,
        data.hasWomenData
      );
      // Validate the entire hole payload before creating or changing a tee.
      const comboPayload = data.teeBuildMode === "COMBO"
        ? buildComboHolePayload(data.comboHoleSourceIds) : null;
      const regularPayload = data.teeBuildMode === "REGULAR"
        ? buildHolePayload(preparedHoles, data.hasMenData, data.hasWomenData) : null;

      const saved = isNew && pendingTeeId == null
        ? await createCourseTee(courseId, teePayload)
        : await updateCourseTee((pendingTeeId ?? teeId) as number, teePayload);
      detailsSaved = true;
      if (isNew) {
        createdTee.current = { courseId, hydrationRevision: data.hydrationRevision, teeId: saved.teeId };
      }

      let savedHoles: CourseHole[];

      if (comboPayload !== null) {
        await saveCourseTeeComboHoles(saved.teeId, comboPayload);
        savedHoles = await getCourseTeeHoles(saved.teeId);
      } else {
        savedHoles = await saveCourseTeeHoles(saved.teeId, regularPayload!);
      }
      holesCompleted = true;

      const savedHoleForms = holesFromResponse(savedHoles);
      const savedForm: TeeForm = {
        teeName: saved.teeName ?? "",
        effectiveDate: saved.effectiveDate ?? "1900-01-01",
        retiredDate: saved.retiredDate ?? "",
        courseRating: formatCourseRatingInput(saved.courseRating),
        slope: saved.slope == null ? "" : String(saved.slope),
        womenCourseRating: formatCourseRatingInput(saved.womenCourseRating),
        womenSlope: saved.womenSlope == null ? "" : String(saved.womenSlope),
        active: saved.active ?? true,
      };

      data.setForm(savedForm);
      data.setInitialForm(savedForm);
      data.setHoles(savedHoleForms);
      data.setInitialHoles(savedHoleForms);
      data.setInitialTeeBuildMode(data.teeBuildMode);
      data.setTeeBuildMode(data.teeBuildMode);
      data.setInitialComboSourceTeeIds(data.comboSourceTeeIds);
      data.setInitialComboHoleSourceIds(data.comboHoleSourceIds);
      data.setHasMenData(data.hasMenData);
      data.setInitialHasMenData(data.hasMenData);
      data.setHasWomenData(data.hasWomenData);
      data.setInitialHasWomenData(data.hasWomenData);
      setSaveMessage("Tee saved.");

      if (afterSave === "return") {
        navigate(`/admin/courses/${courseId}`);
        return;
      }

      if (afterSave === "addAnother") {
        try {
          await resetForAnotherNewTee();
        } catch (resetError) {
          data.setError(`Tee saved, but unable to prepare another tee: ${teeSaveErrorMessage(resetError)}. Return to Course Detail to add another tee.`);
        }
        return;
      }

      if (isNew) {
        navigate(`/admin/courses/${courseId}/tees/${saved.teeId}`, { replace: true });
      }
    } catch (saveError) {
      console.error(saveError);
      const message = teeSaveErrorMessage(saveError);
      data.setError(detailsSaved && !holesCompleted
        ? `Tee details were saved, but saving or reloading hole data did not finish: ${message} Correct the error and save again to finish this tee.`
        : message);
    } finally {
      setSaving(false);
    }
  }

  return {
    saving,
    saveMessage,
    setSaveMessage,
    save,
    resetForAnotherNewTee,
  };
}

export type CourseTeeEditCommands = ReturnType<typeof useCourseTeeEditCommands>;
